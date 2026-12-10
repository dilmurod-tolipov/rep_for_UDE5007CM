/**
 * Keyboard focus around Bootstrap dialogs.
 *
 * Bootstrap only sends focus back to the control that opened a dialog when
 * the dialog was opened by its data-bs-toggle attribute. Every dialog in this
 * project is opened from script instead, because what it shows depends on the
 * row or card that was clicked, so nothing was putting focus back: pressing
 * Escape left focus on <body>, and a keyboard user was returned to the top of
 * the document and had to tab through the whole catalogue to get back to
 * where they were. WCAG 2.4.3 asks that focus order preserve meaning, and
 * this is the ordinary way to meet it.
 */

/**
 * Remembers what had focus when this dialog opened and restores it when the
 * dialog closes. Where the control has gone - a table redrawn after a save,
 * a card removed after a deletion - focus goes to the page's main region
 * rather than to <body>, so the next Tab carries on from the content instead
 * of from the browser chrome.
 */
export function returnFocusOnClose(modalElement) {
  let trigger = null;

  modalElement.addEventListener('show.bs.modal', () => {
    const active = document.activeElement;
    trigger = active instanceof HTMLElement && active !== document.body ? active : null;
  });

  modalElement.addEventListener('hidden.bs.modal', () => {
    const target = trigger?.isConnected ? trigger : document.querySelector('main[tabindex]');
    trigger = null;
    target?.focus();
  });
}
