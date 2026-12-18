import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDocument, analyzeLocally, analyzeLocallyIncremental, detectChangedRange, getWritingStats, mergeWritingIssues, scoreWriting, suggestSpelling } from "../packages/grammar/src/index.ts";

test("local analysis catches typos, punctuation, and repetition", () => {
  const result = analyzeLocally("This is repeatd  wording wording, recieve it!!");
  assert.ok(result.issues.some((issue) => issue.category === "spelling" && issue.replacement === "repeated"));
  assert.ok(result.issues.some((issue) => issue.category === "punctuation"));
  assert.ok(result.issues.some((issue) => issue.category === "repetition"));
});

test("unicode text keeps issue offsets anchored to the original string", () => {
  const text = "✨ Draftwise catches repeatd words.";
  const result = analyzeLocally(text);
  const issue = result.issues.find((item) => item.replacement === "repeated");
  assert.ok(issue);
  assert.equal(text.slice(issue.start, issue.end), issue.original);
});

test("stats include long sentences, filler words, and readable defaults", () => {
  const stats = getWritingStats("This is really a sentence with many words that keeps going so it can exercise the long sentence counter and still end clearly while carrying enough detail for the readability check to notice the length.");
  assert.equal(stats.words > 15, true);
  assert.equal(stats.fillerWords, 1);
  assert.equal(stats.longSentences, 1);
  assert.equal(stats.readingTime, 1);
});

test("overlapping issues are merged without losing the first valid span", () => {
  const first = { id: "one", start: 0, end: 4, original: "word", replacement: "term", category: "word choice", severity: "low", title: "Word choice", explanation: "Use a shorter word.", source: "local" };
  const overlap = { ...first, id: "two", start: 2, end: 7, original: "rd ex", replacement: "", title: "Other" };
  const merged = mergeWritingIssues([first, overlap]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "one");
});

test("local spellchecking ranks arbitrary candidates and respects names, acronyms, contractions, and technical terms", () => {
  const style = { dialect: "en-GB", personalDictionary: ["Draftwise"], names: ["Ariadne"], ignoredWords: [], ignoredRuleIds: [], preferredTerminology: {}, oxfordComma: true, allowContractions: true, passiveVoiceSensitivity: "normal", preferredSentenceLength: "balanced", blockedWords: [] };
  assert.equal(suggestSpelling("receeve", style), "receive");
  const result = analyzeLocally("Ariadne uses TypeScript in a well-known API. Draftwise works; NASA agrees. It can't fail.", style);
  assert.equal(result.issues.some((issue) => issue.ruleId === "spelling-lexicon"), false);
});

test("spelling handles transpositions, omitted letters, inflections, hyphens, possessives, and Unicode", () => {
  assert.equal(suggestSpelling("teh"), "the");
  assert.equal(suggestSpelling("writng"), "writing");
  assert.equal(suggestSpelling("recieve"), "receive");
  assert.equal(suggestSpelling("enviroment"), "environment");
  // Inflected forms of a known typo are typos too: the blind corpus showed
  // "seperated" slipping through while "seperate" was caught.
  assert.equal(suggestSpelling("seperated"), "separated");
  assert.equal(suggestSpelling("seperates"), "separates");
  assert.equal(suggestSpelling("seperating"), "separating");
  assert.equal(analyzeLocally("The traditions separated early.").issues.some((issue) => issue.category === "spelling"), false);
  const result = analyzeLocally("The writer's well-known café has a naïve example.");
  assert.equal(result.issues.some((issue) => issue.category === "spelling"), false);
});

test("spelling never rewrites ordinary words to an edit-distance neighbour", () => {
  // These are real words whose nearest lexicon neighbour is a different word.
  // A compact lexicon must not "correct" them into a suggestion.
  const realWords = [
    "web", "app", "load", "such", "where", "pure", "size", "logic", "string",
    "grown", "stats", "met", "bit", "cut", "hit", "teas", "peace", "witch",
    "breath", "scores", "flow", "settings", "retention", "evaluator", "balancer",
  ];
  for (const word of realWords) {
    assert.equal(suggestSpelling(word), null, `expected no correction for "${word}"`);
  }
});

test("a leading-letter difference is not treated as a typo", () => {
  // Each of these is a real word that is one letter longer than a different real
  // word, so none may be "corrected" by deleting the first letter.
  for (const word of ["terror", "alike", "alive", "mirror", "horror", "narrow", "borrow", "sorrow"]) {
    assert.equal(suggestSpelling(word), null, `expected no correction for "${word}"`);
  }
});

