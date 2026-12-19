import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentOverview.tsx", import.meta.url);

async function confirmHandlerBody() {
  const component = await readFile(componentUrl, "utf8");
  const handler = component.match(/const confirmBatchDismiss = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(handler, "Confirming bulk dismissal needs an explicit focus-restoring handler");
  return { component, body: handler[1] };
}

function runConfirm(body, { trigger = true, toggle = true, main = true } = {}) {
  let dismissed = null;
  let closed = null;
  let focused = null;
  const focus = (name) => (options) => {
    assert.deepEqual(options, { preventScroll: true });
    focused = name;
  };
  const batchTriggerRef = { current: trigger ? { focus: focus("trigger") } : null };
  const toggleRef = { current: toggle ? { focus: focus("toggle") } : null };
  const document = {
    getElementById: (id) => id === "main-content" && main ? { focus: focus("main") } : null,
  };
  const shown = [{ issue: { id: "one" } }, { issue: { id: "two" } }];
  const run = new Function(
    "shown",
    "onDismissMany",
    "setBatchConfirm",
    "requestAnimationFrame",
    "batchTriggerRef",
    "toggleRef",
    "document",
    body,
  );
  run(
    shown,
    (issues) => { dismissed = issues; },
    (value) => { closed = value; },
    (callback) => callback(),
    batchTriggerRef,
    toggleRef,
    document,
  );
  return { dismissed, closed, focused };
}

test("Confirm dismissal preserves the selected issues and returns focus to a surviving trigger", async () => {
  const { component, body } = await confirmHandlerBody();
  const result = runConfirm(body);
  assert.deepEqual(result.dismissed.map((issue) => issue.id), ["one", "two"]);
  assert.equal(result.closed, false, "only the confirmation closes");
  assert.equal(result.focused, "trigger");
  assert.match(component, /onClick=\{confirmBatchDismiss\}/u);
  assert.doesNotMatch(body, /setQuery|setReasonFilter/u, "the search and reason filter are preserved");
});

test("Confirm dismissal falls back to the held-back toggle when the trigger disappears", async () => {
  const { body } = await confirmHandlerBody();
  const result = runConfirm(body, { trigger: false });
  assert.equal(result.closed, false);
  assert.equal(result.focused, "toggle");
});

test("Confirm dismissal uses the main workflow when the whole held-back section disappears", async () => {
  const { body } = await confirmHandlerBody();
  const result = runConfirm(body, { trigger: false, toggle: false });
  assert.equal(result.closed, false);
  assert.equal(result.focused, "main");
});
