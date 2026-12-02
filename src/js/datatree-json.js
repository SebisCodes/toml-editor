/**
 * The JSON reader of the data tree: reads JSON and keeps the place of every
 * key and value in the code. JSON with comments and JSON5 are read too, with
 * a note that they are not plain JSON. JSON Lines (.jsonl, .ndjson) hold one
 * value per line, each line a document of the model.
 *
 * parseJson runs these steps:
 * 1. skip white space and comments, then read one value (string, number,
 *    true / false / null, or an object or array with its entries);
 * 2. note every JSON5 / JSON-with-comments feature once, with its range;
 * 3. note a syntax error with its range and read on wherever the place of the
 *    next value is clear (a bad escape, a control character, a string left
 *    open at the end of its line, a number with a leading 0, a word without
 *    quotes, a missing or doubled comma, a missing ":", a closing bracket of
 *    the other kind, a container left open at the end), up to MAX_ERRORS;
 * 4. stop at an error that leaves no clear place to go on (an unclosed
 *    comment, a string open at the end of the text, too deep nesting), close
 *    the containers still open at that place and mark the model as broken.
 *
 * The reader is one closure over its position in the code, so the file keeps
 * the whole JSON grammar together.
 */

import { MAX_DEPTH, createNode } from './datatree-core.js?v=4';

/** The notes for features that are not plain JSON, each said once per document. */
const NOTES = {
    comment: 'Comments are not part of plain JSON (JSON with comments) - "Format" writes plain JSON without them',
    trailing: 'A comma after the last entry is not allowed in plain JSON - "Format" removes it',
    quote: 'Single quotes are JSON5, not plain JSON - "Format" writes double quotes',
    ident: 'Keys without quotes are JSON5, not plain JSON - "Format" adds the quotes',
    number5: 'This number is written as in JSON5 (hexadecimal, Infinity, NaN, a + sign or a point at the start or end) - plain JSON does not allow it',
    escape5: 'This escape (\\\', \\v, \\0 or \\x) is JSON5, not plain JSON',
    continued: 'A string continued on the next line with \\ is JSON5, not plain JSON',
};
const NOTE_TEXTS = new Set(Object.values(NOTES));
/** The dialects by level: a note of level 1 makes JSON with comments, of level 2 JSON5. */
const DIALECTS = ['json', 'jsonc', 'json5'];
const DIALECT_LEVELS = { json: 0, jsonc: 1, json5: 2 };
const LEVEL_COMMENTS = 1;
const LEVEL_JSON5 = 2;
/** How many lines looksLikeJsonl reads at most, and how many complete lines make JSON Lines. */
const JSONL_PROBE_LINES = 50;
const JSONL_PROBE_HITS = 2;
/** How many characters of a key or word a message quotes. */
const KEY_QUOTE_LENGTH = 60;
const WORD_QUOTE_LENGTH = 40;
/** The most errors one document reports; the reading stops at the next one. */
const MAX_ERRORS = 50;
/** The length of \uXXXX and \xXX after the backslash and the letter. */
const UNICODE_DIGITS = 4;
const HEX_ESCAPE_LENGTH = 4;

const IDENTIFIER = /[A-Za-z_$À-￿][\w$À-￿]*/y;
const NUMBER = /[+-]?(?:Infinity|NaN|0[xX][0-9a-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/y;
/** A number as plain JSON writes it. */
export const STRICT_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const PLAIN_RUN = { '"': /[^"\\\u0000-\u001f]+/y, "'": /[^'\\\u0000-\u001f]+/y };
const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
/** Text written without quotes where a value stands: up to the next comma, bracket or line end. */
const UNQUOTED_RUN = /[^,\]}\r\n]*/y;
/** Text written without quotes where a key stands: up to the next ":", comma, bracket or line end. */
const UNQUOTED_KEY_RUN = /[^:,\]}\r\n]*/y;
/** A word, number or other token that a comma should come before. */
const TOKEN_RUN = /[\w$+\-.]+/y;
/** Words of other languages that stand for true, false or null. */
const LITERAL_WORDS = { true: 'true', false: 'false', null: 'null', none: 'null', nil: 'null', undefined: 'null' };
/** The opening bracket of each closing one. */
const OPENERS = { '}': '{', ']': '[' };

