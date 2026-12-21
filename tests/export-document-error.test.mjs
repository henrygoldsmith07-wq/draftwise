import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { exportAsMarkdown, exportAsText } from "../lib/import-export.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);

async function exportHandlerBody() {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const exportDocument = useCallback\(\(id: string, format: "txt" \| "md" \| "pdf"\) => \{([\s\S]*?)\n  \}, \[documents\.documents\]\);/u);
  assert.ok(callback, "the real exportDocument callback should be readable");
  return callback[1];
}

function runExport(body, {
  target = { id: "doc-a", title: "Alpha", draft: "Alpha text" },
  id = "doc-a",
  format = "txt",
  downloadError = null,
  pdfResult = { success: true },
} = {}) {
  const documents = { documents: target ? [target] : [] };
  const downloads = [];
  const toasts = [];
  const pdfCalls = [];
  const run = new Function(
    "documents",
    "exportAsPDFWrapper",
    "exportAsMarkdown",
    "exportAsText",
    "downloadFile",
    "showToast",
    "id",
    "format",
    `"use strict";\n${body}`,
  );
  const execute = () => run(
    documents,
    (title, draft) => {
      pdfCalls.push({ title, draft });
      return Promise.resolve(pdfResult);
    },
    exportAsMarkdown,
    exportAsText,
    (file) => {
      downloads.push(file);
      if (downloadError) throw downloadError;
    },
    (toast) => toasts.push(toast),
    id,
    format,
  );
  return { execute, downloads, toasts, pdfCalls };
}

function settle() {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
}

test("a stale document id reports that nothing was exported", async () => {
  const body = await exportHandlerBody();
  const harness = runExport(body, { target: null, id: "missing" });
  harness.execute();

  assert.equal(harness.downloads.length, 0);
  assert.equal(harness.toasts.length, 1, "a missing export target must not fail silently");
  assert.equal(harness.toasts[0].type, "error");
  assert.match(harness.toasts[0].message, /could not be found/iu);
  assert.match(harness.toasts[0].message, /unchanged/iu);
});

test("text download exceptions are caught and name a recovery path", async () => {
  const body = await exportHandlerBody();
  for (const [format, label] of [["txt", "Plain Text"], ["md", "Markdown"]]) {
    const target = { id: "doc-a", title: "Alpha", draft: "Keep this wording" };
    const harness = runExport(body, { target, format, downloadError: new Error("synthetic blocked download") });
    assert.doesNotThrow(harness.execute, "a browser download exception must not escape the click handler");

    assert.equal(target.draft, "Keep this wording");
    assert.equal(harness.toasts.length, 1);
    assert.equal(harness.toasts[0].type, "error");
    assert.match(harness.toasts[0].message, new RegExp(label, "iu"));
    assert.match(harness.toasts[0].message, /download settings/iu);
    assert.match(harness.toasts[0].message, /unchanged/iu);
  }
});

test("a failed PDF preparation offers another format and preserves the draft", async () => {
  const body = await exportHandlerBody();
  const target = { id: "doc-a", title: "Alpha", draft: "Keep this wording" };
  const harness = runExport(body, { target, format: "pdf", pdfResult: { success: false, error: "Failed to generate PDF" } });
  harness.execute();
  await settle();

  assert.equal(target.draft, "Keep this wording");
  assert.equal(harness.toasts.length, 1);
  assert.equal(harness.toasts[0].type, "error");
  assert.match(harness.toasts[0].message, /could not prepare/iu);
  assert.match(harness.toasts[0].message, /Markdown or Plain Text/iu);
  assert.match(harness.toasts[0].message, /unchanged/iu);
});

test("a successful Markdown download keeps its file and emits no error", async () => {
  const body = await exportHandlerBody();
  const harness = runExport(body, { format: "md" });
  harness.execute();

  assert.equal(harness.downloads.length, 1);
  assert.equal(harness.downloads[0].filename, "Alpha.md");
  assert.match(harness.downloads[0].content, /Alpha text/u);
  assert.equal(harness.toasts.some((toast) => toast.type === "error"), false);
});

test("a successful PDF preparation keeps its existing behavior and emits no error", async () => {
  const body = await exportHandlerBody();
  const harness = runExport(body, { format: "pdf" });
  harness.execute();
  await settle();

  assert.deepEqual(harness.pdfCalls, [{ title: "Alpha", draft: "Alpha text" }]);
  assert.equal(harness.toasts.some((toast) => toast.type === "error"), false);
});

test("an empty draft remains exportable as an empty text file", async () => {
  const body = await exportHandlerBody();
  const harness = runExport(body, { target: { id: "doc-a", title: "Empty", draft: "" } });
  harness.execute();

  assert.equal(harness.downloads.length, 1);
  assert.equal(harness.downloads[0].content, "");
  assert.equal(harness.toasts.some((toast) => toast.type === "error"), false);
});
