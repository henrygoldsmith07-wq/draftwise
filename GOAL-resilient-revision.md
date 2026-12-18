# Goal: Resilient draft revision in draftwise (escalated pass)

Repo: henrygoldsmith07-wq/draftwise — local path C:/Users/rober/Documents/Qoder/2026-11-07/6d49ce5d/draftwise
HEAD at start: d2646fe. All work local and uncommitted. No push/PR/deploy/merge.

## Goal
Editing, autosave, version restore, interrupted work and two open tabs must all
end with the newest text on disk, with no silent overwrite of newer work.

## Success criteria and checks
1. Editing + autosave: a queued edit reaches the backend through flush(); stored
   draft and wordCount match. Check: existing lifecycle tests + new probe.
2. Restore earlier version: restoreSnapshot keeps the pre-restore draft in
   history and returns to the chosen snapshot. Check: existing restore tests.
3. Interrupted work: a failed write stays queued, reports error, retries on the
   save path, and a stale rejection cannot requeue over newer text. Check:
   existing lifecycle-reliability tests.
4. Two tabs: tab B must not silently overwrite tab A's newer text. A tab with no
   unsaved edits adopts a newer version from another tab; a tab with unsaved
   edits keeps its own work and reports a conflict. Check: new cross-tab tests
   with two lifecycles sharing one backend, via the normal lifecycle entry point.
5. Legacy drafts: sanitiseStoredDocument still loads old records. Check:
   existing documents-workspace/backup tests.
6. Regression: full unit suite green with all prior uncommitted work preserved.

## Progress
- [x] Baseline reproduced: two lifecycles on one backend — tab B overwrote
      tab A's newer text (stored "TAB B older text"). No cross-tab mechanism exists.
- [x] Milestone 1: lib/cross-tab-sync.ts (BroadcastChannel + localStorage
      fallback, classifyIncoming) and DocumentLifecycle.adoptExternalDocument /
      subscribeToWrites / crossTabConflict state.
- [x] Milestone 2: useDocuments wires the transport, broadcasts successful
      writes, reconciles on visibility/focus; app/page.tsx surfaces the conflict
      in the save-status label.
- [x] Milestone 3: tests/cross-tab-revision.test.mjs (5 tests) covering newer
      adoption, unsaved-work conflict, older-version ignore, new document from
      another tab, and classification.
- [x] Milestone 4: end-to-end probe passed edit+autosave, restore, interrupted
      write retry, and two tabs; full suite 798/798; git diff --check clean.

## Notes
- Equal-millisecond timestamps across tabs are treated as divergence (not an
  echo) unless title and draft are identical; a tab with unsaved work reports a
  conflict instead of overwriting either version. The UI shows the conflict
  until the writer makes a fresh edit or acknowledges it.
- Cross-tab sync is best effort: a quota/transport error never fails the save.
  A tab with no BroadcastChannel uses a storage-event fallback.
- Not verifiable locally: real browser BroadcastChannel delivery across two
  live tabs, and the built PWA in a browser. Verified via the lifecycle entry
  point with two instances sharing one backend.
