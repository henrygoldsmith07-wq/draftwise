# Goal: Recover conflicting edits from the app in two real browser tabs

Repo: henrygoldsmith07-wq/draftwise — local path C:/Users/rober/Documents/Qoder/2026-11-07/6d49ce5d/draftwise
HEAD at start: d2646fe. All work local and uncommitted. No push/PR/merge/deploy.

## Goal and finish line
Starting from the prior cross-tab conflict flag, let the writer compare unsaved
text with the newer saved version and preserve both through an explicit action.
An unresolved conflict must be recoverable after reload. Finish only when an
automated two-tab test through the app UI proves simultaneous edits, reload with
conflict pending, recovery of both exact texts, and ordinary autosave after
resolution. Run relevant repo gates and a production build locally.

## Success criteria and checks
1. Two tabs, simultaneous edits: tab A holds unsaved text while tab B saves
   newer text; conflict detected through the real lifecycle/transport path.
2. Compare: UI shows both exact texts side by side.
3. Reload: the unresolved conflict and both exact texts survive a reload.
4. Recover both: explicit "Keep both drafts" leaves one document with the local
   text and a separate document with the saved text, verbatim.
5. Autosave after resolution: a further edit persists and survives reload.
6. Gates: unit suite, type-check, lint, e2e, production build.

## Progress
- [x] lib/conflict-recovery.ts: bounded, validated durable conflict record in
      localStorage (both exact texts, ids, titles, stamps).
- [x] DocumentLifecycle: persists record on conflict, restores it on load,
      recoverConflict(keep-both | keep-mine | use-saved) preserves exact texts
      and flushes, then clears the record.
- [x] UI: ConflictRecoveryDialog with labelled read-only versions and actions;
      TopBar "Resolve draft conflict" button; conflict auto-opens on detection
      and on reload; save status warns.
- [x] Unit tests: tests/conflict-recovery.test.mjs (4 tests), 9/9 with the
      earlier cross-tab tests.
- [x] e2e/cross-tab-conflict.spec.mjs passes: two real tabs, simultaneous
      edits, reload with conflict pending, comparison of both exact texts,
      "Keep both drafts" recovery, ordinary autosave after resolution.
      (Playwright clock froze both tabs, so the test now uses a page-scoped
      init-script shim that only stretches tab A's 500ms autosave.)
- [x] Gates: unit suite 806/806; type-check 0; lint 0 errors (4 pre-existing
      warnings); production build (npm run build:vercel) exit 0; focused e2e 1/1.
      Full e2e suite run recorded separately.

## Outcome
Finish line met through the app UI. Local changes are uncommitted; no push, PR,
merge, deploy, send or deletion.

## Notes
- Cross-tab sync remains best effort; a quota or transport failure never fails
  the actual save.
- Real browser verification uses Playwright's page clock to freeze tab A's
  autosave so its text is genuinely unsaved when tab B writes.
