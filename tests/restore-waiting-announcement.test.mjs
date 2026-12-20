import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

async function readSettings() {
  return readFile(settingsUrl, "utf8");
}

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

async function backupBlock() {
  const source = await readSettings();
  return section(source, "<strong>Backup & restore</strong>", "<AppInstallSection");
}

// The repo has no component harness, so these source assertions pin the
// waiting-state contract alongside the existing restore dialog regressions.
test("the restore handler really waits before its result region has a message", async () => {
  const source = await readSettings();
  const handler = section(source, "const confirmRestore =", "const save =");
  const busyAt = handler.indexOf("setRestoring(true)");
  const requestAt = handler.indexOf("onRestoreBackup(pendingBackup.backup, mode)");
  assert.ok(busyAt >= 0 && requestAt > busyAt,
    "the waiting state should be set before the restore request starts");

  const block = await backupBlock();
  assert.ok(block.includes('{backupMessage ?? ""}'),
    "the existing result region is empty until the restore settles");
  assert.ok(block.includes('{restoring ? "Merging…" : "Merge into library"}'));
  assert.ok(block.includes('{restoring ? "Restoring…" : "Replace everything"}'));
  assert.ok(block.includes("disabled={restoring}"),
    "the existing busy-button contract stays unchanged");
});

test("an always-mounted polite listener carries the restore wait", async () => {
  const block = await backupBlock();
  const listener = '<span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{restoreWaitingMessage}</span>';
  const listenerAt = block.indexOf(listener);
  const confirmationAt = block.indexOf("{pendingBackup ? (");
  assert.ok(listenerAt >= 0, "the backup section needs its own waiting listener");
  assert.ok(confirmationAt > listenerAt,
    "the listener must exist before a confirmation is pending, not mount with its first message");
  assert.ok(!block.includes('{restoring ? <span className="sr-only"'),
    "the listener must not be conditionally mounted with its text already inside");
});

test("the waiting text is derived once and clears when the restore settles", async () => {
  const source = await readSettings();
  const derivation = source.match(/const restoreWaitingMessage = (restoring \? "[^"]+" : "");/u);
  assert.ok(derivation, "the waiting text should be derived once from restoring");

  const derive = new Function("restoring", `"use strict"; return (${derivation[1]});`);
  assert.equal(derive(true), "Restore in progress. Please wait.");
  assert.equal(derive(false), "",
    "the listener must clear so the existing result region announces the verdict once");

  const handler = section(source, "const confirmRestore =", "const save =");
  assert.equal((handler.match(/setRestoring\(false\)/gu) ?? []).length, 2,
    "both handled results and rejections must release the waiting state");
});

test("the visible restore result and action wording are unchanged", async () => {
  const block = await backupBlock();
  assert.ok(block.includes('<p className="writing-profile-transfer-message" role="status" aria-live="polite">{backupMessage ?? ""}</p>'),
    "the existing visible result region keeps its wording and live semantics");
  for (const action of ["Merge into library", "Replace everything", "Cancel"]) {
    assert.ok(block.includes(action), `the confirmation should keep the ${action} action`);
  }
});
