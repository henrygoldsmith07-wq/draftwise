import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";
import { MemoryDocumentBackend } from "../lib/documents.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const seed = { title: "Untitled draft", draft: "" };

async function duplicateHandlerBody() {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const duplicateDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(callback, "the real duplicateDocument callback should be readable");
  return callback[1];
}

async function syntheticLibrary() {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), seed);
  await lifecycle.load();
  lifecycle.updateActive({ title: "Current", draft: "Keep this wording" });
  const documents = {
    get activeId() { return lifecycle.activeId; },
    get documents() { return lifecycle.documents; },
    duplicate: (id) => lifecycle.duplicate(id),
  };
  return { lifecycle, documents };
}

function runDuplicate(body, documents, id, transitions) {
  const run = new Function(
    "documents",
    "historyStore",
    "setSelection",
    "setDismissedIssueKeys",
    "setActiveIssueId",
    "setView",
    "resetUnhidden",
    "showToast",
    "id",
    `"use strict";\n${body}`,
  );
  return run(
    documents,
    { open: (...args) => transitions.push(["history-open", ...args]) },
    (value) => transitions.push(["selection", value]),
    (value) => transitions.push(["dismissals", value]),
    (value) => transitions.push(["active-issue", value]),
    (value) => transitions.push(["view", value]),
    (value) => transitions.push(["unhidden", value]),
    (value) => transitions.push(["toast", value]),
    id,
  );
}

test("the document store rejects a missing duplicate target without changing the library", async () => {
  const { lifecycle } = await syntheticLibrary();
  const before = JSON.stringify(lifecycle.documents);
  const activeId = lifecycle.activeId;

  assert.equal(lifecycle.duplicate("doc-missing"), null);
  assert.equal(lifecycle.activeId, activeId);
  assert.equal(JSON.stringify(lifecycle.documents), before);
});

test("a failed duplicate explains the error and preserves the current draft and review", async () => {
  const { lifecycle, documents } = await syntheticLibrary();
  const before = JSON.stringify(lifecycle.documents);
  const activeId = lifecycle.activeId;
  const transitions = [];

  runDuplicate(await duplicateHandlerBody(), documents, "doc-missing", transitions);

  assert.equal(lifecycle.activeId, activeId);
  assert.equal(JSON.stringify(lifecycle.documents), before);
  assert.equal(transitions.some(([name]) => name === "history-open"), false);
  assert.equal(transitions.some(([name]) => name === "view"), false);
  assert.equal(transitions.some(([name]) => name === "unhidden"), false);
  const toast = transitions.find(([name]) => name === "toast")?.[1];
  assert.ok(toast, "a failed duplicate must not disappear without feedback");
  assert.equal(toast.type, "error");
  assert.match(toast.message, /could not be found/iu);
  assert.match(toast.message, /nothing was duplicated/iu);
  assert.match(toast.message, /unchanged/iu);
  assert.match(toast.message, /Return to Documents/iu);
});

test("a successful duplicate keeps its existing transition order without an error", async () => {
  const { lifecycle, documents } = await syntheticLibrary();
  const sourceId = lifecycle.activeId;
  const sourceDraft = lifecycle.getActive().draft;
  const transitions = [];

  runDuplicate(await duplicateHandlerBody(), documents, sourceId, transitions);

  const copy = lifecycle.getActive();
  assert.notEqual(copy.id, sourceId);
  assert.equal(copy.title, "Current (copy)");
  assert.equal(copy.draft, sourceDraft);
  assert.equal(lifecycle.getDocument(sourceId).draft, sourceDraft);
  assert.deepEqual(transitions.filter(([name]) => name === "view").map(([, value]) => value), ["write"]);
  assert.equal(transitions.some(([name, value]) => name === "history-open" && value === copy.id), true);
  assert.equal(transitions.some(([name, value]) => name === "unhidden" && value === sourceDraft), true);
  assert.equal(transitions.some(([name]) => name === "toast"), false);
});
