import assert from "node:assert/strict";
import test from "node:test";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";
import { MemoryDocumentBackend } from "../lib/documents.ts";
import {
  CONFLICT_RECORDS_STORAGE_KEY,
  CONFLICT_STORAGE_KEY,
  readConflictRecord,
  readConflictRecords,
  writeConflictRecord,
} from "../lib/conflict-recovery.ts";

function installStorage() {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
  const previous = globalThis.localStorage;
  globalThis.localStorage = storage;
  return { storage, values, restore: () => { globalThis.localStorage = previous; } };
}

async function conflictingTabs() {
  const backend = new MemoryDocumentBackend();
  const first = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await first.load();
  const id = first.activeId;
  const second = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await second.load();
  // The real UI adapter forwards successful writes to the other tab.
  first.subscribeToWrites((document) => {
    void second.store.get(document.id).then((incoming) => {
      if (incoming) second.adoptExternalDocument(incoming);
    });
  });
  // second holds unsaved text; first saves newer text.
  second.updateActive({ draft: "UNSAVED-LOCAL-TEXT" });
  first.updateActive({ draft: "NEWER-SAVED-TEXT" });
  await first.flush();
  await new Promise((resolve) => setImmediate(resolve));
  void id;
  return { backend, first, second };
}

test("an unresolved conflict persists its exact texts and is found after reload", async () => {
  const install = installStorage();
  try {
    const { second } = await conflictingTabs();
    assert.equal(second.getSnapshot().crossTabConflict, true);
    const record = readConflictRecord();
    assert.ok(record, "a conflict record was persisted");
    assert.equal(record.localDraft, "UNSAVED-LOCAL-TEXT");
    assert.equal(record.savedDraft, "NEWER-SAVED-TEXT");

    // A fresh tab on the same storage finds the conflict on load.
    const reloaded = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
    await reloaded.load();
    assert.equal(reloaded.getSnapshot().crossTabConflict, true);
    assert.deepEqual(reloaded.getSnapshot().pendingConflict, record);
  } finally {
    install.restore();
  }
});

test("Keep both preserves both exact texts and clears the conflict", async () => {
  const install = installStorage();
  try {
    const { backend, second } = await conflictingTabs();
    const ok = await second.recoverConflict("keep-both");
    assert.equal(ok, true);
    const docs = await backend.list();
    assert.ok(docs.some((document) => document.draft === "UNSAVED-LOCAL-TEXT"), "local text survived");
    assert.ok(docs.some((document) => document.draft === "NEWER-SAVED-TEXT"), "saved text survived as a copy");
    assert.equal(second.getSnapshot().crossTabConflict, false);
    assert.equal(second.getSnapshot().pendingConflict, null);
    assert.equal(install.storage.getItem(CONFLICT_STORAGE_KEY), null, "the record is cleared");

    // Ordinary autosave still works after resolution.
    second.updateActive({ draft: "UNSAVED-LOCAL-TEXT then edited" });
    assert.equal(await second.flush(), true);
    assert.equal((await backend.list()).some((document) => document.draft === "UNSAVED-LOCAL-TEXT then edited"), true);
  } finally {
    install.restore();
  }
});

test("Keep mine and Use saved each keep exactly one version", async () => {
  const install = installStorage();
  try {
    const mine = await conflictingTabs();
    assert.equal(await mine.second.recoverConflict("keep-mine"), true);
    let docs = await mine.backend.list();
    assert.equal(docs.some((document) => document.draft === "UNSAVED-LOCAL-TEXT"), true);
    assert.equal(docs.some((document) => document.draft === "NEWER-SAVED-TEXT"), false);

    const saved = await conflictingTabs();
    assert.equal(await saved.second.recoverConflict("use-saved"), true);
    docs = await saved.backend.list();
    assert.equal(docs.some((document) => document.draft === "NEWER-SAVED-TEXT"), true);
    assert.equal(docs.some((document) => document.draft === "UNSAVED-LOCAL-TEXT"), false);
  } finally {
    install.restore();
  }
});

async function twoConflictingDocuments() {
  const backend = new MemoryDocumentBackend();
  const local = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await local.load();
  const remote = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await remote.load();
  for (const [from, to] of [[local, remote], [remote, local]]) {
    from.subscribeToWrites((document) => {
      void to.store.get(document.id).then((incoming) => {
        if (incoming) to.adoptExternalDocument(incoming);
      });
    });
  }
  const firstId = local.activeId;
  const secondDocument = local.createNew("Second draft", "");
  await local.flush();
  await new Promise((resolve) => setImmediate(resolve));
  const secondId = secondDocument.id;

  local.updateDocument(firstId, { title: "First draft", draft: "FIRST UNSAVED TEXT" });
  remote.updateDocument(firstId, { draft: "FIRST NEWER SAVED TEXT" });
  await remote.flush();
  await new Promise((resolve) => setImmediate(resolve));

  local.updateDocument(secondId, { draft: "SECOND UNSAVED TEXT" });
  remote.updateDocument(secondId, { draft: "SECOND NEWER SAVED TEXT" });
  await remote.flush();
  await new Promise((resolve) => setImmediate(resolve));

  return { backend, local, remote, firstId, secondId };
}

