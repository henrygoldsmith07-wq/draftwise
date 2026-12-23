import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally, prioritiseSuggestions } from "../packages/grammar/src/index.ts";
import { DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const style = DEFAULT_STYLE_PREFERENCES;
const goals = (audience, intent = "inform", tone = "professional") => ({ audience, intent, tone });

function displayed(text, goalSet) {
  const raw = analyzeLocally(text, style, goalSet);
  const result = prioritiseSuggestions(raw.issues, { goals: goalSet, preferences: style, text });
  return result.displayed;
}

test("passive voice no longer matches non-participles like 'often' and 'even'", () => {
  const text = "The results are often surprising and the effect is even visible in the smaller samples collected during the study.";
  const passive = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
  assert.deepEqual(passive.map((issue) => issue.original), [], "adverbs ending in -en are not participles");
});

test("passive voice does not report stative adjectives ending in -ed", () => {
  // The pattern matched any \p{L}+ed after a form of "be", so ordinary prose
  // like "the walls are red" was reported as a passive construction.
  for (const text of ["The walls are red.", "He was tired.", "The path was narrow.", "They were pleased."]) {
    const passive = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
    assert.deepEqual(passive.map((issue) => issue.original), [], `"${text}" is not passive voice`);
  }
  const real = analyzeLocally("The report was reviewed last week.", style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
  assert.ok(real.length > 0, "a genuine passive construction must still be reported");
});

test("stative adjectives do not inflate the passive percentage or lower clarity", () => {
  // The issue list was fixed, but the percentage that feeds the clarity score
  // tested the raw pattern and still counted "He was tired." as fully passive.
  const clean = analyzeLocally("He was tired.", style);
  assert.equal(clean.stats.passiveVoice, 0);
  assert.equal(clean.stats.passiveVoicePercentage, 0);
  const genuine = analyzeLocally("The report was written.", style);
  assert.ok(genuine.stats.passiveVoicePercentage > 0, "a real passive still counts");
  assert.ok(clean.scores.clarity > genuine.scores.clarity, "clean prose must not be penalised");
});

test("held/kept-constant result states are not reported as passive", () => {
  // "The variables were held constant" is standard scientific register: the
  // focus on the result is deliberate and no actor is missing. But the
  // exemption needs the result adjective right after — "was held by the
  // committee" still hides an actor and must still be reported.
  for (const text of [
    "The authors identify the variables that were held constant.",
    "The samples were kept stable throughout the trial.",
    "Conditions were held steady overnight.",
  ]) {
    const passive = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
    assert.deepEqual(passive.map((issue) => issue.original), [], `"${text}" states a result, not an evasion`);
  }
  const real = analyzeLocally("The decision was held by the committee until spring.", style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
  assert.ok(real.length > 0, "a held-passive with an explicit actor context must still be reported");
});

test("capitalization does not fire after an abbreviation", () => {
  for (const text of ["Mr. smith wrote it.", "Dr. jones will call.", "St. mary parish.", "etc. the rest is fine.", "vs. the other option.", "i.e. this is the plan."]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "capitalization-sentence-start");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" is correct as written`);
  }
  const real = analyzeLocally("He left. then nobody spoke.", style).issues.filter((issue) => issue.ruleId === "capitalization-sentence-start");
  assert.deepEqual(real.map((issue) => issue.original), ["t"], "a real lowercase sentence start must still be reported");
});

test("dotted abbreviations are not lowercase sentence starts", () => {
  for (const text of [
    "The U.S. economy grew last year.",
    "The U.K. government announced a plan.",
    "The meeting is at 9 a.m. tomorrow.",
    "At 5 p.m. we met.",
    "She earned a Ph.D. in physics.",
    "The U.N. report was released.",
    "We visited Washington, D.C. last week.",
    "The E.U. parliament voted.",
    "He works for the B.B.C. in London.",
    "The A.I. model is fast.",
    "The M.Sc. programme starts.",
    "The N.A.S.A. mission launched.",
    "The R.S.V.P. deadline is Friday.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "capitalization-sentence-start");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" has no lowercase sentence start`);
  }
  // Filenames, domains and single-letter sentences are not dotted abbreviations.
  for (const text of ["The file is report.txt. next sentence", "Visit bit.ly. now", "Plan B. next step"]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "capitalization-sentence-start");
    assert.equal(found.length, 1, `"${text}" still has a real lowercase sentence start`);
  }
});

test("dotted abbreviations do not become sentence fragments", () => {
  for (const text of [
    "The U.S. economy grew last year.",
    "The meeting is at 9 a.m. tomorrow.",
    "We visited Washington, D.C. last week.",
    "He works for the B.B.C. in London.",
    "At 5 p.m. we met.",
    "She earned a Ph.D. in physics.",
    "The U.S.A. team won.",
    "etc. The rest is fine.",
    "approx. Five people came.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "structure-fragment");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" is a complete sentence`);
  }
  const fragment = analyzeLocally("A quiet room.", style).issues.filter((issue) => issue.ruleId === "structure-fragment");
  assert.equal(fragment.length, 1, "a genuine verbless fragment is still reported");
});

test("i.e. is not the first-person pronoun", () => {
  for (const text of ["Use the first option, i.e. this one.", "i.e. This is the plan."]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "capitalization-pronoun-i");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" does not contain the pronoun I`);
  }
  const real = analyzeLocally("It was i.", style).issues.filter((issue) => issue.ruleId === "capitalization-pronoun-i");
  assert.deepEqual(real.map((issue) => issue.original), ["i"], "the pronoun i is still capitalised");
});

test("short sentences with irregular or uninflected verbs are not fragments", () => {
  for (const text of [
    "She found it.", "He told me.", "She understood.", "She wrote back.",
    "The economy grew.", "He lay down.", "It bit me.", "They hung it.",
    "She put it.", "He cut it.", "They set it.", "She let it.", "He hit it.",
    "She shut it.", "He hurt it.", "She read it.", "He spread it.", "She split it.",
    "It burst.", "She cast it.", "He thrust it.", "He bet it.", "She quit.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "structure-fragment");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" is a complete sentence`);
  }
});

test("noun-noun compounds and object phrases are not subject-verb agreement errors", () => {
  for (const text of [
    "The product keeps the important work close at hand.",
    "The building work continues.",
    "The important work continues.",
    "The new show opens tonight.",
    "The public work continues.",
    "The real work begins now.",
    "The hard work pays off.",
    "The good work continues.",
    "The pay offer came yesterday.",
    "The job offer came yesterday.",
    "The work offer came yesterday.",
    "The book cover looks good.",
    "The report cover looks good.",
    "The road show came to town.",
    "The trade show opens tomorrow.",
    "The air show opens tomorrow.",
    "The climate change report is out.",
    "The rule change came into force.",
    "The policy change came into force.",
    "The price change came into force.",
    "The trial run went well.",
    "The test run went well.",
    "The school play went well.",
    "The night stand broke.",
    "The sick leave policy changed.",
    "The annual leave policy changed.",
    "The show start time changed.",
    "The work start date changed.",
    "The project start date changed.",
    "The work change request was approved.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" is correct as written`);
  }
  for (const [text, original, replacement] of [
    ["The result show promise.", "show", "shows"],
    ["The report cover the topic.", "cover", "covers"],
    ["The report cover many topics.", "cover", "covers"],
    ["The report cover all the details.", "cover", "covers"],
    ["The report cover the existing work.", "cover", "covers"],
    ["The report cover current work.", "cover", "covers"],
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
    assert.deepEqual(found.map((issue) => [issue.original, issue.replacement]), [[original, replacement]], `"${text}" still reports the agreement error`);
  }
});

test("filed is a known word, not a misspelling of field", () => {
  for (const text of ["She filed the report.", "He filed taxes.", "The company filed its accounts."]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "spelling-lexicon" || issue.ruleId === "spelling-common-typo");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" has no spelling mistake`);
  }
});

test("indented markdown lines are not reported as extra spaces", () => {
  const list = analyzeLocally("Intro line here.\n\n  - first item\n  - second item", style).issues.filter((issue) => issue.ruleId === "punctuation-extra-space");
  assert.deepEqual(list, [], "list indentation is written that way on purpose");
  const nested = analyzeLocally("Intro line here.\n\n- outer\n    - inner", style).issues.filter((issue) => issue.ruleId === "punctuation-extra-space");
  assert.deepEqual(nested, [], "nested list indentation is not a stray double space");
  const real = analyzeLocally("The start of a sentence here.  The rest follows.", style).issues.filter((issue) => issue.ruleId === "punctuation-extra-space");
  assert.equal(real.length, 1, "a genuine double space mid-line must still be reported");
});

test("article agreement does not shout the replacement", () => {
  // preserveCase treated a single capital letter as all-caps, so "A hour"
  // became "AN hour".
  const found = analyzeLocally("A hour of work with the team.", style).issues.filter((issue) => issue.ruleId === "grammar-article-agreement");
  assert.deepEqual(found.map((issue) => issue.replacement), ["An"]);
  const shouty = analyzeLocally("we plan an hour of work.", style).issues.filter((issue) => issue.ruleId === "grammar-article-agreement");
  assert.deepEqual(shouty.map((issue) => issue.replacement), [], "a correct article is not reported");
});

test("repetition does not report correct English", () => {
  const repeated = (text) => analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "repetition-adjacent-word").map((issue) => issue.original);
  assert.deepEqual(repeated("She had had enough coffee."), [], "had had is the perfect construction");
  assert.deepEqual(repeated("It is very very cold outside."), [], "a doubled intensifier is deliberate");
  assert.deepEqual(repeated("No no, that is wrong."), [], "reduplicatives are ordinary English");
  assert.deepEqual(repeated("He works for the B.B.C. in London."), [], "a dotted initialism is not a doubled word");
  assert.deepEqual(repeated("A.A. Milne wrote the books."), [], "a dotted initialism is not a doubled word");
  // "The the" is caught by the more specific duplicate-determiner rule, which
  // claims the range first. It flags the second determiner for deletion.
  const doubled = analyzeLocally("The the report arrived.", style).issues.filter((issue) => issue.ruleId === "grammar-duplicate-determiner");
  assert.equal(doubled.length, 1, "a genuine doubled word is still reported");
  assert.equal(doubled[0].original, "The");
  assert.equal(doubled[0].replacement, "", "the repeated determiner is the one to delete");
});

