// Only the Main Worker has the bridge secret. No Telegram session in this project.
const origin = 'https://scloud-telegram.sagarmajethiya8899.workers.dev';
const valid = /^[a-f0-9]{32}$/;
const allowed = (env,uid) => {
  const owners = String(env.SCLOUD_TELEGRAM_AUTO || '').trim();
  return uid!=null && (owners==='all' || (owners!=='' && owners.split(',').map(x=>x.trim()).includes(String(uid))));
};
function slug(url) {
  return /^https:\/\/(?:[a-z0-9-]+\.)?gdflix\.(?:io|dev)\/file\/([a-z0-9_-]{3,130})\/?(?:[?#][^\s]*)?$/i.exec(String(url||'').trim())?.[1];
}
const key = env => String(env.SCLOUD_BRIDGE_SECRET||'').trim();
export async function telegramDestination(env,sid) {
  if(env.SCLOUD_TELEGRAM_DISABLED==='1') return null;
  try {
    const row=await env.DB.prepare(`SELECT t.delivery FROM scloud_delivery61 t JOIN files f ON f.short_id=t.sid
      WHERE t.sid=? AND t.file_key=CAST(f.id AS TEXT) AND t.original=f.gdflix_url
      AND f.status='active' AND COALESCE(f.sharing_enabled,1)<>0 AND t.state='ready' LIMIT 1`).bind(sid).first();
    return valid.test(row?.delivery||'') ? origin+'/d/'+row.delivery : null;
  } catch {return null}
}
// Register only a newly written GDFlix source. No network requests from a visitor.
export async function rememberTelegram(env,row){
  if(!row || !row.short_id || !allowed(env,row.user_id) || env.SCLOUD_TELEGRAM_DISABLED==='1')return;
  const source=slug(row.gdflix_url);
  if(!source)return;
  try {
    await env.DB.prepare(`INSERT INTO scloud_delivery61(sid,file_key,original,source,state,due)
      SELECT short_id,CAST(id AS TEXT),gdflix_url,?,'queued',? FROM files
      WHERE short_id=? AND id=? AND user_id=? AND gdflix_url=? AND status='active' AND COALESCE(sharing_enabled,1)<>0
      ON CONFLICT(sid) DO UPDATE SET file_key=excluded.file_key,original=excluded.original,source=excluded.source,
      state='queued',delivery=NULL,due=excluded.due,tries=0,lease='',note=''
      WHERE file_key<>excluded.file_key OR original<>excluded.original`)
      .bind(source,Date.now(),row.short_id,row.id,row.user_id,row.gdflix_url).run();
  }catch{console.warn('[TG61] Registration failed; check schema')}
}
async function processOne(env,row){
  const now=Date.now(),lease=crypto.randomUUID();
  const job=await env.DB.prepare(`UPDATE scloud_delivery61 SET lease=?,due=? WHERE sid=? AND due<=?
    AND state='queued' AND source=? RETURNING *`).bind(lease,now+90000,row.sid,now,row.source).first();
  if(!job)return;
  const finish=async(state,note='',delay=0)=>env.DB.prepare(`UPDATE scloud_delivery61 SET state=?,note=?,tries=tries+1,lease='',due=?
    WHERE sid=? AND lease=?`).bind(state,note,Date.now()+delay,job.sid,lease).run();
  const file=await env.DB.prepare(`SELECT user_id FROM files WHERE short_id=? AND CAST(id AS TEXT)=?
    AND gdflix_url=? AND status='active' AND COALESCE(sharing_enabled,1)<>0 LIMIT 1`).bind(job.sid,job.file_key,job.original).first();
  if(!file || !allowed(env,file.user_id) || slug(job.original)!==job.source) return finish('review','Source or permission changed');
  try{
    const res=await fetch(origin+'/v5/link',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(9000),
      headers:{'Authorization':'Bearer '+key(env),'Content-Type':'application/json'},
      body:JSON.stringify({action:'enqueue',url:'https://new12.gdflix.io/file/'+job.source,callback_id:job.sid})});
    if(res.ok){
      const d=await res.json();
      if(d.status==='pending'||d.status==='ready')return finish('pending','Enqueued · awaiting Telegram callback',0);
      return finish('review','Telegram queue rejected request');
    }
    const delay=res.status===429?Math.max(60000,(Number(res.headers.get('retry-after'))||60)*1000):60000;
    return finish(job.tries>=7?'review':'queued','Enqueue HTTP '+res.status,delay);
  }catch{
    return finish(job.tries>=7?'review':'queued','Enqueue network error',60000);
  }
}
async function backfillTelegram(env){
  const db=env.DB;
  await db.prepare(`CREATE TABLE IF NOT EXISTS scloud_tg_backfill61(slot INTEGER PRIMARY KEY CHECK(slot=1),last_id INTEGER NOT NULL DEFAULT 0)`).run();
  await db.prepare(`INSERT OR IGNORE INTO scloud_tg_backfill61(slot,last_id) VALUES(1,0)`).run();
  const state=await db.prepare(`SELECT last_id FROM scloud_tg_backfill61 WHERE slot=1`).first();
  const rows=await db.prepare(`SELECT id,short_id,user_id,gdflix_url FROM files WHERE id>? ORDER BY id LIMIT 100`).bind(Number(state?.last_id||0)).all();
  if(!rows.results?.length)return;
  let last=Number(state?.last_id||0);
  for(const row of rows.results){
    last=Math.max(last,Number(row.id)||0);
    if(!row.short_id||!allowed(env,row.user_id)||!row.gdflix_url)continue;
    const source=slug(row.gdflix_url);if(!source)continue;
    await db.prepare(`INSERT OR IGNORE INTO scloud_delivery61(sid,file_key,original,source,state,due)
      SELECT short_id,CAST(id AS TEXT),gdflix_url,?,'queued',? FROM files
      WHERE id=? AND short_id=? AND user_id=? AND gdflix_url=? AND status='active' AND COALESCE(sharing_enabled,1)<>0`)
      .bind(source,Date.now(),row.id,row.short_id,row.user_id,row.gdflix_url).run();
  }
  await db.prepare(`UPDATE scloud_tg_backfill61 SET last_id=? WHERE slot=1`).bind(last).run();
}
export async function telegramTick(env){
  if(!env.SCLOUD_TELEGRAM_AUTO||env.SCLOUD_TELEGRAM_DISABLED==='1')return;
  if(!/^[a-f0-9]{64}$/.test(key(env)))return console.warn('[TG61] Invalid bridge secret');
  try{
    await backfillTelegram(env);
    const q=await env.DB.prepare(`SELECT sid,source FROM scloud_delivery61 WHERE state='queued'
      AND due<=? ORDER BY due LIMIT 4`).bind(Date.now()).all();
    await Promise.all((q.results||[]).map(row=>processOne(env,row)));
  }catch{console.warn('[TG61] Check delivery table and permissions')}
}
