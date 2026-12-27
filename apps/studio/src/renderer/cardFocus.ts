/** A dialog lies over the chat: what is typed then is meant for it, not for a card behind it. */
export const dialogOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null;

/**
 * Focus for a card that just came: now, or once no dialog is open any more. A card answers to single keys ("2" = Always allow), so it
 * must not take the focus from somebody who types in Settings (T-379.5). Returns how to give up waiting.
 */
export function focusWhenFree(focus: () => void): () => void {
  if (!dialogOpen()) {
    focus();
    return () => {};
  }
  const wait = new MutationObserver(() => {
    if (dialogOpen()) return;
    wait.disconnect();
    focus();
  });
  wait.observe(document.body, { childList: true, subtree: true });
  return () => wait.disconnect();
}
