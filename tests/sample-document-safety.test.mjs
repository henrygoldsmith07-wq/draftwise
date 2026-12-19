import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { MemoryDocumentBackend } from "../lib/documents.ts";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const editorUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);

test("the editor sample action uses the separate-document path, never draft replacement", async () => {
  const [page, editor] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(editorUrl, "utf8"),
  ]);

  const load = page.match(/const loadSampleDocument = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(load, "the existing sample-document loader should remain readable");
  assert.match(load[1], /documents\.createNew\("Sample draft", SAMPLE_DOCUMENT/u);
  assert.doesNotMatch(load[1], /updateDraft\(/u, "loading a sample must not write over the active draft");

  assert.match(page, /onLoadSample=\{loadSampleDocument\}/u);
  assert.doesNotMatch(page, /onRestoreSample=|const restoreSample = useCallback|updateDraft\(SAMPLE_DOCUMENT\)/u);
  assert.match(editor, /onLoadSample: \(\) => void/u);
  assert.match(editor, /onClick=\{props\.onLoadSample\}/u);
  assert.match(editor, /aria-label="New sample in a new document, keeping this draft"/u);
  assert.match(editor, /> New sample<\/Button>/u);
  assert.doesNotMatch(editor, /onRestoreSample/u);
});

test("creating a sample preserves the writer's existing document in the real store", async () => {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), {
    title: "Writer draft",
    draft: "My unfinished words",
  });
  await lifecycle.load();
  const original = lifecycle.getActive();
  assert.ok(original);

  const sample = lifecycle.createNew("Sample draft", "Sample prose");

  assert.equal(lifecycle.getActive()?.id, sample.id);
  assert.equal(lifecycle.getDocument(original.id)?.draft, "My unfinished words");
  assert.equal(lifecycle.getDocument(original.id)?.title, "Writer draft");
  assert.equal(lifecycle.getDocument(sample.id)?.draft, "Sample prose");
});