test("metre/meter is left alone because the homograph cannot be resolved", () => {
  // "A parking meter" is "meter" in British English too. Rewriting it to
  // "metre" is not a dialect preference, it is wrong.
  for (const dialect of ["en-GB", "en-US"]) {
    const found = analyzeLocally("The meter in the driveway shows 45000 kWh. A parking meter took coins.", { ...style, dialect }).issues
      .filter((issue) => issue.ruleId === "dialect-spelling" && issue.original.toLowerCase() === "meter");
    assert.deepEqual(found, [], `"meter" must not be rewritten under ${dialect}`);
  }
});

test("idiomatic reporting passives in reports are not nagged", () => {
  const text = "Q3 revenue grew 12%. The support backlog was cleared by the end of September and the follow-up items are assigned to owners.";
  const goalSet = goals("professional", "inform", "professional");
  const passive = displayed(text, goalSet).filter((issue) => issue.ruleId === "style-passive-voice");
  assert.deepEqual(passive.map((issue) => issue.original), [], "deliberate reporting voice is correct prose");
});

test("a passive where the actor matters still gets a note", () => {
  const text = "The decision was made without consulting the regional teams that depend on the outcome.";
  const passive = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "style-passive-voice");
  assert.equal(passive.length >= 1, true, "a hidden actor is exactly where the passive costs the reader");
});

