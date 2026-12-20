"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, History, RotateCcw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDialogFocusTrap } from "@/hooks/useDialogFocusTrap";
import type { DocumentSnapshot, StoredDocument } from "@/lib/documents";
import { describeDiff, diffText } from "@/lib/text-diff";

function formatTimestamp(timestamp: number) {
  const date = new Date(timestamp);
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function excerptOf(text: string) {
  return text.trim().replace(/\s+/gu, " ").slice(0, 140) || "Empty version";
}

function wordCount(text: string) {
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

const REASON_LABELS: Record<DocumentSnapshot["reason"], string> = {
  autosave: "Autosave",
  manual: "Checkpoint",
  import: "Imported",
};

function versionLabel(snapshot: DocumentSnapshot) {
  return `${REASON_LABELS[snapshot.reason]} from ${formatTimestamp(snapshot.createdAt)}`;
}

function focusRestoreTrigger(returnFocusId: string) {
  requestAnimationFrame(() => {
    document.getElementById(returnFocusId)?.focus({ preventScroll: true });
  });
}

/**
 * Focus handling for the inline "Confirm restore / Cancel" pair. It is not a
 * modal dialog, so it does not take over the page's Tab key. A destructive
 * confirmation must not open with the restore button focused. Focus goes to
 * Cancel and Escape cancels. The cancel handler separately returns focus to
 * the re-rendered trigger because the original button unmounts while confirming.
 */
function useRestoreConfirmFocus(onCancel: () => void) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => { onCancelRef.current = onCancel; }, [onCancel]);
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onCancelRef.current();
    };
    // Capture phase, matching the dialog trap: a control inside the group
    // cannot swallow the key that cancels the confirmation.
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, []);
  return cancelRef;
}

