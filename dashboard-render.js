// Server rendering for the existing authenticated dashboard template.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
})[ch]);
const money = value => {
    const n = Number(value ?? 0);
    return '$' + (Number.isFinite(n) ? n : 0).toFixed(3);
};
const number = value => {
    const n = Number(value || 0);
    return Number.isFinite(n) ? n.toLocaleString('en-US') : '0';
};
const indiaDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
});
function dateLabel(value, now) {
    if (!value) return '-';
    const raw = String(value);
    const date = new Date(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
        ? raw.replace(' ', 'T') + 'Z' : raw);
    if (Number.isNaN(date.getTime())) return raw;
    const diff = (Date.parse(indiaDay.format(now)) - Date.parse(indiaDay.format(date))) / 86400000;
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return date.toLocaleDateString('en-US', {
        timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric'
    });
}

function recentRows(files, now) {
    if (!files.length) return '<tr><td colspan="5" class="px-6 py-8 text-center text-gray-500 text-sm">No files found.</td></tr>';
    return files.map(file => `<tr class="hover:bg-[rgba(34,211,238,.025)] transition">
        <td class="px-3 sm:px-6 py-3">
            <div class="flex items-center gap-2 min-w-0 max-w-[260px] sm:max-w-[320px]">
                <input type="text" readonly aria-label="Download link" value="${escapeHtml(file.short_id || file.shortId || file.id || '')}"
                    class="bg-[#0a0e17] border border-gray-700/50 rounded-lg px-2 py-2 text-cyan-400 text-[10px] sm:text-xs font-mono outline-none min-w-0 flex-1 w-full" onclick="this.select()">
            </div>
        </td>
        <td class="px-6 py-4 text-gray-300 truncate max-w-[200px]">${escapeHtml(file.file_name || file.name || 'Unnamed File')}</td>
        <td class="px-6 py-4 text-center font-bold">${number(file.views)}</td>
        <td class="px-6 py-4 text-center text-emerald-400 font-bold">${money(file.earnings ?? file.earning ?? file.total_earnings)}</td>
        <td class="px-6 py-4 text-right text-gray-500 text-xs">${escapeHtml(dateLabel(file.created_at || file.createdAt, now))}</td>
    </tr>`).join('');
}

function scriptJson(value) {
    // A JSON script element is still parsed as HTML; prevent closing-tag injection.
    return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch =>
        '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function renderDashboardHtml(template, user, data, now = new Date()) {
    if (data?.status !== 'success' || !data.revenue || !data.daily || !data.monthly ||
        !Array.isArray(data.chart) || !Array.isArray(data.recentFiles) || !Array.isArray(data.monthOptions)) {
        throw new Error('Invalid dashboard snapshot');
    }
    const r = data.revenue, d = data.daily, m = data.monthly;
    const fields = {
        profileName: user.name || user.email || 'Publisher',
        totalRevenue: money(r.total), paidRevenue: money(r.paid), availableRevenue: money(r.available),
        approvedRevenue: money(r.approved), pendingRevenue: money(r.pending),
        dailyUploaded: number(d.uploadedFiles), dailyViews: number(d.views), dailyEarnings: money(d.earnings),
        monthlyUploaded: number(m.uploadedFiles), monthlyViews: number(m.views), monthlyEarnings: money(m.earnings)
    };
    const monthOptions = data.monthOptions.map(item => {
        const value = typeof item === 'string' ? item : item.value || item.month;
        const label = typeof item === 'string' ? item : item.label || item.month || value;
        if (!value) return '';
        return `<option value="${escapeHtml(value)}" class="bg-gray-900 text-white"${value === m.month ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
    const contents = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, escapeHtml(value)]));
    contents.monthlyMonth = monthOptions;
    contents.recentFilesBody = recentRows(data.recentFiles, now);
    // Only the existing chart and profile/support controls need client hydration.
    contents.dashboardInitialData = scriptJson({
        user: {name: user.name || '', email: user.email || '', support_read_only: user.support_read_only === true},
        chart: data.chart.map(row => ({date: row.date, views: Number(row.views || 0)}))
    });
    const seen = new Set();
    // All matching is performed against the trusted asset, in a single pass. User data
    // is never interpreted as a second template, even if it contains a matching ID.
    const ids = Object.keys(contents).join('|');
    const pattern = new RegExp(`(<(p|select|tbody|script)\\b[^>]*\\bid="(${ids})"[^>]*>)[\\s\\S]*?(<\\/\\2>)`, 'g');
    let dateSeen = 0;
    const withDate = template.replace(/<input\b[^>]*\bid="dailyDate"[^>]*>/g, tag => {
        dateSeen++;
        if (/\bvalue\s*=/.test(tag)) throw new Error('Unexpected date template');
        return tag.replace(/>$/, () => ` value="${escapeHtml(d.date)}">`);
    });
    if (dateSeen !== 1) throw new Error('Dashboard date field missing');
    const html = withDate.replace(pattern, (_, open, tag, id, close) => {
        if (seen.has(id)) throw new Error('Duplicate dashboard field');
        seen.add(id);
        return open + contents[id] + close;
    });
    if (seen.size !== Object.keys(contents).length) throw new Error('Dashboard template mismatch');
    return html;
}

export function dashboardHtmlResponse(template, html) {
    const headers = new Headers(template.headers);
    for (const name of ['content-length', 'content-encoding', 'etag', 'last-modified', 'accept-ranges', 'content-range', 'cf-cache-status', 'age', 'expires', 'cdn-cache-control', 'cloudflare-cdn-cache-control', 'surrogate-control']) headers.delete(name);
    headers.set('Cache-Control', 'private, no-store, max-age=0');
    headers.set('Vary', 'Cookie');
    headers.set('Content-Type', 'text/html; charset=UTF-8');
    return new Response(html, {status: template.status, headers});
}
