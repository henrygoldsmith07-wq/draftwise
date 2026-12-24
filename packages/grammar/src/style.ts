import type {
  StylePreferences,
  WritingGoals,
  WritingIssue,
} from "../../types/src/index.js";
import {
  CLICHES,
  FILLER_WORDS,
  INTENSIFIERS,
  VAGUE_WORDS,
  VERB_HINTS,
  WORDINESS,
} from "./lexicon.ts";
import {
  makeIssue,
  pushIssue,
} from "./issues.ts";
import { IRREGULAR_PAST_VERBS } from "./grammar.ts";
import { expandContraction } from "./contractions.ts";
import {
  type SentenceSpan,
  type Token,
  isAbbreviationWord,
  parseDocument,
} from "./parser.ts";
import {
  preserveCase,
} from "./util.ts";

/**
 * Words whose immediate repetition is correct English.
 *
 * - "had" forms the perfect construction: she *had had* enough.
 * - Intensifiers are routinely doubled for emphasis.
 * - Reduplicatives are ordinary spoken English.
 */
const IDIOMATIC_DOUBLED_WORDS = new Set([
  "had", "very", "really", "quite", "just", "so", "much", "such", "well",
  "far", "long", "many", "no", "yes", "bye", "boo", "hush", "tut", "hullo",
  "goody", "night", "gee", "ahem",
]);

/**
 * A pair of single letters joined by a full stop inside a dotted initialism
 * ("B.B.C.", "A.A."). The tokenizer splits on full stops, so the two Bs in
 * "B.B.C." look like an adjacent repeated word; the dot between them marks
 * the pair as part of the initialism rather than a doubled word.
 */
function isDottedInitialismPair(text: string, previous: Token, current: Token) {
  return previous.value.length === 1
    && current.value.length === 1
    && text.slice(previous.end, current.start) === ".";
}

export function findRepeatedWordsAndPhrases(text: string, preferences: StylePreferences, document = parseDocument(text)) {
  const issues: WritingIssue[] = [];
  const tokens = document.tokens;
  for (let index = 1; index < tokens.length; index += 1) {
    const previous = tokens[index - 1];
    const current = tokens[index];
    if (previous.lower !== current.lower) continue;
    // Only a word doubled inside the same sentence is a slip. A word that ends
    // one sentence and opens the next ("protects its brand. Brand loyalty")
    // or sits across a line break is ordinary prose, not a repeated word.
    if (!/^[^\S\r\n]+$/u.test(text.slice(previous.end, current.start))) continue;
    if (isDottedInitialismPair(text, previous, current)) continue;
    // Some doubled words are correct English. "She had had enough" is the
    // perfect construction, "very very cold" is deliberate emphasis, and "bye
    // bye" is a reduplicative. Reporting them costs the writer's trust in the
    // rule that catches a genuine "the the".
    if (IDIOMATIC_DOUBLED_WORDS.has(previous.lower)) continue;
    pushIssue(issues, makeIssue("repetition-adjacent-word", previous.start, current.end, text.slice(previous.start, current.end), previous.value, "repetition", "medium", "Repeated word", "This word appears twice in a row. Removing the repeat keeps the sentence moving.", 0.99, preferences));
  }
  for (let index = 0; index + 3 < tokens.length; index += 1) {
    // Compare the two bigrams by their tokens directly. Slicing four tokens
    // per position allocated two short arrays for every word in the draft —
    // on a long document that is hundreds of thousands of throwaway arrays
    // before a single finding is reported.
    const first = tokens[index];
    const second = tokens[index + 1];
    const third = tokens[index + 2];
    const fourth = tokens[index + 3];
    if (first.lower !== third.lower || second.lower !== fourth.lower) continue;
    // A bigram repeated across a sentence boundary or punctuation is not a
    // back-to-back repeated phrase ("the report. The report was long").
    if (!/^[^\S\r\n]+$/u.test(text.slice(second.end, third.start))) continue;
    pushIssue(issues, makeIssue("repetition-repeated-phrase", first.start, fourth.end, text.slice(first.start, fourth.end), text.slice(first.start, second.end), "repetition", "medium", "Repeated phrase", "This short phrase is repeated back-to-back. Keep it once unless the repetition is deliberate.", 0.98, preferences));
  }
  const openings = new Map<string, SentenceSpan>();
  for (const sentence of document.sentences) {
    const opening = sentence.tokens.slice(0, 2).map((token) => token.lower).join(" ");
    if (!opening || opening.length < 4) continue;
    const existing = openings.get(opening);
    if (existing && sentence.start - existing.end < 600) {
      const end = Math.min(sentence.end, sentence.start + sentence.tokens.slice(0, 2).reduce((total, token) => total + token.value.length, 0) + 1);
      pushIssue(issues, makeIssue("repetition-sentence-opening", sentence.start, end, text.slice(sentence.start, end), "", "repetition", "low", "Vary the sentence opening", "Several nearby sentences start the same way. Varying the openings can improve rhythm.", 0.76, preferences));
    } else {
      openings.set(opening, sentence);
    }
  }
  return issues;
}


