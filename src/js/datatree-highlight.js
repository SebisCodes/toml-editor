/**
 * The colors of the code view of the data tree: the code as HTML with a
 * span per token. JSON is colored here, YAML by the shared yaml-highlight.js, an added
 * format by its own highlighter. The classes are k (key), s (string), d (number),
 * e (true / false / null, YAML document markers), p (punctuation),
 * c (comment), a (anchor, alias, tag, directive) and v (plain YAML value).
 * With a template syntax set, each template tag shows as written, as plain text in the colors
 * of the place it stands in.
 */

import { getAddedFormat } from './datatree-core.js?v=3';
import { escapeTemplateTags, buildHighlightWithTemplateTags } from './template-tags.js?v=2';
import { getActiveTemplateSyntax } from './datatree-template.js?v=1';
import { escapeHtml, formatSpan } from './highlight-spans.js?v=1';
import { highlightYaml } from './yaml-highlight.js?v=1';

export { escapeHtml } from './highlight-spans.js?v=1';

/** A token of JSON with comments or JSON5: a string or bare word (a key when a colon follows), a comment, a number, a constant, punctuation. */
const JSON_TOKEN =/("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)(\s*:)?|(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|([+-]?(?:0[xX][\da-fA-F]+|Infinity|NaN|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?))|\b(true|false|null)\b|([{}[\],:])|([A-Za-z_$][\w$]*)(\s*:)?/g;

/**
 * Colors JSON (with comments and JSON5).
 * @param {string} src - the code.
 * @returns {string} the HTML.
 */
function highlightJson(src) {
    const pattern = new RegExp(JSON_TOKEN.source, 'g');
    let html = '', last = 0, match;
    while ((match = pattern.exec(src))) {
        html += escapeHtml(src.slice(last, match.index));
        if (match[1] !== undefined) html += match[2] ? formatSpan('k', match[1]) + formatSpan('p', match[2]) : formatSpan('s', match[1]);
        else if (match[3] !== undefined) html += formatSpan('c', match[3]);
        else if (match[4] !== undefined) html += formatSpan('d', match[4]);
        else if (match[5] !== undefined) html += formatSpan('e', match[5]);
        else if (match[6] !== undefined) html += formatSpan('p', match[6]);
        else if (match[7] !== undefined) html += match[8] ? formatSpan('k', match[7]) + formatSpan('p', match[8]) : escapeHtml(match[7]);
        last = pattern.lastIndex;
    }
    return html + escapeHtml(src.slice(last));
}

/**
 * Colors the code of a format. With a template syntax set, the code is colored with every tag
 * as spaces (so a tag never starts a comment or a collection there), and the characters of each
 * tag are put back as written.
 * @param {string} format - 'json', 'yaml' or an added format.
 * @param {string} src - the code.
 * @returns {string} the HTML.
 */
export function highlight(format, src) {
    const syntax = getActiveTemplateSyntax();
    if (!syntax) return highlightFormat(format, src);
    return buildHighlightWithTemplateTags(highlightFormat(format, escapeTemplateTags(src, syntax, () => '')), syntax, src);
}

/**
 * Colors the code of a format with the format's own colors.
 * @param {string} format - 'json', 'yaml' or an added format.
 * @param {string} src - the code.
 * @returns {string} the HTML.
 */
function highlightFormat(format, src) {
    const added = getAddedFormat(format);
    if (added) return added.highlight(src);
    return format === 'yaml' ? highlightYaml(src) : highlightJson(src);
}
