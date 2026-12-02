/**
 * "Open in another editor": the row of the Export dialog and the link that opens a
 * document as a new document in another giit editor. The same file in every editor
 * that has the row. What goes to the other editor is made by the editor's own code:
 * convert-to.js converts documents and data within their group, the QR Editor writes
 * the SVG of its code for the SVG Editor.
 *
 * Opening the other editor:
 * 1. the user picks "Open in another editor" in the Export dialog and a target format;
 * 2. the editor makes the document for the target; what is lost is shown and must be confirmed;
 * 3. the result is compressed into a `#z=` link with `file=new` and the document name;
 * 4. the link opens the other editor in a new tab, on the same language page.
 */

import { openConfirmation } from './dialogs.js?v=5';

/** The name of each format on its button. */
const NAMES = { md: 'Markdown', latex: 'LaTeX', typst: 'Typst', html: 'HTML', json: 'JSON', yaml: 'YAML', toml: 'TOML', shls: 'SHLS', xml: 'XML', csv: 'CSV', svg: 'SVG' };
/** The local port of each editor, used when the editor runs on this machine. */
const PORTS = { latex: 8094, svg: 8093, html: 8095, md: 8192, json: 8101, yaml: 8102, xml: 8103, csv: 8104, typst: 8105, shls: 8106, qr: 8107, toml: 8108 };
/** The value of the entry in the format list of Export. */
const ENTRY_VALUE = 'convert';
/** The longest link that is opened: browsers open addresses up to about 2 MB. */
const MAX_LINK = 1900000;
/** How many bytes go into one call of String.fromCharCode. */
const BYTE_CHUNK = 0x8000;
/** The texts shown to the user, also the keys of their translations. */
const TEXTS = {
    entry: 'Open in another editor',
    filesStay: 'Pictures and other files of the document stay here: add them again in the other editor',
    askTitle: 'Not everything can be converted',
    askOk: 'Open anyway',
    tooLong: 'The document is too long for a link - export it and open the file in the other editor',
    failed: 'It could not be converted',
};

/**
 * The editor that the Export row belongs to, as its app.js hands it over.
 * @typedef {object} ConvertEditor
 * @property {string} editor - the editor's format (md, json, qr, ...).
 * @property {function(): string} code - returns the current document.
 * @property {function(): string} name - returns the document name.
 * @property {function(): boolean} [hasFiles] - tells whether the document has pictures or other files.
 * @property {function(string): void} toast - shows a short message.
 * @property {function(string): string} t - translates an English text.
 */

/**
 * A document made for another editor, and what it could not take along.
 * @typedef {object} TargetDocument
 * @property {string} code - the document in the target format.
 * @property {string[]} lost - the English texts naming what is lost, empty when nothing is.
 */

/**
 * The row of "Open in another editor" of one editor.
 * @typedef {object} OpenInEditorRow
 * @property {ConvertEditor} editor - the editor the dialog belongs to.
 * @property {string[]} targets - the formats of the buttons, in order.
 * @property {function(string, string): Promise<TargetDocument>} build - makes the document for a target format, given the document name.
 * @property {HTMLElement} [entryPlace] - the element of the format list the entry is added to, last; left out, the entry
 *   goes first in the list and is selected at first.
 */

/* ---------- The link ---------- */

/**
 * Returns the address of another editor: the local server while this one runs locally.
 * @param {string} editor - the target format.
 * @returns {string} the address of the editor's page, ending with `/`.
 */
function getEditorSite(editor) {
    if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return `http://${location.hostname}:${PORTS[editor]}/`;
    return `https://${editor}.giit.ch/`;
}

/**
 * Compresses a text with deflate.
 * @param {string} text - the text.
 * @returns {Promise<Uint8Array>} the compressed bytes.
 */
