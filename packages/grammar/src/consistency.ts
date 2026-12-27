import type { StylePreferences, WritingIssue } from "../../types/src/index.js";
import { makeIssue, pushIssue } from "./issues.ts";
import { type ParsedDocument, parseDocument } from "./parser.ts";
import { preserveCase } from "./util.ts";

/**
 * Document-wide consistency.
 *
 * Nothing here asks "which of these is right?". A document that says "colour"
 * throughout is not inconsistent, and neither is one that says "color"
 * throughout. Inconsistency is only visible across the whole draft: the writer
 * used one form to open and a different form later, usually because a section
 * was written days apart or pasted from elsewhere.
 *
 * That is why this is a separate pass. Every rule below must see both variants
 * before it is willing to say anything, and it only ever flags the minority
 * form, pointing at the majority as the one to keep. All of it runs locally and
 * deterministically, so a long draft gets this reasoning with no AI at all.
 */

/**
 * Variant families. Each entry lists spellings of the same word; only families
 * the draft has actually mixed produce a finding.
 */
const SPELLING_VARIANTS: string[][] = [
  ["colour", "color"], ["colours", "colors"], ["favour", "favor"], ["favours", "favors"],
  ["behaviour", "behavior"], ["behaviours", "behaviors"], ["honour", "honor"], ["labour", "labor"],
  ["neighbour", "neighbor"], ["neighbours", "neighbors"], ["centre", "center"], ["centres", "centers"],
  ["theatre", "theater"], ["metre", "meter"], ["metres", "meters"], ["litre", "liter"], ["litres", "liters"],
  ["defence", "defense"], ["offence", "offense"], ["licence", "license"], ["practise", "practice"],
  ["organisation", "organization"], ["organisations", "organizations"], ["organise", "organize"],
  ["recognise", "recognize"], ["realise", "realize"], ["analyse", "analyze"], ["summarise", "summarize"],
  ["apologise", "apologize"],
  ["travelling", "traveling"], ["cancelled", "canceled"], ["labelled", "labeled"], ["fuelled", "fueled"],
  ["modelled", "modeled"], ["signalled", "signaled"], ["catalogue", "catalog"], ["dialogue", "dialog"],
];

/**
 * Words that mean the same thing. Mixing two of these is a genuine house-style
 * drift even when both are perfectly good English, and the reader notices the
 * seam between sections even if they cannot name it.
 *
 * Every family stays within one part of speech. A family that mixed "use" with
 * "utilisation" would suggest replacing a verb with a noun at every occurrence,
 * which is how a consistency rule starts producing ungrammatical text.
 */
const SYNONYM_FAMILIES: string[][] = [
  ["utilise", "utilize"], ["utilisation", "utilization"], ["utilises", "utilizes"],
  ["whilst", "while"], ["purchase", "buy"], ["purchase", "procure"], ["assist", "help"], ["attempt", "try"],
  ["acknowledgement", "acknowledgment"], ["judgement", "judgment"], ["enrolment", "enrollment"],
  ["fulfilment", "fulfillment"], ["instalment", "installment"], ["skilful", "skillful"],
  ["programme", "program"], ["programmes", "programs"], ["specialised", "specialized"],
  ["organisation", "organization"], ["organised", "organized"], ["recognised", "recognized"],
  ["realised", "realized"], ["analysed", "analyzed"], ["summarised", "summarized"],
  ["authorised", "authorized"], ["prioritised", "prioritized"], ["minimised", "minimized"],
  ["maximised", "maximized"], ["standardised", "standardized"], ["emphasised", "emphasized"],
  ["criticised", "criticized"], ["customised", "customized"], ["centralise", "centralize"],
];

/**
 * Pairs where one form is simply the long way of saying the other.
 *
 * These used to live in SYNONYM_FAMILIES, which made them symmetric: the
 * dominant form won, so a draft that said "before" more often than "prior to"
 * was told to replace "before" with "prior to". That inverted the engine's own
 * conciseness rules and made it recommend exactly the padding a writer was
 * avoiding. A wordy form is now only ever the thing being flagged.
 *
 * Order matters: [wordy, plain].
 */
