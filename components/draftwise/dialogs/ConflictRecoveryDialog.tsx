"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ConflictMode, ConflictRecord } from "@/lib/conflict-recovery";

interface ConflictRecoveryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Single-record shorthand; `records` takes precedence when supplied. */
  record?: ConflictRecord | null;
  /** Every unresolved conflict, so several drafts can be resolved in turn. */
  records?: ConflictRecord[];
  onRecover: (mode: ConflictMode, documentId?: string) => void;
  theme?: "dark" | "light";
}

/**
 * Side-by-side view of the two versions involved in a cross-tab conflict.
 *
 * The text is shown verbatim so the writer can compare exactly what they typed
 * here with what another tab saved. "Keep both drafts" is the safe default: it
 * leaves the unsaved text as the active draft and copies the saved text into a
 * new document, so no wording is lost whichever one the writer prefers later.
 *
 * When more than one draft is in conflict, each one gets its own tab in this
 * dialog. Resolving one leaves the others pending, including across a reload.
 */
export function ConflictRecoveryDialog({ open, onOpenChange, record, records, onRecover, theme }: ConflictRecoveryDialogProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const all = records && records.length > 0 ? records : record ? [record] : [];
  const current = all.find((item) => item.documentId === selectedId) ?? all[0] ?? null;
  if (!current) return null;

  const recover = (mode: ConflictMode) => {
    onRecover(mode, current.documentId);
    // The parent removes this record from its list; the dialog stays open for
    // the next unresolved draft, or unmounts when the last one is resolved.
    setSelectedId(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-theme={theme} className="conflict-dialog">
        <DialogHeader>
          <DialogTitle>Resolve competing drafts</DialogTitle>
          <DialogDescription>
            Another tab saved newer text while this tab had unsaved changes. Both versions are kept until you choose.
            {all.length > 1 ? " Choose a draft below; the others stay pending." : ""}
          </DialogDescription>
        </DialogHeader>
        {all.length > 1 ? (
          <div className="conflict-picker" aria-label="Drafts with competing versions">
            <p className="conflict-count">Draft {all.indexOf(current) + 1} of {all.length}</p>
            <div className="conflict-picker-buttons">
              {all.map((item, index) => (
                <Button
                  key={item.documentId}
                  type="button"
                  size="sm"
                  variant={item.documentId === current.documentId ? "default" : "outline"}
                  aria-pressed={item.documentId === current.documentId}
                  onClick={() => setSelectedId(item.documentId)}
                >
                  {index + 1}. {item.localTitle || item.savedTitle || "Untitled draft"}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="conflict-columns">
          <section aria-label="Unsaved text in this tab">
            <h3>Your unsaved text</h3>
            <textarea
              aria-label="Your unsaved text"
              readOnly
              value={current.localDraft}
              rows={10}
            />
          </section>
          <section aria-label="Newer text saved by another tab">
            <h3>Newer saved version</h3>
            <textarea
              aria-label="Newer saved version"
              readOnly
              value={current.savedDraft}
              rows={10}
            />
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Decide later</Button>
          <Button variant="outline" onClick={() => recover("keep-mine")}>Keep mine only</Button>
          <Button variant="outline" onClick={() => recover("use-saved")}>Use saved version</Button>
          <Button onClick={() => recover("keep-both")}>Keep both drafts</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
