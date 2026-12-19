/**
 * Windowing for the held-back findings list.
 *
 * The preview and hard cap keep a long draft from creating an unbounded review
 * surface. The cap is a stopping point for the button, not a dead "Show 0 more"
 * control: at the cap the UI offers the existing search field as the next way
 * to reach later rows.
 */
export const SUPPRESSED_PREVIEW_LIMIT = 20;
export const SUPPRESSED_LIST_LIMIT = 100;
export const SUPPRESSED_SEARCH_THRESHOLD = 8;

/**
 * Keep the search field available whenever the writer has entered a query.
 * A reason filter or a changing result set can shrink the base below the
 * threshold; hiding the field then would also hide the Clear search action.
 */
export function shouldShowSuppressedSearch(baseCount: number, query: string): boolean {
  return baseCount > SUPPRESSED_SEARCH_THRESHOLD || query.length > 0;
}

export interface SuppressedListWindow {
  /** Whether rows exist beyond the current window. */
  hasMore: boolean;
  /** Whether the current window is at the hard cap with rows still hidden. */
  atCap: boolean;
  /** Rows the next Show more action would reveal, or null when it cannot grow. */
  showMoreCount: number | null;
}

export function suppressedListWindow(shownCount: number, visibleLimit: number): SuppressedListWindow {
  const total = Math.max(0, Math.floor(shownCount));
  const limit = Math.max(0, Math.floor(visibleLimit));
  const hasMore = total > limit;
  const atCap = hasMore && limit >= SUPPRESSED_LIST_LIMIT;
  return {
    hasMore,
    atCap,
    showMoreCount: hasMore && !atCap
      ? Math.min(SUPPRESSED_LIST_LIMIT, total) - limit
      : null,
  };
}
