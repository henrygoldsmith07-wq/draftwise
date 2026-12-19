import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentDashboard.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

test("a no-results document search offers Clear search and returns focus to the query", async () => {
  const component = await readFile(componentUrl, "utf8");
  const handler = component.match(/const clearSearch = \(\) => \{([\s\S]*?)\n  \};/u);
  assert.ok(handler, "the no-results action needs a real clear handler");

  let query = "missing phrase";
  let focused = false;
  const runHandler = new Function("setQuery", "requestAnimationFrame", "document", "searchInputId", handler[1]);
  runHandler(
    (value) => { query = value; },
    (callback) => callback(),
    {
      getElementById(id) {
        assert.equal(id, "document-search-input");
        return {
          focus(options) {
            assert.deepEqual(options, { preventScroll: true });
            focused = true;
          },
        };
      },
    },
    "document-search-input",
  );
  assert.equal(query, "", "clearing is explicit and removes only the search query");
  assert.equal(focused, true, "focus returns to the still-mounted search input");

  assert.match(component, /const searchInputId = useId\(\);/u);
  assert.match(component, /<Input id=\{searchInputId\} value=\{query\}/u);
  assert.match(component, /\{hasSearch \? <Button[^>]*onClick=\{clearSearch\}[^>]*>Clear search<\/Button> : null\}/u);
});

test("document search recovery preserves filtering, input, and distinct empty states", async () => {
  const [component, css] = await Promise.all([
    readFile(componentUrl, "utf8"),
    readFile(cssUrl, "utf8"),
  ]);

  assert.ok(component.includes('const [query, setQuery] = useState("")'));
  assert.ok(component.includes("const deferredQuery = useDeferredValue(query)"));
  assert.ok(component.includes("documentMatchesQuery(document, needle)"));
  assert.ok(component.includes("onChange={(event) => setQuery(event.target.value)}"));
  assert.ok(component.includes("!loading && isFresh && !hasSearch"));
  assert.ok(component.includes("filtered.length === 0 && (!isFresh || hasSearch)"));
  assert.match(css, /\.dashboard-clear-search \{ margin-top: 14px; \}/u);
});
