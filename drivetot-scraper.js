// drivetot-scraper.js

const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms));


// --------------------------------------------------
// SMART BASE64 DECODER
// --------------------------------------------------

function robustBase64Decode(str) {
    let b64 = String(str)
        .replace(/-/g, "+")
        .replace(/_/g, "/");

    while (b64.length % 4) {
        b64 += "=";
    }

    return atob(b64);
}


// --------------------------------------------------
// UPLOAD FILE TO DRIVETOT
// --------------------------------------------------

// DriveTot key pool: original key, any DRIVETOT_API_KEY_1, _2, _3 ...
// secrets (no fixed number of keys), plus optional JSON/CSV DRIVETOT_API_KEYS.
// All credentials remain private Worker environment secrets.
function drivetotApiKeys(env) {
    const raw = String(env.DRIVETOT_API_KEYS || "").trim();
    let candidates = [];
    if (raw) {
        if (raw.startsWith("[")) {
            try { candidates = JSON.parse(raw); }
            catch { throw new Error("DRIVETOT_API_KEYS must be a valid JSON array."); }
            if (!Array.isArray(candidates) || candidates.some(k => typeof k !== "string")) {
                throw new Error("DRIVETOT_API_KEYS must be an array of strings.");
            }
        } else {
            candidates = raw.split(/[,\n\r]+/);
        }
    }
    // Adding a new key only needs: wrangler secret put DRIVETOT_API_KEY_42
    // Old keys are unaffected; the numeric suffix can be any positive integer.
    const numbered = Object.keys(env)
        .filter(name => /^DRIVETOT_API_KEY_[1-9][0-9]*$/.test(name))
        .sort((a, b) => Number(a.slice(17)) - Number(b.slice(17)));
    if (env.DRIVETOT_API_KEY) candidates.unshift(env.DRIVETOT_API_KEY);
    for (const name of numbered) candidates.push(env[name]);
    const unique = [];
    const seen = new Set();
    for (const item of candidates) {
        const key = String(item).trim();
        if (key && !seen.has(key)) { seen.add(key); unique.push(key); }
    }
    if (!unique.length) throw new Error("DRIVETOT_API_KEYS or DRIVETOT_API_KEY Cloudflare Secret missing.");
    return unique;
}

// Stable distribution across the configured keys. A retry for the same file
// starts from the same key; fallbacks move to the next key in the list.
function startingKeyIndex(fileId, count) {
    let hash = 2166136261;
    for (let i = 0; i < fileId.length; i++) {
        hash = Math.imul(hash ^ fileId.charCodeAt(i), 16777619) >>> 0;
    }
    return hash % count;
}

// Only a DEFINITE provider rejection can trigger a different key.
// Unknown responses/timeouts may mean that DriveTot accepted the upload;
// retrying with another key can accidentally create a second upload.
function durableDrivetotResult(response, data, parsed) {
    const status = response.status;
    const objects = [data, data?.data, data?.result].filter(x => x && typeof x === "object");
    const hasAcceptance = objects.some(x => x.share_id || x.id || x.download_url || x.url ||
        x.success === true || x.accepted === true || x.exists === true ||
        /^(success|ok|accepted|pending|processing|queued|created|completed)$/i.test(String(x.status || "")));
    if (response.ok && /^[A-Za-z0-9_-]{4,200}$/.test(String(data?.share_id || ""))) {
        return {share_id: String(data.share_id)};
    }
    const errors = [typeof data === "string" ? data : null,
        ...objects.flatMap(x => [x.error, x.error?.code, x.error?.reason,
            x.error?.message, x.code, x.reason, x.message])]
        .filter(x => typeof x === "string");
    const explicitlyRejected = parsed && objects.some(x => x.success === false ||
        /^(error|failed|failure|rejected)$/i.test(String(x.status || "")) ||
        (typeof x.error === "string" && x.error.trim().length > 0) ||
        (x.error && typeof x.error === "object"));
    const errorText = errors.join(" ");
    const rate = /RATE_LIMIT_EXCEEDED|rate[ _-]*limit|too many requests|throttl/i.test(errorText);
    const quota = /quota/i.test(errorText);
    const auth = /(?:invalid|expired|revoked|disabled|missing|unauthoriz\w*|bad)[ _-]*(?:api[ _-]*)?(?:key|token)|(?:api[ _-]*)?key[ _-]*(?:invalid|expired|disabled|revoked)|authentication failed/i.test(errorText);
    let failureKind = "uncertain";
    const definiteRejection = explicitlyRejected || status === 401 || status === 429 ||
        (status === 403 && !parsed && (rate || quota || auth));
    if (!hasAcceptance && definiteRejection) {
        if ((status === 401 || status === 403 || status === 429 || status === 200) && (rate || status === 429)) {
            failureKind = "rate_limit";
        } else if ((status === 200 || status === 403 || status === 429) && quota) {
            failureKind = "quota";
        } else if ((status === 401 || status === 403 || status === 200) && (auth || status === 401)) {
            failureKind = "auth";
        }
    }
    return {failureKind, httpStatus: status};
}

