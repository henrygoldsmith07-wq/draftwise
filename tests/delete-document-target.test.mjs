import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";
import { MemoryDocumentBackend } from "../lib/documents.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const seed = { title: "Untitled draft", draft: "" };

async function deleteHandlerBody() {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const deleteDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[documents, setSelection, historyStore, resetUnhidden\]\);/u);
  assert.ok(callback, "the real deleteDocument callback should be readable");
  return callback[1];
}

class TrackingBackend extends MemoryDocumentBackend {
  removeCalls = [];

  async remove(id) {
    this.removeCalls.push(id);
    return super.remove(id);
  }
}

async function syntheticLibrary() {
  const backend = new TrackingBackend();
  const lifecycle = new DocumentLifecycle(backend, seed);
  await lifecycle.load();
  const currentId = lifecycle.activeId;
  lifecycle.updateActive({
    title: "Current",
    draft: "Keep this wording",
    review: { worthMaking: 2, fixFirst: 1, analysedAt: 1700000000000 },
  });
  const other = lifecycle.createNew("Other", "Other wording");
  lifecycle.open(currentId);
  await lifecycle.flush();

  const documents = {
    get activeId() { return lifecycle.activeId; },
    get documents() { return lifecycle.documents; },
    remove: (id) => lifecycle.remove(id),
  };
  return { backend, lifecycle, documents, currentId, otherId: other.id };
}

function runDelete(body, documents, id, transitions) {
  const run = new Function(
    "documents",
    "historyStore",
    "setDismissedIssueKeys",
    "setActiveIssueId",
    "setSelection",
    "resetUnhidden",
    "showToast",
    "id",
    `"use strict";\n${body}`,
  );
  return run(
    documents,
    { remove: (removedId) => transitions.push(["history-remove", removedId]) },
    (value) => transitions.push(["dismissals", value]),
    (value) => transitions.push(["active-issue", value]),
    (value) => transitions.push(["selection", value]),
    (value) => transitions.push(["unhidden", value]),
    (value) => transitions.push(["toast", value]),
    id,
  );
}

function settle() {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
}

test("the document store rejects a missing delete target without changing the library or storage", async () => {
  const { backend, lifecycle } = await syntheticLibrary();
  const before = JSON.stringify(lifecycle.documents);
  const activeId = lifecycle.activeId;

  const result = await lifecycle.remove("doc-missing");

  assert.equal(result.ok, false);
  assert.match(result.error, /could not be found|no longer/iu);
  assert.deepEqual(backend.removeCalls, [], "a missing target must not reach persistent storage");
  assert.equal(lifecycle.activeId, activeId);
  assert.equal(JSON.stringify(lifecycle.documents), before);
  assert.equal(lifecycle.hasPendingDeletions(), false);
});

test("a stale delete explains the error and preserves the current draft and review", async () => {
  const { lifecycle, documents } = await syntheticLibrary();
  const before = JSON.stringify(lifecycle.documents);
  const activeId = lifecycle.activeId;
  const transitions = [];
  const remove = documents.remove;
  documents.remove = (id) => {
    transitions.push(["remove", id]);
    return remove(id);
  };

  runDelete(await deleteHandlerBody(), documents, "doc-missing", transitions);
  await settle();

  const toast = transitions.find(([name]) => name === "toast")?.[1];
  assert.ok(toast, `a stale delete must not disappear without feedback: ${JSON.stringify(transitions)}`);
  assert.equal(toast.type, "error");
  assert.match(toast.message, /could not be found/iu);
  assert.match(toast.message, /nothing was deleted/iu);
  assert.match(toast.message, /unchanged/iu);
  assert.match(toast.message, /Return to Documents/iu);
  assert.equal(lifecycle.activeId, activeId);
  assert.equal(JSON.stringify(lifecycle.documents), before);
  assert.equal(transitions.some(([name]) => name === "history-remove" || name === "remove"), false);
  assert.equal(transitions.some(([name]) => name === "selection" || name === "dismissals" || name === "active-issue" || name === "unhidden"), false);
});

test("a successful active delete keeps its existing transitions without an error", async () => {
  const { lifecycle, documents, currentId, otherId } = await syntheticLibrary();
  const transitions = [];

  runDelete(await deleteHandlerBody(), documents, currentId, transitions);
  await settle();

  assert.equal(lifecycle.activeId, otherId);
  assert.equal(lifecycle.getActive().draft, "Other wording");
  assert.equal(lifecycle.getDocument(currentId), null);
  assert.equal(transitions.some(([name, value]) => name === "history-remove" && value === currentId), true);
  assert.equal(transitions.some(([name, value]) => name === "selection" && value.start === 0 && value.end === 0), true);
  assert.equal(transitions.some(([name, value]) => name === "unhidden" && value === "Other wording"), true);
  assert.equal(transitions.some(([name]) => name === "toast"), false);
});
