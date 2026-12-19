import type { ProviderSettings, StylePreferences, WritingGoals } from "../packages/types/src";

export const STALE_REWRITE_MESSAGE = "The draft changed since this preview, so nothing was applied. Your wording is kept in this preview: copy it, or cancel and rewrite the current text.";

export interface RewriteRetryPreview {
  label: string;
  instruction: string;
  original: string;
  selection: { start: number; end: number };
  goals: WritingGoals;
  style: StylePreferences;
  aiEnabled: boolean;
  /** The document that requested the preview; a retry must keep this identity. */
  documentId: string;
  /**
   * The draft the rewrite was requested from, kept so a retry carries the same
   * surrounding context as the original attempt. Without it a retry silently
   * degrades to an isolated selection, which is the case most likely to fail
   * again.
   */
  draft?: string;
}

export function createRewriteRetryArgs(preview: RewriteRetryPreview, settings: ProviderSettings) {
  return {
    label: preview.label,
    instruction: preview.instruction,
    text: preview.original,
    selection: preview.selection,
    goals: preview.goals,
    style: preview.style,
    settings,
    aiEnabled: preview.aiEnabled,
    documentId: preview.documentId,
    draft: preview.draft,
  };
}

/**
 * Return a preview only when it belongs to the active document.
 *
 * Preview state can outlive a document switch while the writer moves around the
 * library. Offset and text checks alone cannot distinguish two identical drafts,
 * so identity is checked explicitly and missing IDs fail closed.
 */
export function rewritePreviewForDocument<T extends { documentId?: string | null }>(
  preview: T | null | undefined,
  documentId: string | null | undefined,
): T | null {
  if (!preview || !documentId || !preview.documentId || preview.documentId !== documentId) return null;
  return preview;
}

export interface RewriteApplyPreview {
  original: string;
  replacement: string;
  loading?: boolean;
  failed?: boolean;
  /**
   * Set when the draft moved on after the preview was requested, so applying at
   * the stored offsets is paused to protect the writer's text.
   */
  staleMessage?: string;
}

function hasApplicableRewriteWording(preview: RewriteApplyPreview) {
  return preview.replacement.trim().length > 0 && preview.replacement !== preview.original;
}

export function canApplyRewritePreview(preview: RewriteApplyPreview) {
  return !preview.loading
    && !preview.failed
    && !preview.staleMessage
    && hasApplicableRewriteWording(preview);
}

export interface RewriteDraftPreview extends RewriteApplyPreview {
  selection: { start: number; end: number };
}

/**
 * Show the existing stale pause as soon as the current draft no longer holds
 * the preview's original passage at its stored offsets. Loading and failed
 * previews keep their existing branches. Other previews keep the pause while
 * the writer edits the replacement, and the retry gate protects any wording
 * that could be lost. The returned wording is never rewritten.
 */
export function rewritePreviewForDraft<T extends RewriteDraftPreview>(
  preview: T | null | undefined,
  draftText: string,
): T | null {
  if (!preview) return null;
  if (preview.loading || preview.failed || preview.staleMessage) return preview;
  const { start, end } = preview.selection;
  if (draftText.slice(start, end) === preview.original) return preview;
  return { ...preview, staleMessage: STALE_REWRITE_MESSAGE } as T;
}

/**
 * Whether the preview's wording may be copied out.
 *
 * Copying is read-only, so a stale preview stays copyable: it is how a writer
 * rescues wording they edited by hand after the draft moved on, instead of
 * watching it discarded.
 */
export function canCopyRewritePreview(preview: RewriteApplyPreview) {
  return !preview.loading
    && !preview.failed
    && preview.replacement.trim().length > 0;
}

/**
 * Whether retry may replace the current preview with a fresh request.
 *
 * Ordinary and provider-failure previews remain retryable. A stale preview
 * with applicable wording does not retry: a fresh loading state would discard
 * wording the writer edited by hand, so Copy and Cancel are the recovery paths.
 * An empty or unchanged stale preview has no wording to lose, so Retry remains
 * available while the stale explanation stays visible.
 */
export function canRetryRewritePreview(preview: RewriteApplyPreview) {
  return !preview.loading && (!preview.staleMessage || !hasApplicableRewriteWording(preview));
}