// A timed-out add may already have created a share. Only reuse an exact file match.
async function recoverDriveShare(fileId, options) {
    try {
        const response = await fetch('https://drivetot.website/v1/api/file/info/fileid/' + encodeURIComponent(fileId), {
            redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(4000)
        });
        options.onResponse?.(response);
        if (response.status === 429 || response.headers.has('retry-after')) {
            return {failureKind:'rate_limit', httpStatus:response.status};
        }
        if (!response.ok) return null;
        const data = await response.json();
        const row = data?.data ?? data?.result ?? data;
        const id = String(row?.share_id ?? '');
        if (row?.file_id === fileId && /^[1-9][0-9]{3,39}$/.test(id) &&
            (typeof row.share_id === 'string' || Number.isSafeInteger(row.share_id))) {
            return {share_id:id};
        }
    } catch {}
    return null;
}

export async function uploadToDrivetot(fileId, env, options = {}) {
    if (!fileId) throw new Error("Drivetot upload ke liye Google Drive File ID missing hai.");
    const keys = drivetotApiKeys(env);
    const job = options.jobAttempt;
    const rejected = /: (auth|quota|rate_limit)\b/.test(options.previousError || '');
    if (job > 1 && !rejected) {
        const found = await recoverDriveShare(fileId, options);
        if (found) return found;
    }
    const start = (startingKeyIndex(String(fileId), keys.length) + (job && rejected ? job-1 : 0)) % keys.length;
    // With multiple keys, do a single bounded pass to avoid hammering the API.
    // With the original single key, preserve the old 4-attempt quota retry.
    const cycles = options.singleAttempt || keys.length > 1 ? 1 : 4;
    let lastResult = {failureKind: "uncertain", httpStatus: null};

    for (let cycle = 0; cycle < cycles; cycle++) {
        for (let offset = 0; offset < (job ? 1 : keys.length); offset++) {
            const keyIndex = (start + offset) % keys.length;
            const apiKey = keys[keyIndex];
            try {
                const targetUrl =
                    `https://drivetot.website/v4/api/file/add/${encodeURIComponent(fileId)}?key=${encodeURIComponent(apiKey)}`;
                const response = await fetch(targetUrl, {
                    ...(job ? {cache:'no-store', redirect:'manual'} : {}),
                    method: "GET",
                    ...(options.signal ? {signal: options.signal} : {}),
                    headers: {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
                });
                options.onResponse?.(response);
                const responseText = await response.text();
                let data, parsed = true;
                try { data = JSON.parse(responseText); }
                catch { parsed = false; data = {error: responseText}; }
                const result = durableDrivetotResult(response, data, parsed);
                if (job && result.share_id && (data?.file_id != null && data.file_id !== fileId ||
                    !/^[1-9][0-9]{3,39}$/.test(result.share_id) ||
                    typeof data.share_id === 'number' && !Number.isSafeInteger(data.share_id))) {
                    return {failureKind:'uncertain', httpStatus:response.status};
                }
                if (result.share_id) {
                    console.info(`[DRIVETOT] Upload accepted with key slot ${keyIndex + 1}/${keys.length}`);
                    return options.singleAttempt ? result : data;
                }
                lastResult = result;

                if (["quota", "rate_limit", "auth"].includes(result.failureKind)) {
                    // A rejected submission is safe to re-send with an alternate key.
                    if (!job && offset + 1 < keys.length) {
                        console.warn(`[DRIVETOT] Key slot ${keyIndex + 1}/${keys.length} rejected (${result.failureKind}); trying next slot.`);
                        continue;
                    }
                    break;
                }
                // HTTP 5xx, malformed response, processing/pending, or missing
                // share_id without explicit rejection: do not submit again.
                console.warn(`[DRIVETOT] Uncertain response from key slot ${keyIndex + 1}; no automatic re-upload.`);
                return result;
            } catch {
                // A timeout/network error cannot prove the upload was rejected.
                return {failureKind: "uncertain", httpStatus: null};
            }
        }
        if (cycle + 1 < cycles && ["quota", "rate_limit"].includes(lastResult.failureKind)) {
            await sleep(lastResult.failureKind === "quota" ? 7000 : 5000);
        } else {
            break;
        }
    }
    return lastResult;
}


// --------------------------------------------------
// EXTRACT HUBCLOUD / GDFLIX LINKS FROM DRIVETOT
// --------------------------------------------------

export async function extractLinksFromDrivetot(
    shareId,
    env,
    options = {}
) {
    if (!shareId) {
        return {
            error: "Drivetot Share ID missing!"
        };
    }

    const page1Url =
        `https://drivetot.website/${shareId}`;

    let gdflix_url = null;
    let hubcloud_url = null;

    const waitMs = Math.max(0, Math.min(15000, options.waitMs ?? 15000));
    if (waitMs) await sleep(waitMs);

    const headers = {
        "User-Agent":
            "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
        "Accept":
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    };

    // ------------------------------------------------
    // STEP 1 - FETCH PAGE 1
    // ------------------------------------------------

    const res1 = await fetch(
        page1Url,
        {
            method: "GET",
            ...(options.signal ? {signal:options.signal} : {}),
            headers
        }
    );

    options.onResponse?.(res1);
    if (!res1.ok) {
        return {
            error:
                `Drivetot Page 1 HTTP ${res1.status}`
        };
    }

    const html1 = await res1.text();

    // Find /s/ redirect/action
    const sPageRegex =
        /<form[^>]+action=["']([^"']*\/s\/[^"']*)["']/i;

    const sMatch =
        html1.match(sPageRegex);

    // Find token
    const tokenRegex =
        /name=["']token["'][^>]+value=["']([^"']+)["']/i;

    const tokenMatch =
        html1.match(tokenRegex);

    if (!sMatch) {
        return {
            error:
                "Page 1 pe /s/ redirect link nahi mili!"
        };
    }

    const target = new URL(sMatch[1], page1Url);
    if (target.origin !== "https://drivetot.website" || !target.pathname.startsWith("/s/")) return {error:"Invalid Drivetot extraction target"};
    let page2Url = target.toString();

    // ------------------------------------------------
    // TOKEN ADD
    // ------------------------------------------------

    if (tokenMatch) {
        const token = tokenMatch[1];

        const separator =
            page2Url.includes("?")
                ? "&"
                : "?";

        page2Url +=
            `${separator}token=${encodeURIComponent(token)}`;
    }

    // ------------------------------------------------
    // STEP 2 - FETCH /s/ PAGE
    // ------------------------------------------------

    const res2 = await fetch(
        page2Url,
        {
            method: "GET",
            ...(options.signal ? {signal:options.signal} : {}),
            headers
        }
    );

    options.onResponse?.(res2);
    if (!res2.ok) {
        return {
            error:
                `Drivetot Page 2 HTTP ${res2.status}`
        };
    }

    const html2 = await res2.text();

    // ------------------------------------------------
    // FIND BASE64 SCANJS LINKS
    // ------------------------------------------------

    const b64Regex =
        /https:\/\/drivetot\.website\/scanjs\/([^"'>\s]+)/gi;

    let b64Match;
    let decodedCount = 0;

    while (
        (b64Match =
            b64Regex.exec(html2)) !== null
    ) {
        try {
            const encodedString =
                b64Match[1];

            const decodedUrl =
                robustBase64Decode(
                    encodedString
                );

            decodedCount++;

            const lowerUrl =
                decodedUrl.toLowerCase();

            // ----------------------------------------
            // GDFLIX
            // ----------------------------------------

            if (
                lowerUrl.includes("gdflix")
            ) {
                gdflix_url =
                    decodedUrl;
            }

            // ----------------------------------------
            // HUBCLOUD
            // ----------------------------------------

            if (
                lowerUrl.includes("hubcloud")
            ) {
                hubcloud_url =
                    decodedUrl;
            }

        } catch (e) {
            console.log(
                "Decode error on a link, skipping..."
            );
        }
    }

    console.log(
        `Drivetot decoded links: ${decodedCount}`
    );

    return {
        success: true,
        gdflix_url,
        hubcloud_url:
            hubcloud_url || "Not Found"
    };
}