const WORDY_VARIANTS: Array<[string, string]> = [
  ["terminate", "end"], ["commence", "start"], ["additional", "extra"],
  ["numerous", "many"], ["approximately", "about"], ["demonstrate", "show"],
  ["sufficient", "enough"], ["prior to", "before"], ["subsequent to", "after"],
  ["in the event that", "if"], ["at the present time", "now"],
  ["in spite of the fact that", "although"], ["due to the fact that", "because"],
  ["for the purpose of", "for"], ["in order to", "to"], ["with regard to", "about"],
  ["a large number of", "many"], ["the majority of", "most"], ["is able to", "can"],
  ["has the ability to", "can"], ["make a decision", "decide"],
  ["provide assistance", "help"], ["in close proximity", "near"],
  ["at this point in time", "now"],
  // Both -ise spellings are the long way round "use"; they are still compared
  // with each other above as a dialect pair.
  ["utilise", "use"], ["utilize", "use"],
];

/** British and American -ise/-ize endings, checked only when both appear. */
const SUFFIX_VARIANTS: Array<[string, string]> = [
  ["organisation", "organize"], ["realise", "realize"], ["recognise", "recognize"],
  ["analyse", "analyze"], ["summarise", "summarize"], ["apologise", "apologize"],
  ["prioritise", "prioritize"], ["emphasise", "emphasize"], ["criticise", "criticize"],
  ["minimise", "minimize"], ["maximise", "maximize"], ["standardise", "standardize"],
  ["specialise", "specialize"], ["visualise", "visualize"], ["utilise", "utilize"],
];

/** Number words that should not drift between digits and words. */
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** Digit forms that count as the other half of the number-format rule. */
const NUMBER_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];

const NUMBER_WORD_SET = new Set(NUMBER_WORDS);

/**
 * The digit form of each number word.
 *
 * This rule replaces a number word with its digit, never with a different
 * number word. It previously reused resolveInconsistency's winning word, which
 * meant a draft could be told "three" should be "five" — a suggestion that
 * silently rewrites the facts of the sentence.
 */
const NUMBER_WORD_DIGITS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7",
  eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
};

interface Occurrence {
  start: number;
  end: number;
  value: string;
  /** True when the token opens a sentence, where a capital is expected anyway. */
  sentenceInitial?: boolean;
}

interface FormSpec {
  form: string;
  words: string[];
}

const SINGLE_WORD_FORMS = new Map<string, string[]>();
const MULTI_WORD_FORMS = new Map<string, FormSpec[]>();

function registerForm(form: string): void {
  const words = form.toLowerCase().split(/\s+/u);
  if (words.length === 1) {
    const forms = SINGLE_WORD_FORMS.get(words[0]) ?? [];
    if (!forms.includes(form)) forms.push(form);
    SINGLE_WORD_FORMS.set(words[0], forms);
    return;
  }
  const specs = MULTI_WORD_FORMS.get(words[0]) ?? [];
  if (!specs.some((spec) => spec.form === form)) specs.push({ form, words });
  MULTI_WORD_FORMS.set(words[0], specs);
}

for (const family of SPELLING_VARIANTS) for (const form of family) registerForm(form);
for (const [british, american] of SUFFIX_VARIANTS) {
  registerForm(british);
  registerForm(american);
}
for (const family of SYNONYM_FAMILIES) for (const form of family) registerForm(form);
for (const [wordy, plain] of WORDY_VARIANTS) {
  registerForm(wordy);
  registerForm(plain);
}
for (const digit of NUMBER_DIGITS) registerForm(digit);
for (const word of NUMBER_WORDS) registerForm(word);

function isWordCode(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isWhitespaceGap(text: string, from: number, to: number): boolean {
  for (let index = from; index < to; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff) continue;
    return false;
  }
  return true;
}

interface FormIndex {
  starts: number[];
  ends: number[];
  lowers: string[];
  counts: Map<string, number>;
}

/**
 * One pass over the draft counts every form the rules below ask about. It
 * used to run a separate full-text regex per form, around 240 scans of the
 * whole document, which dominated this pass on long drafts. Tokens are
 * maximal ASCII word runs, the same boundaries the regex word boundary uses,
 * and a multi-word form only matches when the gaps between its words are
 * whitespace, the same condition the regex whitespace run enforces.
 *
 * Only counts are kept here. Occurrences are collected afterwards for the few
 * forms that actually get flagged, so a clean draft allocates no occurrence
 * objects at all.
 */
