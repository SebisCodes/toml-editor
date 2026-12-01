/**
 * The problems of the YAML reader: the errors and warnings of the vendored yaml package turned
 * into plain sentences with the exact range of their cause.
 *
 * getYamlDocumentProblems runs these steps:
 * 1. give each error of the package its message and range: by its code, by the package's text
 *    where that names the cause more exactly, and moved to the cause where the package reports
 *    the effect (a { or [ never closed at its bracket, a string never closed at its opening
 *    quote, a line indented under a key that already has a value at that line);
 * 2. keep one error per line, the most exact one where the package reports several;
 * 3. add the warnings, a duplicate key as a note on the key.
 */

/** The messages for the yaml package's error codes. */
export const YAML_MESSAGES = {
    DUPLICATE_KEY: key => `The key "${key}" is twice in this mapping - most programs keep only the last one`,
    TAB_AS_INDENT: () => 'A tab is used for indentation - YAML only allows spaces there',
    BAD_INDENT: () => 'The indentation does not fit here - entries of one level start in the same column',
    BLOCK_AS_IMPLICIT_KEY: () => 'A mapping cannot start on the same line as its key - put it on the next line, indented',
    MULTILINE_IMPLICIT_KEY: () => 'A key must be on one line - did a ":" or a quote go missing?',
    MISSING_CHAR: () => 'A closing character is missing (a quote, ] or })',
    MULTIPLE_ANCHORS: () => 'A value can only have one anchor',
    MULTIPLE_TAGS: () => 'A value can only have one tag',
    MULTIPLE_DOCS: () => 'Several documents need --- between them',
    BAD_SCALAR_START: () => 'A plain value cannot start with this character - put the value in quotes',
    TAG_RESOLVE_FAILED: () => 'The value does not fit its tag',
    BAD_COLLECTION_TYPE: () => 'The value does not fit its tag',
    BAD_ALIAS: () => 'This alias is not valid',
    UNEXPECTED_TOKEN: () => 'Unexpected text here - check the indentation, a missing ":" or "-", or quotes',
    IMPOSSIBLE: () => 'Unexpected text here - check the indentation, a missing ":" or "-", or quotes',
    ALIAS_PROPS: () => 'An alias cannot have an anchor or a tag',
    BAD_DIRECTIVE: () => 'This directive (%…) is unknown or written wrongly - most files need none',
    BAD_PROP_ORDER: () => 'An anchor or tag stands before the "-" or "?" - put it after them',
    BLOCK_IN_FLOW: () => 'A block list or mapping cannot stand inside [ ] or { } - write it in flow style there',
    NON_STRING_KEY: () => 'A key that is a list or mapping becomes text in most programs',
    RESOURCE_EXHAUSTION: () => 'The aliases expand to too many values',
};
/** Messages for texts of the package that name the cause more exactly than their code. */
const YAML_TEXT_MESSAGES = [
    [/^Missing , between/, () => 'A comma is missing between the entries'],
    [/^Missing , or : between/, () => 'A "," or ":" is missing between the entries'],
    [/^Missing space after :/, () => 'A space is missing after ":" - write "key: value"'],
    [/^Comments must be separated/, () => 'A space is missing before # - a comment starts after a space'],
    [/^Sequence item without - indicator/, () => 'A "-" is missing at the start of this item'],
    [/^Tags and anchors must be separated/, () => 'A space is missing after the anchor or tag'],
    [/^Implicit map keys need to be followed by map values/, () => 'A ":" is missing after this key'],
    [/^All sequence items must start at the same column/, () => 'The items of a list start in one column - line up this "-" with the one above'],
    [/^Missing directives-end/, () => 'A line with --- is missing after the directives (%…)'],
    [/^Invalid escape sequence (\\.?)/, match => `Unknown escape ${match[1]} in a string - write \\\\ for a backslash`],
    [/^Unexpected , in/, () => 'One comma too many - a value is missing here'],
    [/^Unexpected empty item/, () => 'One comma too many - a value is missing here'],
    [/^Anchor ending in :|^Alias ending in :/, () => 'An anchor or alias that ends with ":" is unclear - put a space before the ":"'],
    [/^Unresolved tag/, () => 'This tag is unknown - its value is read as it is written'],
];
/** The rank of a problem whose cause was found (it wins over others on its line). */
const RANK_CAUSE = 0;
/** The rank of a problem whose message comes from the package's text or code. */
const RANK_TEXT = 1;
const RANK_CODE = 2;
/** How many characters of a duplicate key the message quotes. */
const KEY_QUOTE_LENGTH = 60;
/** The closing bracket of each opening one. */
const CLOSERS = { '{': '}', '[': ']' };
/** Characters after which (and the spaces after them) a quote opens a quoted string. */
const QUOTE_OPENERS = /[[{,:\-?]/;

/**
 * A problem of the reader before its line is compared with the others.
 * @typedef {object} RankedProblem
 * @property {number} pos - where the marked range starts.
 * @property {number} end - where it ends.
 * @property {string} kind - "error" or "warn".
 * @property {string} msg - the message.
 * @property {number} rank - RANK_CAUSE, RANK_TEXT or RANK_CODE; the lowest wins on a line.
 * @property {number[]} [origin] - the range the package marked, for a problem moved to its cause.
 */

/**
 * Returns the errors and warnings of one document of the yaml package as problems: one error
 * per line, a duplicate key as a note.
 * @param {string} src - the code.
 * @param {object} yamlDoc - a document of the yaml package.
 * @returns {Problem[]} the problems in code order.
 */
export function getYamlDocumentProblems(src, yamlDoc) {
    const docStart = yamlDoc.range ? yamlDoc.range[0] : 0;
    const errors = yamlDoc.errors.map(error => buildErrorProblem(src, docStart, error));
    const problems = getOneErrorPerLine(src, errors.filter(problem => problem.kind === 'error'));
    problems.push(...errors.filter(problem => problem.kind === 'warn'));
    for (const warning of yamlDoc.warnings) problems.push(buildWarningProblem(src, warning));
    return problems.map(({ pos, end, kind, msg }) => ({ pos, end: isLineEnd(src, pos) ? pos : end, kind, msg })).sort((a, b) => a.pos - b.pos);
}

/**
 * Tells whether a place is a line break or the end of the code; its mark stands at the end of
 * the line, so its range is empty.
 * @param {string} src - the code.
 * @param {number} pos - the offset.
 * @returns {boolean} true at a line break or the end.
 */
function isLineEnd(src, pos) {
    return pos >= src.length || src[pos] === '\n' || src[pos] === '\r';
}

/**
 * Builds the problem of one error of the package, at its cause where the reader can find it.
 * @param {string} src - the code.
 * @param {number} docStart - where the document starts.
 * @param {object} error - the package's error (code, message, pos).
 * @returns {RankedProblem} the problem.
 */
function buildErrorProblem(src, docStart, error) {
    const pos = error.pos ? error.pos[0] : 0, end = error.pos ? Math.max(error.pos[1], pos) : pos + 1;
    if (error.code === 'DUPLICATE_KEY') {
        const keyEnd = getKeyEnd(src, pos);
        const key = src.slice(pos, keyEnd).replace(/^["']|["']$/g, '').slice(0, KEY_QUOTE_LENGTH);
        return { pos, end: keyEnd, kind: 'warn', msg: YAML_MESSAGES.DUPLICATE_KEY(key), rank: RANK_CODE };
    }
    const cause = findErrorCause(src, docStart, error, pos, end);
    if (cause) return { ...cause, kind: 'error', rank: RANK_CAUSE, origin: [pos, end] };
    const text = findTextMessage(error.message);
    if (text) return { pos, end: error.code === 'BAD_DQ_ESCAPE' ? Math.max(end, pos + 2) : end, kind: 'error', msg: text, rank: RANK_TEXT };
    const getMessage = YAML_MESSAGES[error.code] || YAML_MESSAGES.UNEXPECTED_TOKEN;
    return { pos, end, kind: 'error', msg: getMessage(), rank: RANK_CODE };
}

/**
 * Builds the note of one warning of the package.
 * @param {string} src - the code.
 * @param {object} warning - the package's warning (code, message, pos).
 * @returns {RankedProblem} the note.
 */
function buildWarningProblem(src, warning) {
    const pos = warning.pos ? warning.pos[0] : 0, end = warning.pos ? Math.max(warning.pos[1], pos) : pos + 1;
    const text = findTextMessage(warning.message);
    const getMessage = YAML_MESSAGES[warning.code];
    return { pos, end, kind: 'warn', msg: text || (getMessage ? getMessage() : 'YAML: ' + getYamlText(warning.message)), rank: RANK_TEXT };
}

/**
 * Returns the first line of a message of the yaml package, without "at line …".
 * @param {string} message - the package's message.
 * @returns {string} the short message.
 */
export function getYamlText(message) {
    return String(message || '').split('\n')[0].replace(/ at line \d+, column \d+:?$/, '').trim();
}

/**
 * Returns the message for a text of the package that names its cause more exactly than its code.
 * @param {string} message - the package's message.
 * @returns {string|null} the message, null when the text has none of its own.
 */
function findTextMessage(message) {
    const text = getYamlText(message);
    for (const [pattern, getMessage] of YAML_TEXT_MESSAGES) {
        const match = pattern.exec(text);
        if (match) return getMessage(match);
    }
    return null;
}

/**
 * Finds the cause of an error that the package reports where its effect shows: a flow
 * bracket or a string never closed, a line indented under a key that has a value, a key
 * without ":", a quote inside a quoted string.
 * @param {string} src - the code.
 * @param {number} docStart - where the document starts.
 * @param {object} error - the package's error.
 * @param {number} pos - where the package marks it.
 * @param {number} end - where the package's mark ends.
 * @returns {{pos: number, end: number, msg: string}|null} the cause, null when none is found.
 */
function findErrorCause(src, docStart, error, pos, end) {
    const text = getYamlText(error.message);
    if ((error.code === 'BAD_INDENT' || error.code === 'MISSING_CHAR') && /^Flow (map|sequence)/.test(text)) return findOpenBracket(src, docStart, pos, /^Flow map/.test(text) ? '{' : '[');
    if (error.code === 'MISSING_CHAR' && /^Missing closing .quote/.test(text)) return findOpenQuote(src, docStart, pos);
    if (error.code === 'MULTILINE_IMPLICIT_KEY') return findMultilineKeyCause(src, pos, end);
    if (error.code === 'UNEXPECTED_TOKEN' && /at node end$/.test(text) && (src[pos - 1] === "'" || src[pos - 1] === '"')) {
        return { pos, end: Math.max(end, pos + 1), msg: 'The string ends at the quote before this text - write a \' inside \'…\' as \'\', or a " inside "…" as \\"' };
    }
    return null;
}

/**
 * Finds the flow bracket that is still open at a place.
 * @param {string} src - the code.
 * @param {number} docStart - where the document starts.
 * @param {number} pos - the place of the error.
 * @param {string} bracket - "{" or "[".
 * @returns {{pos: number, end: number, msg: string}|null} the bracket and its message.
 */
function findOpenBracket(src, docStart, pos, bracket) {
    const open = scanFlowText(src, docStart, pos).brackets;
    for (let k = open.length - 1; k >= 0; k--) {
        if (src[open[k]] === bracket) return { pos: open[k], end: open[k] + 1, msg: `This ${bracket} is never closed - a ${CLOSERS[bracket]} is missing` };
    }
    return null;
}

/**
 * Finds the opening quote of a string that is never closed.
 * @param {string} src - the code.
 * @param {number} docStart - where the document starts.
 * @param {number} pos - the place of the error (the end of the text or document).
 * @returns {{pos: number, end: number, msg: string}|null} the quote and its message.
 */
function findOpenQuote(src, docStart, pos) {
    const quote = scanFlowText(src, docStart, Math.max(pos, docStart)).quote;
    if (quote < 0) return null;
    const lineEnd = src.indexOf('\n', quote);
    return { pos: quote, end: lineEnd < 0 ? src.length : lineEnd, msg: `This string is never closed - a ${src[quote]} is missing` };
}

/**
 * Reads the code from the document's start to a place and returns the flow brackets still open
 * there and the quote of a string still open there. Comments are passed over; a quote opens a
 * string only at the start of a value.
 * @param {string} src - the code.
 * @param {number} from - where to start.
 * @param {number} to - where to stop.
 * @returns {{brackets: number[], quote: number}} the offsets of the open brackets, and of the
 *   open quote (-1 when no string is open).
 */
function scanFlowText(src, from, to) {
    const brackets = [];
    let index = from;
    while (index < to) {
        const char = src[index];
        const atValueStart = isValueStart(src, index);
        if (char === '#' && atValueStart) { index = getLineEnd(src, index); continue; }
        if ((char === '"' || char === "'") && atValueStart) {
            const close = findClosingQuote(src, index, to);
            if (close < 0) return { brackets, quote: index };
            index = close + 1;
            continue;
        }
        if (char === '{' || char === '[') brackets.push(index);
        else if ((char === '}' || char === ']') && brackets.length && CLOSERS[src[brackets[brackets.length - 1]]] === char) brackets.pop();
        index++;
    }
    return { brackets, quote: -1 };
}

/**
 * Tells whether a place starts a value or a comment: the start of a line, or spaces after a
 * ":", "-", "?", "," or an opening bracket (for a comment any space before it).
 * @param {string} src - the code.
 * @param {number} index - the offset.
 * @returns {boolean} true when a quote or "#" there opens a string or a comment.
 */
function isValueStart(src, index) {
    let before = index - 1;
    if (src[index] === '#') return before < 0 || /\s/.test(src[before]);
    while (before >= 0 && (src[before] === ' ' || src[before] === '\t')) before--;
    return before < 0 || src[before] === '\n' || src[before] === '\r' || QUOTE_OPENERS.test(src[before]);
}

/**
 * Returns the closing quote of a quoted string ('' inside single quotes and \" inside double
 * quotes stay in the string).
 * @param {string} src - the code.
 * @param {number} start - the offset of the opening quote.
 * @param {number} to - where to stop looking.
 * @returns {number} the offset of the closing quote, -1 when there is none before `to`.
 */
function findClosingQuote(src, start, to) {
    const quote = src[start];
    for (let index = start + 1; index < to; index++) {
        if (quote === '"' && src[index] === '\\') { index++; continue; }
        if (src[index] !== quote) continue;
        if (quote === "'" && src[index + 1] === "'") { index++; continue; }
        return index;
    }
    return -1;
}

/**
 * Finds the cause of a key the package reads over several lines: a line indented deeper than a
 * key that already has a value, or a line without ":".
 * @param {string} src - the code.
 * @param {number} pos - where the package's range starts.
 * @param {number} end - where it ends.
 * @returns {{pos: number, end: number, msg: string}|null} the cause, null for a key on one line.
 */
function findMultilineKeyCause(src, pos, end) {
    const lineBreak = src.indexOf('\n', pos);
    if (lineBreak < 0 || lineBreak >= end) return null;
    const lineStart = src.lastIndexOf('\n', pos - 1) + 1;
    const before = src.slice(lineStart, pos);
    if (/^\s*(?:-\s+)*[^\s#][^#]*:\s+$/.test(before)) {
        const lastLineStart = src.lastIndexOf('\n', Math.max(end - 1, pos)) + 1;
        let keyStart = lastLineStart;
        while (src[keyStart] === ' ') keyStart++;
        const colon = src.indexOf(':', keyStart);
        const keyEnd = colon >= 0 && colon < getLineEnd(src, keyStart) ? colon : getLineEnd(src, keyStart);
        return { pos: keyStart, end: Math.max(keyEnd, keyStart + 1), msg: 'This line is indented deeper than the line above, whose key already has a value - line it up with that key' };
    }
    if (/^\s*(?:-\s+)*$/.test(before)) return { pos, end: getLineEnd(src, pos), msg: 'This line has no ":" - a mapping writes "key: value", a list "- value"' };
    return null;
}

/**
 * Returns where a key that starts at a place ends: after its closing quote, or before the ":"
 * that follows a plain key (spaces before the ":" left out).
 * @param {string} src - the code.
 * @param {number} pos - where the key starts.
 * @returns {number} the offset after the key, at least one character after pos.
 */
function getKeyEnd(src, pos) {
    const lineEnd = getLineEnd(src, pos);
    if (src[pos] === '"' || src[pos] === "'") {
        const close = findClosingQuote(src, pos, lineEnd);
        return close < 0 ? lineEnd : close + 1;
    }
    let keyEnd = pos;
    while (keyEnd < lineEnd && !(src[keyEnd] === ':' && /[\s,\]}]/.test(src[keyEnd + 1] || ' ')) && src[keyEnd] !== ',' && src[keyEnd] !== '}') keyEnd++;
    while (keyEnd > pos + 1 && (src[keyEnd - 1] === ' ' || src[keyEnd - 1] === '\t')) keyEnd--;
    return Math.max(keyEnd, pos + 1);
}

/**
 * Returns where the line of a place ends.
 * @param {string} src - the code.
 * @param {number} pos - the offset.
 * @returns {number} the offset of the line break, or the end of the code.
 */
function getLineEnd(src, pos) {
    const lineEnd = src.indexOf('\n', pos);
    return lineEnd < 0 ? src.length : lineEnd;
}

/**
 * Keeps one error per line: the one whose cause was found, else the first. An error inside the
 * range the package marked for a moved one is an effect of the same cause and is left out.
 * @param {string} src - the code.
 * @param {RankedProblem[]} errors - the errors.
 * @returns {RankedProblem[]} the errors kept.
 */
function getOneErrorPerLine(src, errors) {
    const origins = errors.filter(problem => problem.origin).map(problem => problem.origin);
    const byLine = new Map();
    for (const problem of errors) {
        if (!problem.origin && origins.some(([start, end]) => problem.pos >= start && problem.pos <= end)) continue;
        const lineStart = src.lastIndexOf('\n', problem.pos - 1) + 1;
        const kept = byLine.get(lineStart);
        if (!kept || problem.rank < kept.rank || (problem.rank === kept.rank && problem.pos < kept.pos)) byLine.set(lineStart, problem);
    }
    return [...byLine.values()];
}
