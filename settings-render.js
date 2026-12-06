// Render only the account fields already returned by session verification.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'})[ch]);

export function renderSettingsHtml(template, user) {
    if (!user || user.id == null) throw Error('Missing account');
    const name = user.name || user.full_name || user.username || 'S-Cloud User';
    const email = user.email || '';
    const sharedBy = typeof user.shared_by === 'string' ? user.shared_by.trim() : '';
    const sharedByUrl = typeof user.shared_by_url === 'string' ? user.shared_by_url : '';
    const enabled = Number(user.shared_by_enabled) === 1 && !!sharedBy;
    const contents = {
        profileName: escapeHtml(name), profileMenuName: escapeHtml(name),
        profileMenuEmail: escapeHtml(email), settingsInitialData: 'true'
    };
    const inputs = {usernameInput: name, emailInput: email, sharedByInput: sharedBy, sharedByUrlInput: sharedByUrl};
    const seen = new Set();
    const mark = id => {
        if (seen.has(id)) throw Error('Duplicate Settings field');
        seen.add(id);
    };
    // One pass on the trusted template: inserted user values cannot become template markers.
    const pattern = /(<(p|script)\b[^>]*\bid="(profileName|profileMenuName|profileMenuEmail|settingsInitialData)"[^>]*>)[\s\S]*?(<\/\2>)|(<input\b[^>]*\bid="(usernameInput|emailInput|sharedByInput|sharedByUrlInput|sharedByEnabled)"[^>]*>)/g;
    const html = template.replace(pattern, (match, open, tag, contentId, close, input, inputId) => {
        if (contentId) {
            mark(contentId);
            if (contentId === 'settingsInitialData' && (tag !== 'script' || !/\btype="application\/json"/.test(open) || match.slice(open.length, -close.length).trim() !== 'null')) throw Error('Invalid Settings marker');
            return open + contents[contentId] + close;
        }
        mark(inputId);
        if (inputId === 'sharedByEnabled') {
            if (!/\btype="checkbox"/.test(input) || /\schecked(?:\s|=|>)/i.test(input)) throw Error('Unexpected toggle template');
            return enabled ? input.slice(0, -1) + ' checked>' : input;
        }
        if (/\svalue\s*=/i.test(input)) throw Error('Unexpected Settings value');
        return input.slice(0, -1) + ' value="' + escapeHtml(inputs[inputId]) + '">';
    });
    if (seen.size !== Object.keys(contents).length + Object.keys(inputs).length + 1) throw Error('Settings template mismatch');
    return html;
}
