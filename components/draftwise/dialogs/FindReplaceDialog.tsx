"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
  onNext,
  onPrevious,
  onReplace,
  onReplaceAll,
}: FindReplaceDialogProps) {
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

          <p className="find-replace-status" role="status" aria-live="polite">{status}</p>
          <p className="find-replace-hint">Enter finds the next match, Shift + Enter the previous one.</p>

          <div className="find-replace-actions">
            <Button size="sm" variant="outline" onClick={onPrevious} disabled={!hasMatches}>Previous</Button>
            <Button size="sm" variant="outline" onClick={onNext} disabled={!hasMatches}>Next</Button>
            <Button size="sm" onClick={onReplace} disabled={!hasMatches}>Replace</Button>
            <Button size="sm" onClick={onReplaceAll} disabled={!hasMatches}>Replace all</Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
