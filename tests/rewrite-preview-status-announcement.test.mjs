import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const previewUrl = new URL("../components/draftwise/RewritePreview.tsx", import.meta.url);
const rewriteUrl = new URL("../hooks/useRewrite.ts", import.meta.url);
const workspaceUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);

async function readPreview() {
  return readFile(previewUrl, "utf8");
}

test("a rewrite request really mounts the conditional panel in its loading state", async () => {
  const [rewrite, workspace] = await Promise.all([
    readFile(rewriteUrl, "utf8"),
    readFile(workspaceUrl, "utf8"),
  ]);
  const loadingAt = rewrite.indexOf('setPreview({ ...base, replacement: "", explanation: "", source: "local", loading: true });');
  const providerAt = rewrite.indexOf('await import("@/packages/ai/src")');
  assert.ok(loadingAt >= 0 && providerAt > loadingAt,
    "the loading preview should be set before the provider request starts");
  assert.match(workspace, /\{props\.rewritePreview \? \(\s*<RewritePreview preview=\{props\.rewritePreview\}/u,
    "the editor should conditionally mount the preview panel");
});

test("the rewrite status listener starts empty and contains text only", async () => {
  const source = await readPreview();
  const region = source.match(/<p ref=\{statusRegionRef\} className="sr-only" role="status" aria-live="polite" aria-atomic="true" \/>/u);
  assert.ok(region,
    "the conditionally mounted panel needs an empty listener rather than initial status text");
  assert.doesNotMatch(region[0], /\{statusMessage\}|<(?:button|textarea|input)\b/u,
    "the listener must start empty and stay separate from the panel controls");
});

test("the listener receives status after commit without duplicate writes", async () => {
  const source = await readPreview();
  const effect = source.match(/useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[statusMessage\]\);/u);
  assert.ok(effect, "the status effect should depend on the derived status message");

  let value = "";
  let writes = 0;
  const region = {};
  Object.defineProperty(region, "textContent", {
    get: () => value,
    set: (next) => {
      writes += 1;
      value = next;
    },
  });
  const applyEffect = new Function(
    "statusRegionRef",
    "statusMessage",
    `"use strict";\n${effect[1]}`,
  );

  applyEffect({ current: region }, "Drafting a rewrite preview…");
  assert.equal(value, "Drafting a rewrite preview…");
  assert.equal(writes, 1, "the initial empty region should receive the loading message");

  applyEffect({ current: region }, "Drafting a rewrite preview…");
  assert.equal(writes, 1, "replayed effects must not write identical text again");

  applyEffect({ current: region }, "Rewrite preview ready. Review the wording before applying it.");
  assert.equal(value, "Rewrite preview ready. Review the wording before applying it.");
  assert.equal(writes, 2, "a real status change should be written once");

  applyEffect({ current: region }, "");
  assert.equal(value, "", "failure and stale alerts should leave the polite listener empty");
  assert.doesNotThrow(() => applyEffect({ current: null }, "ignored"));
});
