// Server rendering for the Manage Files page. Keep row/card helpers in sync with public/files.html.
const FILES_PER_PAGE = 10;
const fields = ['processing','complete_at','id','short_id','file_name','name','mime_type','file_type','file_size','size','views','view_count','status','sharing_enabled','created_at','updated_at','earnings','earning','total_earnings'];
function projectFiles(rows) {
    if (!Array.isArray(rows)) throw new Error('Invalid file list');
    return rows.map(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid file row');
        return Object.fromEntries(fields.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
    });
}
function scriptJson(value) {
    return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4,'0'));
}
function initialMarkup(files, origin) {

        function escapeHtml(value) {
            return String(value ?? "")
                .replace(/&/g, "&amp;")
                .replace(/</g, "&lt;")
                .replace(/>/g, "&gt;")
                .replace(/"/g, "&quot;")
                .replace(/'/g, "&#039;");
        }
        function getFileName(file) {

            return String(
                file?.file_name ||
                file?.name ||
                "Unnamed File"
            );
        }


        function getViews(file) {

            const views =
                Number(
                    file?.views ??
                    file?.view_count ??
                    0
                );

            return Number.isFinite(views)
                ? views
                : 0;
        }


        function getTimestamp(file) {

            const raw =
                file?.created_at ||
                file?.updated_at ||
                0;

            const timestamp =
                Date.parse(raw);

            return Number.isFinite(timestamp)
                ? timestamp
                : 0;
        }


        function formatDate(file) {

            const raw =
                file?.created_at ||
                file?.updated_at;

            if (!raw) {
                return "Recently";
            }

            const date =
                new Date(raw);

            if (Number.isNaN(date.getTime())) {
                return "Recently";
            }

            return date.toLocaleDateString(
                "en-IN",
                {
                    timeZone: "Asia/Kolkata",
                    day: "2-digit",
                    month: "short",
                    year: "numeric"
                }
            );
        }


        function formatSize(file) {

            const value =
                file?.file_size ??
                file?.size;

            if (
                value === null ||
                value === undefined ||
                value === ""
            ) {
                return "";
            }

            if (
                typeof value === "number" &&
                Number.isFinite(value)
            ) {
                if (value < 1024) {
                    return `${value} B`;
                }

                if (value < 1024 * 1024) {
                    return `${(value / 1024).toFixed(1)} KB`;
                }

                if (value < 1024 * 1024 * 1024) {
                    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
                }

                return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            }

            return String(value);
        }


        function getMime(file) {

            return String(
                file?.mime_type ||
                file?.file_type ||
                ""
            ).toLowerCase();
        }


        function getStatus(file) {

            return String(
                file?.status ||
                "active"
            ).toLowerCase();
        }


        function isDeleted(file) {

            return (
                getStatus(file) === "deleted" ||
                getStatus(file) === "removed"
            );
        }


        function isSharingEnabled(file) {
            // Before the lazy DB migration, the field is absent and sharing stays ON.
            return Number(file?.sharing_enabled ?? 1) !== 0;
        }


        function getFileLink(file) {

            const shortId =
                file?.short_id ||
                file?.id ||
                "";

            if (!shortId) {
                return "";
            }

            return (
                origin +
                "/d/" +
                encodeURIComponent(shortId)
            );
        }


        function formatViews(number) {

            return Number(number || 0)
                .toLocaleString();
        }


        function createMobileCard(file,index) {
            const id=String(file.short_id || file.id || ""), safe=escapeHtml(id);
            const deleted=isDeleted(file), sharing=isSharingEnabled(file);
            const stage=['complete','pending','repair','processing','repairing','private'].includes(file.processing)?file.processing:'pending';
            const label={complete:'Complete',pending:'Processing',processing:'Processing',repairing:'Re-processing',repair:'Needs repair',private:'Private'}[stage];
            const lock=['complete','private','processing','repairing'].includes(stage);
            const title=escapeHtml(getFileName(file)).replace(/([._-])/g,"$1<wbr>");
            const size=formatSize(file);
            const button=(action,style,label,icon,disabled=false)=>
                `<button type="button" class="sc-${style}" data-sc-act="${action}" ${disabled||!id?'disabled data-locked':''}>${icon}${label}</button>`;
            return `<article class="sc-file" data-sc-id="${safe}" data-file-index="${index}">
                <div class="sc-title"><span class="sc-icon"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3H21V21H3ZM7 3V21M17 3V21M3 8H7M3 16H7M17 8H21M17 16H21M7 12H17"/></svg></span><h3>${title}</h3>
                <input hidden type="checkbox" class="v4-file-check" aria-label="Select file" data-select-id="${safe}" onchange="v4ToggleFile(this)"></div>
                <div class="sc-stage"><span class="sc-tag sc-tag-${stage==='pending'?'processing':stage}">${label}</span></div>
                <div class="sc-meta"><span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5H21V21H3ZM3 10H21M8 3V7M16 3V7"/></svg>${escapeHtml(formatDate(file))}</span>
                ${size?'<span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 15L6 5H18L21 15V20H3ZM3 14H21M7 17H8"/></svg>'+escapeHtml(size)+'</span>':''}
                <span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12Q12 -3 22 12Q12 27 2 12ZM15 12A3 3 0 1 1 9 12 3 3 0 0 1 15 12Z"/></svg>${formatViews(getViews(file))} views</span></div>
                ${deleted?'<span>Deleted</span>':`<div class="sc-actions">
                ${button('copy','blue','Copy link','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 9H21V21H9ZM5 15H3V3H15V5"/></svg>',!sharing||!getFileLink(file))}
                ${button('repair','teal','Repair','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 11a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 13A9 9 0 0 1 6 18l-3-3m0 6v-6h6"/></svg>',lock)}
                ${button('edit','gold','Rename','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 21l5-1L21 7l-4-4L4 16ZM14 6l4 4"/></svg>')}
                ${button('delete','red','Delete','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6H21M9 6V3H15V6M5 6L6 21H18L19 6M10 10V17M14 10V17"/></svg>')}</div>`}
            </article>`;
        }

        function getPageNumbers(
            current,
            total
        ) {

            if (total <= 7) {
                return Array.from(
                    {
                        length: total
                    },
                    (_, i) => i + 1
                );
            }

            const pages = [];

            pages.push(1);

            if (current > 4) {
                pages.push("...");
            }

            const start =
                Math.max(
                    2,
                    current - 1
                );

            const end =
                Math.min(
                    total - 1,
                    current + 1
                );

            for (
                let i = start;
                i <= end;
                i++
            ) {
                pages.push(i);
            }

            if (current < total - 3) {
                pages.push("...");
            }

            pages.push(total);

            return pages;
        }
    const sorted = [...files].sort((a,b) => getTimestamp(b)-getTimestamp(a));
    const page = sorted.slice(0, FILES_PER_PAGE);
    const totalPages = Math.max(1, Math.ceil(files.length / FILES_PER_PAGE));
    const buttons = files.length ? [
        '<button type="button" class="page-btn" disabled onclick="goToPage(0)">Prev</button>',
        ...getPageNumbers(1,totalPages).map(p => p === '...' ? '<span class="page-btn cursor-default">...</span>' : `<button type="button" class="page-btn ${p === 1 ? 'active' : ''}" onclick="goToPage(${p})">${p}</button>`),
        `<button type="button" class="page-btn" ${totalPages === 1 ? 'disabled' : ''} onclick="goToPage(2)">Next</button>`
    ].join('') : '';
    return {mobile:page.map(createMobileCard).join(''),buttons,
        info:`Showing ${files.length ? 1 : 0} to ${page.length} of ${files.length} entries`, escapeHtml};
}

export function renderFilesHtml(template, user, rows, origin) {
    const files = projectFiles(rows);
    const initialUser = {name: user.name || user.full_name || user.username || 'User', email: user.email || '', support_read_only: user.support_read_only === true};
    const {mobile,buttons,info,escapeHtml} = initialMarkup(files, origin);
    const contents = {profileName:escapeHtml(initialUser.name), mobileFiles:mobile,
        paginationInfo:escapeHtml(info), paginationButtons:buttons, filesInitialData:scriptJson({user:initialUser,files})};
    const visibility = {loadingState:false, emptyState:files.length === 0, filesContent:files.length > 0};
    const seen = new Set();
    // Change visibility and replace contents from the original trusted template in one pass.
    // No injected values are ever searched again as template markup.
    // Visibility uses opening tags only: consuming an entire section would skip nested rows.
    const pattern = new RegExp(`(<section\\b[^>]*\\bid="(loadingState|emptyState|filesContent)"[^>]*>)|(<(p|tbody|div|span|script)\\b[^>]*\\bid="(${Object.keys(contents).join('|')})"[^>]*>)[\\s\\S]*?(<\\/\\4>)`, 'g');
    const html = template.replace(pattern, (_, section, sectionId, open, tag, contentId, close) => {
        const id = sectionId || contentId;
        if (seen.has(id)) throw new Error('Duplicate files template field');
        seen.add(id);
        if (section) {
            let count = 0;
            const result = section.replace(/\bclass="([^"]*)"/, (_, value) => {
                count++;
                const classes = value.split(/\s+/).filter(v => v && v !== 'hidden');
                if (!visibility[id]) classes.push('hidden');
                return 'class="' + classes.join(' ') + '"';
            });
            if (count !== 1) throw new Error('Missing files section class');
            return result;
        }
        return open + contents[id] + close;
    });
    if (seen.size !== Object.keys(contents).length + Object.keys(visibility).length) throw new Error('Files template mismatch');
    return html;
}
