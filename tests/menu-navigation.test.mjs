import assert from "node:assert/strict";
import test from "node:test";
import { menuFocusIndex } from "../lib/menu-navigation.ts";

test("menu focus opens on the first or last item from the trigger", () => {
  assert.equal(menuFocusIndex("ArrowDown", -1, 3), 0);
  assert.equal(menuFocusIndex("ArrowUp", -1, 3), 2);
});

test("arrow keys wrap and Home and End choose the boundary items", () => {
  assert.equal(menuFocusIndex("ArrowDown", 0, 3), 1);
  assert.equal(menuFocusIndex("ArrowDown", 2, 3), 0);
  assert.equal(menuFocusIndex("ArrowUp", 0, 3), 2);
  assert.equal(menuFocusIndex("ArrowUp", 2, 3), 1);
  assert.equal(menuFocusIndex("Home", 2, 3), 0);
  assert.equal(menuFocusIndex("End", 0, 3), 2);
});

test("empty menus and unrelated keys leave native behaviour alone", () => {
  assert.equal(menuFocusIndex("ArrowDown", 0, 0), null);
  assert.equal(menuFocusIndex("ArrowUp", -1, Number.NaN), null);
  for (const key of ["Enter", " ", "Tab", "Escape", "a"]) {
    assert.equal(menuFocusIndex(key, 0, 3), null);
  }
});

test("a stale focused index cannot move focus outside the current items", () => {
  assert.equal(menuFocusIndex("ArrowDown", 99, 3), 0);
  assert.equal(menuFocusIndex("ArrowUp", 99, 3), 2);
  assert.equal(menuFocusIndex("Home", -20, 3), 0);
  assert.equal(menuFocusIndex("End", -20, 3), 2);
});
