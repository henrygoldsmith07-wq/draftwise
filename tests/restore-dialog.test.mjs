import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);
const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

/**
 * Restore is the one action in the app that can replace every document and
 * setting, so its confirmation carries real dialog semantics and predictable
 * focus. These are source assertions (the repo has no component harness):
 * they pin the a11y contract that a regression could quietly drop.
 */

test("backup restore confirmation is an inline focus-managed group, not a nested modal", async () => {
  const settings = await readFile(settingsUrl, "utf8");

  // It used to be a role="alert" with four paragraphs and three buttons: no
  // focus move, no Escape, focus stranded on the file input. It then became a
  // second alertdialog inside the Settings dialog — a modal on a modal. It is
  // now an inline group inside Settings: Cancel takes focus, Escape cancels
  // only the confirmation, and focus returns to the file input.
  assert.match(settings, /className="writing-profile-transfer-message restore-confirm"\s+role="group"\s+aria-label="Confirm backup restore"/u);
  assert.doesNotMatch(settings, /role="alertdialog"/u, "the confirmation must not nest a second modal inside Settings");
  assert.doesNotMatch(settings, /aria-modal="true"/u, "the confirmation must not claim its own modal layer");
  assert.doesNotMatch(settings, /useDialogFocusTrap/u, "the Settings dialog already owns the focus trap");
  assert.doesNotMatch(settings, /className="writing-profile-transfer-message" role="alert"/u);
  assert.match(settings, /const closeRestoreConfirm = useCallback\(\(\) => setPendingBackup\(null\), \[\]\)/u);
  assert.match(settings, /restoreCancelRef\.current\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(settings, /event\.key !== "Escape"/u);
  assert.match(settings, /document\.addEventListener\("keydown", onKeyDown, true\)/u);
  assert.match(settings, /document\.removeEventListener\("keydown", onKeyDown, true\)/u);

  // Cancel — the least destructive action and the last button — is named as
  // the initial focus, rather than the first (Replace/Merge) button.
  assert.match(settings, /ref=\{restoreCancelRef\}[^>]*>Cancel<\/Button>/u);
  for (const action of ["Merge into library", "Replace everything", "Cancel"]) {
    assert.ok(settings.includes(action), `the confirmation should keep the ${action} action`);
  }
});

test("an untrusted exportedAt date is bounded before it is displayed", async () => {
  const settings = await readFile(settingsUrl, "utf8");
  assert.doesNotMatch(settings, /\{pendingBackup\.backup\.exportedAt\}/u);
  assert.match(settings, /\{displayBackupDate\(pendingBackup\.backup\.exportedAt\)\}/u);
  assert.match(settings, /const MAX_EXPORTED_AT_LENGTH = 40;/u);
  assert.match(settings, /raw\.slice\(0, MAX_EXPORTED_AT_LENGTH\)/u);
});

test("settings status messages live in always-mounted regions", async () => {
  const settings = await readFile(settingsUrl, "utf8");

  // A region mounted together with its first message is frequently missed by
  // screen readers. Each container now exists from the first render and only
  // its text changes — the same contract as the toast live region.
  assert.match(settings, /<span role="status" aria-live="polite" className=\{connectionTest[^\n]*\{connectionTest\?\.message \?\? ""\}<\/span>/u);
  assert.doesNotMatch(settings, /connectionTest \? <span role="status"/u);

  assert.match(settings, /<p className="writing-profile-transfer-message" role="status" aria-live="polite">\{transferMessage \?\? ""\}<\/p>/u);
  assert.doesNotMatch(settings, /\{transferMessage \? <p/u);

  assert.match(settings, /<p className="writing-profile-transfer-message" role="status" aria-live="polite">\{backupMessage \?\? ""\}<\/p>/u);
  assert.doesNotMatch(settings, /\{backupMessage \? <p/u);

  // The save-error box stays mounted and empty (collapsed visually) so its
  // assertive region is already in the accessibility tree when text arrives.
  assert.match(settings, /<span role="alert" aria-live="assertive">\{saveError \?\? ""\}<\/span>/u);
  assert.match(settings, /className="settings-save-error"/u);
  assert.match(settings, /style=\{saveError \? undefined : \{ height: 0, padding: 0, borderWidth: 0, margin: 0, overflow: "hidden" \}\}/u);
  assert.doesNotMatch(settings, /\{saveError \? \(\s*<div className="settings-save-error"/u);
});

test("version restore inline confirmation focuses Cancel and closes on Escape", async () => {
  const history = await readFile(historyUrl, "utf8");

  assert.match(history, /function useRestoreConfirmFocus\(onCancel: \(\) => void\)/u);
  assert.match(history, /cancelRef\.current\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(history, /event\.key !== "Escape"/u);
  assert.match(history, /onCancelRef\.current\(\);/u);
  assert.match(history, /document\.addEventListener\("keydown", onKeyDown, true\)/u);

  // A labelled group with a screen-reader prompt explains the choice, and
  // Cancel is the focused action in both the list and the preview.
  assert.match(history, /role="group" aria-label="Confirm restore"/u);
  assert.match(history, /<span className="sr-only">Restore this version\?/u);
  assert.match(history, /ref=\{cancelRef\}[^>]*>Cancel<\/Button>/u);
  assert.equal((history.match(/<RestoreConfirmActions/gu) ?? []).length, 2);

  // One Escape must not dismiss both the inline confirmation and the preview.
  // The containing trap stays armed for Tab, while only the preview's own
  // confirmation guards the close callback.
  assert.ok(history.includes("useDialogFocusTrap<HTMLDivElement>(preview !== null, closePreview)"));
  assert.match(history, /if \(confirmRestoreId !== null && confirmRestoreId === preview\?\.id\) return;/u);
  assert.doesNotMatch(history, /const previewTrapOpen/u);
});

test("dashboard delete confirmation keeps keyboard focus safe", async () => {
  const dashboard = await readFile(
    new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url), "utf8");

  // The inline confirmation replaces its trigger. Without an explicit focus
  // path, the focused Delete button disappears and keyboard users land on the
  // document body; the destructive action must never be the initial target.
  assert.match(dashboard, /function DeleteConfirmActions/u);
  assert.match(dashboard, /cancelRef\.current\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(dashboard, /onKeyDownCapture=\{\(event\) =>/u);
  assert.match(dashboard, /event\.key !== "Escape"/u);
  assert.match(dashboard, /event\.stopPropagation\(\);/u);
  assert.doesNotMatch(dashboard, /document\.addEventListener\("keydown", onKeyDown/u,
    "the inline confirmation must not steal Escape from other dialogs");
  assert.match(dashboard, /role="group"/u);
  assert.match(dashboard, /aria-label=\{`Confirm deletion of \$\{title\}`\}/u);
  assert.match(dashboard, /aria-describedby=\{descriptionId\}/u);
  assert.match(dashboard, /id=\{descriptionId\}/u);
  assert.match(dashboard, /ref=\{cancelRef\}/u);

  // Cancel and Escape return to the re-rendered trigger. After confirmation
  // the trigger is gone, so focus moves to a remaining draft or New document.
  assert.match(dashboard, /id=\{`delete-trigger-\$\{document\.id\}`\}/u);
  assert.match(dashboard, /document\.getElementById\(`delete-trigger-\$\{id\}`\)\?\.focus\(\{ preventScroll: true \}\)/u);
  assert.match(dashboard, /const nextDocument = document\.querySelector/u);
  assert.match(dashboard, /newDocumentRef\.current/u);
});

test("a rejected backup restore releases busy state and reports the failure", async () => {
  const settings = await readFile(settingsUrl, "utf8");
  const marker = '  const confirmRestore = (mode: "replace" | "merge") => {';
  const start = settings.indexOf(marker);
  const end = settings.indexOf("\n  };", start + marker.length);
  assert.ok(start >= 0 && end > start, "the real confirmRestore handler should be readable");
  // The standalone runner executes the real callback; strip only its local
  // TypeScript annotation, as the other callback probes in this suite do.
  const body = settings.slice(start + marker.length, end).replace(/const parts: string\[\] =/u, "const parts =");

  async function run(outcome) {
    let restoring = false;
    let pendingBackup = { backup: { documents: [{ id: "incoming" }] }, warnings: [] };
    let backupMessage = null;
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(String(reason));
    process.on("unhandledRejection", onUnhandled);
    const runHandler = new Function(
      "pendingBackup", "restoring", "onRestoreBackup", "setRestoring", "setPendingBackup", "setBackupMessage", "mode",
      `"use strict";\n${body}`,
    );
    try {
      runHandler(
        pendingBackup,
        restoring,
        outcome,
        (value) => { restoring = value; },
        (value) => { pendingBackup = value; },
        (value) => { backupMessage = value; },
        "merge",
      );
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.removeListener("unhandledRejection", onUnhandled);
    }
    return { restoring, pendingBackup, backupMessage, unhandled };
  }

  const rejected = await run(() => Promise.reject(new Error("synthetic storage rejection")));
  assert.equal(rejected.restoring, false, "a rejected request must not leave the buttons busy");
  assert.equal(rejected.pendingBackup, null, "a rejected request must not leave a disabled confirmation");
  assert.equal(typeof rejected.backupMessage, "string");
  assert.match(rejected.backupMessage, /could not be completed/u);
  assert.deepEqual(rejected.unhandled, [], "the rejection must be handled");

  const handled = await run(() => Promise.resolve({ ok: false, error: "Known storage failure" }));
  assert.equal(handled.restoring, false);
  assert.equal(handled.pendingBackup, null);
  assert.equal(handled.backupMessage, "Known storage failure", "ordinary failures keep their existing message");

  const merged = await run(() => Promise.resolve({ ok: true, merged: { added: 1, skipped: 0, renamed: 0 } }));
  assert.equal(merged.restoring, false);
  assert.equal(merged.pendingBackup, null);
  assert.match(merged.backupMessage, /Merged into your library: 1 added/u, "successful merge feedback is unchanged");
});
