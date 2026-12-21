import type { WritingIssue } from "@/packages/types/src";

/**
 * Keyboard-driven suggestion review.
 *
 * The shortcuts dialog promises "keep your hands on the draft while you review
 * suggestions", but until this existed the only way to move between findings
 * was the mouse: every navigation went through a click on a card. Reviewing a
 * long draft meant repeatedly leaving the keyboard, and the two most common
 * actions — accept and ignore — had no binding at all.
 *
 * These are pure functions over the ordered visible list so the behaviour can
 * be tested without a DOM. Navigation follows the list the writer can see,
 * which is already sorted by tier then rank by `sortForReview`; stepping by
 * `start` offset instead would jump around the sidebar relative to the draft.
 */

export type ReviewAction = "next" | "previous" | "accept" | "dismiss";

/**
 * Where the review cursor should move.
 *
 * `wrap` keeps the writer inside the review loop: on the last finding, "next"
 * returns to the first rather than doing nothing, because the alternative is a
 * keypress that silently fails at the end of every draft.
 */
export function stepReviewIndex(current: number | null, total: number, action: "next" | "previous"): number {
  if (total <= 0) return -1;
  // No selection yet: either direction starts at the first finding, which is
  // the highest-priority one.
  if (current === null || current < 0 || current >= total) {
    return action === "next" ? 0 : total - 1;
  }
  const delta = action === "next" ? 1 : -1;
  return (current + delta + total) % total;
}

/**
 * Whether focus sits in a context that owns the key itself, so a global
 * review binding must stand down. Shared by reviewActionForKey and
 * acceptAllKeyAllowed so both bindings obey exactly the same target guard.
 *
 * The DOM checks go through duck-typed lookups rather than `instanceof`. An
 * earlier version used `instanceof HTMLTextAreaElement`, which throws
 * "HTMLTextAreaElement is not defined" the moment this runs outside a browser —
 * it crashed the first test that imported it and would break any server-side
 * render of the same handler.
 */
type KeyTarget = {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
} | null | undefined;

function targetOwnsKey(target: KeyTarget): boolean {
  if (!target) return false;

  // Focus in the draft itself. These keys must reach the document untouched:
  // Ctrl+Backspace deletes a word, Ctrl+Arrow moves by word. Claiming them
  // while the caret is in the textarea would corrupt the writer's work.
  if (typeof target.getAttribute === "function" && target.getAttribute("data-review-guard") !== null) return true;

  const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable === true) return true;
  if (typeof target.getAttribute === "function" && target.getAttribute("role") === "textbox") return true;
  // A dialog or menu is open: its own keyboard model owns these keys.
  if (typeof target.closest === "function") {
    const overlay = target.closest("[role=\"dialog\"], [role=\"menu\"], [role=\"listbox\"]");
    if (overlay) return true;
  }

  return false;
}

/**
 * Whether a keystroke should drive review rather than reach the document.
 *
 * The guard matters more than the mapping. Two hard rules, both learned from
 * real breakage:
 *
 * 1. Plain Tab and Enter are never claimed. Tab is how a keyboard user moves
 *    focus; stealing it would make the app unusable without a mouse, and Enter
 *    belongs to whatever control has focus (a focused button already activates
 *    on Enter — claiming it fires both). Every review binding carries a
 *    modifier instead.
 * 2. Nothing fires while focus is in a text-entry context, so review keys can
 *    never corrupt the draft. Arrow keys still move the caret normally.
 *
 * Returns null when the event should be left alone.
 */
export function reviewActionForKey(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}): ReviewAction | null {
  const modifier = Boolean(event.ctrlKey || event.metaKey);
  // Without a modifier these keys belong to the document and the browser.
  if (!modifier || event.altKey) return null;

  if (targetOwnsKey(event.target as KeyTarget)) return null;

  return keyToReviewAction(event);
}

function keyToReviewAction(event: { key: string; shiftKey?: boolean }): ReviewAction | null {
  switch (event.key) {
    case "ArrowDown":
      return "next";
    case "ArrowUp":
      return "previous";
    case "Backspace":
    case "Delete":
      return "dismiss";
    case "Enter":
      // Shift+Enter keeps its meaning of inserting a line break.
      return event.shiftKey ? null : "accept";
    default:
      return null;
  }
}

/**
 * The app state a bulk accept depends on. Bulk accept belongs to the editor
 * review loop, so it is refused anywhere else.
 */
export interface AcceptAllKeyContext {
  inWriteView: boolean;
  rewritePreviewOpen: boolean;
  conflictOpen: boolean;
  /** A modal dialog owns the keyboard while it is open. */
  dialogOpen: boolean;
}

/**
 * Whether a keystroke may bulk-accept every visible suggestion.
 *
 * Accept-all rewrites the whole draft, so it owns a distinct binding,
 * Ctrl/Cmd+Shift+Enter, and obeys the same target guard as the review keys
 * (targetOwnsKey), plus view, preview, conflict and shared dialog guards. The
 * old inline branch in the page handler had none of these guards and shared plain Ctrl+Enter
 * with the single-suggestion accept, which claimed it first: the result was
 * that Ctrl+Enter bulk-rewrote the active draft from the Documents search
 * box, from other views, and from inside the find and conflict dialogs,
 * while the accept-all the shortcuts dialog advertised never fired in the
 * editor where it was promised. A distinct shifted binding cannot collide
 * with the single accept, and the guards confine the bulk rewrite to the
 * review loop that asked for it.
 */
