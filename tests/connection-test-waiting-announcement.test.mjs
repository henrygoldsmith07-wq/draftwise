import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

async function readSettings() {
  return readFile(settingsUrl, "utf8");
}

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

async function connectionBlock() {
  const source = await readSettings();
  return section(source, '<div className="settings-connection">', "</div>");
}

// The repo has no component harness, so these source assertions pin the
// waiting-state announcement contract the same way the neighbouring
// provider-settings-connection tests pin the request-invalidation contract.
test("the connection test really waits with an empty result region", async () => {
  const source = await readSettings();
  const run = section(source, "const runConnectionTest =", "// Profile portability");
  const testingAt = run.indexOf("setTestingConnection(true)");
  const requestAt = run.indexOf('import("@/lib/ai-provider")');
  assert.ok(testingAt >= 0 && requestAt > testingAt,
    "the waiting state should be set before the provider request starts");
  assert.ok(run.includes("setConnectionTest(null)"),
    "the previous verdict is cleared when a new test starts");

  const block = await connectionBlock();
  assert.ok(block.includes('{connectionTest?.message ?? ""}'),
    "the visible result region renders only the result message, so it is empty during the wait");
  assert.ok(block.includes('{testingConnection ? "Testing…" : "Test connection"}'),
    "the button label is the only other waiting feedback");
  assert.ok(block.includes("disabled={testingConnection}"),
    "the button is disabled while the test runs");
});

test("an always-mounted polite listener carries the wait inside the connection block", async () => {
  const block = await connectionBlock();
  assert.ok(block.includes('<span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{connectionWaitingMessage}</span>'),
    "the wait needs its own always-mounted polite listener next to the result region");
  assert.ok(!block.includes('{testingConnection ? <span className="sr-only"'),
    "the listener must not be conditionally mounted with its text already inside");
  const statusRegions = block.match(/role="status" aria-live="polite"/gu) ?? [];
  assert.equal(statusRegions.length, 2,
    "the block should hold exactly the visible result region and the waiting listener");
});

test("the waiting text is derived once and clears when the result arrives", async () => {
  const source = await readSettings();
  const derivation = source.match(/const connectionWaitingMessage = (testingConnection \? "[^"]+" : "");/u);
  assert.ok(derivation, "the waiting text should be derived once from testingConnection");
  assert.match(derivation[1], /no draft text is sent/iu,
    "the wait should keep the privacy promise the visible hint makes");

  const derive = new Function("testingConnection", `"use strict"; return (${derivation[1]});`);
  const waiting = derive(true);
  assert.ok(waiting.length > 0, "the listener should speak while the request is in flight");
  assert.match(waiting, /testing/iu);
  assert.equal(derive(false), "",
    "the listener must clear when the result arrives so only the result region announces it");
});

test("the visible result region and button wording are unchanged", async () => {
  const source = await readSettings();
  const block = await connectionBlock();
  assert.ok(block.includes('<span role="status" aria-live="polite" className={connectionTest ? (connectionTest.ok ? "connection-ok" : "connection-error") : "connection-status"}>{connectionTest?.message ?? ""}</span>'),
    "the visible result region keeps its wording, classes and live semantics");
  assert.ok(block.includes('{testingConnection ? "Testing…" : "Test connection"}'));
  assert.ok(block.includes("disabled={testingConnection}"));
  assert.ok(source.includes("if (testingConnection) return;"),
    "the double-click guard is untouched");
});
