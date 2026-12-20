import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

function between(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `missing source marker: ${startMarker}`);
  const bodyStart = start + startMarker.length;
  const end = source.indexOf(endMarker, bodyStart);
  assert.ok(end > bodyStart, `missing end marker after: ${startMarker}`);
  return source.slice(bodyStart, end);
}

test("the version preview keeps its focus trap armed during restore confirmation", async () => {
  const [history, hook] = await Promise.all([
    readFile(historyUrl, "utf8"),
    readFile(new URL("../hooks/useDialogFocusTrap.ts", import.meta.url), "utf8"),
  ]);

  assert.ok(
    history.includes("useDialogFocusTrap<HTMLDivElement>(preview !== null, closePreview)"),
    "opening an inline confirmation must not disarm the containing dialog's Tab trap",
  );
  assert.doesNotMatch(history, /const previewTrapOpen/u);
  assert.match(
    hook,
    /useEffect\(\(\) => \{\r?\n    closeRef\.current = onClose;\r?\n    returnRef\.current = returnFocusRef;\r?\n    initialRef\.current = initialFocusRef;\r?\n  \}\);/u,
    "the latest close callback must be mirrored without re-running the focus-capturing effect",
  );
  assert.match(hook, /\}, \[open\]\);/u, "the opener and final return target must still be captured only when open changes");
});

test("nested Escape guards only the preview's own confirmation and later closes normally", async () => {
  const history = await readFile(historyUrl, "utf8");
  const closeBody = between(
    history,
    "const closePreview = useCallback(() => {",
    "\n  }, [confirmRestoreId, preview?.id]);",
  );
  const previewStates = [];
  const confirmationStates = [];
  const setPreviewId = (value) => { previewStates.push(value); };
  const setConfirmRestoreId = (value) => { confirmationStates.push(value); };
  const runClosePreview = new Function(
    "confirmRestoreId",
    "preview",
    "setConfirmRestoreId",
    "setPreviewId",
    `"use strict";\n${closeBody}`,
  );
  const preview = { id: "checkpoint" };

  runClosePreview("checkpoint", preview, setConfirmRestoreId, setPreviewId);
  assert.deepEqual(previewStates, [], "the containing preview must stay open for its own active confirmation");
  assert.deepEqual(confirmationStates, [], "the matching confirmation must remain mounted for its own Escape handler");

  runClosePreview("another-list-entry", preview, setConfirmRestoreId, setPreviewId);
  runClosePreview(null, preview, setConfirmRestoreId, setPreviewId);
  assert.deepEqual(
    previewStates,
    [null, null],
    "an unrelated list confirmation or no confirmation must not disable normal preview close",
  );
  assert.deepEqual(
    confirmationStates,
    [null, null],
    "a normal preview close must clear any stale confirmation state",
  );
});
