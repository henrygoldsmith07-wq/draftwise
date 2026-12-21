import assert from "node:assert/strict";
import test from "node:test";
import { SUPPRESSED_LIST_LIMIT, suppressedListWindow, suppressedMoreText } from "../lib/suppressed-list.ts";

// Characterisation tests for the "Showing X of Y" status line. The expected
// strings are the exact wording the SuppressedFindings paragraph rendered
// before the text was extracted into suppressedMoreText (C102): JSX text
// nodes around the expressions collapse to nothing across newlines, and the
// explicit {" "} after the period is the single space before the hint.

test("the status line is empty when every shown row fits in the window", () => {
  assert.equal(suppressedMoreText(20, 20, "", false), "");
  assert.equal(suppressedMoreText(20, 5, "", false), "");
  assert.equal(suppressedMoreText(20, 0, "spelling", false), "");
  assert.equal(suppressedMoreText(0, 0, "", false), "");
});

test("the plain window keeps the pre-extraction wording", () => {
  assert.equal(
    suppressedMoreText(20, 57, "", false),
    "Showing 20 of 57 held back. Search or filter by a reason to narrow the list.",
  );
});

test("an active search keeps the pre-extraction wording", () => {
  assert.equal(
    suppressedMoreText(20, 57, "spelling", false),
    "Showing 20 of 57 matches. Narrow the search to see the rest.",
  );
});

test("the capped window keeps the pre-extraction wording", () => {
  assert.equal(
    suppressedMoreText(SUPPRESSED_LIST_LIMIT, 250, "", true),
    `Showing ${SUPPRESSED_LIST_LIMIT} of 250 held back. The list is capped at ${SUPPRESSED_LIST_LIMIT}. Search or filter by a reason to see the rest.`,
  );
});

test("the capped window with an active search keeps the pre-extraction wording", () => {
  assert.equal(
    suppressedMoreText(SUPPRESSED_LIST_LIMIT, 250, "spelling", true),
    `Showing ${SUPPRESSED_LIST_LIMIT} of 250 matches. The list is capped at ${SUPPRESSED_LIST_LIMIT}. Narrow the search to see the rest.`,
  );
});

test("counts are normalised the same way as the list window", () => {
  assert.equal(
    suppressedMoreText(20.7, 57.2, "", false),
    "Showing 20 of 57 held back. Search or filter by a reason to narrow the list.",
  );
  assert.equal(suppressedMoreText(-3, 57, "", false), "Showing 0 of 57 held back. Search or filter by a reason to narrow the list.");
});

test("the line is non-empty exactly when the list window has more rows", () => {
  for (const shown of [0, 1, 19, 20, 21, 57, 100, 101, 250]) {
    for (const limit of [0, 20, 100]) {
      const window = suppressedListWindow(shown, limit);
      const text = suppressedMoreText(limit, shown, "", window.atCap);
      assert.equal(text === "", !window.hasMore, `shown=${shown} limit=${limit}`);
    }
  }
});
