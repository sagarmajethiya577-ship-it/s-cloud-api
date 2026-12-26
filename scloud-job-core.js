import {rememberTelegram} from "./telegram-delivery.js";
// S-Cloud job orchestration V2; no OAuth credentials live in this file.
// Mirror retries use the original source and a durable per-file/provider lease.
// Provider-side deduplication is not guaranteed after an ambiguous response.
import { queuePDLinkFile } from "./pdlink.js";
import { uploadToToxCloud } from "./toxcloud.js";
import { uploadToDrivetot, extractLinksFromDrivetot } from "./drivetot-scraper.js";
import { deleteTrackedDriveCopy } from "./drive-handler.js";

const PROVIDERS = new Set(["pdlink", "toxcloud", "drivetot", "extract"]);
const optionalProvider = provider => provider === "pdlink" || provider === "toxcloud";
// Match durable failure records, not untouched backlog or OFF claims.
const optionalRetryFilter = `provider IN ('pdlink','toxcloud') AND state='queued' AND attempts > 0
  AND last_error IN (
    provider || ': provider response unavailable or submission failed',
    provider || ': provider response unavailable or submission failed [provider retry-after]',
    provider || ': quota reported',
    provider || ': quota reported [provider retry-after]',
    provider || ': pre-submission failure',
    provider || ': pre-submission failure [provider retry-after]',
    'Lease expired; automatic retry scheduled'
  )`;
const visitStates = new Set(["queued", "paused", "review", "safe_review"]);
const isRealLink = value => typeof value === "string" &&
  value.length > 12 && value !== "Not Found" && /^https:\/\//i.test(value);
const nowMs = () => Date.now();
// Each file/provider has a finite background budget. Existing attempt counts
// are deliberately retained so old exhausted jobs need no bulk migration.
const MAX_BACKGROUND_ATTEMPTS = 6;
const FIRST_EXTRACT_DELAY = 45000;
const visitCooldown = provider => provider === 'extract' ? 15*60000 : 60*60000;
const backgroundBudget = `attempts < ${MAX_BACKGROUND_ATTEMPTS}`;
function retryDelay(attempts, kind) {
  const delays = kind === 'extract' ? [1.25,3,10,15,30,60] :
    kind === 'quota' || kind === 'rate_limit' ? [5,15,30,60,180,360] : [1,5,15,30,60,180];
  return 60000 * delays[Math.min(delays.length - 1, Math.max(0, Number(attempts || 1) - 1))];
}

const RETRY_AFTER_MARKER = " [provider retry-after]";
// All dispatch paths respect the durable deadline. A page refresh must not
// bypass provider cooldowns or cause a hot retry loop.
const publicRetryCondition = `available_at <= ?`;
function retryAfterDeadline(response) {
  const raw = response?.headers?.get("Retry-After")?.trim();
  if (!raw) return 0;
  const deadline = /^\d+$/.test(raw) ? nowMs()+Number(raw)*1000 : Date.parse(raw);
  return Number.isSafeInteger(deadline) && deadline>nowMs() ? deadline : 0;
}

// Cache only a successful initialization for this Worker binding/isolate.
const initializedDatabases = new WeakMap();
export async function ensureScloudJobTables(env) {
  let pending = initializedDatabases.get(env.DB);
  if (!pending) {
    pending = initializeJobTables(env);
    initializedDatabases.set(env.DB, pending);
  }
  try { await pending; }
  catch (error) { if (initializedDatabases.get(env.DB) === pending) initializedDatabases.delete(env.DB); throw error; }
}
async function initializeJobTables(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS scloud_mirror_jobs (
    file_id TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('pdlink','toxcloud','drivetot','extract')),
    state TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER,
    lease_token TEXT,
    last_error TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(file_id, provider)
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_scloud_mirror_job_due
    ON scloud_mirror_jobs(state, available_at)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_scloud_mirror_provider_due
    ON scloud_mirror_jobs(provider, state, available_at)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_scloud_optional_retry_due
    ON scloud_mirror_jobs(available_at, file_id, provider) WHERE ${optionalRetryFilter}`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS scloud_drive_cleanup_jobs (
    copied_drive_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    account_number INTEGER NOT NULL,
    folder_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued',
    available_at INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER,
    lease_token TEXT,
    last_error TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_scloud_cleanup_due
    ON scloud_drive_cleanup_jobs(state, available_at)`).run();
}

