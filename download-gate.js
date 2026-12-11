// Public download verification. No provider URL is issued by this module.
const HOST = 'scloudd.dpdns.org';
const ORIGIN = 'https://' + HOST;
const ACTION = 'download';
const VISIT_TTL = 20 * 60;
const CHALLENGE_TTL = 300;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const PROVIDERS = new Set(['instant','hubcloud','gdflix','gofile','toxcloud','pixeldrain']);
const enc = new TextEncoder();
const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'};
const nowSeconds = () => Math.floor(Date.now()/1000);
const hex = bytes => Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const safe = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const configured = env => typeof env.DOWNLOAD_GATE_SECRET === 'string' && env.DOWNLOAD_GATE_SECRET.length >= 32 && typeof env.TURNSTILE_SECRET_KEY === 'string' && env.TURNSTILE_SECRET_KEY.length > 0 && typeof env.TURNSTILE_SITE_KEY === 'string' && /^[A-Za-z0-9_-]{5,128}$/.test(env.TURNSTILE_SITE_KEY);
async function key(env) { return crypto.subtle.importKey('raw',enc.encode(env.DOWNLOAD_GATE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']); }
async function sign(env, msg) { return hex(await crypto.subtle.sign('HMAC',await key(env),enc.encode(msg))); }
async function verify(env,msg,sig) {
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  return crypto.subtle.verify('HMAC',await key(env),Uint8Array.from(sig.match(/../g),s=>parseInt(s,16)),enc.encode(msg));
}
const cookieName = id => '__Secure-sc_download_'+id;
const ua = request => (request.headers.get('User-Agent') || '').slice(0,512);
function cookie(request,name) {
  const matches = (request.headers.get('Cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  return matches.length===1 ? matches[0].slice(name.length+1) : '';
}
export async function downloadVisitCookie(request, env, id) {
  if (!configured(env) || !ID.test(id) || new URL(request.url).origin!==ORIGIN) return null;
  const expiry=nowSeconds()+VISIT_TTL, nonce=randomHex(16);
  const payload=`${expiry}.${nonce}`;
  const sig=await sign(env,JSON.stringify(['visit',id,payload,ua(request)]));
  return `${cookieName(id)}=${payload}.${sig}; Path=/go/; Max-Age=${VISIT_TTL}; Secure; HttpOnly; SameSite=Lax`;
}
async function visit(request,env,id) {
  const value=cookie(request,cookieName(id));
  const m=/^(\d{10,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(value);
  if(!m || Number(m[1])<=nowSeconds() || Number(m[1])>nowSeconds()+VISIT_TTL) return null;
  return await verify(env,JSON.stringify(['visit',id,`${m[1]}.${m[2]}`,ua(request)]),m[3]) ? value : null;
}
function text(message,status) { return new Response(message,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}}); }
function reopen(id) { return new Response(null,{status:303,headers:{...headers,Location:`${ORIGIN}/d/${encodeURIComponent(id)}`}}); }
async function challenge(request,env,id,provider,proof) {
  const ts=nowSeconds(), nonce=randomHex(16);
  const prefix=`${ts}_${nonce}`;
  const signed=await sign(env,JSON.stringify(['challenge',id,provider,proof,prefix]));
  const cdata=`${prefix}_${signed}`;
  const cspNonce=randomHex(16);
  const path=`/go/${provider}/${id}`;
  const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verify download | S-Cloud</title><style>body{background:#06080f;color:#f8fafc;font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:95vh;margin:0}main{max-width:360px;padding:24px;border:1px solid #27334a;border-radius:18px;background:#0d121f;text-align:center}h1{font-size:21px}p{font-size:14px;color:#cbd5e1}button{background:#10b981;color:#07131a;font-weight:700;padding:12px 20px;border:0;border-radius:10px;margin:12px}button:disabled{opacity:.5}a{color:#67e8f9}</style><script nonce="${cspNonce}">function verified(){const f=document.getElementById('verify-form');document.getElementById('continue').disabled=false; if(!f.dataset.sent){f.dataset.sent='1';f.requestSubmit();}}function resetVerification(){document.getElementById('continue').disabled=true;}</script><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head><body><main><h1>Verify your download</h1><p>Complete the security check to continue.</p><form id="verify-form" action="${path}" method="post"><input type="hidden" name="challenge" value="${cdata}"><div class="cf-turnstile" data-sitekey="${safe(env.TURNSTILE_SITE_KEY)}" data-action="${ACTION}" data-cdata="${cdata}" data-callback="verified" data-expired-callback="resetVerification" data-error-callback="resetVerification" data-theme="dark" data-size="flexible"></div><button id="continue" type="submit" disabled>Continue download</button></form><p><a href="${ORIGIN}/d/${id}">Back to download page</a></p><noscript>JavaScript is required for verification.</noscript></main></body></html>`;
  return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${cspNonce}' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; style-src 'unsafe-inline'; form-action 'self' https:; base-uri 'none'; frame-ancestors 'none'`}});
}
// Returns a Response for every rejected or challenge request, or null only after successful verification.
export async function authorizeDownloadClick(request,env,ctx,id,provider) {
  try {
    const url=new URL(request.url);
    if (!ID.test(id)||!PROVIDERS.has(provider)||url.pathname!==`/go/${provider}/${id}`) return text('Invalid download request.',400);
    if (url.origin!==ORIGIN) return text('Please reopen the original S-Cloud download link.',403);
    if (!configured(env)) return text('Download verification temporarily unavailable.',503);
    if (request.method!=='GET'&&request.method!=='POST') return text('Method not allowed.',405);
    const proof=await visit(request,env,id);
    if(!proof) return request.method==='GET'?reopen(id):text('Download session expired. Reopen the original link.',403);
    if(request.method==='GET') return challenge(request,env,id,provider,proof);
    if(request.headers.get('Origin')!==ORIGIN) return text('Invalid request origin.',403);
    if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('Content-Type')||'')) return text('Invalid verification request.',400);
    // Bound the body before parsing, even without Content-Length.
    const reader=request.body?.getReader();
    if(!reader) return text('Missing verification.',400);
    const decoder=new TextDecoder(); let raw='',size=0;
    try { while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return text('Verification request too large.',413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode(); } finally{reader.releaseLock();}
    const form=new URLSearchParams(raw);
    if(form.getAll('challenge').length!==1||form.getAll('cf-turnstile-response').length!==1) return text('Invalid verification request.',403);
    const cdata=form.get('challenge')||'', token=form.get('cf-turnstile-response')||'';
    const m=/^(\d{10,12})_([0-9a-f]{32})_([0-9a-f]{64})$/.exec(cdata);
    const now=nowSeconds();
    if(!m||!token||token.length>2048||Number(m[1])>now||Number(m[1])+CHALLENGE_TTL<=now||!await verify(env,JSON.stringify(['challenge',id,provider,proof,`${m[1]}_${m[2]}`]),m[3])) return text('Verification expired or invalid. Reopen the download link.',403);
    const body=new URLSearchParams({secret:env.TURNSTILE_SECRET_KEY,response:token});
    const ip=request.headers.get('CF-Connecting-IP');if(ip)body.set('remoteip',ip);
    const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body,signal:AbortSignal.timeout(10000),redirect:'error'});
    if(!response.ok) return text('Download verification temporarily unavailable.',503);
    const result=await response.json();
    if(result.success!==true||result.hostname!==HOST||result.action!==ACTION||result.cdata!==cdata) return text('Security check failed. Reopen the download link and try again.',403);
    // Siteverify replay detection is eventually consistent. Atomic uniqueness in D1
    // makes our own challenge strictly single-use across concurrent requests.
    const claimed=await env.DB.prepare('INSERT OR IGNORE INTO download_gate_claims (nonce, expires_at) VALUES (?, ?)').bind(m[2],Number(m[1])+CHALLENGE_TTL+60).run();
    if(Number(claimed?.meta?.changes)!==1) return text('This verification has already been used. Reopen the download link.',403);
    if(m[2].startsWith('0'))ctx.waitUntil(env.DB.prepare('DELETE FROM download_gate_claims WHERE nonce IN (SELECT nonce FROM download_gate_claims WHERE expires_at <= ? ORDER BY expires_at LIMIT 100)').bind(now).run().catch(()=>{}));
    return null;
  }catch(error){console.error('[DOWNLOAD GATE]',error?.name||'Error');return text('Download verification temporarily unavailable.',503);}
}
export function verifiedDownloadRedirect(target) {
  const url=new URL(target);
  if(url.protocol!=='https:'||url.username||url.password) throw new Error('Unsafe download redirect');
  return new Response(null,{status:303,headers:{...headers,Location:url.href}});
}
