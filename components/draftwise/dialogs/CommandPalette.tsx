"use client";

import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { dispatchPaletteCommand, flattenCommandGroups, groupCommands, rankCommands, resolvePaletteIndex, stepPaletteIndex, type PaletteCommand } from "@/lib/command-palette";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme?: "dark" | "light";
  /** The actions that are available right now, in a stable order. */
  commands: readonly PaletteCommand[];
  /** Called with the id of the command the writer chose. */
  onRun: (id: string) => void;
}

/**
 * One keyboard entry point for the whole app.
 *
 * The page owns what can be run; this component only searches, orders and
 * presents those commands. Focus lives in the search box the whole time, so
 * Arrow Up/Down and Enter work without leaving the keyboard, and closing hands
 * focus back to whatever the page was doing before it opened.
 */
export function CommandPalette({ open, onOpenChange, theme, commands, onRun }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  // The highlight is tracked as a command id, not a row number: the page
  // rebuilds the command list from live state, and a row number would land on
  // a different command when that list changes under the open palette.
  const [activeId, setActiveId] = useState<string | null>(null);
  const listId = useId();
  const optionId = useCallback((position: number) => `${listId}-option-${position}`, [listId]);

  const results = useMemo(() => rankCommands(commands, query), [commands, query]);
  const groups = useMemo(() => groupCommands(results), [results]);
  // Grouping brings categories together, which can change the flat order when
  // a query ranks categories interleaved. Every keyboard and ARIA calculation
  // uses this rendered order, not the pre-grouping ranking.
  const displayCommands = useMemo(() => flattenCommandGroups(groups), [groups]);
  const positions = useMemo(() => {
    const map = new Map<string, number>();
    displayCommands.forEach((command, position) => map.set(command.id, position));
    return map;
  }, [displayCommands]);

  // Derivation, not an effect: the highlighted row follows the command id
  // through list changes, so the highlight, aria-activedescendant and Enter
  // always agree on the same visible row.
  const index = resolvePaletteIndex(displayCommands, activeId);

  const run = useCallback((command: PaletteCommand | undefined) => {
    dispatchPaletteCommand(command, onRun, onOpenChange);
  }, [onRun, onOpenChange]);

  const focusInput = useCallback((node: HTMLInputElement | null) => {
    if (node) node.focus();
  }, []);

  // Keep the highlighted row visible when the writer steps past the fold.
  useEffect(() => {
    if (index < 0) return;
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  }, [index, optionId]);

  const highlightRow = (position: number) => {
    // displayCommands[-1] is undefined, so an empty list clears the highlight.
    setActiveId(displayCommands[position]?.id ?? null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      highlightRow(stepPaletteIndex(index, displayCommands.length, "next"));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      highlightRow(stepPaletteIndex(index, displayCommands.length, "previous"));
    } else if (event.key === "Home") {
      event.preventDefault();
      highlightRow(0);
    } else if (event.key === "End") {
      event.preventDefault();
      highlightRow(displayCommands.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(displayCommands[index]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The page owns return focus so a newly opened dialog keeps it. */}
      <DialogContent
        className="max-w-lg"
        data-theme={theme}
        aria-label="Command palette"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>
            Search an action or a draft title, then press Enter to run it.
          </DialogDescription>
        </DialogHeader>

        <div className="palette-body">
          <Input
            ref={focusInput}
            role="combobox"
            aria-label="Search commands"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={index >= 0 && displayCommands[index] ? optionId(index) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Type a command or draft name…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveId(null);
            }}
            onKeyDown={handleKeyDown}
          />

          {/* The empty-state announcement lives in this always-mounted region
              rather than inside the conditionally rendered visible paragraph:
              a live region that mounts with text already inside is not
              reliably announced. The visible paragraph is aria-hidden because
              this region speaks the same message. The region sits outside the
              listbox, which may only contain option and group children. */}
          <p className="sr-only" role="status" aria-live="polite">
            {displayCommands.length === 0 ? "No matching commands." : ""}
          </p>
          <div className="palette-groups" id={listId} role="listbox" aria-label="Commands">
            {displayCommands.length === 0 ? (
              <p className="palette-empty" aria-hidden="true">No matching commands.</p>
            ) : groups.map((group) => (
              <div className="palette-group" role="group" aria-label={group.group} key={group.group}>
                <div className="palette-group-title" aria-hidden="true">{group.group}</div>
                <div className="palette-list">
                  {group.commands.map((command) => {
                    const position = positions.get(command.id) ?? -1;
                    const active = position === index;
                    return (
                      <button
                        type="button"
                        role="option"
                        id={optionId(position)}
                        key={command.id}
                        aria-selected={active}
                        className={`palette-option${active ? " active" : ""}`}
                        onMouseEnter={() => setActiveId(command.id)}
                        onClick={() => run(command)}
                      >
                        <span className="palette-label">{command.label}</span>
                        {command.shortcut ? <kbd className="palette-shortcut">{command.shortcut}</kbd> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <p className="palette-hint">↑ ↓ to move · Enter to run · Esc to close</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
