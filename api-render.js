// Only render the visible account name. The full API key stays in the authenticated JSON endpoint.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'})[ch]);

export function renderApiHtml(template, user) {
    if (!user || user.id == null) throw Error('Missing account');
    const name = user.name || user.email || 'Publisher';
    const seen = new Set();
    const html = template.replace(/(<(p|script)\b[^>]*\bid="(profileName|apiInitialData)"[^>]*>)([\s\S]*?)(<\/\2>)/g, (match, open, tag, id, content, close) => {
        if (seen.has(id)) throw Error('Duplicate API page marker');
        seen.add(id);
        if (id === 'profileName') {
            if (tag !== 'p') throw Error('Invalid profile marker');
            return open + escapeHtml(name) + close;
        }
        if (tag !== 'script' || !/\btype="application\/json"/.test(open) || content.trim() !== 'null') throw Error('Invalid API page marker');
        return open + 'true' + close;
    });
    if (seen.size !== 2) throw Error('API page template mismatch');
    return html;
}
