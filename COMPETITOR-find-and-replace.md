# Competitor-sourced feature: find and replace inside the current draft

Routine run 28 Nov 2026. Skill: copy-a-competitor-feature-into-the-repo (High effort).
All work local and uncommitted. No push/PR/merge/deploy/send.

## Chosen goal

Give the writer an in-draft find and replace: open with Ctrl/Cmd+F, step through
every literal match with Previous/Next (wrapping), see "n of m", replace the
current match or all matches, with Match case and Whole words only options.
The match must be selected in the real editor so the writer can see it; closing
the dialog returns focus to the draft.

## Evidence this is the highest-impact gap

- Normal workflow: the writer opens a document (Documents → draft), types in the
  `<textarea class="editor-input" data-review-guard>`, reviews suggestions, and
  uses Insights. The dashboard searches *across* documents, and the outline and
  finding list jump to ranges, but there is no way to locate or replace a chosen
  word or phrase inside the draft itself. `KeyboardShortcutsOverlay` lists no
  find binding; a repository-wide search found no find/replace handler at all.
- Draftwise supports long drafts (analysis is chunked and debounced), which is
  exactly where manual scanning for a term breaks down. This is the single most
  expected editing command absent from the editor.
- Distinct from the last shipped pass (per-document conflict recovery) and from
  the earlier reading-level target; no storage or AI work is involved.

## Sources opened and exact behaviour observed

1. Google Docs Editors Help, "Search and use find and replace - Computer":
   https://support.google.com/docs/answer/62754?hl=en&co=GENIE.Platform%3DDesktop
   Observed verbatim: "You can also search within a file using the keyboard
   shortcut Ctrl + f (⌘ + f on a Mac)"; Edit → Find and replace; next to "Find"
   type the word and next to "Replace with" the new word; "To see the next time
   the word is used, click Next. To go back to the previous word, click Prev";
   options "Match case" and "Match using regular expressions"; "To replace the
   highlighted word, click Replace. To replace the word every time it's used,
   click Replace all."
2. LibreOffice Help, "Find & Replace":
   https://help.libreoffice.org/latest/en-US/text/shared/01/02100000.html
   Observed: "Finds or replaces text or formats in the current document";
   "Match case" matches exact characters; "Whole words only" searches for whole
   words identical to the search text; "Find Previous" / "Find Next" find and
   select the previous/next occurrence; "Replace" replaces the selected text
   and then searches for the next occurrence; "Replace All" replaces all
   occurrences.
3. Obsidian Help, "Find and replace": https://help.obsidian.md/find-and-replace
   Observed: search is "inside the active note" (not the whole vault); select
   "Previous" or "Next" to move between matches; in Find and Replace fields,
   "Select Replace to replace the current match, or Replace all to replace
   every match in the active note."

Licensing: all three are public vendor help pages, not source code. No code,
assets, screenshots or interface design were copied. Only the behaviour —
an in-document search with next/previous and one/all replacement — is adapted
in this repo's own TypeScript, dialog primitives and CSS.

## Plan and verification

- New pure module `lib/find-replace.ts` (literal, bounded, Unicode-safe match
  offsets; whole-word and case options; single/all replacement) — unit tests in
  `tests/find-replace.test.mjs`.
- New `components/draftwise/dialogs/FindReplaceDialog.tsx` wired in `app/page.tsx`,
  with a Ctrl/Cmd+F binding listed in the shortcuts dialog.
- Verify through the normal entry point: a Playwright e2e journey that types a
  draft, opens find with the keyboard, steps matches, replaces one and all,
  checks case/whole-word options, and confirms the text and history are correct.
- Repo gates: full unit suite, type-check, lint, evaluate --strict, extension
  bundle check, production build, focused and full e2e.

## Progress

- [x] Sources opened and gap confirmed.
- [x] Pure module `lib/find-replace.ts` + 8 unit tests in `tests/find-replace.test.mjs`.
- [x] Dialog + page integration + Ctrl/Cmd+F shortcut listed in help + CSS.
- [x] e2e: `e2e/find-replace.spec.mjs` 2/2 passed through the real app UI (dev
      server, Chromium): keyboard open, match stepping with exact textarea
      selection, one/all replace, option narrowing, reload persistence.
- [x] Repo gates: full unit suite 819/819; ESLint 0 errors on all changed files;
      `evaluate --strict` exit 0; extension bundles regenerate deterministically;
      `git diff --check` clean.
- [x] Type-check: source-only `tsc --noEmit --project` override exit 0. Plain
      project `tsc --noEmit` reports 3 errors, all in stale generated
      `.next/types/validator.ts` (missing `AppRoutes`/`LayoutRoutes`/`ParamMap`
      from `./routes.js`); no source error.
- [x] Dated aggregate note appended to the AI Tools/Coding Workflow Notion page
      (https://app.notion.com/p/3fb14ee4277381adab08e46e5ff66ff4).

## Gaps

- Full cross-browser e2e suite and a fresh production build were not re-run
  this round; the normal dev-server entry point, unit suite and static gates
  were.
- The dev server emits two pre-existing PostCSS `@import`-order warnings from
  `app/globals.css` lines 7–9, above the CSS added here.

## Verification detail

- Unit: `node --test --experimental-strip-types tests/find-replace.test.mjs`
  8/8; full suite `tests/*.test.mjs` 819/819.
- Lint: `node node_modules/eslint/bin/eslint.js` on all six changed/new source
  files `--quiet` — 0 errors, 0 warnings.
- Browser: `node node_modules/@playwright/test/cli.js test e2e/find-replace.spec.mjs
  --project=chromium` — 2 passed, 0 failed. The dev server emitted two
  pre-existing PostCSS `@import` order warnings from `app/globals.css` lines 7–9
  (above the new CSS, untouched); they did not affect the app or the tests.
- Gates: `evaluate-rules.mjs --strict` exit 0; `build-extension.mjs` exit 0 with
  SHA256-identical bundles across two consecutive builds.

## Follow-up fixes (routine rounds, Dec 2026; full logs in the agent's review-notes.md)
- 18 Dec 2026 (C14): an empty Find field claimed "No matches" before any search
  ran; the status now names the next action instead.
- 18 Dec 2026 (C15): a stale match index could show "0 of N" or a past-the-end
  position and leave Replace inert after an option toggle or an external draft
  change (cross-tab adoption, restore). Added `clampMatchIndex` and a derived
  `activeFindIndex`; `findStatus` clamps internally. Reference inspected
  directly: VS Code PR #345352 / issue #211426 (stale match index). Unit 10/10,
  full suite 829/829; e2e regression journey written but unrun (dev toolchain
  stripped).
