import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentOverview.tsx", import.meta.url);

async function clearHandlerBody() {
  const component = await readFile(componentUrl, "utf8");
  const handler = component.match(/const clearSuppressedSearch = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(handler, "Clear search needs an explicit focus-restoring handler");
  return { component, body: handler[1] };
}

function runClear(body, search, toggle) {
  let query = "missing phrase";
  let focused = null;
  const focus = (name) => (options) => {
    assert.deepEqual(options, { preventScroll: true });
    focused = name;
  };
  const searchRef = { current: search ? { focus: focus("search") } : null };
  const toggleRef = { current: toggle ? { focus: focus("toggle") } : null };
  const run = new Function("setQuery", "requestAnimationFrame", "searchRef", "toggleRef", body);
  run((value) => { query = value; }, (callback) => callback(), searchRef, toggleRef);
  return { query, focused };
}

test("Clear search returns focus to the query when the field remains mounted", async () => {
  const { component, body } = await clearHandlerBody();
  const result = runClear(body, true, true);
  assert.equal(result.query, "", "clearing removes only the query");
  assert.equal(result.focused, "search");
  assert.match(component, /ref=\{searchRef\}/u);
  assert.match(component, /onClick=\{clearSuppressedSearch\}/u);
  assert.doesNotMatch(body, /setReasonFilter/u, "the selected reason filter is preserved");
});

test("Clear search uses the held-back toggle when the field disappears", async () => {
  const { component, body } = await clearHandlerBody();
  const result = runClear(body, false, true);
  assert.equal(result.query, "");
  assert.equal(result.focused, "toggle", "focus moves to a logical remaining workflow control");
  assert.match(component, /const toggleRef = useRef<HTMLButtonElement \| null>\(null\);/u);
  assert.match(component, /<button ref=\{toggleRef\} type="button" className="suppressed-toggle"/u);
});
