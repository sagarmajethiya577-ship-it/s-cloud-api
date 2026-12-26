// Opaque browser download tickets. Never put provider URLs or their IDs in public data.
const DOWNLOAD_TYPES = new Set(['instant','hubcloud','gdflix','telegram','gofile','toxcloud','pixeldrain']);
const utf8 = new TextEncoder();
const context = utf8.encode('scloud/download-click/v1');
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const random = size => crypto.getRandomValues(new Uint8Array(size));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const validNonce = value => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function unbase64(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{40,2048}$/.test(value)) throw Error('Invalid ticket');
    const decoded = Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), ch => ch.charCodeAt(0));
    if (b64url(decoded) !== value) throw Error('Invalid ticket');
    return decoded;
}
async function ticketKey(secret) {
    if (typeof secret !== 'string' || !secret) throw Error('Missing signing secret');
    const key = await crypto.subtle.importKey('raw',utf8.encode(secret),'HKDF',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:context,info:utf8.encode('aes-gcm')},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function browserNonce(secret) {
    return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(secret)))).slice(0,48);
}
async function newDownloadBrowser() {
    const secret = hex(random(32));
    return {secret, nonce:await browserNonce(secret)};
}
function downloadBrowserCookie(nonce, secret) {
    return `__Host-scloud_click_${nonce}=${secret}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax`;
}
async function makeDownloadTicket(secret, fileId, provider, nonce, sessionExpires, now = Math.floor(Date.now()/1000)) {
    if (!validId(fileId) || !DOWNLOAD_TYPES.has(provider) || !validNonce(nonce) || !Number.isSafeInteger(sessionExpires) || sessionExpires <= now) throw Error('Invalid session');
    const iv = random(12);
    // Random padding varies the length as well as the ciphertext. The original ID is encrypted, not interleaved in plaintext.
    const body = utf8.encode(JSON.stringify({f:fileId,p:provider,n:nonce,e:Math.min(now+60,sessionExpires),r:hex(random(12+random(1)[0]%32))}));
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context},await ticketKey(secret),body));
    return b64url(new Uint8Array([...iv,...encrypted]));
}
async function readDownloadTicket(secret, token, fileId, provider, now = Math.floor(Date.now()/1000)) {
    try {
        const bytes = unbase64(token);
        const clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:context},await ticketKey(secret),bytes.slice(12));
        const value = JSON.parse(new TextDecoder().decode(clear));
        if (!validId(value.f) || value.f !== fileId || !DOWNLOAD_TYPES.has(value.p) || value.p !== provider || !validNonce(value.n) || !Number.isSafeInteger(value.e) || value.e <= now || value.e > now+60) return null;
        return value;
    } catch { return null; }
}
async function hasDownloadBrowser(request, nonce) {
    if (!validNonce(nonce)) return false;
    const name = `__Host-scloud_click_${nonce}=`;
    const values = (request.headers.get('Cookie') || '').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name));
    if (values.length !== 1) return false;
    const value = values[0].slice(name.length);
    return /^[a-f0-9]{64}$/.test(value) && await browserNonce(value) === nonce;
}
// Fetch Metadata is an extra browser check, not proof that a client is human.
function isDownloadNavigation(request) {
    const mode = request.headers.get('Sec-Fetch-Mode');
    const dest = request.headers.get('Sec-Fetch-Dest');
    const purpose = `${request.headers.get('Purpose') || ''} ${request.headers.get('Sec-Purpose') || ''}`;
    return (!mode || mode === 'navigate') && (!dest || dest === 'document') && !/prefetch|prerender/i.test(purpose);
}
function downloadSecurityError(message, status=403) {
    return new Response(message,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
}
function privateDownloadRedirect(target) {
    const url = new URL(target);
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw Error('Invalid download destination');
    return new Response(null,{status:302,headers:{Location:url.href,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
async function downloadRateAllowed(request, env, lane) {
    // Optional native Cloudflare binding; do not break downloads during a binding outage.
    if (!env.DOWNLOAD_RATE_LIMITER) return true;
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip) return true;
    try { return (await env.DOWNLOAD_RATE_LIMITER.limit({key:`${lane}:${ip}`})).success === true; }
    catch { console.warn('[DOWNLOAD] Rate limiter unavailable'); return true; }
}
export { DOWNLOAD_TYPES, newDownloadBrowser, downloadBrowserCookie, makeDownloadTicket, readDownloadTicket, hasDownloadBrowser, isDownloadNavigation, downloadSecurityError, privateDownloadRedirect, downloadRateAllowed };