test("a doubled letter and an adjacent transposition are still corrected", () => {
  assert.equal(suggestSpelling("writting"), "writing");   // doubled letter
  assert.equal(suggestSpelling("adddress"), "address");   // doubled letter
  assert.equal(suggestSpelling("writng"), "writing");     // internal omission
  assert.equal(suggestSpelling("helo"), "hello");         // internal omission
  assert.equal(suggestSpelling("taht"), "that");          // transposition
  assert.equal(suggestSpelling("becuase"), "because");    // transposition
});

test("clean technical prose produces no spelling suggestions", () => {
  const prose = "The web app loads the app bundle and sends a request to the server. "
    + "The load balancer routes each request to a healthy instance. "
    + "Retention policy is enforced by the storage team. "
    + "Our stats show that users load pages quickly, and the app size has grown over time. "
    + "The rules are where the value lies. Keep the string small, and keep the pure logic separate.";
  const result = analyzeLocally(prose);
  assert.deepEqual(
    result.issues.filter((issue) => issue.ruleId.startsWith("spelling")).map((issue) => `${issue.original} -> ${issue.replacement}`),
    [],
  );
});

test("derived word families are recognised instead of flagged", () => {
  // -er / -ion / -ment / -ness forms must resolve to a known root rather than to
  // an unrelated neighbour.
  for (const word of ["retention", "evaluator", "balancer", "uncertain", "receiver", "written"]) {
    assert.equal(suggestSpelling(word), null, `expected no correction for "${word}"`);
  }
  // A doubled letter is the one shape that is unambiguous enough to correct
  // without a lexicon entry, so "writting" still resolves to "writing".
  assert.equal(suggestSpelling("writting"), "writing");
});

test("article exceptions and noun agreement cover common high-confidence cases", () => {
  const correct = analyzeLocally("An hour passed. An honest answer helps. An honour matters. A university has a user guide for a European one-time test.");
  assert.equal(correct.issues.some((issue) => issue.ruleId === "grammar-article-agreement"), false);
  const incorrect = analyzeLocally("A hour is useful. An university is useful. The results is clear. The result are clear.");
  assert.equal(incorrect.issues.filter((issue) => issue.ruleId === "grammar-article-agreement").length, 2);
  assert.equal(incorrect.issues.filter((issue) => issue.ruleId === "grammar-subject-verb-agreement").length, 2);
});

test("a pronoun subject after a determiner agrees with itself", () => {
  // "that it is" and "that they are" are correct English: the relative
  // pronoun is its own subject, so there is nothing to disagree with. The
  // blind corpus showed each of these reported as an agreement error.
  for (const text of ["I know that it is true.", "They said that they are ready.", "Boredom has a bad reputation that it does not deserve."]) {
    assert.equal(analyzeLocally(text).issues.some((issue) => issue.ruleId === "grammar-subject-verb-agreement"), false, text);
  }
  // The pronoun-led patterns still own genuine pronoun errors.
  assert.ok(analyzeLocally("She are ready.").issues.some((issue) => issue.ruleId === "grammar-subject-verb-agreement"));
  assert.ok(analyzeLocally("They is ready.").issues.some((issue) => issue.ruleId === "grammar-subject-verb-agreement"));
});

test("lexical verbs agree with a plural subject and stay quiet otherwise", () => {
  const hit = analyzeLocally("The results shows steady improvement.");
  const issue = hit.issues.find((item) => item.ruleId === "grammar-subject-verb-agreement");
  assert.ok(issue);
  assert.equal(issue.replacement, "show");
  // Correct agreement, ambiguous number, and noun-noun compounds stay clean.
  for (const text of ["The results show steady improvement.", "The economics shows growth.", "Our headquarters shows growth.", "The sales calls rang unanswered.", "The data are conclusive.", "The media are reporting it."]) {
    assert.equal(analyzeLocally(text).issues.some((item) => item.ruleId === "grammar-subject-verb-agreement"), false, text);
  }
});

test("confused your and its cover adverbs and determiner stacking", () => {
  for (const [text, ruleId, original] of [
    ["I hope your still able to come.", "grammar-confused-your", "your"],
    ["Its the final step that matters.", "grammar-confused-its", "Its"],
    ["We finished early, as its the last task today.", "grammar-confused-its", "its"],
  ]) {
    const found = analyzeLocally(text).issues.find((item) => item.ruleId === ruleId);
    assert.ok(found, text);
    assert.equal(found.original, original);
  }
  // Intensifiers before a noun are grammatical possessives, not errors.
  assert.equal(analyzeLocally("I like your very own car.").issues.some((item) => item.category === "grammar"), false);
  assert.equal(analyzeLocally("Thank you for your very kind words.").issues.some((item) => item.category === "grammar"), false);
});

