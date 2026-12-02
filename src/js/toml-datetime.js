/**
 * Reading a TOML date, time or date-time at a place of the code, shared by the TOML reader
 * (toml-read.js) and the TOML coloring (toml-highlight.js): its end, its kind, or why it is no
 * valid date or time (TOML 1.0).
 */

/** A date YYYY-MM-DD. */
const DATE = /(\d{4})-(\d{2})-(\d{2})/y;
/** A time HH:MM:SS with an optional fraction. */
const TIME = /(\d{2}):(\d{2}):(\d{2})(\.\d+)?/y;
/** The offset after a time: Z or +HH:MM / -HH:MM. */
const TIME_OFFSET = /[Zz]|[+-](\d{2}):(\d{2})/y;
/** The largest hour, minute and second. */
const MAX_HOUR = 23;
const MAX_MINUTE = 59;
const MAX_SECOND = 59;
/** The days of each month in a common year (February with 28). */
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * A date, a time or both as read by readDateTime().
 * @typedef {object} DateTimeMatch
 * @property {number} end - where it ends.
 * @property {string} [kind] - "offset date-time", "local date-time", "local date" or "local time".
 * @property {string} [bad] - why it is no valid date or time.
 */

/**
 * Returns the number of days of a month.
 * @param {number} year - the year.
 * @param {number} month - the month, 1-based.
 * @returns {number} the days.
 */
function getDaysInMonth(year, month) {
    const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return month === 2 && isLeapYear ? 29 : DAYS_IN_MONTH[month - 1];
}

/**
 * Returns the time (HH:MM:SS with an optional fraction) at a position when it exists.
 * @param {string} text - the code.
 * @param {number} position - where the time starts.
 * @returns {RegExpExecArray|null} the match, null when there is no valid time.
 */
function getTimeMatch(text, position) {
    TIME.lastIndex = position;
    const match = TIME.exec(text);
    if (!match || +match[1] > MAX_HOUR || +match[2] > MAX_MINUTE || +match[3] > MAX_SECOND) return null;
    return match;
}

/**
 * Reads a date, a time or both at a position.
 * @param {string} text - the code.
 * @param {number} position - where it starts.
 * @returns {DateTimeMatch|null} its end and kind, or why it is not valid; null when no date or time starts there.
 */
export function readDateTime(text, position) {
    DATE.lastIndex = position;
    const date = DATE.exec(text);
    if (date) return readDateAndTime(text, date);
    if (/^\d{2}:\d{2}/.test(text.slice(position, position + 5))) {
        const time = getTimeMatch(text, position);
        if (!time) return { bad: /^\d{2}:\d{2}(?!:\d{2})/.test(text.slice(position, position + 8)) ? 'A time needs seconds in TOML 1.0 (HH:MM:SS)' : 'This time does not exist', end: position + 5 };
        return { end: position + time[0].length, kind: 'local time' };
    }
    return null;
}

/**
 * Reads a date and the time and offset that may follow it.
 * @param {string} text - the code.
 * @param {RegExpExecArray} date - the date as matched by DATE.
 * @returns {DateTimeMatch} its end and kind, or why it is not valid.
 */
function readDateAndTime(text, date) {
    const dateEnd = date.index + date[0].length;
    if (+date[2] < 1 || +date[2] > 12 || +date[3] < 1 || +date[3] > getDaysInMonth(+date[1], +date[2])) return { bad: 'This date does not exist', end: dateEnd };
    const separator = text[dateEnd];
    const time = (separator === 'T' || separator === 't' || (separator === ' ' && /\d/.test(text[dateEnd + 1] || ''))) && getTimeMatch(text, dateEnd + 1);
    if (!time) {
        if (separator === 'T' || separator === 't') return { bad: 'A time is expected after the T (HH:MM:SS)', end: dateEnd + 1 };
        return { end: dateEnd, kind: 'local date' };
    }
    const end = dateEnd + 1 + time[0].length;
    TIME_OFFSET.lastIndex = end;
    const offset = TIME_OFFSET.exec(text);
    if (!offset) return { end, kind: 'local date-time' };
    if (offset[1] !== undefined && (+offset[1] > MAX_HOUR || +offset[2] > MAX_MINUTE)) return { bad: 'This time offset does not exist', end: end + offset[0].length };
    return { end: end + offset[0].length, kind: 'offset date-time' };
}
