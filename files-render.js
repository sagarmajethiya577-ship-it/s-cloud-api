// Server rendering for the Manage Files page. Keep row/card helpers in sync with public/files.html.
const FILES_PER_PAGE = 10;
const fields = ['id','short_id','file_name','name','mime_type','file_type','file_size','size','views','view_count','status','sharing_enabled','created_at','updated_at','earnings','earning','total_earnings'];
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
    const v4Selected = new Set();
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


        function formatEarnings(file) {

            /*
             * /api/files returns the real credited earnings
             * for each file.
             */

            const amount =
                file?.earnings ??
                file?.earning ??
                file?.total_earnings;

            if (
                amount === null ||
                amount === undefined ||
                amount === ""
            ) {
                return "—";
            }

            const numeric =
                Number(amount);

            if (!Number.isFinite(numeric)) {
                return "—";
            }

            // Always show earnings with at least three decimal places.
            // This keeps zero as $0.000 and small credited amounts visible.
            if (numeric === 0) {
                return "$0.000";
            }

            if (Math.abs(numeric) < 0.01) {
                const precise = numeric
                    .toFixed(8)
                    .replace(/0+$/, "")
                    .replace(/\\.$/, "");

                return "$" + precise;
            }

            return "$" + numeric.toFixed(3);
        }


        /* ============================================================
           FILE ICON
           ============================================================ */

        function getFileIcon(file) {

            const mime = getMime(file);
            const name = getFileName(file).toLowerCase();

            let type = "other";

            if (
                mime.startsWith("video/") ||
                /\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|ts)$/i.test(name)
            ) {
                type = "video";
            } else if (
                mime.startsWith("audio/") ||
                /\.(mp3|aac|flac|wav|m4a|ogg)$/i.test(name)
            ) {
                type = "audio";
            } else if (
                mime.startsWith("image/") ||
                /\.(jpg|jpeg|png|webp|gif|bmp|svg)$/i.test(name)
            ) {
                type = "image";
            } else if (
                mime.includes("zip") ||
                mime.includes("rar") ||
                mime.includes("7z") ||
                /\.(zip|rar|7z|tar|gz)$/i.test(name)
            ) {
                type = "archive";
            } else if (
                mime.includes("pdf") ||
                mime.includes("text") ||
                mime.includes("document") ||
                mime.includes("spreadsheet") ||
                /\.(pdf|txt|doc|docx|xls|xlsx|csv)$/i.test(name)
            ) {
                type = "document";
            }

            let icon = "";

            if (type === "video") {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z"
                        ></path>
                    </svg>
                `;
            } else if (type === "audio") {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M9 19V6l12-3v13M9 19a3 3 0 11-6 0 3 3 0 016 0zm12-3a3 3 0 11-6 0 3 3 0 016 0z"
                        ></path>
                    </svg>
                `;
            } else if (type === "image") {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M4 5a2 2 0 012-2h12a2 2 0 012 2v14a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm3 10l2.5-3 2 2.5 3-4L18 17H7z"
                        ></path>
                    </svg>
                `;
            } else if (type === "archive") {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M5 8h14M5 8l1-4h12l1 4M5 8v11a2 2 0 002 2h10a2 2 0 002-2V8M10 12h4"
                        ></path>
                    </svg>
                `;
            } else if (type === "document") {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                        ></path>
                    </svg>
                `;
            } else {
                icon = `
                    <svg
                        class="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="2"
                            d="M9 13h6m-3-3v6m-8 5h16a2 2 0 002-2V7a2 2 0 00-2-2h-5l-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z"
                        ></path>
                    </svg>
                `;
            }

            return {
                type,
                icon
            };
        }
        function createDesktopRow(file, index) {

            const fileName =
                getFileName(file);

            const icon =
                getFileIcon(file);

            const link =
                getFileLink(file);

            const views =
                getViews(file);

            const deleted =
                isDeleted(file);

            const sharingEnabled =
                isSharingEnabled(file);

            const size =
                formatSize(file);

            const date =
                formatDate(file);

            const earnings =
                formatEarnings(file);

            const shortId =
                file?.short_id ||
                file?.id ||
                "";

            const safeId =
                escapeHtml(shortId);

            const deletedClass =
                deleted
                    ? " opacity-60"
                    : "";

            const nameClass =
                deleted
                    ? "text-gray-400 line-through"
                    : "text-gray-200";

            const iconClass =
                `file-icon ${icon.type}`;

            let statusHtml = "";

            if (deleted) {
                statusHtml = `
                    <span class="status-deleted">
                        Removed
                    </span>
                `;
            } else if (!sharingEnabled) {
                statusHtml = `
                    <span class="status-other">Sharing Off</span>
                `;
            } else if (getStatus(file) === "active") {
                statusHtml = `
                    <span class="status-active">
                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        Active
                    </span>
                `;
            } else {
                statusHtml = `
                    <span class="status-other">
                        ${escapeHtml(getStatus(file))}
                    </span>
                `;
            }

            let linkHtml = "";

            if (deleted || !sharingEnabled || !link) {
                linkHtml = `
                    <div class="text-gray-500 text-xs italic">
                        Link disabled
                    </div>
                `;
            } else {
                linkHtml = `
                    <div class="flex items-center gap-2">
                        <input
                            type="text"
                            readonly
                            value="${escapeHtml(link)}"
                            class="bg-[#0a0e17] border border-gray-700/50 rounded px-2.5 py-1.5 text-cyan-400 text-xs font-mono outline-none w-44"
                        >

                        <button
                            type="button"
                            data-file-id="${safeId}" onclick="copyFileLinkById(this.dataset.fileId, this)"
                            class="p-1.5 text-gray-400 hover:text-white hover:bg-gray-700 rounded transition shrink-0"
                            title="Copy Link"
                        >
                            <svg
                                class="w-4 h-4"
                                fill="none"
                                stroke="currentColor"
                                viewBox="0 0 24 24"
                            >
                                <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    stroke-width="2"
                                    d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                                ></path>
                            </svg>
                        </button>
                    </div>
                `;
            }

            const actionHtml = deleted
                ? `
                    <button
                        type="button"
                        class="text-xs text-gray-500 font-medium px-3 py-1.5 bg-gray-800/60 rounded-lg border border-gray-700 cursor-not-allowed"
                        title="Deleted files cannot currently be restored"
                    >
                        Removed
                    </button>
                `
                : `
                    <button
                        type="button"
                        data-file-id="${safeId}" onclick="openActionMenu(this.dataset.fileId, this, event)"
                        class="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition"
                        title="Options"
                    >
                        <svg
                            class="w-5 h-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z"
                            ></path>
                        </svg>
                    </button>
                `;

            return `
                <tr
                    class="file-row${deletedClass}"
                    data-file-index="${index}"
                >

                    <td class="px-6 py-4">
                        <div class="flex items-center gap-3">

<input type="checkbox" hidden class="v4-file-check w-4 h-4 accent-cyan-500 shrink-0" aria-label="Select file" data-select-id="${safeId}" ${v4Selected.has(String(shortId))?'checked':''} ${deleted?'disabled':''} onchange="v4ToggleFile(this)">
                            <div class="${iconClass}">
                                ${icon.icon}
                            </div>

                            <div class="max-w-[220px] sm:max-w-sm">

                                <div
                                    class="${nameClass} font-semibold truncate"
                                    title="${escapeHtml(fileName)}"
                                    data-file-name
                                >
                                    ${escapeHtml(fileName)}
                                </div>

                                <div class="text-gray-500 text-[11px] mt-0.5 flex items-center gap-2">

                                    <span>
                                        Uploaded: ${escapeHtml(date)}
                                    </span>

                                    ${
                                        size
                                            ? `
                                                <span class="text-gray-700">•</span>
                                                <span>${escapeHtml(size)}</span>
                                            `
                                            : ""
                                    }

                                </div>
                            </div>

                        </div>
                    </td>

                    <td class="px-6 py-4">
                        ${linkHtml}
                    </td>

                    <td class="px-6 py-4 text-center font-bold text-gray-300">
                        ${formatViews(views)}
                    </td>

                    <td class="px-6 py-4 text-center font-bold text-emerald-400">
                        ${earnings}
                    </td>

                    <td class="px-6 py-4 text-center">
                        ${statusHtml}
                    </td>

                    <td class="px-6 py-4 text-right">
                        ${actionHtml}
                    </td>

                </tr>
            `;
        }
        function createMobileCard(file, index) {

            const fileName =
                getFileName(file);

            const icon =
                getFileIcon(file);

            const link =
                getFileLink(file);

            const views =
                getViews(file);

            const deleted =
                isDeleted(file);

            const sharingEnabled =
                isSharingEnabled(file);

            const size =
                formatSize(file);

            const date =
                formatDate(file);

            const earnings =
                formatEarnings(file);

            const shortId =
                file?.short_id ||
                file?.id ||
                "";

            const safeId =
                escapeHtml(shortId);

            let statusHtml = "";

            if (deleted) {
                statusHtml = `
                    <span class="status-deleted">
                        Removed
                    </span>
                `;
            } else if (!sharingEnabled) {
                statusHtml = `
                    <span class="status-other">Sharing Off</span>
                `;
            } else if (getStatus(file) === "active") {
                statusHtml = `
                    <span class="status-active">
                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        Active
                    </span>
                `;
            } else {
                statusHtml = `
                    <span class="status-other">
                        ${escapeHtml(getStatus(file))}
                    </span>
                `;
            }

            const linkHtml =
                deleted || !sharingEnabled || !link
                    ? `
                        <div class="text-gray-500 text-xs italic">
                            Link disabled
                        </div>
                    `
                    : `
                        <div class="flex items-center gap-2 min-w-0">

                            <input
                                type="text"
                                readonly
                                value="${escapeHtml(link)}"
                                class="bg-[#0a0e17] border border-gray-700/50 rounded-lg px-2.5 py-2 text-cyan-400 text-[11px] font-mono outline-none min-w-0 flex-1"
                            >

                            <button
                                type="button"
                                data-file-id="${safeId}" onclick="copyFileLinkById(this.dataset.fileId, this)"
                                class="p-2 text-gray-400 hover:text-white hover:bg-gray-700 rounded-lg transition shrink-0"
                                title="Copy Link"
                            >
                                <svg
                                    class="w-4 h-4"
                                    fill="none"
                                    stroke="currentColor"
                                    viewBox="0 0 24 24"
                                >
                                    <path
                                        stroke-linecap="round"
                                        stroke-linejoin="round"
                                        stroke-width="2"
                                        d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                                    ></path>
                                </svg>
                            </button>

                        </div>
                    `;

            return `
                <div
                    class="mobile-file-card glass-card p-4 ${deleted ? "opacity-60" : ""}"
                    data-file-index="${index}"
                >

                    <div class="flex items-start gap-3">

<input type="checkbox" hidden class="v4-file-check w-4 h-4 accent-cyan-500 shrink-0" aria-label="Select file" data-select-id="${safeId}" ${v4Selected.has(String(shortId))?'checked':''} ${deleted?'disabled':''} onchange="v4ToggleFile(this)">
                        <div class="file-icon ${icon.type}">
                            ${icon.icon}
                        </div>

                        <div class="min-w-0 flex-1">

                            <div class="flex items-start justify-between gap-3">

                                <div class="min-w-0">
                                    <h3
                                        class="${deleted ? "text-gray-400 line-through" : "text-gray-200"} font-semibold text-sm truncate"
                                        title="${escapeHtml(fileName)}"
                                    >
                                        ${escapeHtml(fileName)}
                                    </h3>

                                    <p class="text-gray-500 text-[11px] mt-1">
                                        ${escapeHtml(date)}
                                        ${
                                            size
                                                ? ` • ${escapeHtml(size)}`
                                                : ""
                                        }
                                    </p>
                                </div>

                                ${
                                    deleted
                                        ? ""
                                        : `
                                            <button
                                                type="button"
                                                data-file-id="${safeId}" onclick="openActionMenu(this.dataset.fileId, this, event)"
                                                class="p-1.5 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition shrink-0"
                                                title="Options"
                                            >
                                                <svg
                                                    class="w-5 h-5"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    viewBox="0 0 24 24"
                                                >
                                                    <path
                                                        stroke-linecap="round"
                                                        stroke-linejoin="round"
                                                        stroke-width="2"
                                                        d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z"
                                                    ></path>
                                                </svg>
                                            </button>
                                        `
                                }

                            </div>

                        </div>

                    </div>

                    <div class="mt-4">
                        ${linkHtml}
                    </div>

                    <div class="grid grid-cols-3 gap-2 mt-4">

                        <div class="rounded-lg bg-[#0a0e17] border border-gray-700/40 px-3 py-2">
                            <p class="text-[10px] text-gray-600 uppercase tracking-wider">
                                Views
                            </p>
                            <p class="text-sm font-bold text-gray-300 mt-0.5">
                                ${formatViews(views)}
                            </p>
                        </div>

                        <div class="rounded-lg bg-[#0a0e17] border border-gray-700/40 px-3 py-2">
                            <p class="text-[10px] text-gray-600 uppercase tracking-wider">
                                Earnings
                            </p>
                            <p class="text-sm font-bold text-emerald-400 mt-0.5">
                                ${earnings}
                            </p>
                        </div>

                        <div class="rounded-lg bg-[#0a0e17] border border-gray-700/40 px-3 py-2 flex items-center justify-center">
                            ${statusHtml}
                        </div>

                    </div>

                </div>
            `;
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
    return {desktop:page.map(createDesktopRow).join(''),mobile:page.map(createMobileCard).join(''),buttons,
        info:`Showing ${files.length ? 1 : 0} to ${page.length} of ${files.length} entries`, escapeHtml};
}

export function renderFilesHtml(template, user, rows, origin) {
    const files = projectFiles(rows);
    const initialUser = {name: user.name || user.full_name || user.username || 'User', email: user.email || '', support_read_only: user.support_read_only === true};
    const {desktop,mobile,buttons,info,escapeHtml} = initialMarkup(files, origin);
    const contents = {profileName:escapeHtml(initialUser.name), filesTableBody:desktop, mobileFiles:mobile,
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
