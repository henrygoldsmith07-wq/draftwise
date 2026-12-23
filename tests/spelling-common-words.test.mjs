import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally, suggestSpelling } from "../packages/grammar/src/index.ts";
import { DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const enGB = { ...DEFAULT_STYLE_PREFERENCES, dialect: "en-GB" };
const enUS = { ...DEFAULT_STYLE_PREFERENCES, dialect: "en-US" };

function spellingIssues(text, style = enGB) {
  return analyzeLocally(text, style).issues.filter((issue) => issue.category === "spelling");
}

test("common words found by the top-20k audit are not rewritten to edit-distance neighbours", () => {
  const words = [
    "selling", "shell", "shells", "spell", "spells", "smell", "smells", "swell", "swells",
    "assets", "pot", "latter", "compliant", "tied", "tie", "ties", "tying",
    "booth", "brook", "acre", "butt", "dad", "sue", "sued", "sues", "suing",
    "tee", "tees", "thee", "opt", "opts", "opted", "opting", "amp", "amps",
    "licensee", "licensees", "fly", "flies", "flying", "flew", "ass", "asses",
    "curse", "curses", "cursed", "cursing", "nay", "lien", "liens", "tow", "tows", "towed", "towing",
    "fat", "fats", "barley", "urn", "urns", "clam", "clams", "coed", "coeds", "pap", "aft",
  ];
  for (const word of words) {
    assert.equal(suggestSpelling(word, enGB), null, `expected no correction for "${word}"`);
    assert.deepEqual(spellingIssues(`The ${word} is here.`), [], `expected no spelling issue for "${word}"`);
  }
});

test("removing an unrelated letter from a doubled-letter word is not treated as a typo", () => {
  for (const word of ["shell", "spell", "smell", "swell", "assets", "brook", "tee", "selling"]) {
    assert.equal(suggestSpelling(word), null, `expected no correction for "${word}"`);
  }
  // The doubled-letter typos the rule exists for are still corrected.
  assert.equal(suggestSpelling("helo"), "hello");
  assert.equal(suggestSpelling("writting"), "writing");
  assert.equal(suggestSpelling("adddress"), "address");
});

test("genuine typos are still corrected after the lexicon additions", () => {
  const cases = [
    ["recieve", "receive"], ["seperate", "separate"], ["teh", "the"], ["taht", "that"],
    ["becuase", "because"], ["alot", "a lot"], ["dont", "don't"], ["cant", "can't"],
    ["definately", "definitely"], ["occured", "occurred"], ["commited", "committed"],
  ];
  for (const [typo, expected] of cases) {
    assert.equal(suggestSpelling(typo), expected, `expected "${typo}" -> "${expected}"`);
  }
});

test("traveler and travelers are dialect notes, not spelling typos", () => {
  const gb = spellingIssues("The traveler and the travelers arrived.", enGB);
  assert.deepEqual(gb.map((issue) => [issue.ruleId, issue.original, issue.replacement]), [
    ["dialect-spelling", "traveler", "traveller"],
    ["dialect-spelling", "travelers", "travellers"],
  ]);
  assert.deepEqual(spellingIssues("The traveler and the travelers arrived.", enUS), []);
});

test("suggestSpelling never returns the word it was given", () => {
  for (const word of ["won", "wins", "winning", "winner", "winners", "settle", "settled", "settles", "settling"]) {
    assert.equal(suggestSpelling(word), null, `expected no self-suggestion for "${word}"`);
  }
});
