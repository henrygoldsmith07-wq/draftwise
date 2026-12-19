import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

// The repo has no component harness, so these source assertions pin the
// request-invalidation contract while the provider itself keeps its behavioral
// tests in provider-connection.test.mjs.
test("connection feedback is cleared when the tested endpoint or credentials change", async () => {
  const source = await readFile(settingsUrl, "utf8");
  const patch = section(source, "const patchSettings =", "const patchStyle =");
  const invalidate = section(source, "function invalidateConnectionTest()", "const runConnectionTest =");
  const forget = section(source, "const forget =", "return (");

  for (const field of ["baseUrl", "apiKey", "customHeaders"]) {
    assert.match(patch, new RegExp(`"${field}" in patch`, "u"),
      `${field} must invalidate feedback for the previous configuration`);
  }
  assert.match(patch, /invalidateConnectionTest\(\)/u);
  assert.doesNotMatch(patch, /"model" in patch/u,
    "model-only edits do not change the /models connection check");
  assert.match(invalidate, /connectionRequestRef\.current \+= 1/u);
  assert.match(invalidate, /setTestingConnection\(false\)/u);
  assert.match(invalidate, /setConnectionTest\(null\)/u);
  assert.match(forget, /invalidateConnectionTest\(\)/u,
    "forgetting cloud credentials must also clear their old verdict");
});

test("a late connection test cannot overwrite a newer request", async () => {
  const source = await readFile(settingsUrl, "utf8");
  const run = section(source, "const runConnectionTest =", "// Profile portability");

  assert.match(run, /const requestId = \+\+connectionRequestRef\.current;/u);
  assert.match(run, /const testedSettings = \{[\s\S]*baseUrl: settings\.baseUrl,[\s\S]*apiKey: settings\.apiKey,[\s\S]*customHeaders: settings\.customHeaders,[\s\S]*\};/u,
    "the async request must keep one exact configuration snapshot");
  assert.match(run, /testProviderConnection\(testedSettings\)/u);
  assert.equal((run.match(/connectionRequestRef\.current === requestId/gu) ?? []).length, 3,
    "success, failure and busy cleanup must all ignore superseded requests");
});