test("a reflexive without its antecedent gets the matching personal pronoun", () => {
  // Subject slot takes the subjective form, object slot (after a
  // preposition or transitive verb) the objective form.
  for (const [text, original, replacement] of [
    ["Either myself or my colleague will attend.", "myself", "I"],
    ["Neither himself nor his brother came.", "himself", "he"],
    ["Will either himself or James attend the review?", "himself", "he"],
    ["Myself will review the draft tomorrow.", "Myself", "I"],
    ["Please send the notes to either myself or John.", "myself", "me"],
    ["She invited both myself and John to the launch.", "myself", "me"],
    ["Let either myself or John know your decision.", "myself", "me"],
  ]) {
    const found = analyzeLocally(text).issues.find((item) => item.ruleId === "grammar-reflexive-subject");
    assert.ok(found, text);
    assert.equal(found.original, original);
    assert.equal(found.replacement, replacement);
  }
  // Emphatic reflexives follow their antecedent, and correct pronouns stay clean.
  for (const text of [
    "I myself will review the draft.",
    "The report itself shows the trend.",
    "He fixed it himself yesterday.",
    "She invited both me and John to the launch.",
  ]) {
    assert.equal(analyzeLocally(text).issues.some((item) => item.ruleId === "grammar-reflexive-subject"), false, text);
  }
  // Mid-clause coordination is a known gap, never a false positive.
  assert.equal(analyzeLocally("Myself and John attended the review.").issues.some((item) => item.ruleId === "grammar-reflexive-subject"), false);
});

test("an uncased draft gets no apostrophe suggestions", () => {
  // The draft abandoned apostrophes along with capitals, so suggesting one
  // back is register noise. Letter-level slips are still corrected, and the
  // same words in a cased draft are still flagged.
  const uncased = analyzeLocally("i told priya dont bother coming early as its not ready yet and your still welcome");
  assert.equal(uncased.issues.some((item) => item.ruleId === "spelling-common-typo"), false);
  assert.equal(uncased.issues.some((item) => item.ruleId === "grammar-confused-its"), false);
  assert.equal(uncased.issues.some((item) => item.ruleId === "grammar-confused-your"), false);
  assert.ok(analyzeLocally("i recieved your message and i will definitly have a look tomorrow").issues.some((item) => item.category === "spelling"));
  assert.ok(analyzeLocally("I told them dont bother coming early.").issues.some((item) => item.ruleId === "spelling-common-typo"));
  assert.ok(analyzeLocally("Please come, as its not ready.").issues.some((item) => item.ruleId === "grammar-confused-its"));
});

test("common single-slip typos resolve without fuzzy guessing", () => {
  assert.equal(suggestSpelling("althogh"), "although");
  assert.equal(suggestSpelling("particuliar"), "particular");
  assert.equal(suggestSpelling("definitly"), "definitely");
});

test("British dialect rules distinguish contextual licence, practise, and programme", () => {
  const british = analyzeLocally(
    "The authority will license the company. I practice every day. I need a driving license. The training program helps. The software program runs.",
    { dialect: "en-GB" },
  );
  const dialectIssues = british.issues.filter((issue) => issue.ruleId === "dialect-spelling");
  assert.ok(dialectIssues.some((issue) => issue.original === "practice" && issue.replacement === "practise"));
  assert.ok(dialectIssues.some((issue) => issue.original === "license" && issue.replacement === "licence"));
  assert.ok(dialectIssues.some((issue) => issue.original === "program" && issue.replacement === "programme"));
  assert.equal(dialectIssues.some((issue) => issue.original === "will" || issue.original === "software"), false);
  assert.equal(dialectIssues.filter((issue) => issue.original === "license").length, 1);
  assert.equal(dialectIssues.filter((issue) => issue.original === "program").length, 1);
});

