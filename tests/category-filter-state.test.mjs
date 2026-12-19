import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workspaceUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

function buttonAround(source, label) {
  const labelAt = source.indexOf(label);
  const startAt = source.lastIndexOf("<button", labelAt);
  const endAt = source.indexOf("</button>", labelAt);
  return labelAt >= 0 && startAt >= 0 && endAt > labelAt
    ? source.slice(startAt, endAt + "</button>".length)
    : "";
}

test("Every kind exposes whether the clear-all filter is selected", async () => {
  const source = await readFile(workspaceUrl, "utf8");
  const filters = section(source, '<div className="category-filters"', '<div className="suggestions-list">');
  assert.ok(filters, "the category filter group should exist");
  const allButton = buttonAround(filters, "Every kind");
  assert.ok(allButton, "Every kind should remain a native button");
  assert.match(allButton, /type="button"/u);
  assert.match(allButton, /aria-pressed=\{props\.categoryFilter === "all"\}/u,
    "the clear-all route must expose the same selected state as the other filters");
  assert.match(allButton, /onClick=\{\(\) => props\.onCategoryFilterChange\("all"\)\}/u,
    "the existing clear-all action must remain unchanged");
});

test("category options keep their accessible group and individual pressed state", async () => {
  const source = await readFile(workspaceUrl, "utf8");
  const filters = section(source, '<div className="category-filters"', '<div className="suggestions-list">');
  assert.match(filters, /role="group" aria-label="Filter suggestions by kind of problem"/u);
  assert.match(filters, /aria-pressed=\{props\.categoryFilter === option\.value\}/u);
  assert.match(filters, /onClick=\{\(\) => props\.onCategoryFilterChange\(option\.value\)\}/u);
});
