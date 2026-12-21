import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url);

test("document search status covers loading, cleared, empty, singular and plural results", async () => {
  const documents = await import("../lib/documents.ts");
  assert.equal(typeof documents.documentSearchStatus, "function", "the dashboard needs a real search-status formatter");
  const status = documents.documentSearchStatus;

  assert.equal(status(true, true, 3), "", "the existing loading announcement remains the only loading message");
  assert.equal(status(false, false, 3), "", "clearing search leaves no stale result announcement");
  assert.equal(status(false, true, 0), "No documents match your search.");
  assert.equal(status(false, true, 1), "1 document matches your search.");
  assert.equal(status(false, true, 2), "2 documents match your search.");
});

test("the dashboard wires one polite atomic status to the deferred results and preserves the query", async () => {
  const component = await readFile(componentUrl, "utf8");

  assert.match(
    component,
    /<p\s+className="sr-only"\s+role="status"\s+aria-live="polite"\s+aria-atomic="true"\s*>\s*\{documentSearchStatus\(loading, hasSearch, filtered\.length\)\}\s*<\/p>/u,
    "the always-mounted status must announce the same deferred count that renders the cards",
  );
  assert.ok(component.includes("const deferredQuery = useDeferredValue(query)"));
  assert.ok(component.includes("onChange={(event) => setQuery(event.target.value)}"));
  assert.ok(component.includes("documentMatchesQuery(document, needle)"));
});
