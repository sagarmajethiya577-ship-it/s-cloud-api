// S-Cloud Jobs Cron Worker — scheduling only.
// Provider OAuth/API credentials stay on the existing Main Worker.
// Cloudflare bindings: DB (same D1 as dashboard), MAIN (service: dashboard),
// JOB_WORKER_SECRET (same 32+ character secret on both workers).
const MAX_BACKGROUND_ATTEMPTS = 6;
const INTERNAL = "https://scloud-job-service.invalid/__scloud_jobs";
// Keep this predicate identical to the atomic claim and partial index in Main.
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

async function postMain(env, pathname, payload = {}) {
    const result = await env.MAIN.fetch(new Request(INTERNAL + pathname, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-SCloud-Job-Secret": env.JOB_WORKER_SECRET
        },
        body: JSON.stringify(payload)
    }));
    if (!result.ok) throw new Error(`Main Worker job route ${pathname}: HTTP ${result.status}`);
    return result.json();
}

async function tick(env, scheduledTime) {
    if (!env.MAIN || !env.DB ||
        typeof env.JOB_WORKER_SECRET !== "string" || env.JOB_WORKER_SECRET.length < 32) {
        throw new Error("Jobs Worker is missing MAIN, DB or JOB_WORKER_SECRET bindings");
    }
    const maintenance = new Date(scheduledTime || Date.now()).getUTCMinutes() === 0;
    await postMain(env, "/reconcile", {maintenance});

    // Drivetot/extraction keep their own lanes. Only failed optional jobs
    // enter a small separate retry lane; no paused or untouched jobs.
    // A row must still be atomically claimed in Main before an external request.
    const batchSize=Math.max(3,Math.min(36,Number.parseInt(env.SCLOUD_JOB_BATCH_SIZE||'18',10)||18));
    const concurrency=Math.max(1,Math.min(4,Number.parseInt(env.SCLOUD_JOB_CONCURRENCY||'3',10)||3));
    const now=Date.now();
    const due=await env.DB.prepare(`SELECT file_id,provider FROM scloud_mirror_jobs WHERE state='queued' AND attempts<${MAX_BACKGROUND_ATTEMPTS} AND available_at<=? AND provider='drivetot' ORDER BY available_at ASC LIMIT ?`).bind(now,batchSize).all();
    const extraction=await env.DB.prepare(`SELECT file_id,provider FROM scloud_mirror_jobs WHERE state='queued' AND attempts<${MAX_BACKGROUND_ATTEMPTS} AND available_at<=? AND provider='extract' ORDER BY available_at ASC LIMIT 12`).bind(now).all();
    const optionalRetries=await env.DB.prepare(`SELECT file_id,provider FROM scloud_mirror_jobs INDEXED BY idx_scloud_optional_retry_due WHERE ${optionalRetryFilter} AND attempts<${MAX_BACKGROUND_ATTEMPTS} AND available_at<=? ORDER BY available_at ASC LIMIT 3`).bind(now).all();
    const providerResults=[];
    async function runRows(rows, width) {
        for(let i=0;i<rows.length;i+=width) {
            if(Date.now()-now>50000) break;
            const result=await Promise.allSettled(rows.slice(i,i+width).map(row=>postMain(env,'/run',{file_id:row.file_id,provider:row.provider})));
            providerResults.push(...result);
            for(const item of result) if(item.status==='rejected') console.error('[SCLOUD CRON] Provider job:',item.reason?.message);
        }
    }
    await Promise.all([runRows(due.results||[],concurrency), runRows(extraction.results||[],1), runRows(optionalRetries.results||[],1)]);

    // Direct-source mode must NEVER delete an original user's Drive file.
    // Legacy cleanup records stay queued, but this scheduler never dispatches
    // Drive deletion, including for old files copied before the switch.
    const outcomes = {};
    for (const result of providerResults) {
        const state = result.status === 'fulfilled' ? (result.value?.state || 'unknown') : 'error';
        outcomes[state] = (outcomes[state] || 0) + 1;
    }
    console.log("[SCLOUD CRON] cycle", {
        scheduledTime,
        selected: {drivetot: (due.results || []).length, extract: (extraction.results || []).length,
            optional: (optionalRetries.results || []).length},
        providers: providerResults.length, outcomes, cleanup: 0
    });
}

export default {
    async scheduled(event, env, ctx) {
        ctx.waitUntil(tick(env,event.scheduledTime));
    },
    async fetch() {
        // No public invocation of the jobs engine.
        return new Response("Not Found", {status:404});
    }
};