export function newMirrorJobStatements(fileId, env, policy) {
  if (!/^[a-zA-Z0-9_-]{6,128}$/.test(String(fileId))) {
    throw new Error("Invalid job file ID");
  }
  return ["pdlink", "toxcloud", "drivetot"].map(provider => env.DB.prepare(`
    INSERT OR IGNORE INTO scloud_mirror_jobs
      (file_id, provider, state, available_at)
    VALUES (?, ?, ?, ?)
  `).bind(fileId, provider, optionalProvider(provider) && !policy?.[provider] ? 'paused' : 'queued', nowMs()));
}

export async function hasCronMirrorJobs(fileId, env) {
  try {
    const existing = await env.DB.prepare(
      `SELECT 1 AS present FROM scloud_mirror_jobs WHERE file_id = ? LIMIT 1`
    ).bind(fileId).first();
    return !!existing;
  } catch (error) {
    if (/no such table/i.test(String(error?.message || ""))) return false;
    // Fail closed: don't start duplicate legacy uploads if uncertain.
    console.error("[SCLOUD JOBS] Could not check mirror jobs", error?.message || error);
    return true;
  }
}

function parseJobDriveId(url) {
  const text = String(url || "");
  const match = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,200})\/view(?:\?.*)?$/.exec(text);
  if (!match) throw new Error("Invalid tracked Google Drive source URL");
  return match[1];
}

// Recover a previously accepted share only when the Drive ID matches.
async function lookupDriveTotShare(driveId, onResponse, timeout=4000) {
  try {
    const response = await fetch('https://drivetot.website/v1/api/file/info/fileid/' + encodeURIComponent(driveId), {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(4000)
    });
    onResponse(response);
    if (response.status === 429 || (!response.ok && response.headers.has('Retry-After'))) {
      return {failureKind:'rate_limit', httpStatus:response.status};
    }
    if (!response.ok) return null;
    const json = await response.json();
    const row = json?.data ?? json?.result ?? json;
    const value = row?.share_id;
    if (row?.file_id === driveId && (typeof value === 'string' || Number.isSafeInteger(value)) &&
        /^[1-9][0-9]{3,39}$/.test(String(value))) {
      return {share_id:String(value)};
    }
  } catch { /* If lookup is unavailable, keep the original retry behavior. */ }
  return null;
}

// One upload event, one key slot, three bounded submissions. Cron is separate.
export async function initialDriveTot(driveId,env,deadline=Date.now()+23000,previous=false,notify=()=>{}){
  let blocked=false, result={failureKind:'uncertain'};
  const observe=response=>{
    notify(response);
    if(response.status===429||retryAfterDeadline(response))blocked=true;
  };
  const remaining=()=>deadline-Date.now();
  for(let n=0;n<3;n++){
    if(n){
      const delay=n*750;
      if(remaining()<delay+1200)break;
      await new Promise(resolve=>setTimeout(resolve,delay));
    }
    if(previous||n){
      if(remaining()<1000)break;
      const found=await lookupDriveTotShare(driveId,observe,Math.min(2400,remaining()));
      if(found?.share_id||found?.failureKind==='rate_limit')return found;
      if(blocked||result.accepted)break;
    }
    if(remaining()<800)break;
    result=await uploadToDrivetot(driveId,env,{singleAttempt:true,pinKey:true,
      signal:AbortSignal.timeout(Math.min(5100,remaining())),onResponse:observe});
    if(result.share_id||blocked||['auth','rate_limit','quota'].includes(result.failureKind)||
       [401,403,429].includes(result.httpStatus))break;
  }
  return result;
}