test("filler words are not flagged in casual voice", () => {
  const text = "ok so basically i just think we should maybe try the other route first";
  const casual = displayed(text, goals("casual", "describe", "casual")).filter((issue) => issue.ruleId === "conciseness-filler" || issue.ruleId === "style-intensifier");
  assert.deepEqual(casual.map((issue) => issue.original), [], "casual voice carries tone in these words");
});

test("hedging intensifiers read as filler in formal prose", () => {
  for (const word of ["somewhat", "obviously"]) {
    const found = analyzeLocally(`The result is ${word} unclear.`, style).issues.filter((issue) => issue.ruleId === "conciseness-filler");
    assert.equal(found.length, 1, `${word} should read as filler`);
  }
});

test("filler words are still flagged in formal prose", () => {
  const text = "The committee basically decided that the proposal would just require further review before any final decision could be made.";
  const formal = displayed(text, goals("professional", "inform", "formal")).filter((issue) => issue.ruleId === "conciseness-filler");
  assert.ok(formal.length >= 1, "padding words in formal prose are worth removing");
});

test("'very' is not double-reported as both filler and intensifier", () => {
  const text = "The study was very thorough and the results were very clear to everyone involved.";
  const all = analyzeLocally(text, style).issues.filter((issue) => issue.original.toLowerCase() === "very");
  const kinds = new Set(all.map((issue) => issue.ruleId));
  assert.ok(kinds.size <= 1, `expected one rule family for 'very', got ${[...kinds].join(", ")}`);
});

