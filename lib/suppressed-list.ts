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

/**
 * The "Showing X of Y" status line for the held-back findings list.
 *
 * One wording source shared by the always-mounted screen-reader region and
 * the visible paragraph in SuppressedFindings, so the spoken and shown text
 * cannot drift apart. Returns an empty string when every shown row fits in
 * the current window, because there is nothing to announce then. The wording
 * matches the line the component rendered before this helper existed.
 */
export function suppressedMoreText(visibleLimit: number, shownCount: number, needle: string, atCap: boolean): string {
  const limit = Math.max(0, Math.floor(visibleLimit));
  const total = Math.max(0, Math.floor(shownCount));
  if (total <= limit) return "";
  const scope = needle ? " matches" : " held back";
  const hint = atCap
    ? `The list is capped at ${SUPPRESSED_LIST_LIMIT}. ${needle ? "Narrow the search" : "Search or filter by a reason"} to see the rest.`
    : needle
      ? "Narrow the search to see the rest."
      : "Search or filter by a reason to narrow the list.";
  return `Showing ${limit} of ${total}${scope}. ${hint}`;
}
