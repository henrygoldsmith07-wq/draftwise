import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);

async function pageSource() {
  return readFile(pageUrl, "utf8");
}

function openCallback(page) {
  const match = page.match(/const openDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(match, "the real openDocument callback should be readable");
  return match;
}

function historyRoute(page) {
  const line = page.split(/\r?\n/u).find((entry) => entry.includes("onHistory={(id) => {"));
  assert.ok(line, "the real dashboard history route should be readable");
  const marker = "onHistory={(id) => {";
  const start = line.indexOf(marker) + marker.length;
  const end = line.indexOf(" }} />", start);
  assert.ok(start >= marker.length && end > start, "the history route body should be extractable");
  return line.slice(start, end);
}

function runOpen(body, documents, id, transitions) {
  const run = new Function(
    "documents", "historyStore", "cancelRewrite", "setSelection", "setDismissedIssueKeys",
    "setActiveIssueId", "setView", "resetUnhidden", "showToast", "id",
    `"use strict";\n${body}`,
  );
  return run(
    documents,
    { open: (...args) => transitions.push(["history-open", ...args]) },
    () => transitions.push(["cancel-rewrite"]),
    (value) => transitions.push(["selection", value]),
    (value) => transitions.push(["dismissals", value]),
    (value) => transitions.push(["active-issue", value]),
    (value) => transitions.push(["view", value]),
    (value) => transitions.push(["unhidden", value]),
    (value) => transitions.push(["toast", value]),
    id,
  );
}

function runHistory(body, openDocument, transitions) {
  const run = new Function(
    "openDocument", "setView", "id",
    `"use strict";\n${body}`,
  );
  run(
    (id) => {
      transitions.push(["open", id]);
      return openDocument(id);
    },
    (value) => transitions.push(["view", value]),
    "doc-requested",
  );
}

function library() {
  return {
    activeId: "doc-current",
    documents: [
      { id: "doc-current", draft: "Current wording" },
      { id: "doc-requested", draft: "Requested wording" },
    ],
    flush: () => {},
    open(id) { this.activeId = id; },
  };
}

test("a missing document reports failure without opening or changing the current draft", async () => {
  const page = await pageSource();
  const open = openCallback(page);
  const transitions = [];
  const documents = library();
  documents.flush = () => transitions.push(["flush"]);
  const result = runOpen(open[1], documents, "doc-missing", transitions);

  assert.equal(result, false, "a missing target must return a failed open result");
  assert.equal(documents.activeId, "doc-current");
  assert.equal(transitions.some(([name]) => name === "history-open"), false);
  assert.equal(transitions.some(([name]) => name === "view"), false);
  assert.equal(transitions.some(([name]) => name === "flush"), false,
    "a stale target must not flush or mutate the current library");
  const toast = transitions.find(([name]) => name === "toast")?.[1];
  assert.ok(toast, "a stale library action must explain why nothing opened");
  assert.equal(toast.type, "error");
  assert.match(toast.message, /no longer in this library/u);
});

test("the history route advances only when the requested document opens", async () => {
  const page = await pageSource();
  const body = historyRoute(page);

  const missing = [];
  runHistory(body, () => false, missing);
  assert.equal(missing.some(([name, value]) => name === "view" && value === "history"), false,
    "a failed open must not show another draft's history");

  const existing = [];
  runHistory(body, () => true, existing);
  assert.equal(existing.some(([name, value]) => name === "view" && value === "history"), true,
    "a successful open keeps the existing history journey");
});

test("a real history route opens the requested draft before showing its checkpoints", async () => {
  const page = await pageSource();
  const open = openCallback(page);
  const transitions = [];
  const documents = library();
  documents.flush = () => transitions.push(["flush"]);
  const body = historyRoute(page);
  runHistory(body, (id) => runOpen(open[1], documents, id, transitions), transitions);

  assert.equal(documents.activeId, "doc-requested");
  assert.equal(transitions.some(([name]) => name === "flush"), true,
    "a real document switch still flushes the previous draft");
  assert.deepEqual(transitions.filter(([name]) => name === "view").map(([, value]) => value), ["write", "history"]);
  assert.equal(transitions.some(([name, value]) => name === "unhidden" && value === "Requested wording"), true);
  assert.equal(transitions.some(([name]) => name === "toast"), false);
});
