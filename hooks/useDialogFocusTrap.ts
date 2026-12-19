"use client";

import { useEffect, useRef } from "react";
import { DIALOG_FOCUSABLE_SELECTOR, nextTrapIndex } from "@/lib/dialog-focus";

/**
 * Focus management for the hand-rolled dialogs.
 *
 * While `open`, the dialog keeps keyboard focus inside itself: opening moves
 * focus to its first control (or the dialog shell when it has none), Tab and
 * Shift+Tab cycle instead of escaping, and Escape calls `onClose`. Closing
 * returns focus to whatever held it before the dialog opened — or to
 * `returnFocusRef` when that element is gone, which happens when the trigger
 * unmounts while its confirmation is showing.
 *
 * `initialFocusRef` is optional and backwards compatible. Pass it when the
 * first control would be destructive: a confirmation that opens with the
 * delete button focused is one Enter press away from doing damage, so callers
 * can name the safe action (Cancel / Keep them) instead. If the ref is absent
 * or detached, behaviour is unchanged — the first focusable still wins.
 *
 * The effect only touches the DOM (focus, listeners). It never calls setState,
 * so the render-then-effect cascade the set-state-in-effect rule guards
 * against cannot happen here.
 */
export function useDialogFocusTrap<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  // Read-only so any element ref (button, div) is accepted without a cast:
  // the hook only ever reads `.current`.
  returnFocusRef?: { readonly current: HTMLElement | null },
  initialFocusRef?: { readonly current: HTMLElement | null },
) {
  const dialogRef = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  const returnRef = useRef(returnFocusRef);
  const initialRef = useRef(initialFocusRef);

  // Mirror the latest inputs without re-arming the trap or recapturing focus.
  useEffect(() => {
    closeRef.current = onClose;
    returnRef.current = returnFocusRef;
    initialRef.current = initialFocusRef;
  });

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog || typeof document === "undefined") return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () => [...dialog.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)];
    const requested = initialRef.current?.current;
    const initial = requested && requested.isConnected ? requested : (focusables()[0] ?? dialog);
    // A confirmation can add prose above its buttons inside a scrollable
    // dialog. Bring the target into view before focusing with preventScroll,
    // otherwise the focused safe action can sit below the fold.
    const focusItem = (element: HTMLElement) => {
      element.scrollIntoView({ block: "nearest" });
      element.focus({ preventScroll: true });
    };
    focusItem(initial);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = current === -1
        ? (event.shiftKey ? items.length - 1 : 0)
        : nextTrapIndex(current, items.length, event.shiftKey);
      event.preventDefault();
      const target = items[next];
      if (target) focusItem(target);
    };
    // Capture phase so a nested stopPropagation (e.g. inside a card button)
    // cannot let Tab slip out of the dialog unnoticed.
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const fallback = returnRef.current?.current;
      const target = fallback && fallback.isConnected ? fallback : previouslyFocused;
      if (target && target.isConnected) target.focus({ preventScroll: true });
    };
    // onClose, returnFocusRef and initialFocusRef are mirrored into refs
    // above, so a caller passing a fresh callback each render must not tear
    // down and re-run the trap — that would pull focus back to the first
    // control mid-interaction and re-capture focus off the intended target.
    // Keeping deps to [open] captures focus once on open and returns it on
    // close, while the ref mirrors keep the callbacks current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return dialogRef;
}
