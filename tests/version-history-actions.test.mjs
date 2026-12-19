import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

test("version history actions name their checkpoint and Preview exposes its state", async () => {
  const history = await readFile(historyUrl, "utf8");

  assert.match(history, /function versionLabel\(snapshot: DocumentSnapshot\)/u);
  assert.ok(history.includes('aria-label={`${previewId === snapshot.id ? "Hide preview" : "Preview"} ${versionLabel(snapshot)}`}'));
  assert.ok(history.includes('aria-expanded={previewId === snapshot.id}'));
  assert.ok(history.includes('aria-controls={previewId === snapshot.id ? "version-preview-dialog" : undefined}'));
  assert.ok(history.includes('aria-label={`Restore ${versionLabel(snapshot)}`}'));
  assert.ok(history.includes('aria-label={`Save as new: ${versionLabel(snapshot)}`}'));
  assert.ok(history.includes('id="version-preview-dialog"'));
});

test("version history semantics preserve the visible labels and existing actions", async () => {
  const history = await readFile(historyUrl, "utf8");

  assert.ok(history.includes('{previewId === snapshot.id ? "Hide preview" : "Preview"}'));
  assert.ok(history.includes('onClick={() => setPreviewId(previewId === snapshot.id ? null : snapshot.id)}'));
  assert.ok(history.includes('onClick={() => setConfirmRestoreId(snapshot.id)}'));
  assert.ok(history.includes('onClick={() => onDuplicateSnapshot(snapshot)}'));
  assert.ok(history.includes('Restore this version</Button>'));
  assert.ok(history.includes('Save as new document</Button>'));
});
