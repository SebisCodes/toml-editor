/**
 * The two pieces every code highlighter builds its HTML from: text escaped for HTML, and text in
 * a span of a color class. The classes are those of the code view in style.css.
 */

/** The entity of each character that has a meaning in HTML. */
const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/**
 * Returns text with &, <, > and " as HTML entities, safe as element text and inside an attribute
 * in double quotes.
 * @param {*} text - the text; any other value is turned into text first.
 * @returns {string} the escaped text.
 */
export function escapeHtml(text) {
    return String(text).replace(/[&<>"]/g, character => HTML_ENTITIES[character]);
}

/**
 * Returns text escaped for HTML in a span of a class.
 * @param {string} className - the class, one name or several separated by spaces.
 * @param {string} text - the text.
 * @returns {string} the HTML.
 */
export function formatSpan(className, text) {
    return `<span class="${className}">${escapeHtml(text)}</span>`;
}