function RestoreConfirmActions({ label, onConfirm, onCancel }: {
  label: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRestoreConfirmFocus(onCancel);
  return (
    <div className="history-restore-confirm" role="group" aria-label="Confirm restore" style={{ display: "inline-flex", gap: 6 }}>
      <span className="sr-only">Restore this version? Your current draft stays in history, but this replaces what you are editing now. Cancel leaves your draft unchanged.</span>
      <Button size="sm" onClick={onConfirm}>{label}</Button>
      <Button ref={cancelRef} size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
    </div>
  );
}

export interface VersionHistoryViewProps {
  document: StoredDocument;
  onBack: () => void;
  onRestore: (snapshot: DocumentSnapshot) => void;
  onDuplicateSnapshot: (snapshot: DocumentSnapshot) => void;
}

/**
 * Version History for one document: a plain list of checkpoints with a preview,
 * a current-version comparison, and safe restore/duplicate actions. The current
 * draft is always listed first and clearly marked, so returning to it is obvious.
 */
export function VersionHistoryView({ document: document, onBack, onRestore, onDuplicateSnapshot }: VersionHistoryViewProps) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  // Which way the preview explains itself. "Changes" is the default because it
  // answers the question the writer opened the preview to ask; two full columns
  // of near-identical prose make them do the comparison by eye.
  const [comparison, setComparison] = useState<"changes" | "side-by-side">("changes");
  const cancelRestore = (returnFocusId: string) => {
    setConfirmRestoreId(null);
    focusRestoreTrigger(returnFocusId);
  };
  // Only one surface may own the inline confirmation. Opening or closing a
  // preview clears a pending list confirmation, and choosing Restore in the
  // list closes the preview first. This keeps one Cancel button and one
  // document-level Escape listener for a checkpoint.
  const togglePreview = (snapshotId: string) => {
    setConfirmRestoreId(null);
    setPreviewId(previewId === snapshotId ? null : snapshotId);
  };
  const requestListRestore = (snapshotId: string) => {
    setPreviewId(null);
    setConfirmRestoreId(snapshotId);
  };
  const dismissPreview = () => {
    setConfirmRestoreId(null);
    setPreviewId(null);
  };
  const snapshots = [...document.snapshots].reverse();
  const preview = snapshots.find((snapshot) => snapshot.id === previewId) ?? null;
  // Computed inline rather than memoised: it only runs while a preview is open,
  // the diff is bounded and cheap for normal drafts, and React Compiler's
  // `preserve-manual-memoization` rule rejects the object-derived dependency.
  const diff = preview ? diffText(preview.text, document.draft) : null;
  const diffSummary = diff ? describeDiff(diff) : "";
  // The preview is a real dialog: it traps Tab, closes on Escape, and hands
  // focus back to the Preview button it opened from. Its own inline restore
  // confirmation guards only Escape's close action; the trap stays armed so
  // Tab cannot leave the dialog and the opener is captured only once.
  const closePreview = useCallback(() => {
    if (confirmRestoreId !== null && confirmRestoreId === preview?.id) return;
    setConfirmRestoreId(null);
    setPreviewId(null);
  }, [confirmRestoreId, preview?.id]);
  const previewDialogRef = useDialogFocusTrap<HTMLDivElement>(preview !== null, closePreview);

  return <section className="full-view">
    {/* Keep the listener mounted while the preview is closed so opening one
        changes its text instead of mounting a region that already has text. */}
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{diffSummary}</span>
    <div className="full-view-heading">
      <div>
        <p className="eyebrow">Version history</p>
        <h1>{document.title}</h1>
        <p>Checkpoints Draftwise saved for this document. Restoring keeps the current draft in history too.</p>
      </div>
      <Button onClick={onBack}><ArrowLeft size={15} /> Back to document</Button>
    </div>

    <div className="history-list">
      <article className="history-entry is-current">
        <div className="history-entry-main">
          <span className="history-entry-title"><History size={14} /> Current version <Badge className="local-badge">Open</Badge></span>
          <span className="history-entry-meta">{wordCount(document.draft)} words · edited {formatTimestamp(document.updatedAt)}</span>
          <span className="history-entry-excerpt">{excerptOf(document.draft)}</span>
        </div>
      </article>

      {snapshots.length === 0 ? (
        <div className="empty-suggestions">
          <div className="empty-icon"><History size={22} /></div>
          <h3>No earlier versions yet</h3>
          <p>Draftwise saves checkpoints before big changes and when you save manually. Keep writing and history will fill in.</p>
        </div>
      ) : snapshots.map((snapshot) => (
        <article key={snapshot.id} className={`history-entry ${previewId === snapshot.id ? "is-previewing" : ""}`}>
          <div className="history-entry-main">
            <span className="history-entry-title">{REASON_LABELS[snapshot.reason]} · {formatTimestamp(snapshot.createdAt)}</span>
            <span className="history-entry-meta">{wordCount(snapshot.text)} words</span>
            <span className="history-entry-excerpt">{excerptOf(snapshot.text)}</span>
          </div>
          <div className="history-entry-actions">
            <Button size="sm" variant="ghost" aria-label={`${previewId === snapshot.id ? "Hide preview" : "Preview"} ${versionLabel(snapshot)}`} aria-expanded={previewId === snapshot.id} aria-controls={previewId === snapshot.id ? "version-preview-dialog" : undefined} onClick={() => togglePreview(snapshot.id)}>{previewId === snapshot.id ? "Hide preview" : "Preview"}</Button>
            {confirmRestoreId === snapshot.id && preview === null ? (
              <RestoreConfirmActions
                label="Confirm restore"
                onConfirm={() => { onRestore(snapshot); setConfirmRestoreId(null); }}
                onCancel={() => cancelRestore(`restore-trigger-${snapshot.id}`)}
              />
            ) : (
              <Button id={`restore-trigger-${snapshot.id}`} size="sm" variant="ghost" aria-label={`Restore ${versionLabel(snapshot)}`} onClick={() => requestListRestore(snapshot.id)}><RotateCcw size={13} /> Restore</Button>
            )}
            <Button size="sm" variant="ghost" aria-label={`Save as new: ${versionLabel(snapshot)}`} onClick={() => onDuplicateSnapshot(snapshot)}><Copy size={13} /> Save as new</Button>
          </div>
        </article>
      ))}
    </div>

    {preview ? (
      <div ref={previewDialogRef} id="version-preview-dialog" className="history-preview" role="dialog" tabIndex={-1} aria-label="Version preview">
        <div className="history-preview-header">
          <strong>{REASON_LABELS[preview.reason]} · {formatTimestamp(preview.createdAt)}</strong>
          <button type="button" aria-label="Close preview" onClick={dismissPreview}><X size={15} /></button>
        </div>
        <div className="history-preview-toolbar">
          {/* Buttons with aria-pressed rather than a tablist: these switch the
              body of one dialog, and a half-implemented tablist would promise
              arrow-key navigation the preview does not implement. */}
          <div className="history-preview-modes" role="group" aria-label="Preview format">
            <Button size="sm" variant={comparison === "changes" ? "default" : "ghost"} aria-pressed={comparison === "changes"} onClick={() => setComparison("changes")}>Changes</Button>
            <Button size="sm" variant={comparison === "side-by-side" ? "default" : "ghost"} aria-pressed={comparison === "side-by-side"} onClick={() => setComparison("side-by-side")}>Side by side</Button>
          </div>
          <span className="history-diff-summary" aria-hidden="true">{diffSummary}</span>
        </div>
        {diff && comparison === "changes" ? (
          diff.summary.changedBlocks === 0 ? (
            <div className="history-diff-empty">
              <p>This version is identical to the current draft.</p>
            </div>
          ) : (
            <div className="history-diff-panel">
              <p className="history-diff-legend"><ins>Added since this version</ins> <del>Removed since this version</del></p>
              <div className="history-diff" aria-label="Changes from this version to the current draft">
                {diff.parts.map((part, index) => part.kind === "same"
                  ? <span key={index}>{part.text}</span>
                  : part.kind === "added"
                    ? <ins key={index} className="diff-added">{part.text}</ins>
                    : <del key={index} className="diff-removed">{part.text}</del>)}
              </div>
              {diff.precise ? null : <small className="history-diff-note">This draft is long, so the comparison is by paragraph rather than by word.</small>}
            </div>
          )
        ) : null}
        {comparison === "side-by-side" ? (
          <div className="history-preview-columns">
            <div>
              <small>Current version</small>
              <p>{document.draft || "Empty"}</p>
            </div>
            <div>
              <small>{REASON_LABELS[preview.reason]} · {formatTimestamp(preview.createdAt)}</small>
              <p>{preview.text || "Empty"}</p>
            </div>
          </div>
        ) : null}
        <div className="history-preview-actions">
          <Button size="sm" variant="ghost" onClick={dismissPreview}>Back to current</Button>
          {confirmRestoreId === preview.id ? (
            <RestoreConfirmActions
              label="Confirm restore this version"
              onConfirm={() => { onRestore(preview); setConfirmRestoreId(null); setPreviewId(null); }}
              onCancel={() => cancelRestore("restore-preview-trigger")}
            />
          ) : (
            <Button id="restore-preview-trigger" size="sm" variant="outline" onClick={() => setConfirmRestoreId(preview.id)}><RotateCcw size={13} /> Restore this version</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => { onDuplicateSnapshot(preview); dismissPreview(); }}><Copy size={13} /> Save as new document</Button>
        </div>
      </div>
    ) : null}
  </section>;
}
