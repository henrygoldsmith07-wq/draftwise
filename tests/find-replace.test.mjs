import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MAX_FIND_MATCHES,
  clampMatchIndex,
  findMatches,
  findMatchesWithOverflow,
  findStatus,
  matchIndexFromCaret,
  replaceAll,
  replaceAllAnnouncement,
  replaceOne,
  stepMatchIndex,
} from "../lib/find-replace.ts";

test("find is literal, case-insensitive and non-overlapping by default", () => {
  const text = "The cat sat. The CAT napped. Scatter gone.";
  const matches = findMatches(text, "cat");
  assert.deepEqual(matches.map((match) => text.slice(match.start, match.end)), ["cat", "CAT", "cat"]);
  assert.deepEqual(matches[0], { start: 4, end: 7 });
});

test("regex-looking queries are matched as text", () => {
  assert.deepEqual(findMatches("a (.+) b [ x ]", "(.+)").length, 1);
  assert.deepEqual(findMatches("a (.+) b [ x ]", "[").length, 1);
  assert.equal(findMatches("aaa", "a+").length, 0);
});

test("match case narrows results to the exact capitalisation", () => {
  const text = "Red red RED";
  assert.equal(findMatches(text, "red").length, 3);
  assert.deepEqual(findMatches(text, "red", { matchCase: true }).map((match) => match.start), [4]);
});

test("whole words only matches bounded words, including Unicode letters", () => {
  const text = "cat scatter cat-like chat café";
  assert.equal(findMatches(text, "cat").length, 3);
  const whole = findMatches(text, "cat", { wholeWord: true });
  assert.deepEqual(whole.map((match) => text.slice(match.start, match.end)), ["cat", "cat"]);
  assert.equal(findMatches("café naïve", "café", { wholeWord: true }).length, 1);
});

test("an empty query never matches", () => {
  assert.deepEqual(findMatches("anything", ""), []);
  assert.equal(findMatches("anything", "   ").length, 0);
});

test("match lists are bounded so a huge draft cannot freeze the dialog", () => {
  const text = "word ".repeat(MAX_FIND_MATCHES + 50);
  assert.equal(findMatches(text, "word").length, MAX_FIND_MATCHES);
});

test("exactly at the cap is distinct from a real overflow", () => {
  const exact = findMatchesWithOverflow("word ".repeat(MAX_FIND_MATCHES), "word");
  assert.equal(exact.matches.length, MAX_FIND_MATCHES);
  assert.equal(exact.hasMore, false);
  assert.equal(findStatus(exact.matches, 0, "word", exact.hasMore), `1 of ${MAX_FIND_MATCHES}`);
  assert.equal(replaceAllAnnouncement(exact.matches.length, exact.hasMore), `Replaced ${MAX_FIND_MATCHES} matches.`);

  const over = findMatchesWithOverflow("word ".repeat(MAX_FIND_MATCHES + 1), "word");
  assert.equal(over.matches.length, MAX_FIND_MATCHES);
  assert.equal(over.hasMore, true);
  assert.equal(findStatus(over.matches, 0, "word", over.hasMore), `1 of ${MAX_FIND_MATCHES}+`);
  assert.equal(
    replaceAllAnnouncement(over.matches.length, over.hasMore),
    `Replaced the first ${MAX_FIND_MATCHES} matches. Narrow Find to replace any others.`,
  );

  // A trailing partial word is not a valid whole-word overflow match.
  const skipped = findMatchesWithOverflow(`${"word ".repeat(MAX_FIND_MATCHES)}sword`, "word", { wholeWord: true });
  assert.equal(skipped.matches.length, MAX_FIND_MATCHES);
  assert.equal(skipped.hasMore, false);
});

test("replace one and replace all keep unrelated text byte-for-byte", () => {
  const text = "one cat, two cats, three cat";
  const matches = findMatches(text, "cat", { wholeWord: true });
  assert.equal(matches.length, 2);
  assert.equal(replaceOne(text, matches[0], "dog"), "one dog, two cats, three cat");
  assert.equal(replaceAll(text, matches, "dog"), "one dog, two cats, three dog");
  // Replacement of a different length must not shift later offsets.
  assert.equal(replaceAll("a a a", findMatches("a a a", "a"), "longer"), "longer longer longer");
});

