# Competitor-sourced feature: keyboard Command Palette

Routine run 29 Nov 2026. Skill: copy-a-competitor-feature-into-the-repo (High effort).
All work local and uncommitted. No push/PR/merge/deploy/send.

## Chosen goal

Give the writer one keyboard entry point (Ctrl/Cmd+K) for every Draftwise
action and for jumping to any document. A search box filters a flat list of
enabled commands; Arrow Up/Down moves the selection and Enter runs it; the
palette closes after an action and focus returns to where it came from.

## Evidence this is the highest-impact gap

- Normal workflow: the dashboard searches across drafts, the editor owns
  Ctrl/Cmd+F for in-draft find, and review/undo/save each have a binding, but
  there is no single place to discover or run those actions from the keyboard.
  A writer who cannot remember a binding must go back to the mouse. A repository
  search found no palette, quick-open or command-menu implementation.
- Draftwise has many views (documents, editor, insights, history, extension,
  settings) and per-document actions; the shortcut help dialog is the only
  keyboard index and it is read-only. A palette turns that index into something
  runnable.
- Distinct from prior passes (find & replace, conflict recovery, reading-level
  target, accessibility sweeps). No storage or AI work is involved.

## Sources opened and exact behaviour observed

1. Notion Help, "Keyboard shortcuts":
   https://www.notion.com/help/keyboard-shortcuts
   Observed verbatim: "Use `cmd/ctrl` + `P` or `cmd/ctrl` + `K` to open search
   or jump to a recently viewed page." Also: with a block selected,
   "press `cmd/ctrl` + `/` to edit or change one or more selected blocks ...
   Just type the action, block or color you want."
2. Visual Studio Code Docs, "Keyboard shortcuts for Visual Studio Code":
   https://code.visualstudio.com/docs/getstarted/keybindings
   Observed verbatim: "Ctrl+Shift+P is bound to Show All Commands to bring up
   the Command Palette." On the Keyboard Shortcuts editor: "To find commands or
   keyboard shortcuts, use the search box and enter a command or shortcut to
   filter the list."
3. Obsidian Help, "Command palette":
   https://obsidian.md/help/plugins/command-palette
   Observed (page text retrieved via web search index; direct fetch returned
   no body): "Press `Ctrl+P` (or `Cmd+P` on macOS) to open the Command palette";
   "Type the name of the command you want to run"; "Navigate to the command
   using the arrow keys"; "Press `Enter`"; the palette "supports fuzzy
   matching".

Licensing: all three are public vendor help pages, not source code. No code,
assets, screenshots or interface design were copied. Only the behaviour — one
searchable keyboard menu that runs actions — is adapted in this repo's own
TypeScript, dialog primitives and CSS.

## Plan and verification

- New pure module `lib/command-palette.ts`: command shape, case-insensitive
  substring/keyword/subsequence ranking with a bounded result cap, stable
  ordering, and grouping for display. Unit tests in
  `tests/command-palette.test.mjs`.
- New `components/draftwise/dialogs/CommandPalette.tsx` using the repo's Radix
  dialog, Input and Button primitives; keyboard and pointer selection, grouped
  results, empty state, shortcut labels.
- Wire Ctrl/Cmd+K in `app/page.tsx`; list the binding in the shortcuts dialog;
  add CSS in `app/globals.css`.
- Verify through the normal entry point: a Playwright e2e journey that opens
  the palette with the keyboard, filters by name and keyword, runs a view
  change and opens a document by name, and confirms Escape closes it.
- Repo gates: full unit suite, ESLint, type-check, `evaluate --strict`,
  extension bundle check, `git diff --check`.

## Progress

- [x] Sources opened and gap confirmed.
- [x] Pure module `lib/command-palette.ts` + 8 unit tests in `tests/command-palette.test.mjs`.
- [x] Dialog `components/draftwise/dialogs/CommandPalette.tsx`: combobox search,
      grouped options, wrapped Arrow Up/Down, Enter, Home/End, mouse selection,
      `aria-activedescendant`, empty state; focus returns to the opener on close.
- [x] Page wiring: Ctrl/Cmd+K guarded in the global handler, commands rebuilt
      from the live view/document list, draft-only actions offered only when the
      editor is open with no conflict, dispatch for navigation, find, save,
      undo/redo, settings, shortcuts, new/sample draft, theme and document open.
      Binding listed in the shortcuts dialog; CSS added in `app/globals.css`.
- [x] e2e through the real app UI: `e2e/command-palette.spec.mjs` 2/2 passed
      (keyword filtering, arrow highlight, Enter runs, Escape closes, opening a
      named draft, focus return, reload persistence). The existing
      `e2e/find-replace.spec.mjs` also still passes 2/2.
- [x] Repo gates: full unit suite 827/827; ESLint 0 errors on all changed files;
      `next typegen` then `tsc --noEmit` exit 0; `evaluate --strict` exit 0;
      `build-extension.mjs` exit 0 (bundles up to date); `git diff --check` clean.

## Gaps

- Full cross-browser e2e and a fresh production build were not re-run this
  round; the normal dev-server entry point, focused Chromium journeys and the
  static gates were.
- The dev server emits two pre-existing PostCSS `@import`-order warnings from
  `app/globals.css` lines 7-9, above the CSS added here; they do not affect the
  app or the tests.
- `git diff --exit-code` on the extension bundles reports differences against
  HEAD from earlier preserved uncommitted grammar changes, not from this UI-only
  change; the deterministic build check passes.

## Addendum — 18 Dec 2026 (routine C16, skill v34): highlight follows the command, not the row

- New direct reference inspected: VS Code issue #142941
  (https://github.com/microsoft/vscode/issues/142941), "QuickPick active item is
  reset to first item on programmatically update value". Observed verbatim: a
  programmatic value/items change re-filters the picker and calls
  trySelectFirst(), resetting the active item to the first row; the maintainer
  confirms the reset "was done intentionally" and suggests the identity-tracking
  workaround: "store the active item, programmatically update the value, reset
  the active item". Inspicado (https://inspicado.com) was re-checked the same
  round and is still site-wide offline (503, bot-traffic notice), so no further
  examples were inspectable; no claims made from it.
- Defect fixed: the palette kept the highlight as a bare row index while the
  page rebuilds commands from live state, so a cross-tab list change could leave
  Enter running a shifted command or silently doing nothing. The highlight is
  now tracked as a command id and the row is derived per render
  (resolvePaletteIndex in lib/command-palette.ts): it follows the command to its
  new position, falls back to the first visible row when the command is gone,
  and yields -1 on an empty list. Reproduced before/after with a pure-logic
  probe; focused tests 11/11, full suite 832/832 in two consecutive runs.
  eslint/tsc/e2e unrun (dev toolchain stripped on this machine).