export function acceptAllKeyAllowed(
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    target?: unknown;
  },
  context: AcceptAllKeyContext,
): boolean {
  if (!context.inWriteView || context.rewritePreviewOpen || context.conflictOpen || context.dialogOpen) return false;
  const modifier = Boolean(event.ctrlKey || event.metaKey);
  if (!modifier || event.altKey) return false;
  // Shift is what separates this binding from the single-suggestion accept.
  if (event.key !== "Enter" || event.shiftKey !== true) return false;
  return !targetOwnsKey(event.target as KeyTarget);
}

export interface ShortcutsKeyContext {
  /** A modal dialog owns the keyboard while it is open. */
  dialogOpen: boolean;
  /** A rewrite preview keeps its own editing and dismissal keys. */
  rewritePreviewOpen: boolean;
}

/**
 * Whether the single-key help shortcut may open.
 * Ordinary page controls keep the shortcut, while text entry, editable
 * content, overlays and rewrite previews keep the key for their own task.
 */
export function shortcutsKeyAllowed(
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    target?: unknown;
  },
  context: ShortcutsKeyContext,
): boolean {
  if (context.dialogOpen || context.rewritePreviewOpen) return false;
  if (event.key !== "?" || event.ctrlKey || event.metaKey) return false;

  const target = event.target as KeyTarget;
  if (!target) return true;
  const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return false;
  if (target.isContentEditable === true) return false;
  if (typeof target.getAttribute === "function" && target.getAttribute("role") === "textbox") return false;
  if (typeof target.closest === "function") {
    const overlay = target.closest("[role=\"dialog\"], [role=\"alertdialog\"], [role=\"menu\"], [role=\"listbox\"]");
    if (overlay) return false;
  }
  return true;
}

export interface SaveKeyContext {
  /** A modal dialog owns the keyboard while it is open. */
  dialogOpen: boolean;
}

/**
 * Whether Ctrl/Cmd+S may checkpoint and flush the active draft.
 * The page still prevents the browser's default Save Page action when this
 * returns false, but a modal must not cause a hidden document write.
 */
export function saveKeyAllowed(
  event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
  },
  context: SaveKeyContext,
): boolean {
  if (context.dialogOpen) return false;
  return Boolean(event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
}

export interface RewriteEscapeContext {
  /** A modal dialog owns the Escape key while it is open. */
  dialogOpen: boolean;
  /** A rewrite preview keeps its own dismissal key. */
  rewritePreviewOpen: boolean;
}

/**
 * Whether Escape may cancel the rewrite preview.
 *
 * The preview's Escape is a window-level binding. The dialogs are Radix modals
 * that close on the same Escape keydown at the document level without stopping
 * its propagation, so an unguarded branch dismissed two layers at once: with
 * the find dialog or conflict recovery open over a rewrite preview, one Escape
 * closed the dialog AND cancelled the preview, discarding the writer's edited
 * replacement text. Per the W3C APG modal-dialog pattern, windows under a
 * modal are inert and Escape closes the dialog, so the preview keeps the key
 * only when no dialog is open. Ordinary preview cancellation is unchanged.
 */
export function rewriteEscapeAllowed(
  event: { key: string },
  context: RewriteEscapeContext,
): boolean {
  if (!context.rewritePreviewOpen || context.dialogOpen) return false;
  return event.key === "Escape";
}

/** The finding a review action applies to, or null when there is nothing to do. */
export function issueForReviewAction(issues: WritingIssue[], index: number): WritingIssue | null {
  if (index < 0 || index >= issues.length) return null;
  return issues[index] ?? null;
}

const REVIEW_ACCEPT_HINT = "Control or Command plus Enter";
const REVIEW_DISMISS_HINT = "Control or Command plus Backspace";

/** The live-region message when the current finding has no safe replacement. */
export function reviewNoAutomaticChangeAnnouncement(issue: WritingIssue): string {
  const what = issue.title?.trim() || issue.category || "Suggestion";
  return `${what} has no automatic change. Press ${REVIEW_DISMISS_HINT} to ignore it.`;
}

/**
 * A live-region announcement for a review move.
 *
 * Keyboard users get no visual hover state, so the announcement is the only
 * confirmation that the cursor moved and what it landed on. It names the
 * position ("3 of 12") so the writer knows how much review remains, and states
 * whether the change is mechanical or a judgement call. The key hints include
 * the same Ctrl/Cmd modifier required by reviewActionForKey.
 */
export function reviewAnnouncement(issue: WritingIssue, position: number, total: number): string {
  const where = total > 1 ? `${position + 1} of ${total}. ` : "";
  const what = issue.title?.trim() || issue.category || "Suggestion";
  const change = issue.replacement && issue.replacement !== issue.original
    ? ` Suggested: ${issue.replacement}.`
    : " No automatic change; review the wording.";
  const keys = ` Press ${REVIEW_ACCEPT_HINT} to accept, ${REVIEW_DISMISS_HINT} to ignore.`;
  return `${where}${what}.${change}${keys}`;
}
