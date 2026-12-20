import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const topbarUrl = new URL("../components/draftwise/topbar/TopBar.tsx", import.meta.url);

// The real episode-limiting effect, extracted from app/page.tsx so the test
// executes the shipped derivation rather than a copy of it.
async function warningEffectBody() {
  const page = await readFile(pageUrl, "utf8");
  const effect = page.match(
    /const \[memoryOnlyWarning, setMemoryOnlyWarning\] = useState<string \| null>\(null\);[\s\S]*?useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[documents\.storageMode, documents\.hydrated\]\);/u,
  );
  assert.ok(effect, "the memory-only storage announcement effect should be readable in app/page.tsx and depend on documents.storageMode and documents.hydrated");
  return effect[1];
}

function runEffect(body, documents, spoken, calls) {
  const run = new Function(
    "documents",
    "memoryOnlyWarningSpoken",
    "setMemoryOnlyWarning",
    `"use strict";\n${body}`,
  );
  run(documents, spoken, (value) => calls.push(value));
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

test("memory-only storage stays silent before hydration and is announced once after it", async () => {
  const body = await warningEffectBody();
  const spoken = { current: false };
  const calls = [];

  runEffect(body, { hydrated: false, storageMode: "memory" }, spoken, calls);
  assert.deepEqual(calls, [], "the pre-hydration render must not announce a storage warning");

  runEffect(body, { hydrated: true, storageMode: "memory" }, spoken, calls);
  assert.equal(calls.length, 1, "the memory-only tier must be announced exactly once");
  assert.match(calls[0], /storage unavailable/iu);
  assert.match(calls[0], /until this tab closes/iu);
});

test("re-renders in memory mode do not re-speak the warning", async () => {
  const body = await warningEffectBody();
  const spoken = { current: false };
  const calls = [];

  for (let index = 0; index < 4; index += 1) {
    runEffect(body, { hydrated: true, storageMode: "memory" }, spoken, calls);
  }

  assert.equal(calls.length, 1, "one memory-only episode must produce one announcement, not one per render");
});

test("durable tiers stay silent and leaving memory rearms the episode", async () => {
  const body = await warningEffectBody();
  const spoken = { current: false };
  const calls = [];

  runEffect(body, { hydrated: true, storageMode: "indexeddb" }, spoken, calls);
  runEffect(body, { hydrated: true, storageMode: "localstorage" }, spoken, calls);
  assert.deepEqual(calls, [], "durable tiers must stay silent");

  runEffect(body, { hydrated: true, storageMode: "memory" }, spoken, calls);
  assert.equal(calls.length, 1, "the drop to memory must be announced");

  runEffect(body, { hydrated: true, storageMode: "indexeddb" }, spoken, calls);
  assert.deepEqual(calls, [calls[0], null], "leaving memory must clear the announcement");
  assert.equal(spoken.current, false, "leaving memory must rearm the episode guard");

  runEffect(body, { hydrated: true, storageMode: "memory" }, spoken, calls);
  assert.equal(calls.length, 3, "a new memory-only episode must be announced again");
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

test("app/page.tsx passes the episode-limited warning to TopBar", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(
    page,
    /<TopBar[\s\S]*?memoryOnlyWarning=\{memoryOnlyWarning\}[\s\S]*?\/>/u,
    "the TopBar render should receive the memory-only warning message",
  );
});
