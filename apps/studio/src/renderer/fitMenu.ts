/**
 * Ref of a menu under the box (T-372.16): it stands at the left edge of its button, and moves left as far as it must to stay in the
 * chat column, which cuts off what goes past it.
 */
export function fitMenu(el: HTMLElement | null): void {
  if (!el) return;
  const col = el.closest(".chat-col")?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth };
  const room = col.right - col.left - 16;
  if (el.offsetWidth > room) el.style.width = `${room}px`;
  const box = el.getBoundingClientRect();
  const past = Math.min(box.right - (col.right - 8), box.left - (col.left + 8));
  if (past > 0) el.style.marginLeft = `${-past}px`;
}