function buildFormIndex(text: string): FormIndex {
  const starts: number[] = [];
  const ends: number[] = [];
  const lowers: string[] = [];
  let position = 0;
  while (position < text.length) {
    if (!isWordCode(text.charCodeAt(position))) {
      position += 1;
      continue;
    }
    const start = position;
    position += 1;
    while (position < text.length && isWordCode(text.charCodeAt(position))) position += 1;
    starts.push(start);
    ends.push(position);
    lowers.push(text.slice(start, position).toLowerCase());
  }

  const counts = new Map<string, number>();
  const bump = (form: string) => counts.set(form, (counts.get(form) ?? 0) + 1);
  for (let token = 0; token < starts.length; token += 1) {
    const lower = lowers[token];
    const singleForms = SINGLE_WORD_FORMS.get(lower);
    if (singleForms) {
      for (const form of singleForms) {
        // A number word used to count something specific is fine. Only count
        // it when no percent sign follows, matching the number-format rule.
        if (NUMBER_WORD_SET.has(form) && text[ends[token]] === "%") continue;
        bump(form);
      }
    }
    const multiForms = MULTI_WORD_FORMS.get(lower);
    if (!multiForms) continue;
    for (const spec of multiForms) {
      const { words } = spec;
      if (token + words.length > starts.length) continue;
      let matched = true;
      for (let offset = 1; offset < words.length; offset += 1) {
        if (lowers[token + offset] !== words[offset] || !isWhitespaceGap(text, ends[token + offset - 1], starts[token + offset])) {
          matched = false;
          break;
        }
      }
      if (matched) bump(spec.form);
    }
  }
  return { starts, ends, lowers, counts };
}

function countForms(index: FormIndex, forms: string[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const form of forms) {
    const count = index.counts.get(form);
    if (count) found.set(form, count);
  }
  return found;
}

