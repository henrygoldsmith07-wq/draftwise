import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  buildBackup,
  buildSecretsFreeBackup,
  readRawActivityLog,
  serializeBackup,
} from "../lib/backup.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

async function reminderHandlerBody() {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const exportBackupFromReminder = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(callback, "the real reminder export callback should be readable");
  return callback[1];
}

async function settingsHandlerBody() {
  const settings = await readFile(settingsUrl, "utf8");
  const marker = "  const exportBackup = (withoutSecrets = false) => {";
  const start = settings.indexOf(marker);
  const end = settings.indexOf("\n  };", start + marker.length);
  assert.ok(start >= 0 && end > start, "the real Settings export handler should be readable");
  return settings.slice(start + marker.length, end);
}

function workspaceFixture() {
  return {
    provider: { apiKey: "provider-secret", customHeaders: "{\"X-Test\":\"yes\"}" },
    classifier: { apiKey: "classifier-secret" },
  };
}

function runReminder(body, { draft = "Keep this wording", downloadError = null } = {}) {
  const documents = { documents: [{ id: "doc-a", title: "Alpha", draft }] };
  const workspace = workspaceFixture();
  const downloads = [];
  const toasts = [];
  const state = { marks: 0 };
  const run = new Function(
    "documents",
    "workspace",
    "readBackupActivityRaw",
    "readRawActivityLog",
    "buildBackup",
    "serializeBackup",
    "downloadFile",
    "markBackupExported",
    "showToast",
    "Date",
    `"use strict";\n${body}`,
  );
  const execute = () => run(
    documents,
    workspace,
    () => null,
    readRawActivityLog,
    buildBackup,
    serializeBackup,
    (file) => {
      downloads.push(file);
      if (downloadError) throw downloadError;
    },
    () => { state.marks += 1; },
    (toast) => toasts.push(toast),
    Date,
  );
  return { execute, documents, workspace, downloads, toasts, state };
}

function runSettings(body, { withoutSecrets = false, draft = "Keep this wording", downloadError = null } = {}) {
  const backupDocuments = [{ id: "doc-a", title: "Alpha", draft }];
  const backupWorkspace = workspaceFixture();
  const pending = { backup: { documents: backupDocuments }, warnings: [] };
  const downloads = [];
  const state = { marks: 0, message: null, pending, pendingWrites: [] };
  const run = new Function(
    "withoutSecrets",
    "buildBackup",
    "buildSecretsFreeBackup",
    "backupDocuments",
    "backupWorkspace",
    "readBackupActivityRaw",
    "readRawActivityLog",
    "serializeBackup",
    "downloadFile",
    "onBackupExported",
    "setPendingBackup",
    "setBackupMessage",
    "Date",
    `"use strict";\n${body}`,
  );
  const execute = () => run(
    withoutSecrets,
    buildBackup,
    buildSecretsFreeBackup,
    backupDocuments,
    backupWorkspace,
    () => null,
    readRawActivityLog,
    serializeBackup,
    (file) => {
      downloads.push(file);
      if (downloadError) throw downloadError;
    },
    () => { state.marks += 1; },
    (value) => {
      state.pending = value;
      state.pendingWrites.push(value);
    },
    (value) => { state.message = value; },
    Date,
  );
  return { execute, backupDocuments, backupWorkspace, downloads, state, pending };
}

test("Settings catches blocked full and no-secrets backup downloads without stamping or clearing restore input", async () => {
  const body = await settingsHandlerBody();
  for (const withoutSecrets of [false, true]) {
    const harness = runSettings(body, {
      withoutSecrets,
      downloadError: new Error("synthetic blocked backup download"),
    });
    assert.doesNotThrow(harness.execute, "a browser download exception must not escape Settings");

    assert.equal(harness.state.marks, 0, "a failed handoff must not silence the backup reminder");
    assert.equal(harness.state.pending, harness.pending, "a pending restore choice must be preserved");
    assert.deepEqual(harness.state.pendingWrites, []);
    assert.equal(harness.backupDocuments[0].draft, "Keep this wording");
    assert.equal(harness.backupWorkspace.provider.apiKey, "provider-secret");
    assert.match(harness.state.message, /could not start the backup download/iu);
    assert.match(harness.state.message, /unchanged/iu);
    assert.match(harness.state.message, /download settings/iu);
  }
});

test("Settings reports a started download, not a confirmed save, and preserves both payload variants", async () => {
  const body = await settingsHandlerBody();
  for (const withoutSecrets of [false, true]) {
    const harness = runSettings(body, { withoutSecrets });
    assert.doesNotThrow(harness.execute);

    assert.equal(harness.downloads.length, 1);
    assert.equal(harness.state.marks, 1);
    assert.equal(harness.state.pending, null);
    assert.match(harness.state.message, /^Backup download started/iu);
    assert.match(harness.state.message, /Check your browser’s downloads to confirm the file saved/iu);
    assert.doesNotMatch(harness.state.message, /^Backup exported/iu);

    const payload = JSON.parse(harness.downloads[0].content);
    assert.equal(payload.documents[0].draft, "Keep this wording");
    assert.equal(
      payload.workspace.provider.apiKey,
      withoutSecrets ? "" : "provider-secret",
    );
    assert.match(
      harness.downloads[0].filename,
      withoutSecrets ? /draftwise-backup-.*-no-secrets\.json/u : /draftwise-backup-(?!.*-no-secrets).*\.json/u,
    );
  }
});

test("the reminder catches a blocked backup download and leaves the nudge retryable", async () => {
  const body = await reminderHandlerBody();
  const harness = runReminder(body, { downloadError: new Error("synthetic blocked reminder download") });
  assert.doesNotThrow(harness.execute, "a browser download exception must not escape the reminder");

  assert.equal(harness.state.marks, 0, "a failed handoff must leave the reminder visible");
  assert.equal(harness.documents.documents[0].draft, "Keep this wording");
  assert.equal(harness.workspace.provider.apiKey, "provider-secret");
  assert.equal(harness.toasts.length, 1);
  assert.equal(harness.toasts[0].type, "error");
  assert.match(harness.toasts[0].message, /could not start the backup download/iu);
  assert.match(harness.toasts[0].message, /unchanged/iu);
  assert.match(harness.toasts[0].message, /download settings/iu);
});

test("the reminder confirms only a started download and keeps the private-backup warning", async () => {
  const body = await reminderHandlerBody();
  const harness = runReminder(body);
  assert.doesNotThrow(harness.execute);

  assert.equal(harness.downloads.length, 1);
  assert.equal(harness.state.marks, 1);
  assert.equal(JSON.parse(harness.downloads[0].content).documents[0].draft, "Keep this wording");
  assert.equal(harness.toasts.length, 1, "a successful handoff needs accessible feedback");
  assert.equal(harness.toasts[0].type, "success");
  assert.match(harness.toasts[0].message, /^Backup download started/iu);
  assert.match(harness.toasts[0].message, /confirm the file saved/iu);
  assert.match(harness.toasts[0].message, /API keys/iu);
  assert.doesNotMatch(harness.toasts[0].message, /backup exported|file saved\./iu);
});

test("an empty draft remains exportable in a backup", async () => {
  const body = await settingsHandlerBody();
  const harness = runSettings(body, { draft: "" });
  assert.doesNotThrow(harness.execute);

  assert.equal(harness.downloads.length, 1);
  assert.equal(JSON.parse(harness.downloads[0].content).documents[0].draft, "");
  assert.equal(harness.state.marks, 1);
});
