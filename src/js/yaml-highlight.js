/**
 * The coloring of YAML code, shared by the data tree's code view (JSON, YAML and TOML editors)
 * and the Markdown editor's fenced `yaml` and `yml` blocks. The classes are k (key), s (string),
 * d (number), e (true / false / null, document markers), p (punctuation), c (comment),
 * a (anchor, alias, tag, directive) and v (plain value). The code is colored line by line; the
 * lines of a block scalar are one string.
 */

import { escapeHtml, formatSpan } from './highlight-spans.js?v=1';

/** A value on one line: quoted strings, comments, anchors, aliases, tags, flow punctuation, plain values. */
const YAML_VALUE_TOKEN = /("(?:[^"\\]|\\.)*"?|'(?:[^']|'')*'?)|((?:^|\s)#.*$)|([&*][^\s,[\]{}]+|![^\s,[\]{}]*)|([[\]{},])|([^\s,[\]{}#][^,[\]{}#]*?)(?=\s*(?:[,[\]{}]|\s#|$))/g;
/** A line: its indentation, its list dashes, its key with the colon, and the rest. */
const YAML_LINE = /^(\s*)((?:-\s+)*)(?:("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"[\]{},][^#]*?|\?)(\s*:)(?=\s|$))?(.*)$/;
/** The plain values that are true, false or null. */
const YAML_CONSTANT = /^(true|false|True|False|TRUE|FALSE|null|Null|NULL|~)$/;
/** The plain values that are numbers. */
const YAML_NUMBER = /^[-+]?(\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|\.\d+|0x[\da-fA-F]+|0o[0-7]+|\.inf|\.Inf|\.nan|\.NaN)$/;
/** A line that starts a block scalar (| or >, with chomping and indentation indicators). */
const BLOCK_SCALAR_START = /(^|\s|:)[|>][-+0-9]*\s*(#.*)?$/;

/**
 * Returns YAML code as HTML with a span around every colored part.
 * @param {string} src - the code.
 * @returns {string} the HTML, one line of it per line of code; its text is the code unchanged.
 */
export function highlightYaml(src) {
    const lines = src.split('\n');
    let blockIndent = -1;            // indentation of the line that started a block scalar (-1: none)
    const html = [];
    for (const line of lines) {
        const indent = /^ */.exec(line)[0].length;
        if (blockIndent >= 0) {
            if (!line.trim() || indent > blockIndent) { html.push(formatSpan('s', line)); continue; }
            blockIndent = -1;
        }
        if (/^\s*#/.test(line)) { html.push(formatSpan('c', line)); continue; }
        if (/^(---|\.\.\.)(\s|$)/.test(line)) { html.push(formatSpan('e', line.slice(0, 3)) + highlightYamlValue(line.slice(3))); continue; }
        if (/^%/.test(line)) { html.push(formatSpan('a', line)); continue; }
        if (BLOCK_SCALAR_START.test(line)) blockIndent = indent + (/^\s*-\s/.test(line) ? 1 : 0);
        html.push(highlightYamlLine(line));
    }
    return html.join('\n');
}

/**
 * Returns one YAML line colored: indentation, dashes, the key and its value.
 * @param {string} line - the line.
 * @returns {string} the HTML.
 */
function highlightYamlLine(line) {
    const match = YAML_LINE.exec(line);
    if (!match) return escapeHtml(line);
    let html = escapeHtml(match[1]);
    if (match[2]) html += formatSpan('p', match[2]);
    if (match[3] !== undefined) html += formatSpan('k', match[3]) + formatSpan('p', match[4]);
    return html + highlightYamlValue(match[5]);
}

/**
 * Returns the value part of a YAML line colored.
 * @param {string} text - the part after the key.
 * @returns {string} the HTML.
 */
function highlightYamlValue(text) {
    const pattern = new RegExp(YAML_VALUE_TOKEN.source, 'g');
    let html = '', last = 0, match;
    while ((match = pattern.exec(text))) {
        if (match[0] === '') { pattern.lastIndex++; continue; }
        html += escapeHtml(text.slice(last, match.index));
        if (match[1] !== undefined) html += formatSpan('s', match[1]);
        else if (match[2] !== undefined) html += formatSpan('c', match[2]);
        else if (match[3] !== undefined) html += formatSpan('a', match[3]);
        else if (match[4] !== undefined) html += formatSpan('p', match[4]);
        else if (match[5] !== undefined) html += highlightYamlWord(match[5]);
        last = pattern.lastIndex;
    }
    return html + escapeHtml(text.slice(last));
}

/**
 * Returns a plain YAML value colored: a constant, a number, a key inside a flow mapping, or text.
 * @param {string} word - the plain value.
 * @returns {string} the HTML.
 */
function highlightYamlWord(word) {
    if (YAML_CONSTANT.test(word)) return formatSpan('e', word);
    if (YAML_NUMBER.test(word)) return formatSpan('d', word);
    if (/^[^:]+:(\s|$)/.test(word)) return highlightYamlLine(word);
    return formatSpan('v', word);
}
