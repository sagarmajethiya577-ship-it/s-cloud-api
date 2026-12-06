// Render account name and quota from the existing authenticated upload limits path.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'})[ch]);

export function renderUploadHtml(template, user, limits) {
    if (!user || user.id == null || !limits) throw Error('Missing upload data');
    const {daily_limit: daily, uploads_today: used, folder_limit: folder, remaining} = limits;
    const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
    if (!nonnegative(used) || !nonnegative(folder) || folder > 1000 ||
        (daily === null ? remaining !== null : !nonnegative(daily) || remaining !== Math.max(0, daily-used))) {
        throw Error('Invalid upload limits');
    }
    const quota = daily === null ? `Daily uploads: ${used} • Unlimited` : remaining === 0
        ? `Daily upload limit reached (${used}/${daily}). Resets at 00:00 UTC.`
        : `Daily uploads: ${used}/${daily} • ${remaining} remaining`;
    const contents = {profileName: user.name || user.full_name || user.username || 'S-Cloud User',
        folderLimitLabel: `${folder} files`, v4Quota: quota, uploadInitialData: 'true'};
    const expectedTags = {profileName:'p',folderLimitLabel:'span',v4Quota:'div',uploadInitialData:'script'};
    const seen = new Set();
    const pattern = /(<(p|span|div|script)\b[^>]*\bid="(profileName|folderLimitLabel|v4Quota|uploadInitialData)"[^>]*>)([\s\S]*?)(<\/\2>)/g;
    const html = template.replace(pattern, (_, open, tag, id, original, close) => {
        if (seen.has(id) || expectedTags[id] !== tag) throw Error('Unexpected upload template');
        seen.add(id);
        if (id === 'uploadInitialData' && (!/\btype="application\/json"/.test(open) || original.trim() !== 'null')) throw Error('Invalid upload marker');
        if (id === 'v4Quota') {
            if (!/\bclass="hidden\s/.test(open) || original.trim()) throw Error('Invalid quota template');
            open = open.replace(/\bclass="hidden\s+/, 'class="');
        }
        return open + escapeHtml(contents[id]) + close;
    });
    if (seen.size !== Object.keys(contents).length) throw Error('Upload template mismatch');
    return html;
}
