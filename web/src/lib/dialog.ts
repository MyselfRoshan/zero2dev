const FIELD =
  'input:is([type="text"], [type="search"], [type="number"], [type="password"], :not([type])):not(:disabled), textarea:not(:disabled), select:not(:disabled)';

/**
 * Opens a native dialog with the focus where the work starts: its first field, in a form of choices the
 * one that is chosen, or else the first button at the bottom (Cancel, so that Enter never deletes by
 * accident). The browser would pick the × in the title. A field inside `data-later` is not where the work
 * starts: it belongs to a part further down that most visits are not about.
 *
 * Returns the cleanup for when the dialog goes away. It gives the focus back to where it was: the browser
 * does that in close(), but by the time a component's cleanup runs Svelte has already taken the dialog
 * out of the page, and the focus would be lost.
 */
export function openModal(dlg: HTMLDialogElement): () => void {
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!dlg.open) dlg.showModal();
  const first =
    [...dlg.querySelectorAll<HTMLElement>(FIELD)].find((el) => !el.closest("[data-later]")) ??
    dlg.querySelector<HTMLElement>("form input:checked:not(:disabled)") ??
    dlg.querySelector<HTMLElement>(".dlg-foot button:not(:disabled)");
  first?.focus({ preventScroll: true });
  return () => {
    if (dlg.open) dlg.close();
    if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true });
  };
}