async function markJob(env, fileId, provider, token, state, error = null, availableAt = null) {
  await env.DB.prepare(`UPDATE scloud_mirror_jobs
    SET state = ?, last_error = ?, available_at = COALESCE(?, available_at),
        lease_until = NULL, lease_token = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE file_id = ? AND provider = ? AND state = 'running' AND lease_token = ?`
  ).bind(state, error, availableAt, fileId, provider, token).run();
}

// Existing Main Worker handles the API keys and the canonical sync format.
export async function executeScloudMirrorJob(fileId, provider, env, uploadPolicy, syncDownloadMetadata, options = {}) {
  if (!PROVIDERS.has(provider)) throw new Error("Unsupported job provider");
  // The upload caller used to try extraction immediately after submission.
  // The queued extraction owns the first 45-second deadline now.
  if (provider === 'extract' && options.fastStart) return {state:'not_due'};
  const optional = optionalProvider(provider);
  // Cron can retry only durable failures; it cannot start untouched optional jobs.
  const token = crypto.randomUUID();
  const now = nowMs();
  const visitorStates = "state IN ('queued','paused','review','safe_review')";
  // Historical completed extraction rows may have a missing saved mirror.
  // Only a visitor may recover such a row, and only while a link is missing.
  const visitorClaim = provider === 'extract' ? `(${visitorStates} OR (state='done' AND EXISTS (
    SELECT 1 FROM files f WHERE f.short_id=scloud_mirror_jobs.file_id
    AND f.status='active' AND (COALESCE(f.hubcloud_url,'') IN ('','Not Found')
      OR COALESCE(f.gdflix_url,'') IN ('','Not Found')))))` : visitorStates;
  const allowedStates = options.publicEntry
    ? visitorClaim
    : `${optional && !options.fastStart ? optionalRetryFilter : "state = 'queued'"} AND ${backgroundBudget}`;
  const claim = await env.DB.prepare(`UPDATE scloud_mirror_jobs
    SET state = 'running', attempts = attempts + 1,
        lease_token = ?, lease_until = ?, updated_at = CURRENT_TIMESTAMP
    WHERE file_id = ? AND provider = ? AND ${allowedStates} AND ${publicRetryCondition}
    RETURNING attempts, available_at, last_error`
  ).bind(token, now + 480000, fileId, provider, now).first();
  if (!claim) return { state: "not_due" };

  let outboundStarted = false;
  let sentAt = null;
  const dispatch = options.fastStart ? "upload" : options.publicEntry ? "self-heal" : "cron";
  let providerRetryAfter = 0;
  const onResponse = response => { providerRetryAfter = Math.max(providerRetryAfter,retryAfterDeadline(response)); };
  const requestOptions = () => ({signal:AbortSignal.timeout(options.fastStart || options.publicEntry ? 18000 : 45000),onResponse});
  const retryPlan = (attempts,kind,reason,minimum = retryDelay(attempts,kind)) => {
    if (provider === 'drivetot' && attempts === 2 && !['quota','rate_limit'].includes(kind)) {
      minimum = 120000;
    }
    const exhausted = attempts >= MAX_BACKGROUND_ATTEMPTS;
    const delay = exhausted
      ? (kind === 'quota' || kind === 'rate_limit' ? Math.max(minimum,visitCooldown(provider)) : visitCooldown(provider))
      : minimum;
    const next = Math.max(nowMs()+delay,providerRetryAfter);
    return {next,state:exhausted ? 'review' : 'queued',reason:reason+(providerRetryAfter>nowMs() ? RETRY_AFTER_MARKER : '')};
  };
  const beginOutbound = () => {
    sentAt = nowMs(); outboundStarted = true;
    console.log("[SCLOUD PROVIDER TIMING] send", {fileId,provider,dispatch,queue_ms:Math.max(0,sentAt-Number(claim.available_at||now)),preflight_ms:sentAt-now});
  };
  const responseReceived = () => console.log("[SCLOUD PROVIDER TIMING] response", {fileId,provider,dispatch,response_ms:nowMs()-sentAt});
  try {
    const record = await env.DB.prepare(`SELECT * FROM files
      WHERE (short_id = ? OR id = ?) LIMIT 1`).bind(fileId,fileId).first();
    if (!record || record.status === "deleted") {
      await markJob(env, fileId, provider, token, "cancelled");
      return { state: "cancelled" };
    }
    if (options.publicEntry && (record.status !== 'active' || Number(record.sharing_enabled ?? 1) === 0)) {
      await markJob(env,fileId,provider,token,Number(claim.attempts)>=MAX_BACKGROUND_ATTEMPTS?'review':'queued',claim.last_error,claim.available_at);
      return {state:'not_public'};
    }
    // Drivetot/extract are independent of optional provider visibility.
    if (provider === 'pdlink' || provider === 'toxcloud') {
      const policy = await uploadPolicy(record.user_id, env);
      if (!policy[provider]) {
        await markJob(env, fileId, provider, token, 'paused', claim.last_error, claim.available_at);
        return { state: 'paused' };
      }
    }
    let didWrite = false;
    if (provider === "pdlink") {
      if (!record.pdlink_share_id) {
        const driveId = parseJobDriveId(record.drive_url);
        if (!env.PDLINK_API_KEY) throw new Error("PDLINK_API_KEY missing");
        beginOutbound();
        const result = await queuePDLinkFile(driveId, env, requestOptions());
        responseReceived();
        if (!result?.share_id) throw new Error("PDLink returned no share_id");
        const write = await env.DB.prepare(`UPDATE files SET pdlink_share_id = ?
          WHERE (id = ? OR short_id = ?) AND COALESCE(pdlink_share_id,'') = ''
          AND COALESCE(status,'') <> 'deleted'`
        ).bind(result.share_id,fileId,fileId).run();
        didWrite = Number(write.meta?.changes||0)>0;
      }
    } else if (provider === "toxcloud") {
      if (!record.toxcloud_url) {
        const driveId = parseJobDriveId(record.drive_url);
        if (!env.TOXCLOUD_API_KEY) throw new Error("TOXCLOUD_API_KEY missing");
        beginOutbound();
        const result = await uploadToToxCloud(driveId, env, requestOptions());
        responseReceived();
        if (!isRealLink(result?.download_url)) {
          // No saved URL yet; retry later through the same queue.
          throw new Error("TOXCloud response did not contain a download URL");
        }
        const write = await env.DB.prepare(`UPDATE files SET toxcloud_url = ?
          WHERE (id = ? OR short_id = ?) AND COALESCE(toxcloud_url,'') = ''
          AND COALESCE(status,'') <> 'deleted'`
        ).bind(result.download_url,fileId,fileId).run();
        didWrite = Number(write.meta?.changes||0)>0;
      }
    } else if (provider === "drivetot") {
      let shareId = null;
      if (isRealLink(record.drivetot_url)) {
        shareId = new URL(record.drivetot_url).pathname.split("/").filter(Boolean)[0];
      } else {
        const driveId = parseJobDriveId(record.drive_url);
        if (!env.DRIVETOT_API_KEY && !env.DRIVETOT_API_KEYS &&
            !Object.keys(env).some(k => /^DRIVETOT_API_KEY_[1-9][0-9]*$/.test(k) && env[k])) {
          throw new Error("No DRIVETOT_API_KEY / numbered key secret configured");
        }
        beginOutbound();
        const quick=options.fastStart||options.ownerRepair;
        const recovered=!quick&&Number(claim.attempts)>1?await lookupDriveTotShare(driveId,onResponse):null;
        const result=quick
          ? await initialDriveTot(driveId,env,options.deadline??now+23000,Number(claim.attempts)>1||!!options.ownerRepair,onResponse)
          : recovered??await uploadToDrivetot(driveId,env,{singleAttempt:true,...requestOptions()});
        responseReceived();
        if (!result?.share_id || !/^[A-Za-z0-9_-]{4,200}$/.test(String(result.share_id))) {
          const kind = result?.failureKind === "quota" ? "quota" : result?.failureKind === "rate_limit" ? "rate_limit" : "uncertain";
          const http = Number.isInteger(result?.httpStatus) ? result.httpStatus : "unknown";
          const reason = `Drivetot HTTP ${http}: ${kind}`;
          const attempts = Number(claim.attempts || 1);
          // Same source only; respect quota and rate limits via cooldown.
          const retry = retryPlan(attempts,kind,reason);
          const next = retry.next;
          await markJob(env,fileId,provider,token,retry.state,retry.reason,next);
          console.info("[SCLOUD JOBS] Drivetot failure", {fileId,attempts,kind,http,next,state:retry.state});
          return {state:retry.state === "review" ? "review" : "retry_provider", next_run:next};
        }
        shareId = String(result.share_id);
        const write = await env.DB.prepare(`UPDATE files SET drivetot_url = ?
          WHERE (id = ? OR short_id = ?) AND COALESCE(drivetot_url,'') IN ('', 'Not Found')
          AND COALESCE(status,'') <> 'deleted'`
        ).bind(`https://drivetot.website/${shareId}`,fileId,fileId).run();
        didWrite = Number(write.meta?.changes||0)>0;
      }
      const saved = await env.DB.prepare(`SELECT drivetot_url,status,hubcloud_url,gdflix_url FROM files WHERE short_id=? LIMIT 1`).bind(fileId).first();
      if (!saved || saved.status === "deleted") {
        await markJob(env,fileId,provider,token,"cancelled");
        return {state:"cancelled"};
      }
      if (!isRealLink(saved.drivetot_url)) throw new Error("Drivetot accepted but link not saved");
      // Extraction is read-only and may be safely retried independently.
      if (!isRealLink(saved.hubcloud_url) || !isRealLink(saved.gdflix_url)) {
        await env.DB.prepare(`INSERT OR IGNORE INTO scloud_mirror_jobs
          (file_id, provider, state, available_at) VALUES (?, 'extract', 'queued', ?)`
        ).bind(fileId,nowMs()+FIRST_EXTRACT_DELAY).run();
      }
    } else if (provider === "extract") {
      if (isRealLink(record.hubcloud_url) && isRealLink(record.gdflix_url)) {
        await markJob(env,fileId,provider,token,"done");
        return {state:"done"};
      }
      let shareId = null;
      if (isRealLink(record.drivetot_url)) {
        const link = new URL(record.drivetot_url);
        if (link.hostname === "drivetot.website") {
          shareId = link.pathname.split("/").filter(Boolean)[0];
        }
      }
      if (!shareId) throw new Error("Missing Drivetot share ID for read-only extraction");
      const result = await extractLinksFromDrivetot(shareId, env, {waitMs:0,signal:AbortSignal.timeout(options.fastStart || options.publicEntry ? 7000 : 45000),onResponse});
      const hub = isRealLink(result?.hubcloud_url) ? result.hubcloud_url : null;
      const gd = isRealLink(result?.gdflix_url) ? result.gdflix_url : null;
      // Avoid a write (and metadata sync) if no new usable mirror was found.
      if ((hub && !isRealLink(record.hubcloud_url)) || (gd && !isRealLink(record.gdflix_url))) {
      const updated = await env.DB.prepare(`UPDATE files SET
        hubcloud_url = CASE WHEN ? IS NOT NULL AND
          (hubcloud_url IS NULL OR hubcloud_url = '' OR hubcloud_url = 'Not Found')
          THEN ? ELSE hubcloud_url END,
        gdflix_url = CASE WHEN ? IS NOT NULL AND
          (gdflix_url IS NULL OR gdflix_url = '' OR gdflix_url = 'Not Found')
          THEN ? ELSE gdflix_url END
        WHERE (id = ? OR short_id = ?) AND COALESCE(status,'') <> 'deleted'
          AND ((? IS NOT NULL AND COALESCE(hubcloud_url,'') IN ('','Not Found'))
            OR (? IS NOT NULL AND COALESCE(gdflix_url,'') IN ('','Not Found')))`
      ).bind(hub,hub,gd,gd,fileId,fileId,hub,gd).run();
      didWrite = Number(updated.meta?.changes||0)>0;
      }
      const check = didWrite ? await env.DB.prepare(`SELECT hubcloud_url, gdflix_url FROM files
        WHERE (id = ? OR short_id = ?) LIMIT 1`).bind(fileId,fileId).first() : record;
      if (!isRealLink(check?.hubcloud_url) || !isRealLink(check?.gdflix_url)) {
        // Avoid 2nd Drivetot upload; only repeat read-only page scraping.
        const attempts = Number(claim.attempts||1);
        const retry = retryPlan(attempts,"extract","Waiting for Drivetot mirrors");
        await markJob(env,fileId,provider,token,retry.state,retry.reason,retry.next);
        if (didWrite) {
          const fresh = await env.DB.prepare(`SELECT * FROM files WHERE short_id = ? LIMIT 1`).bind(fileId).first();
          if (fresh) { if (provider==="extract") await rememberTelegram(env,fresh); await syncDownloadMetadata(fresh,env); }
        }
        return { state:retry.state === "review" ? "review" : "retry_scrape", next_run:retry.next, changed:didWrite };
      }
    }

    // Return provider success even if separate metadata sync temporarily fails.
    // /d/:id also re-syncs on every entry.
    await markJob(env,fileId,provider,token,"done");
    if (didWrite) {
      const fresh = await env.DB.prepare(`SELECT * FROM files WHERE short_id = ? LIMIT 1`).bind(fileId).first();
      if (fresh) { if (provider==="extract") await rememberTelegram(env,fresh); await syncDownloadMetadata(fresh, env); }
    }
    return { state:"done", changed:didWrite };
  } catch (error) {
    // Avoid storing raw provider bodies, URLs, or credentials in the retry log.
    const text = String(error?.message || "failed");
    const kind = provider === "extract" ? "extract" : /quota/i.test(text) ? "quota" : "other";
    const reason = `${provider}: ${kind === "quota" ? "quota reported" : outboundStarted ? "provider response unavailable or submission failed" : provider === "extract" ? "extraction failed" : "pre-submission failure"}`;
    const attempts = Number(claim.attempts || 1);
    const retry = retryPlan(attempts,kind,reason);
    const next = retry.next;
    await markJob(env,fileId,provider,token,retry.state,retry.reason,next);
    console.warn("[SCLOUD JOBS] provider failure", {fileId,provider,attempts,kind,next,dispatch,state:retry.state});
    return { state:retry.state === "review" ? "review" : provider === "extract" ? "retry_scrape" : "retry_provider", next_run:next };
  }
}