export function findStyleIssues(text: string, preferences: StylePreferences, document = parseDocument(text), goals?: WritingGoals) {
  const issues: WritingIssue[] = [];
  for (const [phrase, replacement] of WORDINESS) {
    const pattern = new RegExp(`\\b${phrase.replace(/ /g, "\\s+")}\\b`, "gi");
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      pushIssue(issues, makeIssue(`wordiness-${phrase.replace(/ /g, "-")}`, start, start + match[0].length, match[0], preserveCase(match[0], replacement), "conciseness", "low", "Tighten this phrase", `“${phrase}” can usually be expressed more directly as “${replacement}”.`, 0.9, preferences));
    }
  }
  for (const [phrase, replacement] of CLICHES) {
    const pattern = new RegExp(`\\b${phrase.replace(/ /g, "\\s+")}\\b`, "gi");
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      pushIssue(issues, makeIssue(`style-cliche-${phrase.replace(/ /g, "-")}`, start, start + match[0].length, match[0], replacement, "word choice", "low", "Possible cliché", "This familiar phrase may be less precise than a concrete alternative.", 0.72, preferences));
    }
  }
  for (const token of document.tokens) {
    if (FILLER_WORDS.has(token.lower)) pushIssue(issues, makeIssue("conciseness-filler", token.start, token.end, token.value, "", "conciseness", "low", "Possible filler word", "Remove it if the sentence keeps its meaning without it.", 0.8, preferences));
    if (VAGUE_WORDS.has(token.lower)) pushIssue(issues, makeIssue("clarity-vague-word", token.start, token.end, token.value, "", "clarity", "low", "Vague wording", "A more specific noun may help the reader understand exactly what you mean.", 0.68, preferences));
    if (INTENSIFIERS.has(token.lower)) pushIssue(issues, makeIssue("style-intensifier", token.start, token.end, token.value, "", "tone", "low", "Check the intensifier", "This intensifier may add emphasis without adding much meaning.", 0.72, preferences));
  }
  // Per-document swaps win over the global style guide: a "login" entry in
  // the document's own map replaces the global one instead of firing
  // alongside it, so one word never produces two competing suggestions.
  // Matching stays case-insensitive, mirroring the regex below.
  const documentSwaps = goals?.preferredReplacements ?? {};
  const documentFroms = new Set(
    Object.keys(documentSwaps).map((from) => from.toLocaleLowerCase()),
  );
  const entries: Array<{ blocked: string; preferred: string; documentScoped: boolean }> = [];
  for (const [blocked, preferred] of Object.entries(documentSwaps)) {
    if (!blocked || !preferred) continue;
    entries.push({ blocked, preferred, documentScoped: true });
  }
  for (const [blocked, preferred] of Object.entries(preferences.preferredTerminology)) {
    if (!blocked || !preferred) continue;
    if (documentFroms.has(blocked.toLocaleLowerCase())) continue;
    entries.push({ blocked, preferred, documentScoped: false });
  }
  for (const { blocked, preferred, documentScoped } of entries) {
    const pattern = new RegExp(`\\b${blocked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      pushIssue(issues, makeIssue("consistency-preferred-term", start, start + match[0].length, match[0], preserveCase(match[0], preferred), "consistency", "medium", "Use your preferred term", documentScoped
        ? `This document prefers “${preferred}” — its own wording overrules the global style guide.`
        : `Your style guide prefers “${preferred}” for consistent terminology.`, 0.95, preferences));
    }
  }
  if (!preferences.allowContractions) {
    for (const token of document.tokens) {
      const replacement = expandContraction(token.value, text.slice(token.end, token.end + 80));
      if (replacement) pushIssue(issues, makeIssue("style-contractions", token.start, token.end, token.value, replacement, "formality", "low", "Avoid contractions", "Your style profile prefers a more formal register.", 0.9, preferences));
    }
  }
  return issues;
}

/**
 * Glue words: the words that hold a sentence together but carry almost none of
 * its meaning. Articles, prepositions, conjunctions, pronouns and copulas.
 *
 * ProWritingAid calls a sentence made mostly of these a "sticky sentence". The
 * concept is worth having here because it catches a failure the other rules
 * miss: a sentence can be grammatically correct, within the length limit, and
 * still be hard to read because it is mostly connective tissue. Neither
 * structure-long-sentence nor wordiness fires on
 *   "The fact of the matter is that the implementation of the system in the
 *    context of the organisation will be the subject of a review by the
 *    committee."
 * — every word in it is doing a grammatical job and none of them is a filler
 * word. The reader still cannot tell what happened.
 *
 * Matched on lowercased tokens, so a capitalised pronoun ("They agreed") and a
 * sentence-initial "The" count the same way.
 */
const GLUE_WORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "with", "from", "as", "into", "onto", "over", "under",
  "about", "between", "through", "during", "before", "after", "above", "below", "up", "down", "out", "off", "than",
  "and", "or", "but", "nor", "so", "yet", "if", "then", "because", "although", "though", "while", "whereas", "unless",
  "that", "this", "these", "those", "which", "who", "whom", "whose", "what", "when", "where", "whether",
  "it", "its", "itself", "there", "here", "he", "she", "they", "we", "you", "i",
  "his", "her", "their", "our", "your", "my", "him", "them", "us", "me",
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "have", "has", "had", "will", "would", "can", "could", "shall", "should", "may", "might", "must",
]);

/**
 * Share of glue words above which a sentence is reported.
 *
 * Calibrated against this repository's corpora rather than copied. Measured on
 * the 82 sentences of 12+ words in evaluation/clean-prose.json: the median sits
 * at 42% glue words, the 90th percentile at 50%, and the maximum anywhere in the
 * clean set is 53%. Genuinely dense prose (the example in the doc comment above)
 * measures 68%. A 55% threshold therefore separates the two with no clean-prose
 * false positives while still catching the real thing.
 *
 * ProWritingAid uses 40% for the same concept, which on this corpus would flag
 * 52 correct sentences out of 170 — including "The paper explains the method,
 * the evidence, and the reason for each choice." Ordinary English is more
 * glue-heavy than 40% suggests, so that number does not transfer.
 *
 * ProWritingAid uses 40% for the same concept, which on this corpus would flag
 * 52 correct sentences out of 170 — including "The paper explains the method,
 * the evidence, and the reason for each choice." Ordinary English is more
 * glue-heavy than 40% suggests, so that number does not transfer.
 *
 * The ratio alone cannot separate clear from dense: evaluation/corpus.json
 * holds two correct 15-word sentences at 67% glue ("We can send the draft
 * when you are ready, and we can review it together" in general and casual
 * voice) while the motivating dense example measures 68% — no threshold
 * fits between them without knife-edge overfitting. What separates them is
 * length: connective tissue the reader must hold across 30 words is a
 * burden; the same share across 15 words parses fine. So the ratio test
 * applies from 20 words up (the FPs sit at 15, the dense example at 30),
 * and shorter sentences are exempt entirely — at that length the ratio is
 * noise, because "It was good" is 50% glue and perfectly clear.
 */
const STICKY_SENTENCE_RATIO = 0.55;
const STICKY_SENTENCE_MIN_WORDS = 20;

/**
 * Sentences made mostly of connecting words.
 *
 * This is the one detection in the engine that measures composition rather than
 * any single fault, which is why it is kept deterministic and threshold-based:
 * the same sentence always produces the same finding, and the writer can see
 * exactly what percentage triggered it.
 */
export function findStickySentences(document: ReturnType<typeof parseDocument>, preferences: StylePreferences) {
  const issues: WritingIssue[] = [];
  for (const sentence of document.sentences) {
    if (sentence.tokens.length < STICKY_SENTENCE_MIN_WORDS) continue;
    const glue = sentence.tokens.filter((token) => GLUE_WORDS.has(token.lower)).length;
    const ratio = glue / sentence.tokens.length;
    if (ratio <= STICKY_SENTENCE_RATIO) continue;
    // Severity rises with the ratio so a 70%-glue sentence outranks one at 42%,
    // and only the striking instances are worth interrupting the writer for.
    const severe = ratio >= 0.6;
    const percent = Math.round(ratio * 100);
    pushIssue(issues, makeIssue(
      "structure-sticky-sentence",
      sentence.start,
      sentence.end,
      sentence.text,
      "",
      "readability",
      severe ? "medium" : "low",
      "Dense with connecting words",
      `${percent}% of this sentence's ${sentence.tokens.length} words are connecting words (of, the, that, is…), which leaves little room for the actual content. Look for a noun you could name directly — "the implementation of the system" is usually just "the system". Keep it if the wording is doing deliberate work.`,
      severe ? 0.72 : 0.62,
      preferences,
    ));
  }
  return issues;
}