test("two documents keep independent conflicts that all survive a reload", async () => {
  const install = installStorage();
  try {
    const { local, firstId, secondId } = await twoConflictingDocuments();
    const records = readConflictRecords();
    assert.equal(records.length, 2, "both drafts have a conflict record");
    assert.equal(readConflictRecord(firstId)?.localDraft, "FIRST UNSAVED TEXT");
    assert.equal(readConflictRecord(secondId)?.localDraft, "SECOND UNSAVED TEXT");
    assert.equal(readConflictRecord(firstId)?.savedDraft, "FIRST NEWER SAVED TEXT");
    assert.equal(readConflictRecord(secondId)?.savedDraft, "SECOND NEWER SAVED TEXT");
    assert.equal(local.getSnapshot().pendingConflicts.length, 2);

    const reloaded = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
    await reloaded.load();
    assert.equal(reloaded.getSnapshot().crossTabConflict, true);
    assert.deepEqual(reloaded.getSnapshot().pendingConflicts, records);
  } finally {
    install.restore();
  }
});

test("resolving one conflict leaves the other pending and durable", async () => {
  const install = installStorage();
  try {
    const { backend, local, firstId, secondId } = await twoConflictingDocuments();
    assert.equal(await local.recoverConflict("keep-both", firstId), true);
    const docs = await backend.list();
    assert.equal(docs.some((document) => document.draft === "FIRST UNSAVED TEXT"), true);
    assert.equal(docs.some((document) => document.draft === "FIRST NEWER SAVED TEXT"), true);

    const remaining = readConflictRecords();
    assert.equal(remaining.length, 1, "only the resolved document's record was cleared");
    assert.equal(remaining[0].documentId, secondId);
    assert.equal(remaining[0].localDraft, "SECOND UNSAVED TEXT");
    assert.equal(local.getSnapshot().pendingConflict?.documentId, secondId);
    assert.equal(local.getSnapshot().crossTabConflict, true);

    const reloaded = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
    await reloaded.load();
    assert.equal(reloaded.getSnapshot().pendingConflicts.length, 1);
    assert.equal(reloaded.getSnapshot().pendingConflict?.localDraft, "SECOND UNSAVED TEXT");
  } finally {
    install.restore();
  }
});

test("a malformed entry in the collection does not discard the other conflicts", async () => {
  const install = installStorage();
  try {
    const { second } = await conflictingTabs();
    const record = readConflictRecord();
    assert.ok(record);
    install.storage.setItem(CONFLICT_RECORDS_STORAGE_KEY, JSON.stringify({
      version: 1,
      records: [{ documentId: "broken", localDraft: 42 }, record],
    }));
    assert.deepEqual(readConflictRecords(), [record]);
    const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
    await lifecycle.load();
    assert.deepEqual(lifecycle.getSnapshot().pendingConflicts, [record]);
    void second;
  } finally {
    install.restore();
  }
});

test("the legacy single-key record migrates and no longer blocks new conflicts", async () => {
  const install = installStorage();
  try {
    const { second } = await conflictingTabs();
    const record = readConflictRecord();
    assert.ok(record);
    install.storage.removeItem(CONFLICT_RECORDS_STORAGE_KEY);
    install.storage.setItem(CONFLICT_STORAGE_KEY, JSON.stringify(record));
    assert.deepEqual(readConflictRecords(), [record]);
    assert.equal(install.storage.getItem(CONFLICT_STORAGE_KEY), null, "legacy key removed after migration");

    const added = { ...record, documentId: "another-document", localDraft: "ANOTHER UNSAVED TEXT" };
    assert.equal(writeConflictRecord(added), true);
    assert.equal(readConflictRecords().length, 2, "both records coexist after migration");
    void second;
  } finally {
    install.restore();
  }
});

test("deleting a document clears only its own conflict", async () => {
  const install = installStorage();
  try {
    const { local, firstId, secondId } = await twoConflictingDocuments();
    await local.remove(firstId);
    assert.equal(readConflictRecord(firstId), null);
    assert.equal(readConflictRecord(secondId)?.localDraft, "SECOND UNSAVED TEXT");
    assert.equal(local.getSnapshot().pendingConflicts.length, 1);
    assert.equal(local.getSnapshot().pendingConflict?.documentId, secondId);
  } finally {
    install.restore();
  }
});

test("a malformed stored conflict is ignored rather than shown", async () => {
  const install = installStorage();
  try {
    install.storage.setItem(CONFLICT_STORAGE_KEY, JSON.stringify({ documentId: "x", localDraft: 42 }));
    assert.equal(readConflictRecord(), null);
    const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
    await lifecycle.load();
    assert.equal(lifecycle.getSnapshot().pendingConflict, null);
  } finally {
    install.restore();
  }
});
