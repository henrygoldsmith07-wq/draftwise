import assert from "node:assert/strict";
import test from "node:test";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";
import { MemoryDocumentBackend } from "../lib/documents.ts";
import { classifyIncoming } from "../lib/cross-tab-sync.ts";

async function twoTabs() {
  const backend = new MemoryDocumentBackend();
  const first = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await first.load();
  const id = first.activeId;
  const second = new DocumentLifecycle(backend, { title: "Untitled draft", draft: "" });
  await second.load();
  // Wire the real announcement path: a write in either tab is delivered to the
  // other tab, which reads it back from the shared store and adopts it.
  const wire = (source, target) => source.subscribeToWrites((doc) => {
    void target.store.get(doc.id).then((incoming) => {
      if (incoming) target.adoptExternalDocument(incoming);
    });
  });
  wire(first, second);
  wire(second, first);
  return { backend, first, second, id };
}

test("a newer edit in one tab reaches the other tab with no unsaved work", async () => {
  const { backend, first, second, id } = await twoTabs();
  first.updateActive({ draft: "TAB A newer text" });
  await first.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(second.getDocument(id)?.draft, "TAB A newer text",
    "tab B adopts the newer text instead of holding a stale copy");
  assert.equal((await backend.get(id)).draft, "TAB A newer text");
});

test("a tab with unsaved work keeps its text and reports a conflict", async () => {
  const { backend, first, second, id } = await twoTabs();
  // Both tabs write, but tab B's write is still queued (not flushed) when
  // tab A's newer write arrives.
  second.updateActive({ draft: "TAB B unsaved work" });
  first.updateActive({ draft: "TAB A newer text" });
  await first.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(second.getDocument(id)?.draft, "TAB B unsaved work",
    "unsaved work is never silently replaced");
  assert.equal(second.getSnapshot().crossTabConflict, true,
    "the writer is told that another tab has newer text");
  // The writer's own next edit clears the warning and wins when saved.
  second.acknowledgeCrossTabConflict();
  second.updateActive({ draft: "TAB B decided text" });
  await second.flush();
  assert.equal(second.getSnapshot().crossTabConflict, false);
  assert.equal((await backend.get(id)).draft, "TAB B decided text");
});

test("an older incoming version never overwrites newer local text", async () => {
  const { first, second, id } = await twoTabs();
  first.updateActive({ draft: "NEWEST" });
  await first.flush();
  await new Promise((resolve) => setImmediate(resolve));
  const older = { ...second.getDocument(id), draft: "OLD", updatedAt: 1 };
  assert.equal(second.adoptExternalDocument(older), "ignored");
  assert.equal(second.getDocument(id)?.draft, "NEWEST");
});

test("an unknown document from another tab joins the library", async () => {
  const { first, second } = await twoTabs();
  const incoming = {
    id: "doc-from-other-tab", title: "Other tab's draft", draft: "New draft",
    createdAt: 10, updatedAt: 11, wordCount: 2, snapshots: [],
  };
  assert.equal(second.adoptExternalDocument(incoming), "adopted");
  assert.equal(second.getDocument(incoming.id)?.draft, "New draft");
  assert.equal(second.activeId, first.activeId, "adoption must not steal focus");
});

test("classification covers adopt, conflict and ignore", () => {
  assert.equal(classifyIncoming({ id: "a", updatedAt: 20 }, { updatedAt: 10 }, false), "adopt");
  assert.equal(classifyIncoming({ id: "a", updatedAt: 20 }, { updatedAt: 10 }, true), "conflict");
  assert.equal(classifyIncoming({ id: "a", updatedAt: 10 }, { updatedAt: 20 }, false), "ignore");
  assert.equal(classifyIncoming({ id: "a", updatedAt: 10 }, undefined, false), "adopt");
});
