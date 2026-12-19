import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

test("restore cancel focuses the re-rendered trigger instead of the disconnected one", async () => {
  const history = await readFile(historyUrl, "utf8");
  const helper = history.match(/function focusRestoreTrigger\(returnFocusId: string\) \{([\s\S]*?)\n\}/u);
  assert.ok(helper, "restore cancellation needs an explicit focus-return helper");

  const requestedIds = [];
  const focusCalls = [];
  const target = {
    focus(options) {
      focusCalls.push(options);
    },
  };
  const factory = new Function(
    "document",
    "requestAnimationFrame",
    `return function focusRestoreTrigger(returnFocusId) {${helper[1]}\n};`,
  );
  const focusRestoreTrigger = factory(
    {
      getElementById(id) {
        requestedIds.push(id);
        return id === "restore-trigger-checkpoint" ? target : null;
      },
    },
    (callback) => {
      callback();
      return 1;
    },
  );

  focusRestoreTrigger("restore-trigger-checkpoint");
  focusRestoreTrigger("missing-trigger");

  assert.deepEqual(requestedIds, ["restore-trigger-checkpoint", "missing-trigger"]);
  assert.deepEqual(focusCalls, [{ preventScroll: true }], "only a real surviving trigger receives focus");
  assert.match(history, /const cancelRestore = \(returnFocusId: string\) => \{\r?\n    setConfirmRestoreId\(null\);\r?\n    focusRestoreTrigger\(returnFocusId\);\r?\n  \};/u);
});

test("list and preview restore cancellations keep their own triggers and existing actions", async () => {
  const history = await readFile(historyUrl, "utf8");

  assert.ok(history.includes("onCancel={() => cancelRestore(`restore-trigger-${snapshot.id}`)}"));
  assert.ok(history.includes("id={`restore-trigger-${snapshot.id}`}"));
  assert.ok(history.includes('onCancel={() => cancelRestore("restore-preview-trigger")}'));
  assert.ok(history.includes('id="restore-preview-trigger"'));

  assert.ok(history.includes("onConfirm={() => { onRestore(snapshot); setConfirmRestoreId(null); }}"));
  assert.ok(history.includes("onConfirm={() => { onRestore(preview); setConfirmRestoreId(null); setPreviewId(null); }}"));
  assert.ok(history.includes("onClick={() => setConfirmRestoreId(snapshot.id)}"));
  assert.ok(history.includes("onClick={() => setConfirmRestoreId(preview.id)}"));
  assert.match(history, /cancelRef\.current\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(history, /event\.key !== "Escape"/u);
  assert.equal((history.match(/<RestoreConfirmActions/gu) ?? []).length, 2);
});
