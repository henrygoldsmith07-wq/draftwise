import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { MemoryDocumentBackend } from "../lib/documents.ts";
import {
  DocumentLifecycle,
  MEMORY_ONLY_WARNING_ANNOUNCEMENT,
  StatusAnnouncementTracker,
} from "../lib/document-lifecycle.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const topbarUrl = new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url);

// Exercise the same framework-free derivation used by DocumentLifecycle.
function runStorageStates(states) {
  const tracker = new StatusAnnouncementTracker();
  const calls = [];
  let previous = null;
  for (const state of states) {
    const value = tracker.update({ saveStatus: "idle", ...state }).memoryOnlyWarning;
    if (value !== previous) calls.push(value);
    previous = value;
  }
  return calls;
}

// The real live-region expression, extracted from TopBar.tsx.
async function liveRegionExpression() {
  const topbar = await readFile(topbarUrl, "utf8");
  const region = topbar.match(
    /<span className="sr-only" role="status" aria-live="polite">\{([^}]*)\}<\/span>/u,
  );
  assert.ok(region, "TopBar should keep one polite status region for save failures");
  return { expression: region[1].trim(), source: topbar };
}

function evaluateRegion(expression, saveError, documentSaveFailure, memoryOnlyWarning) {
  return new Function(
    "saveError",
    "documentSaveFailure",
    "memoryOnlyWarning",
    `"use strict"; return (${expression});`,
  )(saveError, documentSaveFailure, memoryOnlyWarning);
}

test("memory-only storage stays silent before hydration and is announced once after it", () => {
  const calls = runStorageStates([
    { hydrated: false, storageMode: "memory" },
    { hydrated: true, storageMode: "memory" },
  ]);
  assert.deepEqual(calls, [MEMORY_ONLY_WARNING_ANNOUNCEMENT]);
  assert.match(calls[0], /storage unavailable/iu);
  assert.match(calls[0], /until this tab closes/iu);
});

test("re-renders in memory mode do not re-speak the warning", () => {
  const calls = runStorageStates(Array.from({ length: 4 }, () => ({ hydrated: true, storageMode: "memory" })));
  assert.deepEqual(calls, [MEMORY_ONLY_WARNING_ANNOUNCEMENT], "one memory-only episode must produce one announcement, not one per render");
});

test("durable tiers stay silent and leaving memory rearms the episode", () => {
  const calls = runStorageStates([
    { hydrated: true, storageMode: "indexeddb" },
    { hydrated: true, storageMode: "localstorage" },
    { hydrated: true, storageMode: "memory" },
    { hydrated: true, storageMode: "indexeddb" },
    { hydrated: true, storageMode: "memory" },
  ]);
  assert.deepEqual(
    calls,
    [MEMORY_ONLY_WARNING_ANNOUNCEMENT, null, MEMORY_ONLY_WARNING_ANNOUNCEMENT],
    "durable tiers stay silent, leaving memory clears the message, and a new episode announces again",
  );
});

test("the real lifecycle snapshot carries the hydrated memory warning", async () => {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), { title: "Untitled draft", draft: "" });
  assert.equal(lifecycle.getSnapshot().memoryOnlyWarning, null, "the initial snapshot is pre-hydration");
  await lifecycle.load();
  assert.equal(lifecycle.getSnapshot().memoryOnlyWarning, MEMORY_ONLY_WARNING_ANNOUNCEMENT);
});

test("TopBar announces the memory-only warning alongside failures and never the per-keystroke label", async () => {
  const { expression, source } = await liveRegionExpression();

  assert.match(source, /memoryOnlyWarning\?: string \| null;/u, "TopBar should accept the memory-only warning message");
  assert.doesNotMatch(expression, /savedLabel/u, "the per-keystroke Saving/Saved label must stay out of the live region");

  assert.equal(evaluateRegion(expression, null, null, null), "", "no failure or warning means an empty region");
  assert.equal(
    evaluateRegion(expression, null, null, "Storage unavailable. Changes are kept only until this tab closes."),
    "Storage unavailable. Changes are kept only until this tab closes.",
    "the memory-only warning must be announced on its own",
  );
  const combined = evaluateRegion(expression, "Local storage is full.", null, "Storage unavailable. Changes are kept only until this tab closes.");
  assert.match(combined, /Local storage is full\./u);
  assert.match(combined, /storage unavailable/iu);
  assert.match(combined, /\S \S/u, "simultaneous messages must both be spoken, joined by a space");
});

test("app/page.tsx passes the lifecycle episode-limited warning to TopBar", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /const memoryOnlyWarning = documents\.memoryOnlyWarning;/u);
  assert.match(
    page,
    /<TopBar[\s\S]*?memoryOnlyWarning=\{memoryOnlyWarning\}[\s\S]*?\/>/u,
    "the TopBar render should receive the memory-only warning message",
  );
});
