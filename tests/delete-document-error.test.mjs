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
  run(
    documents,
    { remove: (removedId) => transitions.push(["history-remove", removedId]) },
    (value) => transitions.push(["dismissals", value]),
    (value) => transitions.push(["active-issue", value]),
    (value) => transitions.push(["selection", value]),
    (value) => transitions.push(["unhidden", value]),
    (toast) => transitions.push(["toast", toast]),
    id,
  );
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

function mockDocuments(result, transitions) {
  return {
    activeId: "doc-a",
    documents: [
      { id: "doc-a", title: "Alpha", draft: "Alpha text" },
      { id: "doc-b", title: "Beta", draft: "Beta text" },
    ],
    remove(id) {
      transitions.push(["remove", id]);
      return Promise.resolve(result);
    },
  };
}

test("a failed persistent delete is announced and remains retryable", async () => {
  // Synthetic in-memory data only; no browser profile or writer document is touched.
  class FailingRemove extends MemoryDocumentBackend {
    failing = true;
    async remove(id) {
      if (this.failing) throw new Error("storage blocked");
      return super.remove(id);
    }
  }

  const backend = new FailingRemove();
  const lifecycle = new DocumentLifecycle(backend, seed);
  await lifecycle.load();
  const victim = lifecycle.getActive();
  lifecycle.createNew("Keeper", "keep this synthetic draft");
  await lifecycle.flush();

  const transitions = [];
  const documents = {
    get activeId() { return lifecycle.activeId; },
    get documents() { return lifecycle.documents; },
    remove: (id) => lifecycle.remove(id),
  };
  runDelete(await deleteHandlerBody(), documents, victim.id, transitions);
  await settle();

  const toast = transitions.find(([name]) => name === "toast")?.[1];
  assert.ok(toast, "a failed durable deletion must not disappear without feedback");
  assert.equal(toast.type, "error");
  assert.match(toast.message, /storage blocked/u);
  assert.match(toast.message, /Ctrl\/Cmd\+S/u, "the message names the existing retry path");
  assert.equal(lifecycle.hasPendingDeletions(), true, "the store keeps its retry queue");

  backend.failing = false;
  assert.equal(await lifecycle.flush(), true, "the existing save path still retries the delete");
  assert.equal(lifecycle.hasPendingDeletions(), false);
});

test("a rejected delete request also names the retry path", async () => {
  const transitions = [];
  const documents = mockDocuments({ ok: true }, transitions);
  documents.remove = (id) => {
    transitions.push(["remove", id]);
    return Promise.reject(new Error("synthetic rejection"));
  };
  runDelete(await deleteHandlerBody(), documents, "doc-a", transitions);
  await settle();

  const toast = transitions.find(([name]) => name === "toast")?.[1];
  assert.ok(toast, "a rejected remove promise must not become an unhandled silent failure");
  assert.equal(toast.type, "error");
  assert.match(toast.message, /Ctrl\/Cmd\+S/u);
});

test("a successful delete keeps its existing transitions without an error toast", async () => {
  const transitions = [];
  const documents = mockDocuments({ ok: true }, transitions);
  runDelete(await deleteHandlerBody(), documents, "doc-a", transitions);
  await settle();

  assert.equal(transitions.some(([name]) => name === "toast"), false);
  assert.ok(transitions.some(([name, id]) => name === "remove" && id === "doc-a"));
  assert.ok(transitions.some(([name, id]) => name === "history-remove" && id === "doc-a"));
  assert.ok(transitions.some(([name, value]) => name === "unhidden" && value === "Beta text"));
  assert.ok(transitions.some(([name, value]) => name === "selection" && value.start === 0 && value.end === 0));
});
