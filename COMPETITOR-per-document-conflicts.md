# Competitor-sourced improvement: per-document conflict recovery

Skill: copy-a-competitor-feature-into-the-repo (High effort). All work local and uncommitted.

## Sources opened and observed

1. Dropbox Help — "What's a conflicted copy?" (updated 15 May 2025):
   https://help.dropbox.com/organize/conflicted-copy
   Observed verbatim: "A conflicted copy is a file that Dropbox creates when multiple
   people edit the same file at the same time. The editor's username, 'conflicted copy',
   and the save date will be added to the filename." It lists three causes, including
   offline edits and a file left open in an application with auto-save, and says the
   best resolution is to "compare both versions and merge them manually". The conflict
   is attached to the affected file, not to the whole account.

2. Apache CouchDB 3.5 docs — "Replication and conflict model":
   https://docs.couchdb.org/en/stable/replication/conflicts.html
   Observed: conflicting revisions belong to one document (`GET /db/doc?conflicts=true`
   returns `_conflicts` for that document), both divergent revisions are retained after
   replication, and the application "will, at minimum, have to present the conflicting
   versions to Alice" because a deterministic winner otherwise hides the other revision.
   The docs also recommend presenting every revision and resolving explicitly.

3. Microsoft Support — "Duplicate files in OneDrive":
   https://support.microsoft.com/en-gb/onedrive/duplicate-files-in-onedrive
   Observed: OneDrive marks a duplicated file by adding the computer name to its
   filename, i.e. the competing copy is kept under a distinguishable name rather than
   silently replacing the original.

Licensing: these are public vendor help and documentation pages, not source code.
No code, assets, screenshots or interface design were copied. Only the behaviour —
keep each document's competing versions, label them, and let the writer choose — is
adapted in this repo's own types, storage and UI style.

## Gap and adaptation

A direct probe through `DocumentLifecycle` created two conflicts in one tab. The old
`draftwise:conflict:v1` key held a single record: the second document's conflict replaced
the first, and after reload only the second draft's unsaved text remained. The first
draft's unsaved text was unrecoverable.

The conflict store is now a bounded, validated collection keyed by document id
(`draftwise:conflicts:v1`, max 25 records), with one-time migration of the old single
key. `DocumentLifecycle` reads all records on load, writes only the affected document's
record, resolves one document at a time, and drops a record when its document is
deleted or local data is cleared. The recovery dialog shows a draft picker when more
than one conflict exists and keeps the remaining conflicts pending after a decision.
"Clear all local data" now removes both conflict keys.

## Verification

- `tests/conflict-recovery.test.mjs`: 9/9, including two independent conflicts across
  reload, resolving one while the other stays durable, per-record validation, legacy
  migration, and deletion cleanup.
- Full unit suite: 811/811. Type-check 0 errors. Lint 0 errors (4 pre-existing warnings).
- Extension suite 26/26, extension bundles unchanged, and `npm run evaluate -- --strict` passed.
- Browser journey `e2e/multiple-conflicts.spec.mjs`: 1/1 passed — two real tabs create
  two conflicts, both survive reload, the picker shows both exact pairs, and resolving
  one leaves the other recoverable with both drafts and both saved copies in the
  library. The existing `e2e/cross-tab-conflict.spec.mjs` also passed 1/1.
- Type-check 0 errors after the final copy change; lint on all changed files 0 errors.
- Production build (`npm run build:vercel`) exit 0. A first attempt failed on stale
  generated `.next/types` while the dev server ran concurrently; rerunning after the
  browser suite finished regenerated the types and passed.
- `git diff --check` clean.

## Files changed for this improvement

- lib/conflict-recovery.ts
- lib/document-lifecycle.ts
- lib/clear-local-data.ts
- hooks/useDocuments.ts
- components/draftwise/dialogs/ConflictRecoveryDialog.tsx
- app/page.tsx
- app/globals.css
- tests/conflict-recovery.test.mjs
- e2e/multiple-conflicts.spec.mjs
