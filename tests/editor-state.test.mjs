import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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

test("save shortcut is gated by every open dialog", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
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
  assert.match(page, /const dialogOpen = settingsOpen \|\| shortcutsOpen \|\| newDraftOpen \|\| clearDataOpen \|\| paletteOpen \|\| findOpen \|\| conflictOpen;/u);
  assert.doesNotMatch(overlay, /anywhere to open this dialog again/u);
  assert.match(overlay, /outside a text field, dialog, or rewrite preview/u);
});