test("navigation wraps and reports an empty list honestly", () => {
  assert.equal(stepMatchIndex(0, 3, "previous"), 2);
  assert.equal(stepMatchIndex(2, 3, "next"), 0);
  assert.equal(stepMatchIndex(0, 0, "next"), -1);
  assert.equal(matchIndexFromCaret([{ start: 2, end: 5 }, { start: 9, end: 12 }], 0), 0);
  assert.equal(matchIndexFromCaret([{ start: 2, end: 5 }, { start: 9, end: 12 }], 5), 1);
  assert.equal(matchIndexFromCaret([{ start: 2, end: 5 }, { start: 9, end: 12 }], 30), 0);
  assert.equal(findStatus([], 0, "cat"), "No matches");
  assert.equal(findStatus([{ start: 0, end: 1 }, { start: 2, end: 3 }], 1, "cat"), "2 of 2");
});

test("the status distinguishes an empty query from a search with no matches", () => {
  // An empty Find field has not searched anything yet: it needs guidance,
  // not a "No matches" result. A whitespace query is a real search.
  assert.equal(findStatus([], 0, ""), "Type a word or phrase to search this draft.");
  assert.equal(findStatus([], 0, "cat"), "No matches");
  assert.equal(findStatus([], 0, " "), "No matches");
  assert.equal(findStatus([{ start: 0, end: 1 }], 0, "cat"), "1 of 1");
});

test("a stale match index is clamped so the status never reads 0 of N or past the end", () => {
  const matches = [{ start: 0, end: 3 }, { start: 4, end: 7 }, { start: 8, end: 11 }];
  // Stepping with no matches parks the index at -1; an option toggle or an
  // external edit must not leave "0 of 3" or "7 of 3" on screen.
  assert.equal(clampMatchIndex(-1, 3), 0);
  assert.equal(clampMatchIndex(99, 3), 2);
  assert.equal(clampMatchIndex(1, 3), 1);
  assert.equal(clampMatchIndex(2.7, 3), 2);
  assert.equal(clampMatchIndex(Number.NaN, 3), 0);
  assert.equal(clampMatchIndex(5, 0), -1);
  assert.equal(clampMatchIndex(-1, 0), -1);
  assert.equal(findStatus(matches, -1, "cat"), "1 of 3");
  assert.equal(findStatus(matches, 99, "cat"), "3 of 3");
  assert.equal(findStatus([], -1, "cat"), "No matches");
  assert.equal(findStatus([], 99, ""), "Type a word or phrase to search this draft.");
});

test("stepping continues from the visible match when the stored index is stale", () => {
  // The selection and status derive their row with clampMatchIndex, but the
  // page's Next/Previous handler steps the stored index. Starting from the
  // stale number made Next stay on the visible first match and Previous land
  // on the wrong row after an external edit changed the match list.
  assert.equal(stepMatchIndex(-1, 3, "next"), 1);
  assert.equal(stepMatchIndex(-1, 3, "previous"), 2);
  assert.equal(stepMatchIndex(99, 3, "next"), 0);
  assert.equal(stepMatchIndex(99, 3, "previous"), 1);
});

test("bulk replacement announcements name the ordinary and capped scopes", () => {
  assert.equal(replaceAllAnnouncement(1, false), "Replaced 1 match.");
  assert.equal(replaceAllAnnouncement(2, false), "Replaced 2 matches.");
  assert.equal(
    replaceAllAnnouncement(MAX_FIND_MATCHES, true),
    `Replaced the first ${MAX_FIND_MATCHES} matches. Narrow Find to replace any others.`,
  );
});

test("the capped bulk action is labelled and described instead of claiming all", async () => {
  const [dialog, page] = await Promise.all([
    readFile(new URL("../components/draftwise/dialogs/FindReplaceDialog.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);
  assert.ok(dialog.includes("replaceAllCapped"));
  assert.ok(dialog.includes("`Replace first ${MAX_FIND_MATCHES}`"));
  assert.ok(dialog.includes(': "Replace all"'));
  assert.ok(dialog.includes("Only the first {MAX_FIND_MATCHES} matches are listed."));
  assert.match(dialog, /aria-describedby=\{replaceAllCapped \? "find-replace-limit" : undefined\}/u);
  assert.ok(page.includes("replaceAllCapped={findReplaceAllCapped}"));
  assert.ok(page.includes("replaceAllAnnouncement(count, findReplaceAllCapped)"));
  assert.ok(page.includes("findMatchesWithOverflow(draftText, findQuery, findOptions)"));
  assert.ok(page.includes("const findReplaceAllCapped = findHasMoreMatches;"));
  assert.ok(page.includes("findStatus(findMatchesList, findIndex, findQuery, findHasMoreMatches)"));
  assert.ok(!page.includes("const findReplaceAllCapped = findMatchesList.length >= MAX_FIND_MATCHES;"));
});