export function findStructureIssues(text: string, preferences: StylePreferences, document = parseDocument(text)) {
  // Stative adjectives that end in -ed.
  //
  // The `-ed` alternative in the passive pattern below matched "are red",
  // "was tired", "naked", "sacred", "beloved" and "wicked" — ordinary prose,
  // reported as passive constructions. The pattern's -en guard covers "are
  // often"; this covers the same mistake in its -ed form.
  const staticEdAdjectives = " red tired naked sacred beloved aged wicked learned crooked jagged ragged blessed cursed diseased supposed used pleased prepared concerned involved married unmarried talented gifted limited unlimited reserved content confident silent violent ";
  const issues: WritingIssue[] = [];
  const sentences = document.sentences;
  const sentenceLimit = preferences.preferredSentenceLength === "short" ? 22 : preferences.preferredSentenceLength === "long" ? 45 : 32;
  for (const sentence of sentences) {
    if (sentence.tokens.length > sentenceLimit) {
      pushIssue(issues, makeIssue("structure-long-sentence", sentence.start, sentence.end, sentence.text, "", "sentence structure", "low", "Long sentence", `This sentence has ${sentence.tokens.length} words. Consider splitting it if the ideas compete for attention.`, 0.84, preferences));
    }
    const hasVerb = sentence.tokens.some((token) => {
      const base = token.lower.split(/[’']/u)[0];
      return VERB_HINTS.has(token.lower) || VERB_HINTS.has(base)
        || IRREGULAR_PAST_VERBS.has(token.lower)
        || /(?:ed|ing|s)$/u.test(token.lower);
    });
    // Every token capitalised or numeric is a name, label or heading ("Daniel",
    // "Roughly 1."), not a missing-verb fragment.
    const labelLike = sentence.tokens.length > 0 && sentence.tokens.every((token) => token.value[0] !== token.value[0].toLocaleLowerCase());
    // A dotted abbreviation split by the sentence parser ("e.g." -> "g.")
    // leaves a one-token span that is not a prose fragment at all, and a
    // single-word abbreviation before a new sentence ("etc. The rest…") is
    // not a missing-verb sentence either.
    const abbrevSpan = sentence.text.trim();
    const abbreviationRemnant = sentence.tokens.length === 1
      && /^[\p{L}.]+\.$/u.test(abbrevSpan)
      && (isAbbreviationWord(abbrevSpan) || abbrevSpan.length <= 2 || abbrevSpan.replace(/\.$/u, "").includes("."));
    if (sentence.tokens.length >= 1 && sentence.tokens.length <= 3 && !hasVerb && !labelLike && !abbreviationRemnant && !/[!?]$/u.test(sentence.text)) {
      pushIssue(issues, makeIssue("structure-fragment", sentence.start, sentence.end, sentence.text, "", "sentence structure", "low", "Possible sentence fragment", "This short sentence may be missing a verb. Keep it if the fragment is intentional.", 0.65, preferences));
    }
  }
  for (const paragraph of document.paragraphs) {
    const count = paragraph.tokens.length;
    if (count > 150) pushIssue(issues, makeIssue("structure-long-paragraph", paragraph.start, paragraph.end, paragraph.text, "", "readability", "low", "Long paragraph", "A shorter paragraph can give the reader a useful pause.", 0.78, preferences));
  }
  const passiveSensitivity = preferences.passiveVoiceSensitivity;
  if (passiveSensitivity !== "off") {
    // Past participles only. A bare -en suffix is not evidence: "are often",
    // "is even" and "are open" are ordinary prose, and each one that fires
    // costs the writer's trust in every real passive that follows.
    const pattern = /\b(?:was|were|is|are|be|been|being)\s+(?:being\s+)?(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))\b/giu;
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      // "The walls are red" and "He was tired" are not passive constructions.
      const participle = /(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))/iu.exec(match[0].replace(/^\S+\s+/u, ""));
      if (participle && staticEdAdjectives.includes(` ${participle[0].toLowerCase()} `)) continue;
      // "The variables were held constant" is standard scientific register,
      // not an evasive passive: held/kept plus a result adjective (constant,
      // stable, steady, unchanged) states a result the writer owns, and no
      // actor is missing — rewriting it as "we held the variables constant"
      // changes the emphasis for no reader benefit. "Was held by" still
      // fires: the exemption needs the result adjective right after.
      if (participle && /^(?:held|kept)$/iu.test(participle[0])) {
        // Horizontal whitespace only: the adjective must be in the same
        // clause, not the start of the next paragraph.
        const after = text.slice(start + match[0].length);
        if (/^[ \t]+(?:constant|constantly|stable|steady|unchanged)\b/iu.test(after)) continue;
      }
      // Only offer the change where an actor is plausibly missing. Reporting
      // what happened ("the backlog was cleared") is correct, deliberate prose.
      const sentence = document.sentences.find((span) => start >= span.start && start < span.end);
      const textBefore = sentence ? sentence.text.slice(0, Math.max(0, start - sentence.start)) : text.slice(Math.max(0, start - 80), start);
      const hasExplicitActor = /\b(?:by\s+\p{L}+|(?:we|they|he|she|it|someone|the)\s+\w+\s+(?:made|built|created|fixed|found|wrote|sent))\s*$/iu.test(textBefore.trim());
      if (hasExplicitActor) continue;
      pushIssue(issues, makeIssue("style-passive-voice", start, start + match[0].length, match[0], "", "passive voice", passiveSensitivity === "strict" ? "medium" : "low", "Consider naming who acts", "This is a passive construction, so the reader cannot tell who is acting. If the actor matters, name them; if the focus on the result is deliberate, keep it.", passiveSensitivity === "strict" ? 0.8 : 0.62, preferences));
    }
  }
  return issues;
}