test("metre is suggested only for measurements, never for the device", () => {
  // A numeral or square/cubic before the word removes the device reading, so
  // only then is the British unit spelling earned. Anything else — "a meter",
  // "parking meter" — may be the device, which is "meter" everywhere.
  const measured = analyzeLocally("She ran 5 meters to the line and won the 100 meter dash.", { dialect: "en-GB" });
  const measuredIssues = measured.issues.filter((issue) => issue.ruleId === "dialect-spelling");
  assert.ok(measuredIssues.some((issue) => issue.original === "meters" && issue.replacement === "metres"));
  assert.ok(measuredIssues.some((issue) => issue.original === "meter" && issue.replacement === "metre"));
  for (const text of ["A parking meter took coins.", "The meter in the driveway is broken."]) {
    assert.equal(analyzeLocally(text, { dialect: "en-GB" }).issues.some((issue) => issue.ruleId === "dialect-spelling"), false, text);
  }
  // "metre" is never the device, so US English always rewrites it.
  const us = analyzeLocally("The track is 400 metres long.", { dialect: "en-US" });
  assert.ok(us.issues.some((issue) => issue.ruleId === "dialect-spelling" && issue.original === "metres" && issue.replacement === "meters"));
});

test("dialect rules leave ambiguous contextual forms alone and handle US counterparts", () => {
  const ambiguous = analyzeLocally("They discuss license, practice, and program.", { dialect: "en-GB" });
  assert.equal(ambiguous.issues.some((issue) => issue.ruleId === "dialect-spelling"), false);
  const us = analyzeLocally("I will use a licence. I practise every day. The television programme starts.", { dialect: "en-US" });
  const dialectIssues = us.issues.filter((issue) => issue.ruleId === "dialect-spelling");
  assert.ok(dialectIssues.some((issue) => issue.original === "licence" && issue.replacement === "license"));
  assert.ok(dialectIssues.some((issue) => issue.original === "practise" && issue.replacement === "practice"));
  assert.ok(dialectIssues.some((issue) => issue.original === "programme" && issue.replacement === "program"));
});

test("analyzeDocument shares sentence and paragraph measurements with stats", () => {
  const document = analyzeDocument("A clear sentence. Another useful result.\n\nA final paragraph.");
  const stats = getWritingStats(document.text, document);
  assert.deepEqual(document.sentenceLengths, [3, 3, 3]);
  assert.deepEqual(document.paragraphLengths, [6, 3]);
  assert.deepEqual(stats.sentenceLengths, document.sentenceLengths);
  assert.deepEqual(stats.paragraphLengths, document.paragraphLengths);
});

test("sentence spans never drop words in text between terminators", () => {
  // The terminator pattern only reports runs ending in .!?… . Text in the
  // gap between two such runs used to fall through: "B" below vanished from
  // every sentence span, so sentence-level stats counted 3 of 4 words.
  const text = "A. B\nC. D";
  const document = analyzeDocument(text);
  assert.equal(document.tokens.length, 4);
  const sentenceTokens = document.sentences.flatMap((sentence) => sentence.tokens);
  assert.deepEqual(sentenceTokens.map((token) => token.value), ["A", "B", "C", "D"]);
  assert.equal(document.sentenceLengths.reduce((total, length) => total + length, 0), 4);

  // A well-formed draft is unchanged by the gap handling.
  const clean = analyzeDocument("A clear sentence. Another useful result.\n\nA final paragraph.");
  assert.deepEqual(clean.sentenceLengths, [3, 3, 3]);
});

test("debug analysis diagnostics expose timing without changing normal issue metadata", () => {
  const previous = globalThis.DraftwiseDebug;
  globalThis.DraftwiseDebug = true;
  try {
    const result = analyzeLocally("This is repeatd.");
    assert.equal(result.diagnostics?.engine, "local");
    assert.equal(result.diagnostics?.issueCount, result.issues.length);
    assert.ok((result.diagnostics?.processingMs ?? -1) >= 0);
    assert.equal(result.issues[0]?.source, "local");
    assert.ok(result.issues[0]?.ruleId);
    assert.ok(result.issues[0]?.explanation);
  } finally {
    if (previous === undefined) delete globalThis.DraftwiseDebug;
    else globalThis.DraftwiseDebug = previous;
  }
});

test("readability keeps a legitimate zero score instead of falling back", () => {
  const stats = { words: 10, characters: 40, sentences: 1, paragraphs: 1, readingTime: 1, readability: 0, longSentences: 0, fillerWords: 0, passiveVoice: 0, passiveVoicePercentage: 0, averageSentenceLength: 10, longestSentence: "", sentenceLengths: [10], paragraphLengths: [10], vocabularyDiversity: 0.8, repeatedWords: [], repeatedPhrases: [], fillerWordFrequency: [], commonWords: [] };
  assert.equal(scoreWriting(stats, [], { audience: "general", intent: "inform", tone: "neutral" }, "Short text.").readability, 0);
});


