/**
 * Focus movement for a vertical menu, following the W3C menu pattern.
 *
 * A current index of -1 means focus is still on the menu button: ArrowDown
 * chooses the first item and ArrowUp chooses the last. Once focus is inside
 * the menu, both arrows wrap. Home and End choose the boundary items. Any
 * other key returns null so the caller can keep its native behaviour.
 */
export function menuFocusIndex(key: string, currentIndex: number, itemCount: number): number | null {
  const total = Math.floor(itemCount);
  if (!Number.isFinite(total) || total <= 0) return null;
  const current = Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < total
    ? currentIndex
    : -1;

  switch (key) {
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % total;
    case "ArrowUp":
      return current < 0 ? total - 1 : (current - 1 + total) % total;
    case "Home":
      return 0;
    case "End":
      return total - 1;
    default:
      return null;
  }
}