async function compressText(text) {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Converts bytes to base64url without padding.
 * @param {Uint8Array} bytes - the bytes.
 * @returns {string} the base64url text.
 */
function convertToBase64Url(bytes) {
    let binary = '';
    for (let start = 0; start < bytes.length; start += BYTE_CHUNK) binary += String.fromCharCode.apply(null, bytes.subarray(start, start + BYTE_CHUNK));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Returns the link that opens a document as a new document in another editor, on the
 * language page this editor shows.
 * @param {string} editor - the target format.
 * @param {string} code - the document in the target format.
 * @param {string} name - the document name.
 * @returns {Promise<string>} the link with `#z=`, `file=new` and `name=`.
 */
async function getEditorLink(editor, code, name) {
    const compressed = convertToBase64Url(await compressText(code));
    const lang = /^\/([a-z]{2})\//.exec(location.pathname)?.[1];
    return `${getEditorSite(editor)}${lang ? lang + '/' : ''}#z=${compressed}&file=new&name=${encodeURIComponent(name)}`;
}

/* ---------- The row in the Export dialog ---------- */

/**
 * Adds "Open in another editor" to the Export dialog: an entry of the format list and a
 * row of buttons, one per target format. Not in the viewer.
 * @param {OpenInEditorRow} row - the editor, its targets and how it makes their documents.
 * @returns {void}
 */
export function startOpenInEditor(row) {
    const dialog = document.getElementById('export');
    const foot = dialog?.querySelector('.dialog-footer');
    if (!foot || new URLSearchParams(location.search).get('viewer') === '1') return;
    foot.before(createTargetRow(row));
    addEditorEntry(dialog, row.entryPlace);
}

/**
 * Creates the row of buttons, one per target format.
 * @param {OpenInEditorRow} row - the editor, its targets and how it makes their documents.
 * @returns {HTMLDivElement} the row.
 */
function createTargetRow(row) {
    const buttons = document.createElement('div');
    buttons.className = 'ex-convert';
    for (const to of row.targets) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button small';
        button.dataset.to = to;
        button.setAttribute('data-no-i18n', '');
        button.textContent = NAMES[to];
        button.addEventListener('click', () => openInEditor(row, to));
        buttons.append(button);
    }
    return buttons;
}

/**
 * Adds the entry of the format list: last in the given place, or first and selected at first.
 * The buttons show only while it is selected.
 * @param {HTMLDialogElement} dialog - the Export dialog.
 * @param {HTMLElement} [place] - the element of the format list the entry goes into, last.
 * @returns {void}
 */
function addEditorEntry(dialog, place) {
    const select = document.getElementById('ex-format');
    const entry = document.createElement('option');
    entry.value = ENTRY_VALUE;
    entry.textContent = TEXTS.entry;
    if (place) place.append(entry);
    else {
        select.prepend(entry);
        select.value = ENTRY_VALUE;
    }
    /**
     * Shows the row of buttons while the entry is selected.
     * @returns {void}
     */
    const showTargetRow = () => { dialog.classList.toggle('ex-convert-on', select.value === ENTRY_VALUE); };
    select.addEventListener('change', showTargetRow);
    showTargetRow();
}

/**
 * Makes the document for the target, lets the user confirm what is lost and opens the result
 * in the other editor; a failure is shown as a message.
 * @param {OpenInEditorRow} row - the editor, its targets and how it makes their documents.
 * @param {string} to - the target format.
 * @returns {Promise<void>} resolves when the other editor is opened or the user stopped.
 */
async function openInEditor(row, to) {
    const { editor } = row;
    const name = document.getElementById('ex-name')?.value.trim() || editor.name();
    try {
        const result = await row.build(to, name);
        const lost = [...result.lost];
        if (editor.hasFiles?.()) lost.push(TEXTS.filesStay);
        if (lost.length && !(await openConfirmation({ title: TEXTS.askTitle, text: lost.map(editor.t).join(' · '), ok: TEXTS.askOk }))) return;
        const link = await getEditorLink(to, result.code, name);
        if (link.length > MAX_LINK) { editor.toast(editor.t(TEXTS.tooLong)); return; }
        window.open(link, '_blank', 'noopener');
    } catch (error) {
        editor.toast(`${editor.t(TEXTS.failed)}: ${editor.t(error.message)}`);
    }
}
