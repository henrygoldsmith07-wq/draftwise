"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface ClearDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  theme?: "dark" | "light";
}

/** Ask before clearing the current draft, with Cancel as the safe first action. */
export function ClearDocumentDialog({ open, onOpenChange, onConfirm, theme }: ClearDocumentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-theme={theme}>
        <DialogHeader>
          <DialogTitle>Clear this draft?</DialogTitle>
          <DialogDescription>
            This clears the current draft&apos;s text and review state. The document, its goals and its existing checkpoints stay on this device. Cancel keeps everything unchanged.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>Clear draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
