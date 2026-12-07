// Render the existing withdrawal view using authenticated account data.
function formatMoney(value) {

    const number = Number(value);

    if (!Number.isFinite(number)) {
        return "$0.000";
    }

    return "$" + number.toFixed(3);

}

function formatDate(value) {

    if (!value) {
        return "—";
    }

    const date = new Date(
        String(value).replace(" ", "T") + (
            String(value).includes("Z") ? "" : "Z"
        )
    );

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return date.toLocaleDateString(
        undefined,
        {
            day: "2-digit",
            month: "short",
            year: "numeric"
        }
    );

}

function methodLabel(method) {

    const labels = {
        upi: "UPI",
        bank: "Bank Transfer",
        paypal: "PayPal",
        crypto: "Crypto"
    };

    return Object.hasOwn(labels, String(method).toLowerCase()) ? labels[String(method).toLowerCase()] : String(method || "Unknown");

}

function statusBadge(status) {

    const value =
        String(status || "").toLowerCase();

    if (value === "completed") {

        return `
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-semibold tracking-wider">
                Completed
            </span>
        `;

    }

    if (value === "rejected") {

        return `
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-500/10 border border-red-500/20 text-red-400 text-[10px] font-semibold tracking-wider">
                Rejected
            </span>
        `;

    }

    return `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-orange-500/10 border border-orange-500/20 text-orange-400 text-[10px] font-semibold tracking-wider">
            Pending
        </span>
    `;

}

function methodIcon(method) {

    const value =
        String(method || "").toLowerCase();

    if (value === "upi") {

        return `
            <div class="w-7 h-7 rounded bg-purple-500/10 flex items-center justify-center text-purple-400">
                <svg class="w-4 h-4"
                     fill="none"
                     stroke="currentColor"
                     viewBox="0 0 24 24">
                    <path stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-width="2"
                          d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z">
                    </path>
                </svg>
            </div>
        `;

    }

    if (value === "paypal") {

        return `
            <div class="w-7 h-7 rounded bg-blue-500/10 flex items-center justify-center text-blue-400">
                <span class="text-[11px] font-bold">P</span>
            </div>
        `;

    }

    if (value === "crypto") {

        return `
            <div class="w-7 h-7 rounded bg-orange-500/10 flex items-center justify-center text-orange-400">
                <span class="text-[11px] font-bold">₮</span>
            </div>
        `;

    }

    return `
        <div class="w-7 h-7 rounded bg-blue-500/10 flex items-center justify-center text-blue-400">
            <svg class="w-4 h-4"
                 fill="none"
                 stroke="currentColor"
                 viewBox="0 0 24 24">
                <path stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z">
                </path>
            </svg>
        </div>
    `;

}

function escapeHtml(value) {

    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

}

function historyRows(history) {
    if (!history.length) return `
            <tr>
                <td colspan="4"
                    class="px-6 py-14 text-center">

                    <div class="flex flex-col items-center justify-center">

                        <div class="w-12 h-12 rounded-full bg-gray-500/10 border border-gray-500/10 flex items-center justify-center mb-3">

                            <svg class="w-6 h-6 text-gray-500"
                                 fill="none"
                                 stroke="currentColor"
                                 viewBox="0 0 24 24">
                                <path stroke-linecap="round"
                                      stroke-linejoin="round"
                                      stroke-width="2"
                                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z">
                                </path>
                            </svg>

                        </div>

                        <p class="text-sm text-gray-400">
                            No withdrawal requests yet.
                        </p>

                        <p class="text-xs text-gray-600 mt-1">
                            Your payout history will appear here.
                        </p>

                    </div>

                </td>
            </tr>
        `;
    return history.map(function(item) {

            return `
                <tr class="hover:bg-[rgba(34,211,238,.03)] transition duration-200">

                    <td class="px-6 py-4 text-gray-300" data-withdraw-date="${escapeHtml(item.created_at || '')}">
                        ${escapeHtml(formatDate(item.created_at))}
                    </td>

                    <td class="px-6 py-4">

                        <div class="flex items-center gap-2">

                            ${methodIcon(item.method)}

                            <span class="text-gray-200">
                                ${escapeHtml(methodLabel(item.method))}
                            </span>

                        </div>

                    </td>

                    <td class="px-6 py-4 font-bold text-white">
                        ${escapeHtml(formatMoney(item.amount))}
                    </td>

                    <td class="px-6 py-4 text-center">
                        ${statusBadge(item.status)}
                    </td>

                </tr>
            `;

        }).join("");
}

const labels = {upi: 'UPI (India Only)', bank: 'Bank Transfer', paypal: 'PayPal', crypto: 'Crypto (USDT TRC20)'};
const scriptJson = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