// A real visitor can recover a due job, but must not accelerate its deadline.
export async function healScloudMirrorJobs(fileId, env, uploadPolicy, syncDownloadMetadata, knownRecord = null) {
  if (String(env.SCLOUD_JOBS_ENABLED || "false").toLowerCase() !== "true") return;
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(String(fileId))) return;
  const record = knownRecord || await env.DB.prepare(`SELECT * FROM files WHERE short_id=? LIMIT 1`).bind(fileId).first();
  if (!record || record.status !== 'active' || Number(record.sharing_enabled ?? 1) === 0 || record.user_id == null) return;
  const rows = (await env.DB.prepare(`SELECT provider,state,attempts,available_at FROM scloud_mirror_jobs WHERE file_id=?`).bind(fileId).all()).results || [];
  if (!rows.length) return;
  const jobs = new Map(rows.map(j=>[j.provider,j]));
  const now = nowMs();
  const hasDrivetot = isRealLink(record.drivetot_url);
  const needsExtract = hasDrivetot && (!isRealLink(record.hubcloud_url) || !isRealLink(record.gdflix_url));
  if (needsExtract && !jobs.has('extract') && jobs.get('drivetot')?.state !== 'running') {
    await env.DB.prepare(`INSERT OR IGNORE INTO scloud_mirror_jobs(file_id,provider,state,available_at) VALUES (?,'extract','queued',?)`).bind(fileId,now).run();
    jobs.set('extract',{state:'queued',available_at:now});
  }
  const wanted = [];
  if (!hasDrivetot) wanted.push('drivetot');
  if (needsExtract) wanted.push('extract');
  if (!record.pdlink_share_id) wanted.push('pdlink');
  if (!record.toxcloud_url) wanted.push('toxcloud');
  let chosen = wanted.filter(p=>{
    const job = jobs.get(p);
    return job && (visitStates.has(job.state) || (p==='extract' && job.state==='done')) && Number(job.available_at)<=now;
  });
  if (chosen.some(optionalProvider)) {
    // Avoid taking leases or writing rows on every visit while a mirror is OFF.
    const policy = await uploadPolicy(record.user_id,env);
    chosen = chosen.filter(p=>!optionalProvider(p) || policy[p]);
  }
  if (!chosen.length) return;
  // The atomic claim and policy recheck in the executor remain authoritative.
  const results = await Promise.allSettled(chosen.slice(0,3).map(provider=>
    executeScloudMirrorJob(fileId,provider,env,uploadPolicy,syncDownloadMetadata,{publicEntry:true})
  ));
  for (const result of results) if (result.status === 'rejected') console.error('[SCLOUD HEAL] Job failed:',result.reason?.message || 'unknown');
}

