import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const topbarUrl = new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url);

// The real episode-limiting effect, extracted from app/page.tsx so the test
// executes the shipped derivation rather than a copy of it.
async function failureEffectBody() {
  const page = await readFile(pageUrl, "utf8");
  const effect = page.match(
    /const \[documentSaveFailure, setDocumentSaveFailure\] = useState<string \| null>\(null\);[\s\S]*?useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[documents\.saveStatus\]\);/u,
  );
  assert.ok(effect, "the document save failure announcement effect should be readable in app/page.tsx and depend on documents.saveStatus");
  return effect[1];
}

function runEffect(body, saveStatus, spoken, calls) {
  const run = new Function(
    "documents",
    "documentSaveFailureSpoken",
    "setDocumentSaveFailure",
    `"use strict";\n${body}`,
  );
  run({ saveStatus }, spoken, (value) => calls.push(value));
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

test("a document store save failure is announced once, in words that say the text is safe", async () => {
  const body = await failureEffectBody();
  const spoken = { current: false };
  const calls = [];

  runEffect(body, "saving", spoken, calls);
  assert.deepEqual(calls, [], "ordinary saving bursts must stay silent");

  runEffect(body, "error", spoken, calls);
  assert.equal(calls.length, 1, "the failure transition must be announced exactly once");
  assert.match(calls[0], /could not save/iu);
  assert.match(calls[0], /still here/iu);
  assert.match(calls[0], /retry/iu);
});

test("a retry burst flickering saving and error does not re-speak the same failure", async () => {
  const body = await failureEffectBody();
  const spoken = { current: false };
  const calls = [];

  runEffect(body, "error", spoken, calls);
  runEffect(body, "saving", spoken, calls);
  runEffect(body, "error", spoken, calls);
  runEffect(body, "saving", spoken, calls);
  runEffect(body, "error", spoken, calls);

  assert.equal(calls.length, 1, "one failure episode must produce one announcement, not one per flush");
});

test("a successful flush ends the episode and a later failure is announced again", async () => {
  const body = await failureEffectBody();
  const spoken = { current: false };
  const calls = [];

  runEffect(body, "error", spoken, calls);
  runEffect(body, "saved", spoken, calls);
  assert.deepEqual(calls, [calls[0], null], "recovery must clear the announcement");
  assert.equal(spoken.current, false, "recovery must rearm the episode guard");

  runEffect(body, "error", spoken, calls);
  assert.equal(calls.length, 3, "a new failure episode after recovery must be announced");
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

test("app/page.tsx passes the episode-limited message to TopBar", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(
    page,
    /<TopBar[\s\S]*?documentSaveFailure=\{documentSaveFailure\}[\s\S]*?\/>/u,
    "the TopBar render should receive the document save failure message",
  );
});
