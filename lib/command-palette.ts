/**
 * Ranking for the keyboard Command Palette.
 *
 * The palette is a thin view over this pure module: the page supplies the
 * commands that are currently available, and this file decides which of them
 * to show for a query. Matching is case-insensitive and deliberately simple —
 * a literal substring in the label, then in the keywords, then in the group,
 * then an ordered-subsequence match so a writer who types `opnset` still finds
 * "Open settings". Scores are bounded and ties keep the supplied order, so the
 * list never jumps around while the writer types.
 */

export interface PaletteCommand {
  /** Stable id used by the page to dispatch the action. */
  id: string;
  /** Human-readable action, shown in the palette. */
  label: string;
  /** Section heading, e.g. "Navigate" or "This draft". */
  group: string;
  /** Extra words to match that are not in the label (e.g. "settings" for a theme toggle). */
  keywords?: readonly string[];
  /** Optional shortcut label shown at the end of the row. */
  shortcut?: string;
  /** Disabled commands are hidden entirely, not shown greyed out. */
  enabled?: boolean;
  /** Whether this action opens another modal after the palette closes. */
  opensDialog?: boolean;
}

/**
 * Dispatch a palette choice without making two modal dialogs fight over focus.
 * Ordinary actions keep their established run-then-close order. A dialog action
 * closes first and runs on the next tick, after the page's return-focus timer,
 * so the next dialog captures the restored opener instead of the disappearing
 * palette input.
 */
export function dispatchPaletteCommand(
  command: PaletteCommand | undefined,
  onRun: (id: string) => void,
  onOpenChange: (open: boolean) => void,
  schedule: (callback: () => void) => void = (callback) => { setTimeout(callback, 0); },
): void {
  if (!command) return;
  if (command.opensDialog) {
    onOpenChange(false);
    schedule(() => onRun(command.id));
    return;
  }
  onRun(command.id);
  onOpenChange(false);
}

export interface RankedCommand {
  command: PaletteCommand;
  score: number;
  order: number;
}

export interface CommandGroup {
  group: string;
  commands: PaletteCommand[];
}

/** The palette never renders more than this many rows, however long the query. */
export const MAX_PALETTE_RESULTS = 50;

function fold(value: string): string {
  return value.toLocaleLowerCase();
}

/**
 * Reward an ordered-subsequence match. Adjacent characters and characters at a
 * word boundary score higher, so "sdf" finds "Save draft" before "Settings,
 * dark theme". A return of 0 means the needle is not a subsequence at all.
 */
function subsequenceScore(haystack: string, needle: string): number {
  let position = 0;
  let previous = -2;
  let score = 0;
  for (const character of needle) {
    const found = haystack.indexOf(character, position);
    if (found === -1) return 0;
    score += found === previous + 1 ? 4 : 1;
    if (found === 0 || /[\s\-/]/u.test(haystack[found - 1] ?? "")) score += 2;
    previous = found;
    position = found + 1;
  }
  return score;
}

function scoreCommand(command: PaletteCommand, needle: string): number {
  // An empty query keeps every enabled command in its supplied order.
  if (!needle) return 1;
  const label = fold(command.label);
  let best = 0;

  const inLabel = label.indexOf(needle);
  if (inLabel !== -1) best = Math.max(best, 100 - inLabel);

  for (const keyword of command.keywords ?? []) {
    const inKeyword = fold(keyword).indexOf(needle);
    if (inKeyword !== -1) best = Math.max(best, 80 - inKeyword);
  }

  const inGroup = fold(command.group).indexOf(needle);
  if (inGroup !== -1) best = Math.max(best, 50 - inGroup);

  const scattered = subsequenceScore(label, needle);
  if (scattered > 0) best = Math.max(best, Math.min(40, scattered));

  return best;
}

/**
 * Enabled commands that match `query`, best first, capped at `limit`.
 * Ranking never mutates the supplied list and never includes a disabled action.
 */