test("hedging words are only a problem when stacked in formal registers", () => {
  const single = "The result is perhaps the clearest evidence presented so far in this report.";
  assert.deepEqual(analyzeLocally(single, style).issues.filter((issue) => issue.ruleId === "structure-note-hedging"), []);
  const stacked = "This might perhaps possibly deliver results and could seemingly help the region over the coming decade according to projections presented here.";
  assert.ok(analyzeLocally(stacked, style, goals("academic", "persuade", "formal")).issues.some((issue) => issue.ruleId === "structure-note-hedging"));
});

// A message typed entirely in lower case is a register, not a run of errors.
// Every sentence of one is a false positive under the letter-case rules, which
// made a single chat-sized note the noisiest draft the checker could see — and
// the extension exists to check exactly those notes in web forms.
const CHAT = "sounds good to me, ill grab some stuff on the way. do we need anything else for the evening? i can pop out at lunch if it helps";

const caseRules = (text) => analyzeLocally(text, style).issues
  .filter((issue) => issue.ruleId === "capitalization-sentence-start"
    || issue.ruleId === "capitalization-pronoun-i"
    || issue.ruleId === "punctuation-missing-terminal")
  .map((issue) => `${issue.ruleId}:${issue.original}`);

test("an uncased message is not a list of capitalisation errors", () => {
  assert.deepEqual(caseRules(CHAT), [], "a deliberately lower-case message gets no case advice");
});

test("one capital letter anywhere puts casing back in play", () => {
  // The exemption is about consistency, not about being unnoticed. As soon as
  // the writer capitalises something, a lower-case sentence opening becomes a
  // genuine inconsistency and the rules must report it again.
  const mixed = CHAT.replace("the evening", "the Evening");
  assert.ok(caseRules(mixed).length > 0, "mixed casing is the error the rules exist to catch");
  const named = CHAT.replace("lunch", "Friday lunch");
  assert.ok(caseRules(named).length > 0, "a capitalised name proves casing is in play");
});

test("a caseless fragment still gets its capital reported", () => {
  // Below the register threshold there is no body of text to establish a voice,
  // so a missing capital is a slip. evaluation/corpus.json pins this case.
  assert.deepEqual(caseRules("this draft is ready."), ["capitalization-sentence-start:t"]);
  assert.deepEqual(caseRules("i review the draft."), ["capitalization-pronoun-i:i"]);
});

test("agreement is not judged from a noun a preposition governs", () => {
  // "the restructuring were met" is not an agreement error: the subject is
  // "Costs", and "the restructuring" is what the costs are attributable to.
  for (const text of [
    "Costs attributable to the restructuring were met from the existing contingency.",
    "Requests beyond the cap are queued in order, and each is retried.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" has a different subject`);
  }
  const real = analyzeLocally("The result were clear.", style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
  assert.deepEqual(real.map((issue) => issue.original), ["were"], "a determiner-led subject at clause start is still checked");
  // "As" and "since" can open a clause, so the phrase after them is a subject,
  // not a prepositional object. The guard must not swallow these.
  for (const text of ["As the results is clear, we should publish.", "Since the findings is clear, we can proceed."]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
    assert.deepEqual(found.map((issue) => issue.original), ["is"], `"${text}" still has a real agreement error`);
  }
});

test("the subjunctive after 'if' is not a plural-verb error", () => {
  // "If the aggregate were published" is correct: after "if", "were" applies to
  // every person. Reporting it as disagreement flagged correct writing.
  for (const text of [
    "If the aggregate were published, the comparison would still hold.",
    "I wish the plan were simpler for everyone involved.",
  ]) {
    const found = analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
    assert.deepEqual(found.map((issue) => issue.original), [], `"${text}" is correct English`);
  }
  const real = analyzeLocally("The plan were clear to everyone in the room.", style).issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement");
  assert.deepEqual(real.map((issue) => issue.original), ["were"], "a genuine disagreement without 'if' is still reported");
});
