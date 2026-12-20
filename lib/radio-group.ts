/**
 * Keyboard focus movement for a radio group, following the W3C APG pattern.
 * Arrow keys move to the adjacent radio and wrap at either boundary. Other
 * keys return null so the caller can preserve their native behavior.
 */
export function radioGroupFocusIndex(key: string, currentIndex: number, itemCount: number): number | null {
  const total = Math.floor(itemCount);
  if (!Number.isFinite(total) || total <= 0) return null;
  const current = Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < total
    ? currentIndex
    : -1;

  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % total;
    case "ArrowLeft":
    case "ArrowUp":
      return current < 0 ? total - 1 : (current - 1 + total) % total;
    default:
      return null;
  }
}