export function rankCommands(
  commands: readonly PaletteCommand[],
  query: string,
  limit: number = MAX_PALETTE_RESULTS,
): PaletteCommand[] {
  const needle = fold(query.trim());
  const ranked: RankedCommand[] = [];
  for (let order = 0; order < commands.length; order += 1) {
    const command = commands[order]!;
    if (command.enabled === false) continue;
    const score = scoreCommand(command, needle);
    if (score <= 0) continue;
    ranked.push({ command, score, order });
  }
  // Stable sort: equal scores keep the order the page supplied, so the list is
  // predictable and keyboard step-through does not reshuffle under the writer.
  ranked.sort((left, right) => right.score - left.score || left.order - right.order);
  const cap = Number.isFinite(limit) ? Math.max(0, Math.min(Math.floor(limit), MAX_PALETTE_RESULTS)) : MAX_PALETTE_RESULTS;
  return ranked.slice(0, cap).map((entry) => entry.command);
}

export interface PaletteKeyContext {
  /** Whether the palette itself is open; it must always be closable. */
  paletteOpen: boolean;
  /** Whether any dialog, including the palette, currently owns the keyboard. */
  dialogOpen: boolean;
}

/**
 * Whether Ctrl/Cmd+K may toggle the command palette.
 *
 * A modal dialog owns its keyboard while it is open. The palette shortcut must
 * not stack a second dialog over Settings, Find, Conflict Recovery or another
 * task, but an already-open palette must still accept the same shortcut to
 * close. The page continues to prevent the browser default for the recognized
 * binding even when this guard stands down.
 */
export function paletteKeyAllowed(
  event: { key: string; ctrlKey?: boolean; metaKey?: boolean },
  context: PaletteKeyContext,
): boolean {
  if (!context.paletteOpen && context.dialogOpen) return false;
  return Boolean(event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
}

/**
 * Group an already-ranked list for display. Grouping brings categories
 * together, so its flattened order can differ from the global ranking when a
 * query interleaves categories. Keyboard consumers must use the display order
 * returned by flattenCommandGroups rather than assuming the two are identical.
 */
export function groupCommands(commands: readonly PaletteCommand[]): CommandGroup[] {
  const groups: CommandGroup[] = [];
  for (const command of commands) {
    let bucket = groups.find((entry) => entry.group === command.group);
    if (!bucket) {
      bucket = { group: command.group, commands: [] };
      groups.push(bucket);
    }
    bucket.commands.push(command);
  }
  return groups;
}

/**
 * Return commands in exactly the order the grouped palette renders them.
 * Ranking is global, but the visible rows are grouped by category. Arrow keys,
 * aria-activedescendant and Enter must all use this order so the next row is
 * the row the writer actually sees.
 */
export function flattenCommandGroups(groups: readonly CommandGroup[]): PaletteCommand[] {
  return groups.flatMap((group) => group.commands);
}

/**
 * Move the highlighted row through a flat ranked list, wrapping at both ends.
 * With no results the result is -1, which tells the UI there is nothing to run.
 */
export function stepPaletteIndex(current: number, total: number, direction: "next" | "previous"): number {
  if (total <= 0) return -1;
  const delta = direction === "next" ? 1 : -1;
  return (current + delta + total) % total;
}

/**
 * Resolve which row is highlighted for a render.
 *
 * The writer's intent is a command, not a row number. The page rebuilds the
 * command list from live state, so the list can change under the open palette
 * (a cross-tab document arrival or deletion, an undo step becoming available).
 * A highlight kept as a bare row number then lands on a different command, and
 * Enter runs that shifted command; past the end of a shrunk list it lands on
 * nothing and Enter silently does nothing. Tracking the highlighted command id
 * and deriving the row from the current results keeps the highlight, the
 * aria-activedescendant and Enter on the same visible row.
 *
 * When the highlighted command is still in the list the highlight follows it
 * to its new position. When it has left the list the highlight falls back to
 * the first row, the same honest reset a filtered picker uses, so Enter always
 * runs a row the writer can see. An empty list yields -1: nothing to run.
 */
export function resolvePaletteIndex(
  results: readonly PaletteCommand[],
  highlightedId: string | null,
): number {
  if (results.length === 0) return -1;
  if (highlightedId !== null) {
    const position = results.findIndex((command) => command.id === highlightedId);
    if (position !== -1) return position;
  }
  return 0;
}
