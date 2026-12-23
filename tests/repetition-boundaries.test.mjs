import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";

function repetitionIssues(text) {
  return analyzeLocally(text).issues
    .filter((issue) => issue.ruleId === "repetition-adjacent-word" || issue.ruleId === "repetition-repeated-phrase")
    .map((issue) => [issue.ruleId, issue.original, issue.replacement]);
}

test("a word repeated across a sentence boundary is not an adjacent-word slip", () => {
  for (const text of [
    "The company protects its brand. Brand loyalty matters.",
    "The team reviewed the plan. Plan B was better.",
    "We need a plan. Plan the work first.",
    "The team wrote a report. Report writing is hard.",
    "The team wrote a report.\n\nReport writing is hard.",
    "The team wrote a report.\nReport writing is hard.",
  ]) {
    assert.deepEqual(repetitionIssues(text), [], `expected no repetition issue in: ${JSON.stringify(text)}`);
  }
});

test("a bigram repeated across a sentence boundary or punctuation is not a repeated phrase", () => {
  for (const text of [
    "We reviewed the report. The report was long.",
    "She read the plan. The plan was clear.",
    "They discussed the budget. The budget was tight.",
    "We reviewed the report.\n\nThe report was long.",
    "We reviewed the report, the report was long.",
    "We reviewed the report; the report was long.",
  ]) {
    assert.deepEqual(repetitionIssues(text), [], `expected no repetition issue in: ${JSON.stringify(text)}`);
  }
});

test("genuine back-to-back repetitions are still reported", () => {
  assert.deepEqual(repetitionIssues("The report report was long."), [["repetition-adjacent-word", "report report", "report"]]);
  assert.deepEqual(repetitionIssues("The report  report was long."), [["repetition-adjacent-word", "report  report", "report"]]);
  assert.deepEqual(repetitionIssues("We reviewed the report the report was long."), [["repetition-repeated-phrase", "the report the report", "the report"]]);
  assert.deepEqual(repetitionIssues("The report the report was long."), [["repetition-repeated-phrase", "The report the report", "The report"]]);
});

test("idiomatic doubled words, dotted initialisms and duplicate determiners keep their existing handling", () => {
  assert.deepEqual(repetitionIssues("She had had enough coffee."), []);
  assert.deepEqual(repetitionIssues("It is very very cold outside."), []);
  assert.deepEqual(repetitionIssues("No no, that is wrong."), []);
  assert.deepEqual(repetitionIssues("He works for the B.B.C. in London."), []);
  assert.deepEqual(repetitionIssues("A.A. Milne wrote the books."), []);
  const doubled = analyzeLocally("The the report arrived.").issues.filter((issue) => issue.ruleId === "grammar-duplicate-determiner");
  assert.equal(doubled.length, 1);
  assert.equal(doubled[0].original, "The");
});