// Routine reconciliation is restricted to expired running leases. Slow legacy
// maintenance runs once per hour, not on every minute / public page hit.
export async function reconcileScloudJobs(env, uploadPolicy, {maintenance=false} = {}) {
  await ensureScloudJobTables(env);
  const now = nowMs();
  // A crashed last attempt is also exhausted; never revive it in Cron.
  // Keep existing error information for extraction. Optional lease recovery
  // still uses the recognized durable failure marker for non-exhausted jobs.
  await env.DB.prepare(`UPDATE scloud_mirror_jobs
    SET state=CASE WHEN attempts>=${MAX_BACKGROUND_ATTEMPTS} THEN 'review' ELSE 'queued' END,
    last_error=CASE WHEN provider='extract' THEN last_error ELSE 'Lease expired; automatic retry scheduled' END,
    lease_token=NULL,lease_until=NULL,
    available_at=CASE WHEN attempts>=${MAX_BACKGROUND_ATTEMPTS} THEN
      MAX(available_at, CASE WHEN provider='extract' THEN ? ELSE ? END)
      ELSE MAX(available_at, ?) END, updated_at=CURRENT_TIMESTAMP
    WHERE state='running' AND lease_until < ?`).bind(now+visitCooldown('extract'),now+visitCooldown('drivetot'),now+300000,now).run();
  if (!maintenance) return {maintenance:false,cleanup_enabled:false};
  // Missing extraction rows for historical files are created only on a visit.
  // Never requeue exhausted, done or review jobs in hourly maintenance.

  // No automatic deletion without explicit opt-in. Never delete merely
  // because files.copy returned: both HubCloud and GDFlix must be resolved.
  if (String(env.DRIVE_CLEANUP_ENABLED||'false').toLowerCase() !== 'true') {
    return { cleanup_enabled:false };
  }
  const rawHours = Number(env.DRIVE_RETENTION_HOURS||168);
  const hours = Number.isFinite(rawHours) && rawHours>=24 && rawHours<=8760 ? rawHours : 168;
  const eligible = await env.DB.prepare(`SELECT r.user_id,r.source_hash,
       r.copied_drive_id,r.account_number,r.folder_id,s.file_short_id,
       f.hubcloud_url,f.gdflix_url
    FROM scloud_drive_copy_registry r
    JOIN scloud_upload_sources s ON s.user_id=r.user_id AND s.source_hash=r.source_hash
    JOIN files f ON f.short_id=s.file_short_id AND f.user_id=r.user_id
    WHERE r.created_at < datetime('now', ?)
      AND COALESCE(f.status,'') <> 'deleted'
      AND NOT EXISTS (SELECT 1 FROM scloud_drive_cleanup_jobs c
        WHERE c.copied_drive_id=r.copied_drive_id)
      AND EXISTS (SELECT 1 FROM scloud_mirror_jobs j WHERE
        j.file_id=s.file_short_id AND j.provider='drivetot' AND j.state='done')
      AND EXISTS (SELECT 1 FROM scloud_mirror_jobs j WHERE
        j.file_id=s.file_short_id AND j.provider='extract' AND j.state='done')
      AND NOT EXISTS (SELECT 1 FROM scloud_mirror_jobs j WHERE
        j.file_id=s.file_short_id AND j.state NOT IN ('done','paused'))
    LIMIT 20`).bind(`-${hours} hours`).all();
  let queued=0;
  for (const rec of eligible.results||[]) {
    if (!isRealLink(rec.hubcloud_url) || !isRealLink(rec.gdflix_url)) continue;
    const result=await env.DB.prepare(`INSERT OR IGNORE INTO scloud_drive_cleanup_jobs
      (copied_drive_id,user_id,account_number,folder_id,state,available_at)
      VALUES (?,?,?,?,'queued',?)`
    ).bind(rec.copied_drive_id,rec.user_id,rec.account_number,rec.folder_id,now).run();
    queued+=Number(result.meta?.changes||0);
  }
  return { cleanup_enabled:true, cleanup_queued:queued };
}

