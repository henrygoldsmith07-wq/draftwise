"use client";

import { useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_FIND_MATCHES } from "@/lib/find-replace";

export interface FindReplaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme?: "dark" | "light";
  query: string;
  onQueryChange: (value: string) => void;
  replacement: string;
  onReplacementChange: (value: string) => void;
  matchCase: boolean;
  wholeWord: boolean;
  onOptionChange: (option: "matchCase" | "wholeWord", value: boolean) => void;
  status: string;
  hasMatches: boolean;
  /** More matches exist beyond the safety cap, so bulk replacement is scoped. */
  replaceAllCapped: boolean;
  onNext: () => void;
  onPrevious: () => void;
  onReplace: () => void;
  onReplaceAll: () => void;
}

/**
 * Find and replace inside the draft that is open in the editor.
 *
 * Focus stays in the dialog while stepping through matches: the page moves the
 * textarea's selection without focusing it, so a writer can hold Enter to walk
 * a long draft. Closing returns focus to the draft itself.
 */
export function FindReplaceDialog({
  open,
  onOpenChange,
  theme,
  query,
  onQueryChange,
  replacement,
  onReplacementChange,
  matchCase,
  wholeWord,
  onOptionChange,
  status,
  hasMatches,
  replaceAllCapped,
  onNext,
  onPrevious,
  onReplace,
  onReplaceAll,
}: FindReplaceDialogProps) {
  const statusRegionRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const region = statusRegionRef.current;
    if (!region) return;
    const next = open ? status : "";
    // Commit the region empty first, then change its text. The equality guard
    // avoids a duplicate mutation when React replays effects in development.
    if (region.textContent !== next) region.textContent = next;
  }, [open, status]);

  const replaceAllLabel = replaceAllCapped ? `Replace first ${MAX_FIND_MATCHES}` : "Replace all";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-theme={theme}>
        <DialogHeader>
          <DialogTitle>Find and replace in this draft</DialogTitle>
          <DialogDescription>
            Search only the document you are editing. Matches are found in the text as written, never as markup.
          </DialogDescription>
        </DialogHeader>

        <div className="find-replace-form">
          <label className="find-replace-field">
            <span>Find</span>
            <Input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (event.shiftKey) onPrevious();
                else onNext();
              }}
              aria-label="Find in draft"
              placeholder="Word or phrase"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="find-replace-field">
            <span>Replace with</span>
            <Input
              value={replacement}
              onChange={(event) => onReplacementChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                onReplace();
              }}
              aria-label="Replace with"
              placeholder="Leave empty to delete matches"
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <div className="find-replace-options">
            <label>
              <input
                type="checkbox"
                checked={matchCase}
                onChange={(event) => onOptionChange("matchCase", event.target.checked)}
              />
              Match case
            </label>
            <label>
              <input
                type="checkbox"
                checked={wholeWord}
                onChange={(event) => onOptionChange("wholeWord", event.target.checked)}
              />
              Whole words only
            </label>
          </div>

          {/* Start empty so the initial match count is a change to an existing
              region, not text arriving with a newly mounted live region. */}
          <p ref={statusRegionRef} className="sr-only" role="status" aria-live="polite" aria-atomic="true" />
          <p className="find-replace-status" aria-hidden="true">{status}</p>
          <p className="find-replace-hint">Enter finds the next match, Shift + Enter the previous one.</p>
          {replaceAllCapped ? (
            <p className="find-replace-hint" id="find-replace-limit">
              Only the first {MAX_FIND_MATCHES} matches are listed. Narrow Find to replace any others.
            </p>
          ) : null}

          <div className="find-replace-actions">
            <Button size="sm" variant="outline" onClick={onPrevious} disabled={!hasMatches}>Previous</Button>
            <Button size="sm" variant="outline" onClick={onNext} disabled={!hasMatches}>Next</Button>
            <Button size="sm" onClick={onReplace} disabled={!hasMatches}>Replace</Button>
            <Button size="sm" onClick={onReplaceAll} disabled={!hasMatches} aria-describedby={replaceAllCapped ? "find-replace-limit" : undefined}>{replaceAllLabel}</Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
