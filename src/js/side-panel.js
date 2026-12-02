/**
 * The side panel's column on the desktop. The button in the top right corner of the work area
 * opens and closes it, and the editor remembers the choice in this browser under
 * <prefix>.panel: the next start shows the panel open or closed by the remembered choice, and
 * the first visit shows it closed. The open column takes its width from the code and the main view.
 * Up to 860 px wide the panel is the view "Edit", which the editor's layout switches.
 *
 * startSidePanel() runs these steps:
 *   1. read the remembered choice (closed when none is stored or the storage is blocked);
 *   2. show the panel and its button for that choice;
 *   3. switch the panel with the button and remember each choice.
 *
 * onOpen() lets the editor draw a tab of the panel when the user opens it.
 *
 * The same file serves every giit editor.
 */

const STORAGE_SUFFIX = '.panel';
const STORED_OPEN = '1';
const STORED_CLOSED = '0';
const WORK_AREA_ID = 'work';
const PANEL_BUTTON_ID = 'btn-panel';
const PANEL_OPEN = 'open';
const PANEL_CLOSED = 'closed';

/**
 * What the editor hands to startSidePanel().
 * @typedef {Object} SidePanelOptions
 * @property {string} prefix - the message prefix of the editor ("latexeditor", "svgeditor" …), the start of the storage key.
 * @property {function(): void} [onOpen] - called each time the panel opens after the start.
 */

/** The storage key of the editor's choice, set by startSidePanel(). */
let storageKey = '';
/** @type {function(): void|null} Called each time the panel opens after the start, set by startSidePanel(). */
let handleOpen = null;

/**
 * Shows the side panel as the remembered choice says and connects its button.
 * @param {SidePanelOptions} options - the editor's prefix and what to do when the panel opens.
 * @returns {void}
 */
export function startSidePanel({ prefix, onOpen = () => {} }) {
    storageKey = prefix + STORAGE_SUFFIX;
    handleOpen = onOpen;
    applySidePanelState(readStoredChoice());
    document.getElementById(PANEL_BUTTON_ID).addEventListener('click', () => showSidePanel(!isSidePanelOpen()));
}

/**
 * Opens or closes the side panel's column and remembers the choice.
 * @param {boolean} isOpen - true to open it.
 * @returns {void}
 */
export function showSidePanel(isOpen) {
    applySidePanelState(isOpen);
    writeStoredChoice(isOpen);
    if (isOpen) handleOpen?.();
}

/**
 * Tells whether the side panel's column is open.
 * @returns {boolean} true when it is open.
 */
export function isSidePanelOpen() {
    return document.getElementById(WORK_AREA_ID).dataset.panel === PANEL_OPEN;
}

/**
 * Shows the panel open or closed and sets its button's state.
 * @param {boolean} isOpen - true for open.
 * @returns {void}
 */
function applySidePanelState(isOpen) {
    document.getElementById(WORK_AREA_ID).dataset.panel = isOpen ? PANEL_OPEN : PANEL_CLOSED;
    document.getElementById(PANEL_BUTTON_ID).setAttribute('aria-expanded', String(isOpen));
}

/**
 * Returns the remembered choice.
 * @returns {boolean} true when the stored choice is open; false without a stored choice or with the storage blocked.
 */
function readStoredChoice() {
    try { return localStorage.getItem(storageKey) === STORED_OPEN; } catch (error) { return false; }
}

/**
 * Remembers the choice; with the storage blocked or full it holds for this page only.
 * @param {boolean} isOpen - true for open.
 * @returns {void}
 */
function writeStoredChoice(isOpen) {
    try { localStorage.setItem(storageKey, isOpen ? STORED_OPEN : STORED_CLOSED); } catch (error) { /* storage blocked or full: the panel keeps working */ }
}