export async function executeScloudCleanupJob(copiedDriveId,env) {
  if (String(env.DRIVE_CLEANUP_ENABLED||'false').toLowerCase() !== 'true') {
    return { state:'cleanup_disabled' };
  }
  const token = crypto.randomUUID();
  const now = nowMs();
  const job = await env.DB.prepare(`UPDATE scloud_drive_cleanup_jobs
    SET state='running', attempts=attempts+1, lease_token=?, lease_until=?
    WHERE copied_drive_id=? AND state='queued' AND available_at <= ?
    RETURNING copied_drive_id,user_id,account_number,folder_id`
  ).bind(token,now+480000,copiedDriveId,now).first();
  if (!job) return { state:'not_due' };
  try {
    // The original upload registry must still identify this copy,
    // unless it was explicitly queued by a user deleting its file record.
    const registry = await env.DB.prepare(`SELECT copied_drive_id,account_number,folder_id
      FROM scloud_drive_copy_registry WHERE copied_drive_id=? LIMIT 1`
    ).bind(copiedDriveId).first();
    if (registry && (Number(registry.account_number)!==Number(job.account_number) ||
                     registry.folder_id!==job.folder_id)) {
      throw new Error('Copy registry does not match cleanup job');
    }
    const result = await deleteTrackedDriveCopy(
      job.copied_drive_id,job.account_number,job.folder_id,env
    );
    if (!result?.deleted && !result?.alreadyMissing) {
      throw new Error('Google Drive did not confirm deletion');
    }
    await env.DB.prepare(`UPDATE scloud_drive_cleanup_jobs
      SET state='done', deleted_at=CURRENT_TIMESTAMP, lease_token=NULL,
          lease_until=NULL, last_error=NULL
      WHERE copied_drive_id=? AND lease_token=? AND state='running'`
    ).bind(copiedDriveId,token).run();
    return { state:'done' };
  } catch (error) {
    const reason=String(error?.message||'failed').slice(0,250);
    await env.DB.prepare(`UPDATE scloud_drive_cleanup_jobs
      SET state='review',last_error=?,lease_token=NULL,lease_until=NULL
      WHERE copied_drive_id=? AND lease_token=? AND state='running'`
    ).bind(reason,copiedDriveId,token).run();
    console.error('[SCLOUD JOBS] Cleanup needs review:',reason);
    return { state:'review' };
  }
}
