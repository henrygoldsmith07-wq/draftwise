import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { importDocument, MAX_IMPORT_BYTES, oversizedImport } from "../lib/import-export.ts";
import { clampSelection } from "../lib/selection.ts";
import { canApplyRewritePreview, rewritePreviewForDocument, rewritePreviewForDraft, STALE_REWRITE_MESSAGE } from "../lib/rewrite-retry.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const rewriteUrl = new URL("../hooks/useRewrite.ts", import.meta.url);
const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

test("new drafts require confirmation and start their own history", async () => {
  const page = await readFile(pageUrl, "utf8");
  const dialog = await readFile(new URL("../components/draftwise/dialogs/NewDraftDialog.tsx", import.meta.url), "utf8");
  // The page renders the extracted component, and the dialog supplies the
  // title. Both sides asserted the same "New document" contract: keep the
  // precise page + title checks and the looser title check (subsumed, but
  // harmless coverage of the extracted component).
  assert.match(page, /<NewDraftDialogComponent open=\{newDraftOpen\}/u);
  assert.match(dialog, /<DialogTitle>New document<\/DialogTitle>/u);
  assert.match(dialog, /New document/u);
  // The draft guard reads the document store: document content is the store's
  // exclusive domain, never workspace state.
  assert.match(page, /if \(!\(documents\.active\?\.draft \?\? ""\)\.trim\(\)\)/u);
  const start = page.match(/const startNewDocument = useCallback\(\(title\?: string\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(start);
  // The new document opens its own history from its blank text: the previous
  // document's content can never be undone into it. Recovery is via Documents
  // and version history, not a cross-document undo chain.
  assert.match(start[1], /historyStore\.open\(document\.id/u);
  assert.doesNotMatch(start[1], /historyStore\.commit\(/u);
  assert.doesNotMatch(start[1], /resetHistory/u);
});

test("cancelling a new draft never submits the dialog form", async () => {
  const dialog = await readFile(new URL("../components/draftwise/dialogs/NewDraftDialog.tsx", import.meta.url), "utf8");
  const cancel = dialog.match(/<Button\b[\s\S]*?>Cancel<\/Button>/u);
  assert.ok(cancel, "the new-document dialog should have a Cancel button");
  assert.match(cancel[0], /type="button"/u,
    "Cancel is inside the form, so omitting type makes the browser submit it and create a draft");
  assert.match(dialog, /<Button type="submit">Create document<\/Button>/u,
    "the explicit Create document submit path must remain unchanged");
});

test("destructive local-data clearing is confirmed and editor shortcuts do not fire behind dialogs", async () => {
  const page = await readFile(pageUrl, "utf8");
  // The confirmation lives in its own component; the page only renders it.
  const dialog = await readFile(
    new URL("../components/draftwise/dialogs/ClearDataDialog.tsx", import.meta.url), "utf8");
  assert.match(dialog, /Delete all local data\?/u);
  assert.doesNotMatch(page, /function ClearDataDialog\(/u, "the local duplicate dialog is dead code");
  assert.match(page, /settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen/u);
  assert.match(page, /setClearDataOpen\(true\)/u);
});

test("rewrite-context changes cancel stale previews and requests", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /const updateProvider = useCallback[\s\S]*cancelRewrite\(\)[\s\S]*updateWorkspace\(\{ provider \}\)/u);
  assert.match(page, /const updateStyle = useCallback[\s\S]*cancelRewrite\(\)[\s\S]*updateWorkspace\(\{ style \}\)/u);
  assert.match(page, /const updateGoals = useCallback[\s\S]*cancelRewrite\(\)/u);
  assert.match(page, /if \(!aiEnabled\) cancelRewrite\(\)/u);

  const rewrite = await readFile(rewriteUrl, "utf8");
  assert.match(rewrite, /replacement: "", explanation:/u);
  const cleanup = rewrite.match(/useEffect\(\(\) => \(\) => \{([\s\S]*?)\n  \}, \[\]\);/u);
  assert.ok(cleanup, "rewrite unmount cleanup should exist");
  assert.match(cleanup[1], /runId\.current \+= 1/u);
  assert.match(cleanup[1], /abort\.current\?\.abort\(\)/u);
  assert.match(cleanup[1], /abort\.current = null/u);
});


test("forgetting cloud credentials clears custom headers too", async () => {
  const settings = await readFile(settingsUrl, "utf8");
  assert.match(settings, /onSettingsChange\(\{ \.\.\.settings, apiKey: "", customHeaders: "" \}\)/u);
  assert.match(settings, /Forget cloud credentials/u);
});

test("Save & close stays open and explains itself when immediate persistence fails", async () => {
  const settings = await readFile(settingsUrl, "utf8");
  // The behaviour under test is unchanged from before: a failed save must not
  // close the dialog, because the writer has not actually saved anything. What
  // changed is that the failure is now shown rather than swallowed — the dialog
  // used to sit there with no explanation, so the writer clicked "Save & close"
  // repeatedly with no idea why nothing happened.
  const save = settings.match(/const save = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(save, "save handler should exist");
  assert.match(save[1], /const result = onSave\?\.\(\);/u);
  // Failure keeps the dialog open AND records a reason for it.
  assert.match(save[1], /if \(result && !result\.ok\)/u);
  assert.match(save[1], /return;/u);
  assert.match(save[1], /setSaveError\(/u);
  // Success still closes.
  assert.match(save[1], /onOpenChange\(false\);/u);
  // The reason is rendered accessibly, not set and dropped.
  assert.match(settings, /role="alert"/u);
  assert.match(settings, /\{saveError \?/u);
  assert.match(settings, /Save & close/u);
});

test("undo and redo cancel stale rewrite state and reset selection", async () => {
  const page = await readFile(pageUrl, "utf8");
  const applyHistory = page.match(/const applyHistory = useCallback\(\(next: string \| null\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(applyHistory, "applyHistory callback should exist");
  assert.match(applyHistory[1], /cancelRewrite\(\)/u);
  assert.match(applyHistory[1], /updateDraft\(next, false\)/u);
  assert.match(applyHistory[1], /setSelection\(\{ start: 0, end: 0 \}\)/u);
  assert.match(applyHistory[1], /setActiveIssueId\(null\)/u);
});

test("successful import clears stale selection and rejected imports preserve it", async () => {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const importFromFile = useCallback\(\(file: File\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(callback, "the real import callback should be readable");
  assert.match(callback[2], /setSelection/u, "the selection setter must be a declared dependency");

  const previous = { start: 40, end: 55 };
  const oldTextLength = 500;
  async function runImport(file) {
    const transitions = [];
    let importedText = null;
    const documents = {
      createNew(title, text) {
        importedText = text;
        transitions.push(["create", title, text]);
        return { id: "imported-document", title, draft: text };
      },
    };
    const run = new Function(
      "oversizedImport", "file", "setImportError", "importDocument", "documents",
      "defaultGoals", "defaultDialect", "historyStore", "activityRef",
      "setDismissedIssueKeys", "setActiveIssueId", "setView", "resetUnhidden", "setSelection",
      `"use strict";\n${callback[1]}`,
    );
    run(
      oversizedImport,
      file,
      (message) => transitions.push(["importError", message]),
      importDocument,
      documents,
      {},
      "en-GB",
      { open: (...args) => transitions.push(["history", ...args]) },
      { current: { replace: (...args) => transitions.push(["activity", ...args]) } },
      (value) => transitions.push(["dismissals", value]),
      (value) => transitions.push(["activeIssue", value]),
      (value) => transitions.push(["view", value]),
      (value) => transitions.push(["unhidden", value]),
      (value) => transitions.push(["selection", value]),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const selectionCalls = transitions.filter(([key]) => key === "selection");
    const length = importedText === null ? oldTextLength : importedText.length;
    const finalSelection = selectionCalls.length
      ? clampSelection(selectionCalls.at(-1)[1], length)
      : clampSelection(previous, length);
    return {
      finalSelection,
      selectionCalls,
      creates: transitions.filter(([key]) => key === "create").length,
      keys: transitions.map(([key]) => key),
    };
  }

  const content = "Imported wording stays exactly as written.\n\n".repeat(10);
  const success = await runImport({
    name: "imported-draft.txt",
    size: content.length,
    text: () => Promise.resolve(content),
  });
  assert.deepEqual(success.finalSelection, { start: 0, end: 0 });
  assert.equal(success.selectionCalls.length, 1);
  assert.equal(success.creates, 1);
  assert.ok(success.keys.indexOf("create") < success.keys.indexOf("selection"));
  for (const key of ["history", "activity", "dismissals", "activeIssue", "view", "unhidden"]) {
    assert.ok(success.keys.includes(key), `the ordinary import ${key} transition must remain`);
  }

  let oversizedRead = false;
  const controls = await Promise.all([
    runImport({ name: "binary.txt", size: 1, text: () => Promise.resolve("\u0001") }),
    runImport({
      name: "huge.txt",
      size: MAX_IMPORT_BYTES + 1,
      text: () => { oversizedRead = true; return Promise.resolve("should not be read"); },
    }),
    runImport({ name: "unreadable.txt", size: 20, text: () => Promise.reject(new Error("synthetic read failure")) }),
  ]);
  for (const control of controls) {
    assert.deepEqual(control.finalSelection, previous, "a rejected import must preserve the current selection");
    assert.equal(control.selectionCalls.length, 0);
    assert.equal(control.creates, 0);
  }
  assert.equal(oversizedRead, false, "an oversized file must be rejected before its contents are read");
});

test("version restore preserves state on failure and clears transient review state on success", async () => {
  const page = await readFile(pageUrl, "utf8");
  const line = page.split(/\r?\n/u).find((entry) => entry.includes("onRestore={(snapshot) => {"));
  assert.ok(line, "the real version-restore handler should be readable");
  const marker = "onRestore={(snapshot) => {";
  const start = line.indexOf(marker) + marker.length;
  const end = line.indexOf(" }} onDuplicateSnapshot", start);
  assert.ok(start >= marker.length && end >= 0, "the real handler body should be extractable");
  const body = line.slice(start, end);
  const run = new Function(
    "documents", "historyStore", "setView", "resetUnhidden", "setSelection", "setActiveIssueId", "showToast", "snapshot",
    `"use strict";\n${body}`,
  );
  const runRestore = (restoreResult) => {
    const transitions = [];
    const documents = {
      activeId: "doc-a",
      active: { draft: "current wording" },
      restoreSnapshot(id, snapshotId) {
        transitions.push(["restore", id, snapshotId]);
        if (restoreResult) this.active.draft = "restored wording";
        return restoreResult;
      },
    };
    run(
      documents,
      { reset: (...args) => transitions.push(["history", ...args]) },
      (view) => transitions.push(["view", view]),
      (text) => transitions.push(["unhidden", text]),
      (selection) => transitions.push(["selection", selection]),
      (issue) => transitions.push(["activeIssue", issue]),
      (toast) => transitions.push(["toast", toast]),
      { id: "snapshot-1", text: "restored wording" },
    );
    return { transitions, draft: documents.active.draft };
  };

  const success = runRestore(true);
  assert.ok(success.transitions.some(([name, value]) => name === "selection" && value.start === 0 && value.end === 0));
  assert.ok(success.transitions.some(([name, value]) => name === "activeIssue" && value === null));
  assert.ok(success.transitions.some(([name]) => name === "history"));
  assert.ok(success.transitions.some(([name, value]) => name === "unhidden" && value === "restored wording"));
  assert.ok(success.transitions.some(([name, value]) => name === "view" && value === "write"));

  const failure = runRestore(false);
  assert.equal(failure.draft, "current wording");
  for (const name of ["history", "unhidden", "view", "selection", "activeIssue"]) {
    assert.equal(failure.transitions.some(([key]) => key === name), false, `a rejected restore must not change ${name}`);
  }
  assert.ok(failure.transitions.some(([name, value]) => name === "toast" && value.type === "error"));
});

test("save shortcut is gated by every open dialog", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| clearDocumentOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
  const save = page.match(/if \(modifier && event\.key\.toLowerCase\(\) === "s"\) \{([\s\S]*?)\n      \}/u);
  assert.ok(save, "the save shortcut branch should exist");
  assert.match(save[1], /event\.preventDefault\(\);/u,
    "a blocked shortcut must not open the browser's Save Page dialog");
  assert.match(save[1], /if \(saveKeyAllowed\(event, \{ dialogOpen \}\)\)/u);
  assert.match(save[1], /documents\.saveSnapshot\("manual"\);/u);
  assert.match(save[1], /saveAll\(\);/u);
});

test("history shortcuts claim only the registered draft editor", async () => {
  const page = await readFile(pageUrl, "utf8");
  const conflict = await readFile(
    new URL("../components/draftwise/dialogs/ConflictRecoveryDialog.tsx", import.meta.url), "utf8");
  const rewrite = await readFile(
    new URL("../components/draftwise/RewritePreview.tsx", import.meta.url), "utf8");

  // Other textareas are not the document history's owner. In particular, the
  // conflict comparison is read-only and the rewrite box edits a preview;
  // treating either as the draft made Ctrl+Z/Ctrl+Y rewrite the active draft
  // while the writer was working in that other control.
  assert.match(page, /const inEditor = event\.target === textareaRef\.current;/u);
  assert.doesNotMatch(page, /const inEditor = event\.target instanceof HTMLTextAreaElement;/u);
  assert.match(conflict, /<textarea[\s\S]*?readOnly/u);
  assert.match(rewrite, /<textarea id="rewrite-replacement"/u);
});

test("the command palette shortcut cannot open over another dialog", async () => {
  const page = await readFile(pageUrl, "utf8");
  const branch = page.match(/if \(modifier && event\.key\.toLowerCase\(\) === "k"\) \{([\s\S]*?)\n      \}/u);
  assert.ok(branch, "the command palette shortcut branch should exist");
  assert.match(branch[1], /if \(paletteKeyAllowed\(event, \{ paletteOpen, dialogOpen \}\)\)/u);
  assert.match(branch[1], /if \(!paletteOpen\) openPalette\(\);/u,
    "the ordinary no-dialog opening path must remain");
  assert.match(branch[1], /else changePaletteOpen\(false\);/u,
    "an open palette must still close with the same shortcut");
});

test("dashboard and palette new-document actions share the confirmation guard", async () => {
  const page = await readFile(pageUrl, "utf8");
  const dashboard = page.match(/<DocumentDashboard[\s\S]*?onNew=\{([A-Za-z0-9_]+)\}/u);
  assert.equal(dashboard?.[1], "newDocument",
    "the dashboard must ask before leaving a draft with existing words");
  const palette = page.match(/case "new-draft":\s*([A-Za-z0-9_]+)\(\);/u);
  assert.equal(palette?.[1], "newDocument",
    "the palette must use the same guarded request as the dashboard and editor");
  const guard = page.match(/const newDocument = useCallback\(\(\) => \{[\s\S]*?\n  \}, \[documents\.active, startNewDocument\]\);/u);
  assert.ok(guard, "the shared new-document request should exist");
  assert.match(guard[0], /if \(!\(documents\.active\?\.draft \?\? ""\)\.trim\(\)\)/u);
  assert.match(guard[0], /setNewDraftOpen\(true\)/u);
});

test("help shortcut cannot stack over a dialog or rewrite preview", async () => {
  const page = await readFile(pageUrl, "utf8");
  const overlay = await readFile(
    new URL("../components/draftwise/dialogs/KeyboardShortcutsOverlay.tsx", import.meta.url), "utf8");
  const branch = page.match(/if \(shortcutsKeyAllowed\(event, \{ dialogOpen, rewritePreviewOpen: Boolean\(rewritePreview\) \}\)\) \{([\s\S]*?)\n      \}/u);
  assert.ok(branch, "the help shortcut should use the shared context guard");
  assert.match(branch[1], /event\.preventDefault\(\);/u);
  assert.match(branch[1], /setShortcutsOpen\(true\);/u);
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| clearDocumentOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
  assert.doesNotMatch(overlay, /anywhere to open this dialog again/u);
  assert.match(overlay, /outside a text field, dialog, or rewrite preview/u);
});

test("review shortcuts stand down whenever a dialog owns the keyboard", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(
    page,
    /const reviewAction = view === "write" && !rewritePreview && !dialogOpen \? reviewActionForKey\(event\) : null;/u,
    "single-finding review must use the shared modal state, not only the event target",
  );
  const acceptAll = page.match(/acceptAllKeyAllowed\(event, \{([^}]+)\}\)/u);
  assert.ok(acceptAll, "the bulk-review guard should remain wired");
  assert.match(acceptAll[1], /(?:^|,\s*)dialogOpen\s*(?:,|$)/u,
    "bulk accept must receive the same modal state as the other dialog-owned shortcuts");
});

test("rewrite preview Escape cannot fire behind an open dialog", async () => {
  const page = await readFile(pageUrl, "utf8");
  // The dialogs close on the same Escape keydown without stopping propagation,
  // so the window-level preview cancel must be gated by the shared dialog
  // state; the old unguarded branch dismissed two layers at once.
  assert.doesNotMatch(page, /if \(event\.key === "Escape" && rewritePreview\)/u);
  const branch = page.match(/if \(rewriteEscapeAllowed\(event, \{ dialogOpen, rewritePreviewOpen: Boolean\(rewritePreview\) \}\)\) \{([\s\S]*?)\n      \}/u);
  assert.ok(branch, "the preview Escape should use the shared context guard");
  assert.match(branch[1], /cancelRewrite\(\);/u);
  assert.match(branch[1], /return;/u);
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| clearDocumentOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
});

test("rewrite preview derives a visible stale pause from the current draft", async () => {
  const page = await readFile(pageUrl, "utf8");
  const derivation = page.match(/const rewritePreview = ([^;]+);/u);
  assert.ok(derivation, "the real preview derivation should be readable");
  const derive = new Function(
    "storedRewritePreview",
    "activeId",
    "draftText",
    "rewritePreviewForDocument",
    "rewritePreviewForDraft",
    "STALE_REWRITE_MESSAGE",
    `"use strict"; return (${derivation[1]});`,
  );
  const base = {
    documentId: "doc-a",
    original: "cat",
    selection: { start: 4, end: 7 },
    replacement: "writer's wording",
  };
  const run = (draft) => derive(
    base,
    "doc-a",
    draft,
    rewritePreviewForDocument,
    rewritePreviewForDraft,
    STALE_REWRITE_MESSAGE,
  );

  assert.equal(run("the cat sat"), base, "an unchanged passage keeps the original preview");
  const stale = run("the  cat sat");
  assert.equal(stale.staleMessage, STALE_REWRITE_MESSAGE, "the pause is derived before an apply click");
  assert.equal(stale.replacement, "writer's wording");
  assert.equal(canApplyRewritePreview(stale), false);
  assert.equal(run("the cat sat quietly"), base, "an edit after the passage remains safe");
});

test("a stale rewrite apply pauses with an explanation instead of discarding the preview", async () => {
  const page = await readFile(pageUrl, "utf8");
  const preview = await readFile(
    new URL("../components/draftwise/RewritePreview.tsx", import.meta.url), "utf8");
  const rewrite = await readFile(rewriteUrl, "utf8");
  const apply = page.match(/const applyRewrite = useCallback\(\(insert: boolean\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(apply, "applyRewrite callback should exist");
  // The draft may change while the inline preview is open (typing, accepting a
  // suggestion, find-replace). The stale guard must refuse the apply WITHOUT
  // cancelling: the old silent cancel discarded wording the writer edited by
  // hand and gave no feedback, which reads as a broken button.
  const stale = apply[1].match(/if \(draftText\.slice\(start, end\) !== rewritePreview\.original\) \{([\s\S]*?)\n    \}/u);
  assert.ok(stale, "the stale-draft guard should exist");
  assert.match(stale[1], /markStale\(/u);
  assert.doesNotMatch(stale[1], /cancelRewrite\(\)/u);
  assert.match(stale[1], /return;/u);
  // The hook exposes the pause and keeps the writer's wording in the preview.
  assert.match(rewrite, /const markStale = useCallback\(\(message: string\) => \{/u);
  assert.match(rewrite, /staleMessage: message/u);
  // Copy stays available on a stale preview: it is the recovery path for the
  // hand-edited wording, and it is read-only so it cannot corrupt the draft.
  assert.match(page, /if \(rewritePreview && canCopyRewritePreview\(rewritePreview\)\)/u);
  // The pause is described in text and announced, not silent (WCAG 3.3.1).
  assert.match(preview, /preview\.staleMessage \? <p className="rewrite-explanation" role="alert">/u);
  assert.match(preview, /disabled=\{!canCopy\}/u);
  assert.match(preview, /draft changed — apply paused/u);
});

test("a stale rewrite preview cannot be retried over hand-edited wording", async () => {
  const page = await readFile(pageUrl, "utf8");
  const preview = await readFile(
    new URL("../components/draftwise/RewritePreview.tsx", import.meta.url), "utf8");
  const retry = page.match(/const retryRewrite = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(retry, "retryRewrite callback should exist");
  // Retry starts a fresh loading preview. Once the draft moved on, that would
  // discard the very wording the stale-apply pause promised to preserve.
  assert.match(retry[1], /if \(!rewritePreview \|\| !canRetryRewritePreview\(rewritePreview\)\) return;/u);
  assert.match(preview, /const canRetry = canRetryRewritePreview\(preview\);/u);
  const retryButtons = preview.match(/<Button size="sm" variant="(?:outline|ghost)" onClick=\{onRetry\} disabled=\{!canRetry\}>/gu) ?? [];
  assert.equal(retryButtons.length, 2, "both the failure and ordinary Retry buttons use the same gate");
});

test("rewrite previews are scoped to the active document at the page boundary", async () => {
  const [page, rewrite] = await Promise.all([readFile(pageUrl, "utf8"), readFile(rewriteUrl, "utf8")]);
  assert.match(page, /preview: storedRewritePreview/u);
  assert.match(page, /rewritePreviewForDocument\(storedRewritePreview, activeId\)/u);
  const run = page.match(/const runRewrite = useCallback\(\(label: string, instruction: string\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(run, "runRewrite callback should exist");
  assert.match(run[1], /documentId: activeId/u, "a new request must name its document");
  const apply = page.match(/const applyRewrite = useCallback\(\(insert: boolean\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(apply, "applyRewrite callback should exist");
  assert.match(apply[1], /rewritePreviewForDocument\(rewritePreview, activeId\)/u, "the final write barrier must check identity");
  assert.match(rewrite, /documentId: args.documentId/u);
  assert.match(rewrite, /documentId: base.documentId/u, "provider output must not replace the document identity");
});

test("manual rewrite validation keeps the wording editable instead of showing provider failure", async () => {
  const [rewrite, preview] = await Promise.all([
    readFile(rewriteUrl, "utf8"),
    readFile(new URL("../components/draftwise/RewritePreview.tsx", import.meta.url), "utf8"),
  ]);
  const edit = rewrite.match(/const editReplacement = useCallback\(\(value: string\) => \{\s*setPreview\(\(current\) => \{([\s\S]*?)\n    \}\);\s*\}, \[\]\);/u);
  assert.ok(edit, "the real editReplacement updater should be readable");
  const update = new Function("current", "value", "NOTHING_TO_APPLY", edit[1]);
  const message = "Nothing to apply. Restore a suggestion or write your own version.";
  const base = {
    original: "Original wording.",
    replacement: "Suggested wording.",
    suggested: "Suggested wording.",
    explanation: "",
    failed: false,
    loading: false,
  };

  // RewritePreview reserves its failed branch for provider errors and hides
  // the textarea there. A manual no-op is instead a validation message: the
  // apply gate already refuses it, so the writer must keep the input and the
  // Back to suggestion recovery control rather than being offered only Retry.
  assert.ok(preview.indexOf("preview.failed ?") < preview.indexOf('id="rewrite-replacement"'));
  const emptied = update(base, "", message);
  assert.equal(emptied.replacement, "");
  assert.equal(emptied.explanation, message);
  assert.notEqual(emptied.failed, true, "an empty manual edit must not hide the editor as a provider failure");
  const unchanged = update(base, base.original, message);
  assert.notEqual(unchanged.failed, true, "a no-op manual edit must not hide the editor as a provider failure");
  const recovered = update(emptied, "Writer's own wording.", message);
  assert.equal(recovered.replacement, "Writer's own wording.");
  assert.equal(recovered.explanation, "");
  assert.equal(recovered.failed, false);
});

test("rewrite apply keeps the new selection when the draft length changes", async () => {
  const [page, hook] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(new URL("../hooks/useSelection.ts", import.meta.url), "utf8"),
  ]);
  const apply = page.match(/const applyRewrite = useCallback\(\(insert: boolean\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  const updater = hook.match(/setStoredSelection\(\(current\) => \{([\s\S]*?)\n    \}\);/u);
  assert.ok(apply, "the real rewrite apply callback should be readable");
  assert.ok(updater, "the real selection updater should be readable");
  const runApply = new Function(
    "insert", "rewritePreviewForDocument", "canApplyRewritePreview", "activeId",
    "rewritePreview", "draftText", "markStale", "documents", "updateDraft",
    "setSelection", "cancelRewrite", "textareaRef", "window",
    `"use strict";\n${apply[1]}`,
  );

  function runScenario(oldText, preview, insert) {
    let stored = { start: 0, end: 0 };
    let nextDraft = oldText;
    const setSelection = (next, targetLength) => {
      const effectiveLength = targetLength === undefined ? oldText.length : targetLength;
      const update = new Function(
        "current", "next", "targetLength", "text", "clampSelection",
        `"use strict";\n${updater[1]}`,
      );
      stored = update(stored, next, effectiveLength, { length: oldText.length }, clampSelection);
    };
    runApply(
      insert,
      rewritePreviewForDocument,
      canApplyRewritePreview,
      "doc",
      { ...preview, documentId: "doc" },
      oldText,
      () => { throw new Error("unexpected stale preview"); },
      { saveSnapshot() {} },
      (next) => { nextDraft = next; },
      setSelection,
      () => {},
      { current: null },
      { setTimeout() {} },
    );
    return {
      draft: nextDraft,
      selection: stored,
      selectedText: nextDraft.slice(stored.start, stored.end),
    };
  }

  const replaced = runScenario(
    "Rewrite this",
    { original: "this", replacement: "a considerably longer ending", selection: { start: 8, end: 12 }, source: "local" },
    false,
  );
  assert.equal(replaced.draft, "Rewrite a considerably longer ending");
  assert.deepEqual(replaced.selection, { start: 8, end: 36 });
  assert.equal(replaced.selectedText, "a considerably longer ending");

  const inserted = runScenario(
    "Keep this",
    { original: "this", replacement: "that", selection: { start: 5, end: 9 }, source: "local" },
    true,
  );
  assert.equal(inserted.draft, "Keep this\nthat");
  assert.deepEqual(inserted.selection, { start: 10, end: 14 });
  assert.equal(inserted.selectedText, "that");

  const shortened = runScenario(
    "Keep this",
    { original: "this", replacement: "x", selection: { start: 5, end: 9 }, source: "local" },
    false,
  );
  assert.equal(shortened.draft, "Keep x");
  assert.deepEqual(shortened.selection, { start: 5, end: 6 });
  assert.equal(shortened.selectedText, "x");
});

test("custom rewrite has an explained disabled state until the instruction is ready", async () => {
  const [workspace, css] = await Promise.all([
    readFile(new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);
  assert.match(workspace, /const customInstructionReady = hasCustomRewriteInstruction\(props\.customInstruction\);/u);
  const button = workspace.match(/<button\s+aria-label="Run custom instruction"[\s\S]*?<\/button>/u);
  assert.ok(button, "the custom rewrite button should remain identifiable");
  assert.match(button[0], /aria-describedby="custom-rewrite-guidance"/u);
  assert.match(button[0], /disabled=\{!customInstructionReady\}/u);
  assert.match(button[0], /title=\{customInstructionReady \? "Run this instruction on the selected text" : "Write an instruction first"\}/u);
  assert.match(button[0], /if \(customInstructionReady\) props\.onRunRewrite/u);
  assert.match(workspace, /id="custom-rewrite-guidance" className="sr-only"/u);
  assert.match(workspace, /Write an instruction first to enable the run button\./u);
  assert.match(css, /\.rewrite-toolbar button:hover:not\(:disabled\)/u);
  assert.match(css, /\.rewrite-toolbar button:disabled \{ cursor: default; opacity: \.55; \}/u);
});