function collectOccurrences(text: string, index: FormIndex, form: string, skipPercent = false): Occurrence[] {
  const words = form.toLowerCase().split(" ");
  const occurrences: Occurrence[] = [];
  if (words.length === 1) {
    const lower = words[0];
    for (let token = 0; token < index.lowers.length; token += 1) {
      if (index.lowers[token] !== lower) continue;
      const start = index.starts[token];
      const end = index.ends[token];
      if (skipPercent && text[end] === "%") continue;
      occurrences.push({ start, end, value: text.slice(start, end) });
    }
    return occurrences;
  }
  for (let token = 0; token + words.length <= index.lowers.length; token += 1) {
    if (index.lowers[token] !== words[0]) continue;
    let matched = true;
    for (let offset = 1; offset < words.length; offset += 1) {
      if (index.lowers[token + offset] !== words[offset] || !isWhitespaceGap(text, index.ends[token + offset - 1], index.starts[token + offset])) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const start = index.starts[token];
    const end = index.ends[token + words.length - 1];
    occurrences.push({ start, end, value: text.slice(start, end) });
    token += words.length - 1;
  }
  return occurrences;
}

/**
 * Decide whether a set of variants is genuinely mixed, and if so which form to
 * flag. A family is only inconsistent when a second form appears at least once
 * AND the dominant form is used clearly more often, so a single slip is caught
 * without punishing a deliberate choice made once.
 */
function resolveInconsistency(
  families: Map<string, number>,
  minimumDominance = 2,
): { keep: string; flag: string; keepCount: number; flagCount: number } | null {
  if (families.size < 2) return null;
  const ranked = [...families.entries()].sort((left, right) => right[1] - left[1]);
  const [keep, keepCount] = ranked[0];
  const [flag, flagCount] = ranked[1];
  if (keepCount < minimumDominance) return null;
  if (keepCount <= flagCount) return null;
  return { keep, flag, keepCount, flagCount };
}
/**
 * The most frequent English words, which can never be a mis-capitalised name.
 *
 * "The" opens most sentences in most documents. Once the capitalisation check
 * compared every occurrence rather than only the capitalised ones, that made
 * it report "the" -> "The" across ordinary prose.
 */
const NON_NAME_WORDS = new Set([
  "the", "and", "that", "have", "for", "not", "with", "you", "this", "but",
  "his", "from", "they", "say", "her", "she", "will", "one", "all", "would",
  "there", "their", "what", "out", "about", "who", "get", "which", "when",
  "make", "can", "like", "time", "just", "him", "know", "take", "people",
  "into", "year", "your", "good", "some", "could", "them", "see", "other",
  "than", "then", "now", "look", "only", "come", "its", "over", "think",
  "also", "back", "after", "use", "two", "how", "our", "work", "first",
  "well", "way", "even", "new", "want", "because", "any", "these", "give",
  "day", "most", "was", "were", "been", "has", "had", "are", "was", "did",
  "does", "but", "its", "it's", "being", "from", "where", "while", "should",
]);

export function findConsistencyIssues(
  text: string,
  preferences: StylePreferences,
  document: ParsedDocument = parseDocument(text),
): WritingIssue[] {
  const issues: WritingIssue[] = [];
  const claimed = new Uint8Array(text.length);
  const index = buildFormIndex(text);

  /** Never flag overlapping spans: the same word cannot be two kinds of drift. */
  const isFree = (start: number, end: number) => {
    for (let index = start; index < end; index += 1) if (claimed[index]) return false;
    return true;
  };
  const claim = (start: number, end: number) => {
    for (let index = start; index < end; index += 1) claimed[index] = 1;
  };

  const flagOccurrences = (
    occurrences: Occurrence[],
    replacement: string,
    ruleId: string,
    title: string,
    explanation: (value: string) => string,
    severity: "low" | "medium",
    confidence: number,
  ) => {
    for (const occurrence of occurrences) {
      if (!isFree(occurrence.start, occurrence.end)) continue;
      claim(occurrence.start, occurrence.end);
      pushIssue(issues, makeIssue(ruleId, occurrence.start, occurrence.end, occurrence.value, preserveCase(occurrence.value, replacement), "consistency", severity, title, explanation(occurrence.value), confidence, preferences));
    }
  };

  const occurrenceCache = new Map<string, Occurrence[]>();
  const percentOccurrenceCache = new Map<string, Occurrence[]>();
  const occurrencesFor = (form: string, skipPercent = false) => {
    const cache = skipPercent ? percentOccurrenceCache : occurrenceCache;
    const cached = cache.get(form);
    if (cached) return cached;
    const collected = collectOccurrences(text, index, form, skipPercent);
    cache.set(form, collected);
    return collected;
  };

  // 1. Spelling variants: colour/color, organisation/organization, and so on.
  for (const family of SPELLING_VARIANTS) {
    const forms = countForms(index, family);
    const decision = resolveInconsistency(forms);
    if (!decision) continue;
    flagOccurrences(
      occurrencesFor(decision.flag),
      decision.keep,
      "consistency-spelling-variant",
      "Mixed spelling in this draft",
      (value) => `This draft uses “${decision.keep}” ${decision.keepCount} times and “${value}” ${decision.flagCount === 1 ? "once" : `${decision.flagCount} times`}. Picking one spelling throughout is what a reader notices first.`,
      "medium",
      0.9,
    );
  }

  // 2. -ise/-ize endings appearing alongside each other in one document.
  for (const [british, american] of SUFFIX_VARIANTS) {
    const forms = countForms(index, [british, american]);
    const decision = resolveInconsistency(forms, 2);
    if (!decision) continue;
    flagOccurrences(
      occurrencesFor(decision.flag),
      decision.keep,
      "consistency-ise-ize",
      "Mixed -ise and -ize endings",
      (value) => `This draft mostly writes “${decision.keep}” but also “${value}”. The two endings together read as an editing seam.`,
      "low",
      0.82,
    );
  }

  // 3. Synonym pairs: different words for the same thing, in one document.
  for (const family of SYNONYM_FAMILIES) {
    const forms = countForms(index, family);
    const decision = resolveInconsistency(forms, 2);
    if (!decision) continue;
    flagOccurrences(
      occurrencesFor(decision.flag),
      decision.keep,
      "consistency-synonym-drift",
      "Two words for the same thing",
      (value) => `This draft uses “${decision.keep}” ${decision.keepCount} times and “${value}” ${decision.flagCount === 1 ? "once" : `${decision.flagCount} times`}. Switching between them is a common sign of text written in separate sittings.`,
      "low",
      0.78,
    );
  }

  // 3b. Wordy vs plain: only ever flag the long form, and only when the
  //     shorter form is also in use, so this stays a consistency rule rather
  //     than a second conciseness rule.
  for (const [wordy, plain] of WORDY_VARIANTS) {
    if (!index.counts.get(wordy)) continue;
    if (!index.counts.get(plain)) continue;
    flagOccurrences(
      occurrencesFor(wordy),
      plain,
      "consistency-synonym-drift",
      "The long way round",
      (value) => `This draft also writes “${plain}”, but uses “${value}” here. The shorter form reads better without changing the meaning.`,
      "low",
      0.78,
    );
  }

  // 4. Numbers written as words in some places and digits in others.
  const digitNumbers = countForms(index, NUMBER_DIGITS);
  const wordNumbers = new Map<string, number>();
  for (const number of NUMBER_WORDS) {
    // A number word used to count something specific is fine. Only flag it
    // when a digit sits in the same document for the same small magnitude.
    const count = index.counts.get(number);
    if (count) wordNumbers.set(number, count);
  }
  const numberDecision = resolveInconsistency(wordNumbers, 3);
  if (numberDecision && digitNumbers.size >= 2) {
    const replacement = NUMBER_WORD_DIGITS[numberDecision.flag];
    if (replacement) {
      flagOccurrences(
        occurrencesFor(numberDecision.flag, true),
        replacement,
        "consistency-number-format",
        "Numbers switch between words and digits",
        (value) => `This draft writes small numbers as digits elsewhere but as “${value}” here. One format is easier to scan.`,
        "low",
        0.7,
      );
    }
  }

  // 5. Capitalisation drift on a name. "Acme" then "ACME" then "acme" is a
  //    consistency problem no sentence-level rule can see. The word has to be
  //    used as a name first: if the same letters appear mostly in lower case it
  //    is an ordinary word ("may", "us", "will"), and flagging its capitalisation
  //    would be wrong rather than helpful.
  const sentenceStarts = new Set(document.sentences.map((sentence) => sentence.start));
  const byWord = new Map<string, Occurrence[]>();
  for (const token of document.tokens) {
    if (!/^[A-Za-z][A-Za-z'-]{2,}$/u.test(token.value)) continue;
    const list = byWord.get(token.lower) ?? [];
    list.push({ start: token.start, end: token.end, value: token.value, sentenceInitial: sentenceStarts.has(token.start) });
    byWord.set(token.lower, list);
  }
  for (const [key, occurrences] of byWord) {
    if (occurrences.length < 3) continue;
    const capitalised = occurrences.filter((occurrence) => /^[A-Z]/u.test(occurrence.value));
    // Only a word the writer consistently capitalises can have its shape checked.
    if (capitalised.length < occurrences.length * 0.6) continue;
    // ...and it has to be a word that can be a name. Grouping every occurrence
    // (rather than only the capitalised ones, which made the lowercase case in
    // the comment above unreachable) also starts reporting "the" -> "The" in any
    // document that opens sentences with an article, so ordinary English words
    // are excluded outright.
    if (NON_NAME_WORDS.has(key)) continue;
    // Group every occurrence, not just the capitalised ones. Building the map
    // from `capitalised` alone meant every key was already capitalised, so the
    // lowercase case in the comment above — "Acme", then "ACME", then "acme" —
    // was unreachable and a name could never be corrected for drifting down.
    const shapes = new Map<string, Occurrence[]>();
    for (const occurrence of occurrences) {
      const list = shapes.get(occurrence.value) ?? [];
      list.push(occurrence);
      shapes.set(occurrence.value, list);
    }
    if (shapes.size < 2) continue;
    const ranked = [...shapes.entries()].sort((left, right) => right[1].length - left[1].length);
    const [keepShape, keepEntries] = ranked[0];
    const [flagShape, flagEntries] = ranked[1];
    if (keepEntries.length <= flagEntries.length) continue;
    for (const occurrence of flagEntries) {
      if (!isFree(occurrence.start, occurrence.end)) continue;
      claim(occurrence.start, occurrence.end);
      pushIssue(issues, makeIssue("consistency-capitalisation", occurrence.start, occurrence.end, occurrence.value, keepShape, "consistency", "low", "Capitalisation drifts on the same name", `This name appears as “${keepShape}” ${keepEntries.length} times and as “${flagShape}” ${flagEntries.length === 1 ? "once" : `${flagEntries.length} times`} in this draft. The capitalisation is noticed before the name itself.`, 0.72, preferences));
    }
  }

  return issues;
}