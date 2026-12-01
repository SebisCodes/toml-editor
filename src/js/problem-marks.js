/**
 * The exact place of a problem in the code view. The marks layer behind the code gives each line
 * with a problem a colored background and draws a wavy line under the exact range of each problem:
 * red for an error, violet for a schema problem, amber for a note. Where several problems meet,
 * the more serious one wins: an error over a schema problem over a note.
 *
 * A problem gives its start and, where the check knows it, its end, both as offsets in the code.
 * A problem with only a start marks the token there: a word, a number or a command, up to the
 * next space or delimiter; a lone bracket, quote or separator alone; at the end of a line its last
 * character; on an empty line a stub of one space.
 *
 * The same ranges serve the problem list: its place "Line L, column C" and the selection a click
 * on a problem makes in the code.
 *
 * The layer's text is the code itself, transparent, so every mark lies exactly under its
 * characters, with Wrap on and off. The same file serves every giit editor. It holds one topic,
 * the place of a problem, and is longer than the guide value of 300 lines because every step
 * documents itself.
 */

/** Classes of the marks by seriousness, the most serious first. */
const CLASS_ORDER = ['err', 'schema', 'warn'];
/** Characters that end a token. */
const TOKEN_END = /[\s{}[\]()<>"'`,;:=|\\]/;
/** Characters that form a token of their own. */
const SINGLE_CHARACTER_TOKEN = /[{}[\]()"'`,;:=|>]/;
/** Characters that are blank space inside a line. */
const LINE_SPACE = /[ \t\f\v ]/;
/** The longest token a problem without an end marks, in characters. */
const MAX_TOKEN_LENGTH = 200;
/** The most problems whose ranges are drawn. */
const MAX_DRAWN_PROBLEMS = 500;
/** The text a stub mark holds: one space, on an empty line or at the end of the code. */
const STUB_TEXT = ' ';
/** The class of the wavy line under a range. */
const UNDERLINE_CLASS = 'underline';
/** Characters escaped in the layer's text. */
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/**
 * A problem as the marks layer reads it.
 * @typedef {Object} ProblemMark
 * @property {number} start - the offset in the code where the problem starts.
 * @property {number} [end] - the offset after its last character; missing, null or not after
 *   start for a problem that marks the token at start.
 * @property {string} kind - "error" or "err" for an error, "schema" for a schema problem, any
 *   other kind for a note.
 */

/**
 * A range of the code with its mark class.
 * @typedef {Object} MarkRange
 * @property {number} start - the offset of its first character.
 * @property {number} end - the offset after its last character; equal to start for a stub.
 * @property {string} className - "err", "schema", "warn", or the class of a further area ("sel").
 */

/**
 * The options of buildMarksHtml().
 * @typedef {Object} MarksOptions
 * @property {Array<[number, number, string]>} [areas] - further areas with a background, each
 *   [start, end, class] (the selected element: "sel"); where an area and a problem line overlap,
 *   the one that starts first is kept.
 * @property {boolean} [lines] - false to draw the wavy lines only, without line backgrounds
 *   (for an editor that draws the backgrounds itself); default true.
 */

/**
 * Returns the HTML of the marks layer: the code as text, each line with a problem in a <mark>
 * with the problem's class, and each problem's range in a <span class="underline …">.
 * @param {string} code - the code shown in the code view.
 * @param {ProblemMark[]} problems - the problems, in any order.
 * @param {MarksOptions} [options] - further areas and whether line backgrounds are drawn.
 * @returns {string} the HTML of the layer, ending in a line break like the code view's layers.
 */
export function buildMarksHtml(code, problems, options = {}) {
    const underlines = buildUnderlines(code, problems);
    const areas = buildAreas(code, underlines, options);
    const points = collectBoundaries(code, underlines, areas);
    let html = '', openArea = null, openLine = '';
    for (let index = 0; index < points.length; index++) {
        const point = points[index];
        const tags = buildPointTags(underlines, areas, point, openArea);
        if (tags.html && openLine) { html += '</span>'; openLine = ''; }
        html += tags.html;
        openArea = tags.openArea;
        if (index + 1 === points.length) break;
        const className = getUnderlineClassAt(underlines, point);
        if (className !== openLine) {
            if (openLine) html += '</span>';
            if (className) html += `<span class="${UNDERLINE_CLASS} ${className}">`;
            openLine = className;
        }
        html += escapeLayerText(code.slice(point, points[index + 1]));
    }
    if (openLine) html += '</span>';
    if (openArea) html += '</mark>';
    return html + '\n';
}

/**
 * Returns the tags at a boundary: the stubs there, the end of the open area, the empty areas
 * there and the start of an area.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {MarkRange[]} areas - the areas with a background.
 * @param {number} point - the offset of the boundary.
 * @param {?MarkRange} openArea - the area open before the boundary.
 * @returns {{html: string, openArea: ?MarkRange}} the tags, "" for none, and the area open after them.
 */
function buildPointTags(underlines, areas, point, openArea) {
    let html = buildStubsHtml(underlines, areas, point), area = openArea;
    if (area && area.end === point) { html += '</mark>'; area = null; }
    html += buildEmptyAreasHtml(underlines, areas, point);
    const opening = areas.find(candidate => candidate.start === point && candidate.end > point);
    if (opening) { html += `<mark class="${opening.className}">`; area = opening; }
    return { html, openArea: area };
}

/**
 * Returns the range a problem marks and a click on it selects: its own range when it has an
 * end, else the token at its start.
 * @param {string} code - the code.
 * @param {number} start - the offset where the problem starts.
 * @param {number|null} [end] - the offset after its last character, if the check knows it.
 * @returns {{start: number, end: number}} the range; start equals end for a stub on an empty
 *   line or at the end of the code.
 */
export function getProblemRange(code, start, end) {
    const from = Math.max(0, Math.min(Number(start) || 0, code.length));
    if (Number.isFinite(end) && end > from) return { start: from, end: Math.min(end, code.length) };
    const tokenEnd = getTokenEnd(code, from);
    if (tokenEnd > from) return { start: from, end: tokenEnd };
    if (from > getLineStartOf(code, from)) return { start: from - 1, end: from };
    return { start: from, end: from };
}

/**
 * Returns where the token at an offset ends: a word, number or command runs up to the next
 * space or delimiter; a bracket, quote, separator or blank stands alone.
 * @param {string} code - the code.
 * @param {number} start - the offset of the token's first character.
 * @returns {number} the offset after the token; start itself at a line break or the end of the code.
 */
export function getTokenEnd(code, start) {
    const character = code[start];
    if (character === undefined || character === '\n' || character === '\r') return start;
    if (LINE_SPACE.test(character) || SINGLE_CHARACTER_TOKEN.test(character)) return start + 1;
    const limit = Math.min(code.length, start + MAX_TOKEN_LENGTH);
    let end = start + 1;
    while (end < limit && !TOKEN_END.test(code[end])) end++;
    return end;
}

/**
 * Returns the line and column of an offset in the code.
 * @param {string} code - the code.
 * @param {number} offset - the offset, 0-based.
 * @returns {{line: number, column: number}} the line and the column, both 1-based.
 */
export function getCodePlace(code, offset) {
    const place = Math.max(0, Math.min(offset, code.length));
    let line = 1;
    for (let index = code.indexOf('\n'); index >= 0 && index < place; index = code.indexOf('\n', index + 1)) line++;
    return { line, column: place - getLineStartOf(code, place) + 1 };
}

/**
 * Returns the place of an offset as the problem list shows it.
 * @param {string} code - the code.
 * @param {number} offset - the offset, 0-based.
 * @returns {string} "Line L, column C" (translated by the language packs).
 */
export function formatProblemPlace(code, offset) {
    const { line, column } = getCodePlace(code, offset);
    return formatPlace(line, column);
}

/**
 * Returns a line and column as the problem list shows them, for an editor that knows them
 * from an index of its lines.
 * @param {number} line - the line, 1-based.
 * @param {number} column - the column, 1-based.
 * @returns {string} "Line L, column C" (translated by the language packs).
 */
export function formatPlace(line, column) {
    return `Line ${line}, column ${column}`;
}

/**
 * Returns the offset of a line and column, for checks that count lines: without a column the
 * first character of the line that is not blank.
 * @param {string} code - the code.
 * @param {number} lineIndex - the line, 0-based.
 * @param {number|null} [columnIndex] - the column, 0-based, if the check knows it.
 * @returns {number} the offset; past the last line the end of the code.
 */
export function getOffsetByLine(code, lineIndex, columnIndex) {
    let lineStart = 0;
    for (let line = 0; line < lineIndex; line++) {
        const lineEnd = code.indexOf('\n', lineStart);
        if (lineEnd < 0) return code.length;
        lineStart = lineEnd + 1;
    }
    return getOffsetInLine(code, lineStart, columnIndex);
}

/**
 * Returns the ranges and places of problems that a check gives by line, for checks that count
 * lines; the line starts are found once for all of them.
 * @param {string} code - the code.
 * @param {Array<{line: number, column?: ?number, endColumn?: ?number}>} places - each problem's
 *   line (0-based) and, when the check knows them, its first column and the column after its
 *   last character on that line (0-based).
 * @returns {Array<{start: number, end: ?number, line: number, column: number}>} per problem the
 *   offsets (end null without an end column) and the 1-based line and column of its start.
 */
export function getProblemRangesByLine(code, places) {
    const lineStarts = [0];
    for (let index = code.indexOf('\n'); index >= 0; index = code.indexOf('\n', index + 1)) lineStarts.push(index + 1);
    return places.map(place => {
        const lineIndex = Math.min(Math.max(0, place.line), lineStarts.length - 1);
        const lineStart = place.line >= lineStarts.length ? code.length : lineStarts[lineIndex];
        const start = getOffsetInLine(code, lineStart, place.column);
        const end = Number.isFinite(place.endColumn) ? getOffsetInLine(code, lineStart, place.endColumn) : null;
        return { start, end, line: lineIndex + 1, column: start - lineStarts[lineIndex] + 1 };
    });
}

/**
 * Returns the offset of a column in the line that starts at an offset: without a column the
 * first character that is not blank.
 * @param {string} code - the code.
 * @param {number} lineStart - the offset of the line's first character.
 * @param {number|null} [columnIndex] - the column, 0-based, if known.
 * @returns {number} the offset, inside the line.
 */
function getOffsetInLine(code, lineStart, columnIndex) {
    let lineEnd = code.indexOf('\n', lineStart);
    if (lineEnd < 0) lineEnd = code.length;
    if (Number.isFinite(columnIndex)) return Math.min(lineStart + Math.max(0, columnIndex), lineEnd);
    let first = lineStart;
    while (first < lineEnd && LINE_SPACE.test(code[first])) first++;
    return first < lineEnd ? first : lineStart;
}

/**
 * Returns where the line holding an offset starts.
 * @param {string} code - the code.
 * @param {number} offset - the offset.
 * @returns {number} the offset of the line's first character.
 */
function getLineStartOf(code, offset) {
    return offset > 0 ? code.lastIndexOf('\n', offset - 1) + 1 : 0;
}

/**
 * Returns the mark class of a problem's kind.
 * @param {string} kind - the kind: "error" or "err", "schema", or a note's kind.
 * @returns {string} "err", "schema" or "warn".
 */
export function getMarkClass(kind) {
    if (kind === 'error' || kind === 'err') return 'err';
    return kind === 'schema' ? 'schema' : 'warn';
}

/**
 * Returns the ranges of the wavy lines, one per problem, in code order; of more problems than
 * are drawn, the most serious ones are kept.
 * @param {string} code - the code.
 * @param {ProblemMark[]} problems - the problems.
 * @returns {MarkRange[]} the ranges with their classes.
 */
function buildUnderlines(code, problems) {
    const classed = problems.map(problem => ({ problem, className: getMarkClass(problem.kind) }));
    if (classed.length > MAX_DRAWN_PROBLEMS) classed.sort((first, second) => getClassRank(first.className) - getClassRank(second.className));
    return classed.slice(0, MAX_DRAWN_PROBLEMS)
        .map(({ problem, className }) => ({ ...getProblemRange(code, problem.start, problem.end), className }))
        .sort((first, second) => first.start - second.start);
}

/**
 * Returns the areas with a background: the lines where problems start (the most serious
 * problem's class) and the further areas, in code order; an area that overlaps an earlier one
 * is left out.
 * @param {string} code - the code.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {MarksOptions} options - the further areas and whether line backgrounds are drawn.
 * @returns {MarkRange[]} the areas, without overlaps.
 */
function buildAreas(code, underlines, options) {
    const areas = (options.areas || []).map(([start, end, className]) => ({ start, end, className }));
    if (options.lines !== false) areas.push(...buildLineAreas(code, underlines));
    areas.sort((first, second) => first.start - second.start);
    const kept = [];
    for (const area of areas) {
        const previous = kept[kept.length - 1];
        if (!previous || area.start >= previous.end && area.start > previous.start) kept.push(area);
    }
    return kept;
}

/**
 * Returns one area per line on which a problem starts, with the most serious problem's class.
 * @param {string} code - the code.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @returns {MarkRange[]} the line areas, without the line break.
 */
function buildLineAreas(code, underlines) {
    const byLineStart = new Map();
    for (const underline of underlines) {
        const lineStart = getLineStartOf(code, underline.start);
        const known = byLineStart.get(lineStart);
        if (known && getClassRank(known.className) <= getClassRank(underline.className)) continue;
        let lineEnd = code.indexOf('\n', lineStart);
        if (lineEnd < 0) lineEnd = code.length;
        byLineStart.set(lineStart, { start: lineStart, end: lineEnd, className: underline.className });
    }
    return [...byLineStart.values()];
}

/**
 * Returns the offsets where a mark or a wavy line starts or ends, in order, from the start to the
 * end of the code.
 * @param {string} code - the code.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {MarkRange[]} areas - the areas with a background.
 * @returns {number[]} the offsets, each once.
 */
function collectBoundaries(code, underlines, areas) {
    const points = new Set([0, code.length]);
    for (const range of [...underlines, ...areas]) { points.add(range.start); points.add(range.end); }
    return [...points].sort((first, second) => first - second);
}

/**
 * Returns the stubs of problems that mark no character at an offset outside an empty area.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {MarkRange[]} areas - the areas with a background.
 * @param {number} point - the offset.
 * @returns {string} the HTML of the stub, "" when there is none.
 */
function buildStubsHtml(underlines, areas, point) {
    if (areas.some(area => area.start === point && area.end === point)) return '';
    const className = getStubClassAt(underlines, point);
    return className ? `<span class="${UNDERLINE_CLASS} ${className}">${STUB_TEXT}</span>` : '';
}

/**
 * Returns the areas without characters at an offset (an empty line with a problem), each as a
 * mark holding one space, with the wavy stub of a problem there.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {MarkRange[]} areas - the areas with a background.
 * @param {number} point - the offset.
 * @returns {string} the HTML of the marks, "" when there are none.
 */
function buildEmptyAreasHtml(underlines, areas, point) {
    const emptyArea = areas.find(area => area.start === point && area.end === point);
    if (!emptyArea) return '';
    const className = getStubClassAt(underlines, point);
    const content = className ? `<span class="${UNDERLINE_CLASS} ${className}">${STUB_TEXT}</span>` : STUB_TEXT;
    return `<mark class="${emptyArea.className}">${content}</mark>`;
}

/**
 * Returns the class of the most serious problem whose range covers an offset.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {number} offset - the offset.
 * @returns {string} the class, "" when no range covers it.
 */
function getUnderlineClassAt(underlines, offset) {
    return getMostSeriousClass(underlines.filter(range => range.start <= offset && offset < range.end));
}

/**
 * Returns the class of the most serious stub (a range without characters) at an offset.
 * @param {MarkRange[]} underlines - the problems' ranges.
 * @param {number} offset - the offset.
 * @returns {string} the class, "" when there is no stub there.
 */
function getStubClassAt(underlines, offset) {
    return getMostSeriousClass(underlines.filter(range => range.start === offset && range.end === offset));
}

/**
 * Returns the most serious class among ranges.
 * @param {MarkRange[]} ranges - the ranges.
 * @returns {string} the class, "" for no ranges.
 */
function getMostSeriousClass(ranges) {
    let best = '';
    for (const range of ranges) if (!best || getClassRank(range.className) < getClassRank(best)) best = range.className;
    return best;
}

/**
 * Returns the rank of a mark class: 0 for the most serious.
 * @param {string} className - "err", "schema" or "warn".
 * @returns {number} the rank.
 */
function getClassRank(className) {
    const rank = CLASS_ORDER.indexOf(className);
    return rank < 0 ? CLASS_ORDER.length : rank;
}

/**
 * Returns text made safe for the layer's HTML.
 * @param {string} text - the text.
 * @returns {string} the escaped text.
 */
function escapeLayerText(text) {
    return text.replace(/[&<>"]/g, character => HTML_ESCAPES[character]);
}
