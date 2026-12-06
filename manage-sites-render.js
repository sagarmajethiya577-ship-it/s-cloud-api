// Render the existing Manage Sites cards without exposing stored API keys.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'})[ch]);
const scriptJson = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch => '\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));
const icons = {
  instant:'<path d="m13 2-3 8h8L9 22l2-9H5z"/>',
  toxcloud:'<path d="M20 17a4 4 0 0 0-.7-7.9A7.5 7.5 0 0 0 5 10a4 4 0 0 0 .5 8H18"/>',
  gofile:'<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v4h16v-4"/>',
  pixeldrain:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 16l3-3 3 3 4-5"/>',
  hubcloud:'<path d="M6 18a4 4 0 0 1-1-7.9 7.3 7.3 0 0 1 14 .5A4 4 0 0 1 18 18H6z"/>',
  gdflix:'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2"/>'
};
const disabled = value => value ? ' disabled' : '';
const checked = value => value ? ' checked' : '';
function card(p){
  const name=escapeHtml(p.name);
  return `<article class="ms-provider" data-provider="${escapeHtml(p.id)}">
  <div class="flex items-center gap-3 min-w-0"><div class="ms-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${icons[p.id]}</svg></div><div class="min-w-0 flex-1"><h3 class="font-semibold text-base text-white">${name}</h3><p class="ms-muted">${p.accepts_key?'Connect your own mirror account':'S-Cloud built-in download option'}</p></div><span class="ms-badge${p.locked&&p.accepts_key?' locked':''}">${!p.accepts_key?'System':p.locked?'Locked':'Available'}</span></div>
  <div class="mt-5 flex items-center justify-between gap-4 rounded-xl px-4 py-3 border border-white/10 bg-[#0a0e17]/70"><div class="min-w-0"><p class="text-sm font-medium text-gray-200">Show on download page</p>${p.download_locked?'<p class="text-xs text-amber-400 mt-1">🔒 Download locked by admin</p>':''}</div><label class="ms-switch"><input type="checkbox" aria-label="Show ${name} on download page"${checked(p.visible&&!p.download_locked)}${disabled(p.download_locked)}><span class="track"></span></label></div>
  ${p.accepts_key?`<div class="mt-5"><div class="flex items-center justify-between gap-3 mb-3"><p class="text-sm font-semibold text-gray-200">API configuration</p><span class="text-xs ${p.has_key?'text-emerald-400':'text-gray-500'}">${p.has_key?'● Connected':'Not connected'}</span></div><div class="ms-key-controls flex items-stretch gap-2"><input class="ms-input flex-1" type="password" autocomplete="off" maxlength="4096" spellcheck="false" placeholder="${p.has_key?'Enter new key to replace saved key':'Enter your API key'}" aria-label="${name} API key"${disabled(p.locked)}><button class="ms-btn ms-btn-primary" type="button"${disabled(p.locked)}>Save Key</button><button class="ms-btn ms-btn-neutral" type="button"${disabled(!p.has_key)}>Remove</button></div><p class="ms-muted mt-2">${p.locked?'API configuration is locked by admin.':'Key is encrypted in S-Cloud.'}</p></div>`:''}
  <p class="ms-feedback" role="status" aria-live="polite"></p></article>`;
}
export function renderManageSitesHtml(template,user,providers){
  if(!Array.isArray(providers)||providers.length!==Object.keys(icons).length) throw Error('Unexpected provider list');
  const seenProviders=new Set();
  const safe=providers.map(p=>{
    if(!Object.hasOwn(icons,p.id)||seenProviders.has(p.id))throw Error('Unexpected provider');
    seenProviders.add(p.id);
    return {id:p.id,name:String(p.name),accepts_key:!!p.accepts_key,locked:!!p.locked,has_key:!!p.has_key,download_locked:!!p.download_locked,visible:!!p.visible};
  });
  const name=escapeHtml(user.name||user.full_name||user.username||'S-Cloud User');
  const fields={profileName:name,profileMenuName:name,profileMenuEmail:escapeHtml(user.email||''),siteStatus:safe.length+' mirror servers available',providerGrid:safe.map(card).join(''),manageSitesInitialData:scriptJson({providers:safe})};
  const seen=new Set();
  const pattern=/(<(p|section|script)\b[^>]*\bid="(profileName|profileMenuName|profileMenuEmail|siteStatus|providerGrid|manageSitesInitialData)"[^>]*>)[\s\S]*?(<\/\2>)/g;
  const html=template.replace(pattern,(_,open,tag,id,close)=>{
    if(seen.has(id))throw Error('Duplicate Manage Sites field');
    seen.add(id);return open+fields[id]+close;
  });
  if(seen.size!==Object.keys(fields).length)throw Error('Manage Sites template mismatch');
  return html;
}
