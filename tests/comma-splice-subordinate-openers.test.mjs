import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";

const splices = (text) => analyzeLocally(text, { dialect: "en-GB" }).issues.filter((issue) => issue.ruleId === "punctuation-comma-splice");

test("multi-word subordinators and prepositional openers are not splices", () => {
  for (const text of [
    "Due to the fact that the server was down, the launch was delayed.",
    "Given that the server was down, the launch was delayed.",
    "Considering that the server was down, the launch was delayed.",
    "Owing to the fact that the server was down, the launch was delayed.",
    "Whenever the server was down, the launch was delayed.",
    "Based on the report, the launch was delayed.",
    "Despite the fact that the server was down, the launch was delayed.",
    "In spite of the fact that the server was down, the launch was delayed.",
    "Regardless of the fact that the server was down, the launch was delayed.",
    "Notwithstanding the fact that the server was down, the launch was delayed.",
    "In light of the fact that the server was down, the launch was delayed.",
    "On the grounds that the server was down, the launch was delayed.",
    "Now that the server was down, the launch was delayed.",
    "So that the server was down, the launch was delayed.",
    "In case the server was down, the launch was delayed.",
    "In order that the server was down, the launch was delayed.",
    "Assuming that the server was down, the launch was delayed.",
    "Providing that the server was down, the launch was delayed.",
    "By the time the server was down, the launch was delayed.",
    "Every time the server was down, the launch was delayed.",
    "Each time the server was down, the launch was delayed.",
    "The moment the server was down, the launch was delayed.",
    "No matter how the server was down, the launch was delayed.",
    "According to what the report said, the launch was delayed.",
    "Compared with what the report said, the launch was delayed.",
    "Thanks to what the report said, the launch was delayed.",
    "Instead of what the report said, the launch was delayed.",
    "In addition to what the report said, the launch was delayed.",
    "With what the report said, the launch was delayed.",
    "Having read what the report said, the launch was delayed.",
    "Having said that, the launch was delayed.",
    "That said, the launch was delayed.",
    "That being said, the launch was delayed.",
    "All things considered, the launch was delayed.",
    "Judging from what the report said, the launch was delayed.",
    "Speaking of what the report said, the launch was delayed.",
    "Looking at what the report said, the launch was delayed.",
    "Seeing that the server was down, the launch was delayed.",
    "In that the server was down, the launch was delayed.",
    "Except that the server was down, the launch was delayed.",
    "Even though the server was down, the launch was delayed.",
    "As soon as the server was down, the launch was delayed.",
    "Provided that the server was down, the launch was delayed.",
    "Supposing that the server was down, the launch was delayed.",
  ]) {
    assert.deepEqual(splices(text), [], text);
  }
});

test("genuine comma splices still start a new sentence", () => {
  const cases = [
    ["The server was down, the launch was delayed.", ", the", ". The"],
    ["The team shipped, the launch was delayed.", ", the", ". The"],
    ["The report said the server was down, the launch was delayed.", ", the", ". The"],
    ["The committee made one mistake, the other two are ready.", ", the", ". The"],
    ["She left early, this is certain.", ", this", ". This"],
  ];
  for (const [text, original, replacement] of cases) {
    const issues = splices(text);
    assert.equal(issues.length, 1, text);
    assert.equal(issues[0].original, original, text);
    assert.equal(issues[0].replacement, replacement, text);
  }
});

test("a splice after a leading parenthetical is still caught", () => {
  for (const text of [
    "In fact, the server was down, the launch was delayed.",
    "On the whole, the server was down, the launch was delayed.",
    "At first, the server was down, the launch was delayed.",
    "By contrast, the server was down, the launch was delayed.",
    "For example, the server was down, the launch was delayed.",
    "To be fair, the server was down, the launch was delayed.",
    "With that, the server was down, the launch was delayed.",
    "Of course, the server was down, the launch was delayed.",
    "After all, the server was down, the launch was delayed.",
    "Above all, the server was down, the launch was delayed.",
    "Between you and me, the server was down, the launch was delayed.",
    "That said, the server was down, the launch was delayed.",
    "Based on the report, the server was down, the launch was delayed.",
  ]) {
    const issues = splices(text);
    assert.equal(issues.length, 1, text);
    assert.equal(issues[0].replacement, ". The", text);
  }
});

test("a subordinate clause with an internal comma is not a splice", () => {
  assert.deepEqual(splices("If the server was down, and the launch was delayed, the team apologised."), []);
  assert.deepEqual(splices("In the event that the server was down, and the launch was delayed, the team apologised."), []);
});
