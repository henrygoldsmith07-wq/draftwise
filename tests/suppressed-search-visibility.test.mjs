import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentOverview.tsx", import.meta.url);

test("an active held-back search stays visible when the filtered base is small", async () => {
  const component = await readFile(componentUrl, "utf8");
  assert.ok(
    component.includes("shouldShowSuppressedSearch(base.length, query)"),
    "the component must use the query-preserving visibility rule",
  );

  const { shouldShowSuppressedSearch } = await import("../lib/suppressed-list.ts");
  assert.equal(shouldShowSuppressedSearch(20, ""), true, "a large base keeps the existing search affordance");
  assert.equal(shouldShowSuppressedSearch(9, ""), true, "the existing threshold remains exclusive");
  assert.equal(shouldShowSuppressedSearch(8, ""), false, "a small empty base does not gain a new search box");
  assert.equal(shouldShowSuppressedSearch(2, "seperate"), true, "an active query remains visible after filtering");
  assert.equal(shouldShowSuppressedSearch(0, "seperate"), true, "an empty result still offers a way to clear the query");
  assert.equal(shouldShowSuppressedSearch(2, "   "), true, "even whitespace input is not discarded");
});

test("the search visibility fix preserves the existing query and Clear search action", async () => {
  const component = await readFile(componentUrl, "utf8");
  assert.ok(component.includes('const [query, setQuery] = useState("")'));
  assert.ok(component.includes('aria-label="Clear search"'));
  assert.ok(component.includes("onClick={clearSuppressedSearch}"));
  assert.ok(component.includes("const needle = query.trim().toLocaleLowerCase()"));
});
