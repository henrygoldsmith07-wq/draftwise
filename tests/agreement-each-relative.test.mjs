import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";

const agreement = (text, dialect = "en-GB") => analyzeLocally(text, { dialect }).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");

test("distributive each and either after a plural subject are not agreement errors", () => {
  for (const text of [
    "They each have a role.",
    "We each have a key.",
    "The students each have a ticket.",
    "The options each have a label.",
    "The rules each have a test.",
    "The workers each have a badge.",
    "The teams each have a leader.",
    "They each do their best.",
    "The students each do their best.",
    "The students each are ready.",
    "The settings each change the result.",
    "The two options each change the result.",
    "The files each change the settings.",
    "They each change the settings.",
    "We each change the settings.",
    "You each change the settings.",
    "The students each change their mind.",
    "The prices each change daily.",
    "The rules each require a test.",
    "The buttons each show a label.",
    "The tabs each keep their state.",
    "The workers each need a badge.",
    "The teams each work on a different project.",
    "They either change the settings or leave.",
    "We either change it or accept it.",
    "The students either change their mind or drop out.",
    "The team either change the plan or cancel.",
    "You either change the settings or leave.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("each as a determiner before a noun that is also a verb is not an agreement error", () => {
  for (const text of [
    "Each change is reviewed before release.",
    "Each build takes two minutes.",
    "Each make of car has its own quirks.",
    "Each want is different.",
    "Each say matters.",
    "Each feel of the fabric is different.",
    "Each hate crime is recorded.",
    "Each change to the document is recorded.",
    "Each change and each update is recorded.",
    "Each change that happens is logged.",
    "Each change this week is logged.",
    "Each change these days is logged.",
    "The team reviews each change carefully.",
    "The team reviews each change.",
    "He records each change in the log.",
    "The editor records each change.",
    "The undo history records each change.",
    "The system logs each change to the file.",
    "The report presents results for each study group.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("bare either and neither before a verb are imperatives or correlatives, not pronoun subjects", () => {
  for (const text of [
    "Either change the settings or leave.",
    "Either change the settings.",
    "Neither change the settings.",
    "Neither confirm nor deny.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("that and this before a relative-clause verb are not plural noun subjects", () => {
  for (const text of [
    "The rule that applies is simple.",
    "The change that happens is logged.",
    "The part that matters is the ending.",
    "The version that ships is stable.",
    "The test that fails is flaky.",
    "The file that changes is small.",
    "The page that loads is heavy.",
    "The item that sells is the book.",
    "That works is enough.",
    "That depends is not an answer.",
    "That follows is a summary.",
    "That applies is the rule.",
    "That exists is a fact.",
    "That comes is unclear.",
    "That seems is odd.",
    "That looks is fine.",
    "That costs is high.",
    "That takes is long.",
    "That makes is good.",
    "That gives is useful.",
    "That needs is more.",
    "That uses is old.",
    "That keeps is safe.",
    "That shows is clear.",
    "That tells is enough.",
    "That offers is rare.",
    "That provides is key.",
    "That includes is good.",
    "That contains is fine.",
    "That remains is true.",
    "That varies is normal.",
    "That covers is broad.",
    "That stands is tall.",
    "That drives is fast.",
    "That eats is hungry.",
    "That drinks is thirsty.",
    "That speaks is loud.",
    "That grows is fast.",
    "That belongs is here.",
    "That leaves is gone.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("mandative subjunctives with a third-person governor stay silent", () => {
  for (const text of [
    "The system requires each user have a password.",
    "The policy requires each employee have a badge.",
    "The report suggests each team have a leader.",
    "The system demands each user have a key.",
    "The contract stipulates each party have a copy.",
    "The guide recommends each writer have a backup.",
    "They require each have a ticket.",
  ]) {
    assert.deepEqual(agreement(text), [], text);
  }
});

test("genuine agreement errors still report the right fix", () => {
  const cases = [
    ["Each have a theory.", "has"],
    ["Everyone have a role.", "has"],
    ["Neither of them have a clue.", "has"],
    ["Each of the students change their mind.", "changes"],
    ["Each student change their mind.", "changes"],
    ["Each of the builds take two minutes.", "takes"],
    ["Each change their mind.", "changes"],
    ["Each change the settings.", "changes"],
    ["Each need a break.", "needs"],
    ["Each use the same password.", "uses"],
    ["Each show their work.", "shows"],
    ["Each take a turn.", "takes"],
    ["Each want a new phone.", "wants"],
    ["Each see the doctor.", "sees"],
    ["Each make a plan.", "makes"],
    ["Each say a word.", "says"],
    ["Each feel the pain.", "feels"],
    ["Each hate the idea.", "hates"],
    ["Each change it.", "changes"],
    ["Either of the options change the result.", "changes"],
    ["Neither of the options change the result.", "changes"],
    ["Either option change the result.", "changes"],
    ["Each option change the result.", "changes"],
    ["The report says each have a theory.", "has"],
    ["The report says each change their mind.", "changes"],
    ["The results is clear.", "are"],
    ["The findings has value.", "have"],
    ["The latest results is useful.", "are"],
    ["The final result are ready.", "is"],
    ["The result show promise.", "shows"],
    ["The results shows steady improvement.", "show"],
  ];
  for (const [text, replacement] of cases) {
    const issues = agreement(text);
    assert.equal(issues.length, 1, text);
    assert.equal(issues[0].replacement, replacement, text);
  }
});
