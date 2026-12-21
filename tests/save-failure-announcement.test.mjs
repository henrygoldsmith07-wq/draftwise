import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DOCUMENT_SAVE_FAILURE_ANNOUNCEMENT,
  StatusAnnouncementTracker,
} from "../lib/document-lifecycle.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const topbarUrl = new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url);

// Exercise the same framework-free derivation used by DocumentLifecycle. Only
// changes in the snapshot are announcements; repeated error/saving flicker is
// deliberately silent, just as it was with the old effect.
function runSaveStatuses(statuses) {
  const tracker = new StatusAnnouncementTracker();
  const calls = [];
  let previous = null;
  for (const saveStatus of statuses) {
    const value = tracker.update({ saveStatus, storageMode: "indexeddb", hydrated: true }).documentSaveFailure;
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

function evaluateRegion(expression, saveError, documentSaveFailure, memoryOnlyWarning = null) {
  return new Function(
    "saveError",
    "documentSaveFailure",
    "memoryOnlyWarning",
    `"use strict"; return (${expression});`,
  )(saveError, documentSaveFailure, memoryOnlyWarning);
}

test("a document store save failure is announced once, in words that say the text is safe", () => {
  const calls = runSaveStatuses(["saving", "error"]);
  assert.deepEqual(calls, [DOCUMENT_SAVE_FAILURE_ANNOUNCEMENT], "ordinary saving stays silent and the failure transition is announced once");
  assert.match(calls[0], /could not save/iu);
  assert.match(calls[0], /still here/iu);
  assert.match(calls[0], /retry/iu);
});

test("a retry burst flickering saving and error does not re-speak the same failure", () => {
  const calls = runSaveStatuses(["error", "saving", "error", "saving", "error"]);
  assert.deepEqual(calls, [DOCUMENT_SAVE_FAILURE_ANNOUNCEMENT], "one failure episode must produce one announcement, not one per flush");
});

test("a successful flush ends the episode and a later failure is announced again", () => {
  const calls = runSaveStatuses(["error", "saved", "error"]);
  assert.deepEqual(calls, [DOCUMENT_SAVE_FAILURE_ANNOUNCEMENT, null, DOCUMENT_SAVE_FAILURE_ANNOUNCEMENT], "recovery clears the announcement and rearms the next episode");
});

test("TopBar announces workspace and document save failures together and never the per-keystroke label", async () => {
  const { expression, source } = await liveRegionExpression();

  assert.match(source, /documentSaveFailure\?: string \| null;/u, "TopBar should accept the document failure message");
  assert.doesNotMatch(expression, /savedLabel/u, "the per-keystroke Saving/Saved label must stay out of the live region");

  assert.equal(evaluateRegion(expression, null, null), "", "no failure means an empty region");
  assert.equal(
    evaluateRegion(expression, "Local storage is full.", null),
    "Local storage is full.",
    "the existing workspace saveError announcement must be preserved",
  );
  const documentOnly = evaluateRegion(expression, null, "Could not save this draft locally. Your text is still here; we'll retry.");
  assert.match(documentOnly, /could not save this draft locally/iu, "the document failure must be announced on its own");
  const both = evaluateRegion(expression, "Local storage is full.", "Could not save this draft locally.");
  assert.match(both, /Local storage is full\./u);
  assert.match(both, /could not save this draft locally/iu);
  assert.match(both, /\S \S/u, "simultaneous failures must both be spoken, joined by a space");
});

test("app/page.tsx passes the lifecycle episode-limited message to TopBar", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /const documentSaveFailure = documents\.documentSaveFailure;/u);
  assert.match(
    page,
    /<TopBar[\s\S]*?documentSaveFailure=\{documentSaveFailure\}[\s\S]*?\/>/u,
    "the TopBar render should receive the document save failure message",
  );
});
