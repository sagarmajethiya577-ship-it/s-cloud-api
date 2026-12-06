const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'})[ch]);

export function renderAdminHtml(template, user, data) {
    if (!user || user.id == null || !data) throw Error('Missing admin overview');
    const fields = ['total_users', 'total_files', 'total_paid', 'pending_amount', 'exchange_rate'];
    if (fields.some(key => !Number.isFinite(data[key]))) throw Error('Invalid overview');
    const content = {
        adminName: escapeHtml(user.name || 'Admin'),
        statUsers: data.total_users.toLocaleString('en-US'),
        statFiles: data.total_files.toLocaleString('en-US'),
        statPaid: '$' + data.total_paid.toFixed(3),
        statPending: '$' + data.pending_amount.toFixed(3),
        overviewRate: '₹' + data.exchange_rate.toFixed(3),
        withdrawStatus: '<span class="status-dot status-online mr-2"></span>Active',
        adminInitialData: 'true'
    };
    const seen = new Set();
    const pattern = new RegExp(`(<(div|span|script)\\b[^>]*\\bid="(${Object.keys(content).join('|')})"[^>]*>)([\\s\\S]*?)(<\\/\\2>)`, 'g');
    const html = template.replace(pattern, (match, open, tag, id, old, close) => {
        if (seen.has(id)) throw Error('Duplicate admin template field');
        seen.add(id);
        const expected = id === 'adminInitialData' ? 'script' : ['overviewRate','withdrawStatus'].includes(id) ? 'span' : 'div';
        if (tag !== expected || (tag === 'script' && (!/\btype="application\/json"/.test(open) || old.trim() !== 'null'))) throw Error('Invalid admin template field');
        return open + content[id] + close;
    });
    if (seen.size !== Object.keys(content).length) throw Error('Admin template mismatch');
    return html;
}