test("issue IDs change when different text produces the same rule at the same span", () => {
  const first = analyzeLocally("repeatd").issues.find((issue) => issue.ruleId === "spelling-common-typo");
  const second = analyzeLocally("recieve").issues.find((issue) => issue.ruleId === "spelling-common-typo");
  const repeated = analyzeLocally("repeatd").issues.find((issue) => issue.ruleId === "spelling-common-typo");
  assert.ok(first);
  assert.ok(second);
  assert.ok(repeated);
  assert.equal(first.start, second.start);
  assert.equal(first.end, second.end);
  assert.notEqual(first.original, second.original);
  assert.notEqual(first.id, second.id);
  assert.equal(first.id, repeated.id);
});

test("passive voice percentage measures affected sentences and never exceeds 100", () => {
  const repeatedPassive = getWritingStats("The draft was written and was edited.");
  assert.equal(repeatedPassive.passiveVoice, 2);
  assert.equal(repeatedPassive.passiveVoicePercentage, 100);

  const mixed = getWritingStats("The draft was written. We review it.");
  assert.equal(mixed.passiveVoice, 1);
  assert.equal(mixed.sentences, 2);
  assert.equal(mixed.passiveVoicePercentage, 50);
});

test("incremental analysis rekeys shifted retained issues to match full analysis", () => {
  const previousText = `${"context ".repeat(120)}repeatd`;
  const previous = analyzeLocally(previousText);
  const nextText = `Intro. ${previousText}`;
  const incremental = analyzeLocallyIncremental(
    previousText,
    nextText,
    previous.issues,
    { start: 0, end: 7, previousEnd: 0 },
  );
  const full = analyzeLocally(nextText);
  const incrementalIssue = incremental.issues.find((issue) => issue.original === "repeatd");
  const fullIssue = full.issues.find((issue) => issue.original === "repeatd");
  assert.ok(incrementalIssue);
  assert.ok(fullIssue);
  assert.equal(incrementalIssue.start, fullIssue.start);
  assert.equal(incrementalIssue.end, fullIssue.end);
  assert.equal(incrementalIssue.id, fullIssue.id);
});

test("incremental analysis never invents a finding inside a word", () => {
  // The re-analysed window used to start at a fixed 320 characters back. When
  // that landed mid-sentence, every `^`-anchored rule fired on the slice
  // boundary: a one-sentence draft produced "n" -> "N" on the "n" inside "and",
  // at an offset that pointed nowhere.
  const previousText = "The committee reviewed " + "the proposal and its findings ".repeat(20) + "and signed it off without comment.";
  const nextText = `${previousText} Now we check this.`;
  const incremental = analyzeLocallyIncremental(
    previousText,
    nextText,
    analyzeLocally(previousText).issues,
    detectChangedRange(previousText, nextText),
  );
  assert.deepEqual(incremental.issues.filter((issue) => issue.ruleId === "capitalization-sentence-start"), []);
  // Every surviving finding must still address the text it claims.
  for (const issue of incremental.issues) {
    assert.equal(nextText.slice(issue.start, issue.end), issue.original, `${issue.ruleId} offset does not match its text`);
  }
});

test("incremental analysis keeps a finding that the re-analysed window cannot see", () => {
  // A long sentence that begins before the window cannot be re-derived from a
  // slice taken inside it, but it used to be dropped on the assumption that it
  // would be.
  const previousText = "The committee reviewed " + "the proposal and its findings ".repeat(20) + "and signed it off without comment.";
  const nextText = `${previousText} Now we check this.`;
  const full = analyzeLocally(nextText).issues.filter((issue) => issue.ruleId === "structure-long-sentence");
  const incremental = analyzeLocallyIncremental(
    previousText,
    nextText,
    analyzeLocally(previousText).issues,
    detectChangedRange(previousText, nextText),
  ).issues.filter((issue) => issue.ruleId === "structure-long-sentence");
  assert.equal(full.length, 1, "the full analysis finds one long sentence");
  assert.equal(incremental.length, 1, "incremental analysis must not lose it");
  assert.equal(incremental[0].start, full[0].start);
  assert.equal(incremental[0].end, full[0].end);
});

test("merging issues tolerates a missing list", () => {
  // Callers merge retained history with recalculated findings, and a document
  // with no previous analysis has none to pass.
  assert.deepEqual(mergeWritingIssues(null), []);
  assert.deepEqual(mergeWritingIssues(undefined), []);
  assert.deepEqual(mergeWritingIssues([]), []);
});
