import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const editorUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);
const dialogUrl = new URL("../components/draftwise/dialogs/ClearDocumentDialog.tsx", import.meta.url);

test("clear-document guards cover loading, empty, matching and stale targets", async () => {
  const { canRequestClearDocument, clearDocumentTargetMatches } = await import("../lib/clear-document.ts");

  assert.equal(canRequestClearDocument(true, "draft words"), false);
  assert.equal(canRequestClearDocument(false, ""), false);
  assert.equal(canRequestClearDocument(false, " "), true);
  assert.equal(canRequestClearDocument(false, "draft words"), true);

  const target = { id: "doc-a", draft: "original words" };
  assert.equal(clearDocumentTargetMatches(target, "doc-a", "original words"), true);
  assert.equal(clearDocumentTargetMatches(target, "doc-b", "original words"), false);
  assert.equal(clearDocumentTargetMatches(target, "doc-a", "newer words"), false);
  assert.equal(clearDocumentTargetMatches(null, "doc-a", "original words"), false);
});

test("clear-document confirmation preserves cancel, empty, loading and stale-target behavior", async () => {
  const [page, editor, dialog] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(editorUrl, "utf8"),
    readFile(dialogUrl, "utf8"),
  ]);
  const { clearDocumentTargetMatches } = await import("../lib/clear-document.ts");

  assert.match(page, /onClearDocument=\{requestClearDocument\}/u);
  assert.match(page, /<ClearDocumentDialog open=\{clearDocumentOpen\} onOpenChange=\{changeClearDocumentOpen\} onConfirm=\{confirmClearDocument\}/u);
  assert.match(page, /canRequestClearDocument\(loading, draftText\)/u);
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| clearDocumentOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
  assert.match(page, /if \(settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| clearDocumentOpen \|\| paletteOpen\) return;/u);

  assert.match(editor, /const clearDocumentAvailable = canRequestClearDocument\(props\.loading, props\.draft\);/u);
  const trigger = editor.match(/<Button\b[^>]*aria-label="Clear document"[^>]*>/u);
  assert.ok(trigger, "the editor needs a named Clear document trigger");
  assert.match(trigger[0], /disabled=\{!clearDocumentAvailable\}/u);
  assert.match(trigger[0], /onClick=\{props\.onClearDocument\}/u);
  assert.match(trigger[0], /type="button"/u);

  assert.match(dialog, /<DialogTitle>Clear this draft\?<\/DialogTitle>/u);
  assert.match(dialog, /The document, goals and checkpoints stay\./u);
  assert.match(dialog, /<Button type="button" variant="outline" onClick=\{\(\) => onOpenChange\(false\)\}>Cancel<\/Button>/u);
  assert.match(dialog, /<Button type="button" variant="destructive" onClick=\{onConfirm\}>Clear draft<\/Button>/u);
  assert.doesNotMatch(dialog, /<form/u);

  const confirm = page.match(/const confirmClearDocument = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(confirm, "the real confirmation callback should be executable");
  assert.match(confirm[1], /clearDocumentTargetMatches\(target, activeId, draftText\)/u);
  const runConfirm = new Function(
    "clearDocumentTarget",
    "clearDocumentTargetMatches",
    "activeId",
    "draftText",
    "showToast",
    "clearDocument",
    "setClearDocumentOpen",
    `"use strict";\n${confirm[1]}`,
  );

  function runScenario(target, activeId, draftText) {
    const transitions = [];
    runConfirm(
      { current: target },
      clearDocumentTargetMatches,
      activeId,
      draftText,
      (toast) => transitions.push(["toast", toast]),
      () => transitions.push(["clear"]),
      (open) => transitions.push(["open", open]),
    );
    return transitions;
  }

  const matching = runScenario({ id: "doc-a", draft: "original words" }, "doc-a", "original words");
  assert.equal(matching.filter(([name]) => name === "clear").length, 1);
  assert.deepEqual(matching.at(-1), ["open", false]);
  assert.equal(matching.some(([name]) => name === "toast"), false);

  for (const [target, activeId, draftText] of [
    [{ id: "doc-a", draft: "original words" }, "doc-b", "original words"],
    [{ id: "doc-a", draft: "original words" }, "doc-a", "newer words"],
  ]) {
    const stale = runScenario(target, activeId, draftText);
    assert.equal(stale.some(([name]) => name === "clear"), false, "a stale target must not clear the current draft");
    assert.equal(stale.some(([name, open]) => name === "open" && open === false), true);
    assert.equal(stale.some(([name, toast]) => name === "toast" && toast.type === "error"), true);
  }
});
