/**
 * Find and replace inside one draft.
 *
 * The query is always a literal string, never a regular expression supplied by
 * the writer: it is escaped before being compiled so text like `(.+)` or `[`
 * cannot turn a search into a pattern (or a catastrophic backtrack). A global
 * RegExp is used only because it yields exact offsets into the original string
 * without lowercasing it — case folding changes string length in some
 * locales, which would silently move every match away from the text it found.
 *
 * Matches are non-overlapping, bounded, and ordered, so the same list can drive
 * Next/Previous, a single replace, and Replace all without re-scanning.
 */

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

/** How many matches one search may report. Beyond this the UI says "1000+". */
export const MAX_FIND_MATCHES = 1000;

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/gu;

/** Unicode letters, digits and underscore count as word characters. */
function isWordCharacter(character: string | undefined): boolean {
  return typeof character === "string" && /[\p{L}\p{N}_]/u.test(character);
}

export interface FindMatchResult {
  matches: TextMatch[];
  /** True only when another valid match exists beyond the bounded list. */
  hasMore: boolean;
}

function scanMatches(text: string, query: string, options: FindOptions): FindMatchResult {
  if (!query) return { matches: [], hasMore: false };
  const source = query.replace(REGEX_SPECIALS, "\\$&");
  const pattern = new RegExp(source, options.matchCase ? "gu" : "giu");
  const matches: TextMatch[] = [];
  for (const found of text.matchAll(pattern)) {
    const start = found.index ?? 0;
    const end = start + found[0].length;
    if (options.wholeWord
      && (isWordCharacter(text[start - 1]) || isWordCharacter(text[end]))) continue;
    if (matches.length >= MAX_FIND_MATCHES) return { matches, hasMore: true };
    matches.push({ start, end });
  }
  return { matches, hasMore: false };
}

/**
 * Every non-overlapping occurrence of `query` in `text`, in document order.
 * An empty query matches nothing — an empty pattern would match at every
 * position and make Replace all write a draft full of replacements.
 */
export function findMatches(text: string, query: string, options: FindOptions = {}): TextMatch[] {
  return scanMatches(text, query, options).matches;
}

/**
 * Return the bounded list and whether another valid match exists beyond it.
 * Looking for one extra valid match distinguishes exactly 1,000 from 1,001
 * without weakening the list bound or changing the offsets already found.
 */
export function findMatchesWithOverflow(text: string, query: string, options: FindOptions = {}): FindMatchResult {
  return scanMatches(text, query, options);
}

/** Replace one match, leaving every other character untouched. */
export function replaceOne(text: string, match: TextMatch, replacement: string): string {
  return text.slice(0, match.start) + replacement + text.slice(match.end);
}

/**
 * Replace every match. Working backwards keeps the earlier offsets valid, so
 * a replacement of a different length cannot shift a match still to be made.
 */
export function replaceAll(text: string, matches: TextMatch[], replacement: string): string {
  let next = text;
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    next = replaceOne(next, matches[index]!, replacement);
  }
  return next;
}

/**
 * Move through the match list, wrapping at both ends. With no matches the
 * result is -1, which the UI treats as "nothing to select". The stored index
 * can be stale after an external edit, while the selection and status already
 * show its clamped row; step from that same visible row so Next and Previous
 * continue from the match the writer can actually see.
 */
export function stepMatchIndex(current: number, total: number, direction: "next" | "previous"): number {
  if (total <= 0) return -1;
  const visible = clampMatchIndex(current, total);
  const delta = direction === "next" ? 1 : -1;
  return (visible + delta + total) % total;
}

/**
 * Where a fresh search should start: the first match at or after the caret,
 * wrapping to the first match when the caret is past the last one.
 */
export function matchIndexFromCaret(matches: TextMatch[], caret: number): number {
  if (matches.length === 0) return -1;
  const safeCaret = Number.isFinite(caret) ? caret : 0;
  const found = matches.findIndex((match) => match.end > safeCaret);
  return found === -1 ? 0 : found;
}

/**
 * Keep a highlighted match inside the list. The stored index can go stale: a
 * step with no matches parks it at -1, and an option toggle, a cross-tab
 * adoption or a restore can change the list under the open dialog. Deriving
 * the usable index means the status never reads "0 of 3" or "7 of 3" and
 * Replace always acts on the match actually shown. With no matches the result
 * is -1, the same "nothing to select" sentinel stepMatchIndex uses.
 */
export function clampMatchIndex(index: number, total: number): number {
  if (total <= 0) return -1;
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), total - 1);
}

/**
 * "3 of 12" / "No matches" / what to do while the Find field is still empty.
 * The plus is used only for a real overflow. The default keeps older
 * bounded-list callers conservative; the app passes the scan's actual hasMore
 * value so exactly 1,000 is not described as 1,000+. An empty query is not
 * "No matches": nothing has been searched yet, so the status names the next
 * action instead of reporting a result that does not exist. The query uses
 * the same emptiness test as findMatches, so a whitespace query stays a real
 * search and keeps its match count.
 */
export function findStatus(
  matches: TextMatch[],
  index: number,
  query: string,
  hasMore = matches.length >= MAX_FIND_MATCHES,
): string {
  if (!query) return "Type a word or phrase to search this draft.";
  if (matches.length === 0) return "No matches";
  const total = hasMore ? `${MAX_FIND_MATCHES}+` : String(matches.length);
  // The index can be stale (see clampMatchIndex): never announce a position
  // outside the list, such as "0 of 3" or "7 of 3".
  const current = clampMatchIndex(index, matches.length);
  return `${current + 1} of ${total}`;
}

/**
 * Describe the bounded bulk action without claiming that unlisted matches were
 * changed. The match list is capped to keep large drafts responsive, so the
 * dialog scopes its button and this announcement to the rows actually shown.
 */
export function replaceAllAnnouncement(count: number, capped: boolean): string {
  const noun = count === 1 ? "match" : "matches";
  if (capped) return `Replaced the first ${count} ${noun}. Narrow Find to replace any others.`;
  return `Replaced ${count} ${noun}.`;
}
