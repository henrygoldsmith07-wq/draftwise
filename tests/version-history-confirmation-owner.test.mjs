import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

function confirmationConditions(source) {
  const matches = [...source.matchAll(/\{([^\n{}]*confirmRestoreId[^\n{}]*)\?\s*\(\s*<RestoreConfirmActions/gu)];
  assert.equal(matches.length, 2, "the list and preview confirmation conditions should both be readable");
  return matches.map((match) => match[1].trim());
}

function evaluateCondition(condition, state) {
  return new Function(
    "confirmRestoreId",
    "preview",
    "previewId",
    "snapshot",
    `"use strict"; return (${condition});`,
  )(state.confirmRestoreId, state.preview, state.previewId, state.snapshot);
}

test("a checkpoint preview has exactly one restore confirmation owner", async () => {
  const history = await readFile(historyUrl, "utf8");
  const [listCondition, previewCondition] = confirmationConditions(history);
  const state = {
    confirmRestoreId: "checkpoint",
    preview: { id: "checkpoint" },
    previewId: "checkpoint",
    snapshot: { id: "checkpoint" },
  };

  assert.deepEqual(
    [evaluateCondition(listCondition, state), evaluateCondition(previewCondition, state)],
    [false, true],
    "the open preview must own the confirmation instead of mounting a second list confirmation",
  );
});

test("list restore remains available without a preview and preview transitions clear pending state", async () => {
  const history = await readFile(historyUrl, "utf8");
  const [listCondition] = confirmationConditions(history);
  assert.equal(
    evaluateCondition(listCondition, {
      confirmRestoreId: "checkpoint",
      preview: null,
      previewId: null,
      snapshot: { id: "checkpoint" },
    }),
    true,
    "the ordinary list confirmation must still render when no preview is open",
  );

  const toggle = history.match(/const togglePreview = \(snapshotId: string\) => \{([\s\S]*?)\n  \};/u);
  const listRequest = history.match(/const requestListRestore = \(snapshotId: string\) => \{([\s\S]*?)\n  \};/u);
  const dismiss = history.match(/const dismissPreview = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(toggle, "opening or closing a preview needs an explicit transition");
  assert.ok(listRequest, "list restore needs an explicit transition that closes any preview");
  assert.ok(dismiss, "explicit preview dismissal needs to clear pending confirmation");
  assert.match(toggle[1], /setConfirmRestoreId\(null\);/u);
  assert.match(listRequest[1], /setPreviewId\(null\);/u);
  assert.match(listRequest[1], /setConfirmRestoreId\(snapshotId\);/u);
  assert.match(dismiss[1], /setConfirmRestoreId\(null\);/u);
  assert.match(dismiss[1], /setPreviewId\(null\);/u);
  assert.match(
    history,
    /const closePreview = useCallback\(\(\) => \{[\s\S]*?setConfirmRestoreId\(null\);[\s\S]*?setPreviewId\(null\);/u,
    "an ordinary Escape close must not leave a hidden confirmation behind",
  );
});
