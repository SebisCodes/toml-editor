/**
 * "Open in another editor": turns the document into another format in the
 * browser and opens the result as a new document in that editor. The same file in every
 * editor that takes part, together with its modules:
 *
 * - documents (md, latex, typst, html) go through a small model of blocks and inline
 *   parts (convert-model.js), read and written by convert-md.js, convert-html.js,
 *   convert-latex.js and convert-typst.js, formulas by convert-math.js;
 * - data (json, yaml, toml, shls, xml, csv) goes through plain values (convert-data.js,
 *   convert-data-write.js).
 *
 * What a format cannot hold is collected in `lost`, shown and confirmed first.
 * A document is untrusted: nothing is run, and html is read with DOMParser, which runs nothing.
 * The Export row and the link that opens the other editor are in open-in-editor.js.
 */

import { startOpenInEditor } from './open-in-editor.js?v=1';
import { resetNotes, getNotes } from './convert-model.js?v=2';
import { parseMarkdown, formatMarkdownBlocks, formatMarkdownNotes, formatMarkdownDocument } from './convert-md.js?v=4';
import { parseHtml, formatHtmlBlocks, formatHtmlNotes, formatHtmlDocument } from './convert-html.js?v=2';
import { parseLatex, formatLatexBlocks, formatLatexDocument } from './convert-latex.js?v=4';
import { parseTypst, formatTypstBlocks, formatTypstDocument } from './convert-typst.js?v=4';
import { convertData } from './convert-data.js?v=9';

/** The formats of the document group. */
export const DOCS = ['md', 'latex', 'typst', 'html'];
/** The formats of the data group. */
export const DATA = ['json', 'yaml', 'toml', 'shls', 'xml', 'csv'];

/**
 * How a document format is read into blocks.
 * @type {Object<string, function(string, import('./convert-model.js').LossSet): import('./convert-model.js').Block[]>}
 */
const DOCUMENT_READERS = {
    md: code => parseMarkdown(code),
    html: parseHtml,
    latex: parseLatex,
    typst: parseTypst,
};

/**
 * How blocks are written in a document format.
 * @typedef {object} DocumentWriter
 * @property {function(import('./convert-model.js').Block[], import('./convert-model.js').LossSet): string} formatBlocks - writes the blocks.
 * @property {function(string, string[]): string} formatNotes - appends the collected footnotes to the body.
 * @property {function(string, string): string} formatDocument - returns the whole document around the body, given the name.
 */

/** @type {Object<string, DocumentWriter>} */
const DOCUMENT_WRITERS = {
    md: { formatBlocks: formatMarkdownBlocks, formatNotes: formatMarkdownNotes, formatDocument: formatMarkdownDocument },
    html: { formatBlocks: formatHtmlBlocks, formatNotes: formatHtmlNotes, formatDocument: formatHtmlDocument },
    latex: { formatBlocks: formatLatexBlocks, formatNotes: body => body, formatDocument: formatLatexDocument },
    typst: { formatBlocks: formatTypstBlocks, formatNotes: body => body, formatDocument: formatTypstDocument },
};

/* ---------- Converting ---------- */

/**
 * Converts a document into another format of its group.
 * @param {string} from - the source format.
 * @param {string} to - the target format.
 * @param {string} code - the source document.
 * @param {string} name - the document name.
 * @returns {Promise<import('./convert-model.js').ConversionResult>} the converted document and what is lost.
 * @throws {Error} when the source cannot be read or the data does not fit the target.
 */
export async function convert(from, to, code, name) {
    return DOCS.includes(from) && DOCS.includes(to) ? convertDocument(from, to, code, name) : convertData(from, to, code, name);
}

/**
 * Converts a document of the document group through the block model.
 * @param {string} from - the source format: md, html, latex or typst.
 * @param {string} to - the target format: md, html, latex or typst.
 * @param {string} code - the source document.
 * @param {string} name - the document name, the title of an HTML document.
 * @returns {import('./convert-model.js').ConversionResult} the converted document and what is lost.
 */
function convertDocument(from, to, code, name) {
    const lost = new Set();
    const read = DOCUMENT_READERS[from];
    const writer = DOCUMENT_WRITERS[to];
    resetNotes();
    const blocks = writer.formatBlocks(read(code, lost), lost);
    const body = writer.formatNotes(blocks, getNotes());
    return { code: writer.formatDocument(body, name), lost: [...lost] };
}

/* ---------- The row in the Export dialog ---------- */

/**
 * Adds "Open in another editor" to the Export dialog (open-in-editor.js): the entry of the
 * format list, first and selected at first, and one button per other format of the editor's group.
 * @param {import('./open-in-editor.js').ConvertEditor} editor - the editor the dialog belongs to.
 * @returns {void}
 */
export function startConvert(editor) {
    const group = DOCS.includes(editor.editor) ? DOCS : DATA;
    startOpenInEditor({
        editor,
        targets: group.filter(to => to !== editor.editor),
        build: (to, name) => convert(editor.editor, to, editor.code(), name),
    });
}
