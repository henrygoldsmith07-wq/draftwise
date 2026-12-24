import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workspaceUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);

test("radio group arrows move in both directions and wrap at the boundaries", async () => {
  const { radioGroupFocusIndex } = await import("../lib/radio-group.ts");

  assert.equal(radioGroupFocusIndex("ArrowRight", 0, 4), 1);
  assert.equal(radioGroupFocusIndex("ArrowDown", 1, 4), 2);
  assert.equal(radioGroupFocusIndex("ArrowLeft", 2, 4), 1);
  assert.equal(radioGroupFocusIndex("ArrowUp", 1, 4), 0);
  assert.equal(radioGroupFocusIndex("ArrowRight", 3, 4), 0);
  assert.equal(radioGroupFocusIndex("ArrowDown", 3, 4), 0);
  assert.equal(radioGroupFocusIndex("ArrowLeft", 0, 4), 3);
  assert.equal(radioGroupFocusIndex("ArrowUp", 0, 4), 3);
  assert.equal(radioGroupFocusIndex("ArrowRight", -1, 4), 0);
  assert.equal(radioGroupFocusIndex("ArrowLeft", -1, 4), 3);
});

test("radio group navigation leaves unrelated keys and empty groups alone", async () => {
  const { radioGroupFocusIndex } = await import("../lib/radio-group.ts");

  for (const key of ["Enter", " ", "Tab", "Escape", "Home", "End", "a"]) {
    assert.equal(radioGroupFocusIndex(key, 0, 4), null);
  }
  assert.equal(radioGroupFocusIndex("ArrowDown", 0, 0), null);
  assert.equal(radioGroupFocusIndex("ArrowUp", -1, Number.NaN), null);
});

test("urgency filters use roving focus and select the visible value", async () => {
  const source = await readFile(workspaceUrl, "utf8");
  const groupStart = source.indexOf('<div className="issue-tabs-list"');
  const groupEnd = source.indexOf('{props.categoryOptions.length > 0 && (', groupStart);
  const group = groupStart >= 0 && groupEnd > groupStart ? source.slice(groupStart, groupEnd) : "";

  assert.ok(group, "the urgency radio group should remain present");
  assert.match(source, /import \{ radioGroupFocusIndex \} from "@\/lib\/radio-group";/u);
  assert.match(source, /const urgencyFilterValues = \["fix-first", "improve", "optional", "all"\] as const;/u);
  assert.match(source, /const handleUrgencyFilterKeyDown = \(event: KeyboardEvent<HTMLDivElement>\) => \{/u);
  assert.match(source, /if \(event\.altKey \|\| event\.ctrlKey \|\| event\.metaKey \|\| event\.shiftKey\) return;/u);
  assert.match(source, /const currentIndex = buttons\.indexOf\(event\.target as HTMLButtonElement\);/u);
  assert.match(source, /const nextIndex = radioGroupFocusIndex\(event\.key, currentIndex, buttons\.length\);/u);
  assert.match(source, /const nextFilter = urgencyFilterValues\[nextIndex\];/u);
  assert.match(source, /props\.onFilterChange\(nextFilter\);/u);
  assert.match(source, /nextButton\.focus\(\{ preventScroll: true \}\);/u);
  assert.match(group, /onKeyDown=\{handleUrgencyFilterKeyDown\}/u);
  assert.match(group, /tabIndex=\{props\.filter === value \? 0 : -1\}/u);
  assert.match(group, /tabIndex=\{props\.filter === "all" \? 0 : -1\}/u);
  assert.match(group, /aria-checked=\{props\.filter === value\}/u);
  assert.match(group, /onClick=\{\(\) => props\.onFilterChange\(value\)\}/u);
  assert.match(group, /onClick=\{\(\) => props\.onFilterChange\("all"\)\}/u);
});