export function renderWithdrawHtml(template, user, withdrawal, payout) {
    if (!user || user.id == null || withdrawal?.status !== 'success' || payout?.status !== 'success' ||
        !Array.isArray(withdrawal.history) || !Array.isArray(payout.methods)) throw Error('Missing withdrawal data');
    const {balance, pendingAmount, totalPaid} = withdrawal;
    if (![balance,pendingAmount,totalPaid].every(Number.isFinite) || !Number.isFinite(payout.exchange_rate) || payout.exchange_rate <= 0) throw Error('Invalid payout data');
    const methods = payout.methods.filter(item => Object.hasOwn(labels, item.method) && Number(item.enabled) === 1)
        .map(item => ({method:item.method, enabled:1, minimum_amount:Number(item.minimum_amount)}));
    if (methods.some(item => !Number.isFinite(item.minimum_amount) || item.minimum_amount < 0) || new Set(methods.map(m=>m.method)).size !== methods.length) throw Error('Invalid payment methods');
    const selected = methods.find(item => item.method === 'upi') || methods[0];
    const minimum = selected?.minimum_amount ?? 0;
    const name = user.name || user.full_name || user.username || 'S-Cloud User';
    const contents = {
        profileName: escapeHtml(name), profileMenuName: escapeHtml(name), profileMenuEmail: escapeHtml(user.email || ''),
        availableBalance: formatMoney(balance), pendingAmount: formatMoney(pendingAmount), totalPaid: formatMoney(totalPaid),
        minimumPayout: selected ? formatMoney(minimum) : '—',
        payoutExchangeRate: escapeHtml(payout.exchange_rate.toLocaleString('en-IN',{maximumFractionDigits:3})),
        payoutMethod: methods.map(item => `<option value="${item.method}"${item === selected ? ' selected' : ''}>${labels[item.method]}</option>`).join(''),
        amountHint: selected ? `Minimum amount: ${formatMoney(minimum)} • Available: ${formatMoney(balance)}` : 'No payment methods are currently available.',
        historyBody: historyRows(withdrawal.history),
        withdrawInitialData: scriptJson({balance, payout:{status:'success',exchange_rate:payout.exchange_rate,methods}})
    };
    const fields = {upiId:'upi',bankName:'bank',bankAcc:'bank',bankIfsc:'bank',paypalEmail:'paypal',cryptoAddress:'crypto'};
    const tags = {profileName:'p',profileMenuName:'p',profileMenuEmail:'p',availableBalance:'p',pendingAmount:'p',totalPaid:'p',minimumPayout:'span',payoutExchangeRate:'span',payoutMethod:'select',amountHint:'p',historyBody:'tbody',withdrawInitialData:'script'};
    const seen = new Set();
    const mark = id => {if (seen.has(id)) throw Error('Duplicate withdrawal field'); seen.add(id);};
    // One pass over the trusted asset, never over inserted account data.
    const pattern = new RegExp(`(<(p|span|select|tbody|script)\\b[^>]*\\bid="(${Object.keys(contents).join('|')})"[^>]*>)([\\s\\S]*?)(<\\/\\2>)|(<(?:input|div|button)\\b[^>]*\\bid="(withdrawAmount|withdrawButton|field-upi|field-bank|field-paypal|field-crypto|${Object.keys(fields).join('|')})"[^>]*>)`, 'g');
    const result = template.replace(pattern, (match,open,tag,id,old,close,element,elementId) => {
        if (id) {
            mark(id);
            if (tags[id] !== tag || (id === 'withdrawInitialData' && (!/\btype="application\/json"/.test(open) || old.trim() !== 'null'))) throw Error('Unexpected withdrawal template');
            if (id === 'payoutMethod') {
                open = open.replace(/\sdisabled(?=\s|>)/g, '');
                if (!selected) open = open.slice(0,-1)+' disabled>';
            }
            return open + contents[id] + close;
        }
        mark(elementId);
        if (elementId === 'withdrawAmount') {
            if (!/\bmin="[^"]*"/.test(element) || !/\bplaceholder="[^"]*"/.test(element)) throw Error('Unexpected amount template');
            const placeholder = selected ? `Minimum Amount: $${minimum.toLocaleString('en-US',{maximumFractionDigits:3})}` : 'No payment methods available';
            return element.replace(/\bmin="[^"]*"/, `min="${minimum}"`).replace(/\bplaceholder="[^"]*"/, `placeholder="${escapeHtml(placeholder)}"`);
        }
        if (elementId === 'withdrawButton') {
            element = element.replace(/\sdisabled(?=\s|>)/g, '');
            return selected ? element : element.slice(0,-1)+' disabled>';
        }
        if (elementId.startsWith('field-')) {
            const active = elementId === 'field-'+selected?.method;
            if (!/\bclass="[^"]*"/.test(element)) throw Error('Unexpected payment field template');
            return element.replace(/\bclass="([^"]*)"/, (_,cls) => `class="${cls.split(/\s+/).filter(c=>c && c!=='hidden').concat(active?[]:['hidden']).join(' ')}"`);
        }
        element = element.replace(/\srequired(?=\s|>)/g,'');
        return fields[elementId] === selected?.method ? element.slice(0,-1)+' required>' : element;
    });
    if (seen.size !== Object.keys(contents).length + Object.keys(fields).length + 6) throw Error('Withdrawal template mismatch');
    return result;
}
