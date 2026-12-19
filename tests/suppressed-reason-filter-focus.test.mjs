import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentOverview.tsx", import.meta.url);

async function clearFilterHandlerBody() {
  const component = await readFile(componentUrl, "utf8");
  const handler = component.match(/const clearReasonFilter = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(handler, "Clear filter needs an explicit focus-restoring handler");
  return { component, body: handler[1] };
}

function runClearFilter(body, reasonFilter, reasonButtonExists, toggle) {
  let filter = reasonFilter;
  let focused = null;
  const focus = (name) => (options) => {
    assert.deepEqual(options, { preventScroll: true });
    focused = name;
  };
  const toggleRef = { current: toggle ? { focus: focus("toggle") } : null };
  const document = {
    getElementById: (id) => {
      if (id === `reason-filter-${reasonFilter}` && reasonButtonExists) {
        return { focus: focus("reason-button") };
      }
      return null;
    },
  };
  const run = new Function("reasonFilter", "setReasonFilter", "requestAnimationFrame", "document", "toggleRef", body);
  run(reasonFilter, (value) => { filter = value; }, (callback) => callback(), document, toggleRef);
  return { filter, focused };
}

test("Clear filter returns focus to the reason button that was active", async () => {
  const { component, body } = await clearFilterHandlerBody();
  const result = runClearFilter(body, "density-cap", true, true);
  assert.equal(result.filter, null, "clearing removes only the reason filter");
  assert.equal(result.focused, "reason-button", "focus returns to the now-unpressed reason button");
  assert.match(component, /id=\{`reason-filter-\$\{reason\}`\}/u);
  assert.match(component, /onClick=\{clearReasonFilter\}/u);
  assert.doesNotMatch(body, /setQuery/u, "the search query is preserved");
});

test("Clear filter falls back to the held-back toggle when the reason button is gone", async () => {
  const { component, body } = await clearFilterHandlerBody();
  const result = runClearFilter(body, "density-cap", false, true);
  assert.equal(result.filter, null);
  assert.equal(result.focused, "toggle", "focus moves to a logical remaining workflow control");
  assert.match(component, /const toggleRef = useRef<HTMLButtonElement \| null>\(null\);/u);
});

test("Clear filter uses the toggle when no reason was active", async () => {
  const { body } = await clearFilterHandlerBody();
  const result = runClearFilter(body, null, false, true);
  assert.equal(result.filter, null);
  assert.equal(result.focused, "toggle");
});
