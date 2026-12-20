import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { parseDocument } from "../packages/grammar/src/parser.ts";
import { findPunctuation } from "../packages/grammar/src/grammar.ts";
import { findSpelling } from "../packages/grammar/src/spelling.ts";
import { DEFAULT_GOALS, DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const style = DEFAULT_STYLE_PREFERENCES;
const goals = DEFAULT_GOALS;

/**
 * Guards against the two whitespace-run regexes that were quadratic.
 *
 * `parseDocument` paired a greedy negated class with an alternation it could
 * not satisfy, so a long run of spaces was consumed and handed back one
 * character at a time, at every start position in the run. `findPunctuation`
 * had the same shape. Both sat on the keystroke path: a 16 KB whitespace
 * paragraph cost ~2s in analyzeLocally, and a 32 KB one cost ~3.7s.
 *
 * The budget is deliberately loose — it is there to catch a return to
 * quadratic behaviour, not to measure the constant factor.
 */
const BUDGET_MS = 1_000;

function elapsed(run) {
  const started = Date.now();
  run();
  return Date.now() - started;
}

test("a long run of spaces does not make sentence parsing quadratic", () => {
  const small = `Intro paragraph.\n\n${" ".repeat(4_000)}\n\nClosing paragraph here.`;
  const large = `Intro paragraph.\n\n${" ".repeat(64_000)}\n\nClosing paragraph here.`;
  // Warm up so the small case includes first-call compilation cost.
  elapsed(() => parseDocument(small));
  const smallMs = elapsed(() => parseDocument(small));
  const largeMs = elapsed(() => parseDocument(large));
  // 16x the input. Linear work grows roughly 16x; quadratic grows ~256x.
  assert.ok(largeMs < Math.max(BUDGET_MS, smallMs * 60), `parseDocument scaled badly: ${smallMs}ms -> ${largeMs}ms`);
});

test("a long run of newlines does not make punctuation scanning quadratic", () => {
  const small = `Intro paragraph.\n\n${"\n".repeat(4_000)}\n\nClosing paragraph here.`;
  const large = `Intro paragraph.\n\n${"\n".repeat(64_000)}\n\nClosing paragraph here.`;
  elapsed(() => findPunctuation(small, style));
  const smallMs = elapsed(() => findPunctuation(small, style));
  const largeMs = elapsed(() => findPunctuation(large, style));
  assert.ok(largeMs < Math.max(BUDGET_MS, smallMs * 60), `findPunctuation scaled badly: ${smallMs}ms -> ${largeMs}ms`);
});

test("a whitespace-heavy document stays responsive end to end", () => {
  const small = `Intro paragraph.\n\n${" ".repeat(2_000)}\n\nClosing paragraph here.`;
  const large = `Intro paragraph.\n\n${" ".repeat(32_000)}\n\nClosing paragraph here.`;
  // Shared runners vary in absolute speed, and the first large regex pass can
  // include one-time JIT compilation. Warm both shapes and use the median of
  // three samples so that startup cost does not decide the result. Compare 16x
  // the input: linear work grows about 16x, while the old quadratic path grows
  // about 256x.
  const measure = (text) => {
    elapsed(() => analyzeLocally(text, style, goals));
    return [
      elapsed(() => analyzeLocally(text, style, goals)),
      elapsed(() => analyzeLocally(text, style, goals)),
      elapsed(() => analyzeLocally(text, style, goals)),
    ].sort((a, b) => a - b)[1];
  };
  const smallMs = measure(small);
  const largeMs = measure(large);
  assert.ok(largeMs < Math.max(BUDGET_MS, smallMs * 60), `analyzeLocally scaled badly on whitespace: ${smallMs}ms -> ${largeMs}ms`);
});

test("a book-length draft does not make spelling quadratic", () => {
  // Guards the per-token dialect lookup: it used to allocate per word
  // (Object.entries + lowercasing on every token), costing ~1.4s of a 2.6s
  // spelling pass on a 180k-word draft. Same shape as the whitespace guards
  // above — a loose scaling budget, not a timing assertion.
  const sentence = "The quick brown fox jumps over the lazy dog near the river. ";
  const small = sentence.repeat(3_750);
  const large = sentence.repeat(15_000);
  elapsed(() => findSpelling(small, style));
  const smallMs = elapsed(() => findSpelling(small, style));
  const largeMs = elapsed(() => findSpelling(large, style));
  // 4x the words. Linear work grows roughly 4x; quadratic grows ~16x.
  assert.ok(largeMs < Math.max(2_000, smallMs * 10), `findSpelling scaled badly: ${smallMs}ms -> ${largeMs}ms`);
});

test("the spelling fast path still corrects genuine typos", () => {
  // The lookup rewrite must not change what the pass reports: a real slip is
  // still flagged while ordinary words survive.
  const issues = findSpelling("I recieve the flow of scores daily.", style);
  assert.ok(issues.some((issue) => issue.original === "recieve"), "expected recieve to be flagged");
  assert.ok(!issues.some((issue) => issue.original === "flow" || issue.original === "scores"), "ordinary words must survive");
});

test("bounded context keeps long-draft rule decisions identical", () => {
  // End-anchored context regexes used to slice the whole draft for every
  // match. They now look back a fixed window; the decision must not depend on
  // how far into the document the match appears.
  const filler = "The committee reviewed the ordinary evidence and the results were clear. ".repeat(600);
  for (const [sentence, replacement] of [
    ["Either myself or my colleague will attend.", "I"],
    ["Please send the notes to either myself or John.", "me"],
  ]) {
    const near = analyzeLocally(sentence, {}, goals).issues.find(
      (issue) => issue.ruleId === "grammar-reflexive-subject");
    const far = analyzeLocally(filler + sentence, {}, goals).issues.find(
      (issue) => issue.ruleId === "grammar-reflexive-subject");
    assert.ok(near && far, sentence);
    assert.equal(far.original, near.original);
    assert.equal(far.replacement, near.replacement);
    assert.equal(far.replacement, replacement);
  }
});

test("full analysis of a long draft does not scale quadratically with findings", () => {
  const block = "The committee reviewed the evidence and the results were clear. This is repeatd wording and the numbers is wrong. ";
  const small = block.repeat(40);
  const large = block.repeat(160);
  elapsed(() => analyzeLocally(small, {}, goals));
  const smallMs = elapsed(() => analyzeLocally(small, {}, goals));
  const largeMs = elapsed(() => analyzeLocally(large, {}, goals));
  // 4x the text (and 4x the findings): linear work grows ~4x, the old
  // whole-prefix slices grew ~16x. Leave ample headroom for machine variance.
  assert.ok(largeMs < Math.max(BUDGET_MS, smallMs * 8),
    `full analysis scaled badly: ${smallMs}ms -> ${largeMs}ms`);
});

test("ordinary prose still parses into the same sentences", () => {
  // The lazy-pattern rewrite must not change what a normal document produces.
  const text = "First sentence here. Second one follows! Is this a third? Yes it is.";
  const parsed = parseDocument(text);
  assert.deepEqual(parsed.sentences.map((sentence) => sentence.text), [
    "First sentence here.",
    "Second one follows!",
    "Is this a third?",
    "Yes it is.",
  ]);
  const trailing = parseDocument("No terminator here");
  assert.deepEqual(trailing.sentences.map((sentence) => sentence.text), ["No terminator here"]);
});