/**
 * Options of parseJson.
 * @typedef {object} JsonOptions
 * @property {boolean} [line] - the text is one line of JSON Lines (other messages, no "empty" note).
 */

/**
 * Reads JSON (also with comments and JSON5) into a model with the place of every value.
 * @param {string} src - the code.
 * @param {number} [from] - where to start reading (one line of JSON Lines).
 * @param {number} [to] - where to stop reading.
 * @param {JsonOptions} [opts] - options.
 * @returns {DataModel} the model with one document; `broken` after a syntax error.
 */
export function parseJson(src, from = 0, to = src.length, opts = {}) {
    const end = to;
    let index = from, dialect = 0, comments = 0, count = 0, errors = 0;
    /** True after a string was cut at the end of its line: its missing quote often took the comma with it. */
    let stringCut = false;
    /** The value at the top, kept when the reading stops after it. */
    let documentRoot = null;
    const problems = [], said = new Set(), open = [];
    const STOP = {};

    /**
     * Notes a feature that is not plain JSON, once per kind, and raises the dialect.
     * @param {string} kind - the key in NOTES.
     * @param {number} pos - the offset of the feature.
     * @param {number} level - LEVEL_COMMENTS or LEVEL_JSON5.
     * @param {number} [noteEnd] - the offset where the feature ends.
     * @returns {void}
     */
    const addNote = (kind, pos, level, noteEnd = pos + 1) => {
        if (level > dialect) dialect = level;
        if (said.has(kind)) return;
        said.add(kind);
        problems.push({ pos, end: noteEnd, kind: 'warn', msg: NOTES[kind] });
    };
    /**
     * Records a syntax error after which the reading goes on; the error after MAX_ERRORS stops it.
     * @param {number} pos - the offset of the error.
     * @param {string} msg - the message.
     * @param {number} [errorEnd] - the offset where the marked part ends.
     * @returns {void}
     * @throws {object} STOP when the document has MAX_ERRORS errors.
     */
    const addError = (pos, msg, errorEnd = pos + 1) => {
        problems.push({ pos, end: getMarkEnd(pos, errorEnd), kind: 'error', msg });
        if (++errors >= MAX_ERRORS) throw STOP;
    };
    /**
     * Records a syntax error and stops the reading.
     * @param {number} pos - the offset of the error.
     * @param {string} msg - the message.
     * @param {number} [errorEnd] - the offset where the marked part ends.
     * @returns {never} never returns.
     * @throws {object} STOP, caught at the end of parseJson.
     */
    const stopParsing = (pos, msg, errorEnd = pos + 1) => { problems.push({ pos, end: getMarkEnd(pos, errorEnd), kind: 'error', msg }); throw STOP; };
    /**
     * Returns the end of a marked range; a place on a line break or at the end of the text is
     * empty, so the mark stands at the end of the line.
     * @param {number} pos - where the range starts.
     * @param {number} rangeEnd - where it ends.
     * @returns {number} the end, pos itself for an empty range.
     */
    const getMarkEnd = (pos, rangeEnd) => (pos >= end || src[pos] === '\n' || src[pos] === '\r' ? pos : Math.max(pos, rangeEnd));
    /**
     * Describes what stands at a place, for a message.
     * @param {number} pos - the offset.
     * @returns {string} the quoted character, or the end of the line or text.
     */
    const formatFoundToken = pos => (pos >= end ? (opts.line ? 'the end of the line' : 'the end of the text') : `"${String.fromCodePoint(src.codePointAt(pos))}"`);
    /**
     * Tells whether a character is white space between JSON tokens.
     * @param {string} char - one character.
     * @returns {boolean} true for space, line breaks, tab, BOM and no-break space.
     */
    const isSpace = char => char === ' ' || char === '\n' || char === '\t' || char === '\r' || char === '﻿' || char === ' ' || char === ' ' || char === ' ';
    /**
     * Returns where the line of a place ends (before its line break), within the text read.
     * @param {number} pos - the offset.
     * @returns {number} the offset of the line break, or the end of the text read.
     */
    const getLineEndAt = pos => {
        let lineEnd = pos;
        while (lineEnd < end && src[lineEnd] !== '\n' && src[lineEnd] !== '\r') lineEnd++;
        return lineEnd;
    };
    /**
     * Returns the 1-based line of a place in the code.
     * @param {number} pos - the offset.
     * @returns {number} the line.
     */
    const getLineNumberAt = pos => src.slice(0, pos).split('\n').length;
    /**
     * Returns where a run of a sticky pattern at a place ends.
     * @param {RegExp} pattern - a sticky pattern.
     * @param {number} pos - the offset.
     * @returns {number} the end of the run, pos when the pattern finds none.
     */
    const getRunEnd = (pattern, pos) => {
        pattern.lastIndex = pos;
        const match = pattern.exec(src);
        return match ? Math.min(pos + match[0].length, end) : pos;
    };
    /**
     * Returns where the token at a place ends: a string up to its closing quote on the line, a
     * word or number to its last character, any other character alone.
     * @param {number} pos - the offset.
     * @returns {number} the end of the token.
     */
    const getTokenEnd = pos => {
        const char = src[pos];
        if (char === '"' || char === "'") {
            const lineEnd = getLineEndAt(pos);
            for (let close = pos + 1; close < lineEnd; close++) {
                if (src[close] === '\\') close++;
                else if (src[close] === char) return close + 1;
            }
            return lineEnd;
        }
        return Math.max(getRunEnd(TOKEN_RUN, pos), pos + 1);
    };

    /**
     * Moves past white space and comments.
     * @returns {void}
     */
    function moveOverSpace() {
        for (;;) {
            while (index < end && isSpace(src[index])) index++;
            if (src[index] === '/' && src[index + 1] === '/' && index < end) { comments++; addNote('comment', index, LEVEL_COMMENTS, getLineEndAt(index)); index = getLineEndAt(index); continue; }
            if (src[index] === '/' && src[index + 1] === '*' && index < end) {
                comments++;
                const close = src.indexOf('*/', index + 2);
                if (close < 0 || close >= end) stopParsing(index, 'This comment /* is never closed with */', index + 2);
                addNote('comment', index, LEVEL_COMMENTS, close + 2);
                index = close + 2;
                continue;
            }
            return;
        }
    }

    /**
     * Reads a quoted string at the current place. A string still open at the end of its line is
     * reported and ends there, so the reading goes on with the next line.
     * @returns {{value: string, start: number, end: number}} the text and its place with the quotes.
     */
    function readString() {
        const quote = src[index], start = index;
        index++;
        let text = '';
        const run = PLAIN_RUN[quote];
        for (;;) {
            run.lastIndex = index;
            const plain = run.exec(src);
            if (plain) { text += plain[0]; index = Math.min(index + plain[0].length, end); }
            if (index >= end) stopParsing(start, `This string is never closed - a ${quote} is missing`, getLineEndAt(start));
            const char = src[index];
            if (char === quote) { index++; addQuoteNote(quote, start); return { value: text, start, end: index }; }
            if (char === '\\') { text += readEscape(); continue; }
            if (char === '\n' || char === '\r') {
                addError(start, `This string is not closed before the end of the line - add the closing ${quote} (a line break inside a string is written as \\n)`, index);
                stringCut = true;
                addQuoteNote(quote, start);
                return { value: text, start, end: index };
            }
            addError(index, char === '\t' ? 'A tab inside a string must be written as \\t' : 'A control character inside a string must be written as \\u0000 … \\u001f');
            text += char;
            index++;
        }
    }

    /**
     * Notes a string in single quotes, read up to the current place, as JSON5.
     * @param {string} quote - the opening quote.
     * @param {number} start - where the opening quote stands.
     * @returns {void}
     */
    function addQuoteNote(quote, start) {
        if (quote === "'") addNote('quote', start, LEVEL_JSON5, index);
    }

    /**
     * Reads one escape sequence at the current backslash; a wrong one is reported and stands for
     * its letter.
     * @returns {string} the characters it stands for (empty for a continued line).
     */
    function readEscape() {
        if (index + 1 >= end) { index++; return ''; }
        const code = src[index + 1];
        if (code in ESCAPES) { index += 2; return ESCAPES[code]; }
        if (code === 'u') return readUnicodeEscape();
        if (code === '\n' || code === '\r' || code === ' ' || code === ' ') {
            addNote('continued', index, LEVEL_JSON5, index + 2);
            index += 2;
            if (code === '\r' && src[index] === '\n') index++;
            return '';
        }
        if (code === "'" || code === 'v' || code === '0') { addNote('escape5', index, LEVEL_JSON5, index + 2); index += 2; return code === 'v' ? '\v' : code === '0' ? '\0' : "'"; }
        if (code === 'x' && index + HEX_ESCAPE_LENGTH <= end && /^[0-9a-fA-F]{2}$/.test(src.slice(index + 2, index + HEX_ESCAPE_LENGTH))) {
            addNote('escape5', index, LEVEL_JSON5, index + HEX_ESCAPE_LENGTH);
            const char = String.fromCharCode(parseInt(src.slice(index + 2, index + HEX_ESCAPE_LENGTH), 16));
            index += HEX_ESCAPE_LENGTH;
            return char;
        }
        addError(index, `Unknown escape \\${code} in a string - write \\\\ for a backslash`, index + 2);
        index += 2;
        return code;
    }

    /**
     * Reads a \uXXXX escape at the current backslash; one with fewer than four hexadecimal
     * digits is reported and stands for nothing.
     * @returns {string} the character it stands for.
     */
    function readUnicodeEscape() {
        const digits = /^[0-9a-fA-F]*/.exec(src.slice(index + 2, Math.min(index + 2 + UNICODE_DIGITS, end)))[0];
        if (digits.length < UNICODE_DIGITS) {
            addError(index, '\\u needs four hexadecimal digits, e.g. \\u00e9', index + 2 + digits.length);
            index += 2 + digits.length;
            return '';
        }
        index += 2 + UNICODE_DIGITS;
        return String.fromCharCode(parseInt(digits, 16));
    }

    /**
     * Reads one value at the current place (after white space).
     * @returns {DataNode} the value's node.
     */
    function readValue() {
        moveOverSpace();
        const start = index, char = src[index];
        if (index >= end) {
            if (open.length) return createMissingValue();        // the container reports that it is never closed
            stopParsing(index, 'A value is missing');
        }
        if (char === '{' || char === '[') return readContainer(char);
        if (char === '"' || char === "'") {
            const text = readString(), node = createNode('string', start);
            node.value = text.value;
            node.end = text.end;
            count++;
            return node;
        }
        if (open.length && (char === ',' || char === '}' || char === ']')) { addError(index, 'A value is missing here'); return createMissingValue(); }
        return readNumber(start) || readWord(start) || readUnquotedValue(start);
    }

    /**
     * Creates the null node of a value that is missing at the current place.
     * @returns {DataNode} the node, empty at the current place.
     */
    function createMissingValue() {
        const node = createNode('null', index);
        node.value = null;
        node.end = index;
        return node;
    }

    /**
     * Reads a number at the current place; a leading 0 is reported and the number read.
     * @param {number} start - the offset of the value.
     * @returns {DataNode|null} the number's node, null when no number stands here.
     */
    function readNumber(start) {
        NUMBER.lastIndex = index;
        const match = NUMBER.exec(src);
        if (!match || /[\w$]/.test(src[index + match[0].length] || '')) return null;
        const text = match[0];
        if (!STRICT_NUMBER.test(text)) {
            if (/^-?0\d/.test(text)) addError(index, 'A number cannot start with 0 - write it without the leading 0', index + text.length);
            else addNote('number5', index, LEVEL_JSON5, index + text.length);
        }
        const node = createNode('number', start);
        const sign = text[0] === '-' ? -1 : 1, body = text.replace(/^[+-]/, '');
        node.value = /^0x/i.test(body) ? sign * parseInt(body, 16) : Number(text);
        node.raw = text;
        node.end = index += text.length;
        count++;
        return node;
    }

    /**
     * Reads true, false or null at the current place.
     * @param {number} start - the offset of the value.
     * @returns {DataNode|null} the node, null when no such word stands here.
     */
    function readWord(start) {
        IDENTIFIER.lastIndex = index;
        const match = IDENTIFIER.exec(src);
        if (!match || (match[0] !== 'true' && match[0] !== 'false' && match[0] !== 'null')) return null;
        const word = match[0];
        const node = createNode(word === 'null' ? 'null' : 'boolean', start);
        node.value = word === 'null' ? null : word === 'true';
        node.end = index += word.length;
        count++;
        return node;
    }

    /**
     * Reads text written without quotes where a value stands (up to the next comma, bracket or
     * line end), reports it with the remedy and keeps it as a string.
     * @param {number} start - the offset of the value.
     * @returns {DataNode} the string's node.
     */
    function readUnquotedValue(start) {
        let runEnd = getRunEnd(UNQUOTED_RUN, index);
        while (runEnd > index + 1 && (src[runEnd - 1] === ' ' || src[runEnd - 1] === '\t')) runEnd--;
        if (runEnd <= index) runEnd = index + 1;
        const word = src.slice(index, runEnd);
        addError(index, getUnquotedMessage(word), runEnd);
        const node = createNode('string', start);
        node.value = word;
        node.end = index = runEnd;
        count++;
        return node;
    }

    /**
     * Returns the message for text without quotes where a value stands.
     * @param {string} word - the text.
     * @returns {string} the message with its remedy.
     */
    function getUnquotedMessage(word) {
        const literal = LITERAL_WORDS[word.toLowerCase()];
        if (literal && word.toLowerCase() === literal) return `JSON writes ${literal} in small letters - change "${word}" to "${literal}"`;
        if (literal) return `"${word}" is not a JSON value - write null`;
        if (/[\p{L}\p{N}]/u.test(word)) return `Unexpected "${word.slice(0, WORD_QUOTE_LENGTH)}" - a string needs quotes; other values are numbers, true, false or null`;
        return `A value is expected here - found ${formatFoundToken(index)}`;
    }

    /**
     * Reads an object or array with all its entries; the errors inside are reported and the
     * reading goes on to its closing bracket.
     * @param {string} char - '{' or '['.
     * @returns {DataNode} the container's node.
     */
    function readContainer(char) {
        if (open.length >= MAX_DEPTH) stopParsing(index, `The data is nested more than ${MAX_DEPTH} levels deep - the editor reads at most ${MAX_DEPTH}`, index + 1);
        const node = createNode(char === '{' ? 'object' : 'array', index);
        node.entries = [];
        count++;
        const close = char === '{' ? '}' : ']';
        const keys = char === '{' ? new Map() : null;
        open.push(node);
        index++;
        let comma = -1;
        for (;;) {
            moveOverSpace();
            if (src[index] === close) { if (comma >= 0) addNote('trailing', comma, LEVEL_COMMENTS); index++; break; }
            if (index >= end) { addError(node.start, `This ${char} is never closed - a ${close} is missing`, node.start + 1); break; }
            if (src[index] in OPENERS) { if (closeAtOtherBracket(node, close)) break; continue; }
            if (src[index] === ',') { addError(index, keys ? 'One comma too many - an entry is missing here' : 'One comma too many - a value is missing here'); index++; continue; }
            readEntry(node, keys);
            comma = -1;
            const afterCutString = stringCut;
            stringCut = false;
            moveOverSpace();
            if (src[index] === ',') { comma = index; index++; continue; }
            if (src[index] === close) { index++; break; }
            if (index >= end) { addError(node.start, `This ${char} is never closed - a ${close} is missing`, node.start + 1); break; }
            if (src[index] in OPENERS) {
                if (closeAtOtherBracket(node, close)) break;
                moveOverSpace();
                if (src[index] === ',') { comma = index; index++; }
                continue;
            }
            if (/["'{[\w$+\-.]/.test(src[index])) { if (!afterCutString) addError(index, 'A comma is missing between the entries', getTokenEnd(index)); continue; }
            addError(index, `"," or "${close}" is expected here - found ${formatFoundToken(index)}`);
            index++;
        }
        node.end = index;
        open.pop();
        return node;
    }

    /**
     * Reads one entry of an object (key, ":" and value) or of an array (a value) into a container.
     * @param {DataNode} node - the object or array.
     * @param {Map<string, DataEntry>|null} keys - the keys of the object so far, null for an array.
     * @returns {void}
     */
    function readEntry(node, keys) {
        const entry = { key: node.entries.length, start: index, node: null, parent: node, index: node.entries.length };
        const hasValue = keys ? readEntryKey(entry, keys) : true;
        node.entries.push(entry);
        entry.node = hasValue ? readValue() : createMissingValue();
        entry.node.entry = entry;
    }

    /**
     * Handles a closing bracket of the other kind at the current place: when it closes a
     * container further out, the current one lacks its own bracket and ends here; otherwise the
     * bracket has no opening one and is passed over. Returns whether the current container ends.
     * @param {DataNode} node - the container being read.
     * @param {string} close - its own closing bracket.
     * @returns {boolean} true when the current container ends before the bracket.
     */
    function closeAtOtherBracket(node, close) {
        const found = src[index], opener = OPENERS[found];
        const outer = open.slice(0, -1).some(container => (container.type === 'object' ? '{' : '[') === opener);
        if (outer) {
            addError(index, `A "${close}" is missing before this "${found}" - the "${OPENERS[close]}" on line ${getLineNumberAt(node.start)} is never closed`);
            return true;
        }
        addError(index, `This "${found}" has no opening "${opener}" - remove it`);
        index++;
        return false;
    }

    /**
     * Reads the key and the ":" of an object entry; notes a key that is twice in the object.
     * A key without quotes that is no name, and a missing ":", are reported and read on.
     * @param {DataEntry} entry - the entry to fill in.
     * @param {Map<string, DataEntry>} keys - the keys of the object so far.
     * @returns {boolean} true when a value follows the key, false when it is missing as well.
     */
    function readEntryKey(entry, keys) {
        if (src[index] === '"' || src[index] === "'") {
            const text = readString();
            entry.key = text.value;
            entry.keyStart = text.start;
            entry.keyEnd = text.end;
            if (stringCut) { keys.set(entry.key, entry); return false; }      // the key's own line ends it; its error is reported
        } else if (!readUnquotedKey(entry)) { moveOverSpace(); if (src[index] !== ':') return false; }     // its error is reported
        moveOverSpace();
        const hasColon = src[index] === ':';
        if (hasColon) index++;
        else if (index >= end || src[index] === ',' || src[index] === '}' || src[index] === ']') {
            addError(entry.keyStart, `A ":" and a value are missing after the key "${entry.key.slice(0, KEY_QUOTE_LENGTH)}"`, entry.keyEnd);
        } else {
            addError(index, `A ":" is missing after the key "${entry.key.slice(0, KEY_QUOTE_LENGTH)}"`, src[index] === '=' ? index + 1 : getTokenEnd(index));
            if (src[index] === '=') index++;
        }
        if (keys.has(entry.key)) problems.push({ pos: entry.keyStart, end: entry.keyEnd, kind: 'warn', msg: `The key "${entry.key.slice(0, KEY_QUOTE_LENGTH)}" is twice in this object - most programs keep only the last one` });
        keys.set(entry.key, entry);
        return hasColon || !(index >= end || src[index] === ',' || src[index] === '}' || src[index] === ']');
    }

    /**
     * Reads a key written without quotes: a name is a JSON5 note, other text an error that is
     * kept as the key. Returns whether the key is a name (a command that tells how it went on).
     * @param {DataEntry} entry - the entry to fill in.
     * @returns {boolean} true for a name, false for other text reported as an error.
     */
    function readUnquotedKey(entry) {
        IDENTIFIER.lastIndex = index;
        const word = IDENTIFIER.exec(src);
        if (word) {
            addNote('ident', index, LEVEL_JSON5, index + word[0].length);
            entry.key = word[0];
            entry.keyStart = index;
            entry.keyEnd = index += word[0].length;
            entry.bare = true;
            return true;
        }
        let runEnd = getRunEnd(UNQUOTED_KEY_RUN, index);
        while (runEnd > index && (src[runEnd - 1] === ' ' || src[runEnd - 1] === '\t')) runEnd--;
        addError(index, `A key in double quotes is expected here - found ${formatFoundToken(index)}`, Math.max(runEnd, index + 1));
        entry.key = src.slice(index, runEnd);
        entry.keyStart = index;
        entry.keyEnd = index = runEnd;
        return false;
    }

    /**
     * Reads the whole text: one value and nothing after it.
     * @returns {DataNode|null} the root, null for an empty text.
     */
    function readDocument() {
        moveOverSpace();
        if (index >= end) {
            if (!opts.line) problems.push({ pos: 0, end: 0, kind: 'warn', msg: 'The document is empty' });
            return null;
        }
        const node = documentRoot = readValue();
        moveOverSpace();
        if (index < end) addError(index, opts.line ? 'Extra text after the value - a line of JSON Lines holds one value' : 'Extra text after the end of the data - a JSON document has one value at the top (usually an object or an array)', Math.max(getLineEndAt(index), index + 1));
        return node;
    }

    /**
     * Ends the containers still open at the place of the error and drops an entry without value.
     * @returns {void}
     */
    function closeOpenContainers() {
        const at = problems[problems.length - 1].pos;
        for (const node of open) {
            node.end = Math.max(node.start + 1, at);
            const last = node.entries[node.entries.length - 1];
            if (last && !last.node) node.entries.pop();
        }
    }

    let root = null, broken = false;
    try {
        root = readDocument();
    } catch (error) {
        if (error !== STOP) throw error;
        broken = true;
        closeOpenContainers();
        root = documentRoot || open[0] || null;
    }
    if (errors) broken = true;
    problems.sort((a, b) => a.pos - b.pos);
    return { format: 'json', docs: [{ root, start: from, end }], problems, broken, dialect: DIALECTS[dialect], comments, count };
}

/**
 * Reads JSON Lines: one JSON value per line, blank lines skipped.
 * @param {string} src - the code.
 * @returns {DataModel} the model with one document per line and `jsonl: true`.
 */
export function parseJsonl(src) {
    const docs = [], problems = [], said = new Set();
    let count = 0, comments = 0, dialect = 0, line = 0, lineStart = 0;
    for (;;) {
        let lineEnd = src.indexOf('\n', lineStart);
        if (lineEnd < 0) lineEnd = src.length;
        line++;
        const textEnd = src[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
        let first = lineStart;
        while (first < textEnd && (src[first] === ' ' || src[first] === '\t')) first++;
        if (first < textEnd) {
            const lineModel = parseJson(src, lineStart, textEnd, { line: true });
            count += lineModel.count;
            comments += lineModel.comments;
            dialect = Math.max(dialect, DIALECT_LEVELS[lineModel.dialect]);
            for (const problem of lineModel.problems) {
                if (problem.kind === 'warn' && NOTE_TEXTS.has(problem.msg)) { if (said.has(problem.msg)) continue; said.add(problem.msg); }
                problems.push(problem);
            }
            docs.push({ root: lineModel.docs[0].root, start: lineStart, end: textEnd, label: `Line ${line}`, line, broken: lineModel.broken });
        }
        if (lineEnd >= src.length) break;
        lineStart = lineEnd + 1;
    }
    addKeyNote(docs, problems);
    if (!docs.length) problems.push({ pos: 0, end: 0, kind: 'warn', msg: 'The document is empty' });
    problems.sort((a, b) => a.pos - b.pos);
    return { format: 'json', jsonl: true, docs, problems, broken: false, dialect: DIALECTS[dialect], comments, count };
}

/**
 * Adds a note when the records (objects) of JSON Lines do not all have the same keys.
 * @param {DataDocument[]} docs - the lines read.
 * @param {Problem[]} problems - the list that gets the note.
 * @returns {void}
 */
function addKeyNote(docs, problems) {
    const records = docs.filter(doc => doc.root && doc.root.type === 'object' && !doc.broken);
    if (records.length <= 1) return;
    /**
     * Returns the sorted keys of a record as one text.
     * @param {DataDocument} doc - a record.
     * @returns {string} the keys joined.
     */
    const getKeyText = doc => doc.root.entries.map(entry => entry.key).sort().join('\u0000');
    const first = getKeyText(records[0]);
    const other = records.find(doc => getKeyText(doc) !== first);
    if (other) problems.push({ pos: other.start, end: other.start + 1, kind: 'warn', msg: `Not every line has the same keys - line ${other.line} differs from line ${records[0].line}` });
}

/**
 * Tells whether a text looks like JSON Lines: the first two lines with data each hold one complete value.
 * @param {string} src - the code.
 * @returns {boolean} true for JSON Lines.
 */
export function isJsonLines(src) {
    let found = 0, lineStart = 0;
    for (let lines = 0; lines < JSONL_PROBE_LINES && lineStart < src.length; lines++) {
        let lineEnd = src.indexOf('\n', lineStart);
        if (lineEnd < 0) lineEnd = src.length;
        const textEnd = src[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
        if (src.slice(lineStart, textEnd).trim()) {
            const lineModel = parseJson(src, lineStart, textEnd, { line: true });
            if (lineModel.broken || !lineModel.docs[0].root) return false;
            if (++found === JSONL_PROBE_HITS) return true;
        }
        lineStart = lineEnd + 1;
    }
    return false;
}
