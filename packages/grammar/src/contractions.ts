import { CONTRACTIONS } from "./lexicon.ts";

/**
 * Contraction handling shared by the style rule, the outline note and the
 * local rewrite engine, so all three agree on what counts as a contraction
 * and how it expands.
 */

const UNAMBIGUOUS_EXPANSIONS: Record<string, string> = {
  "aren't": "are not",
  "can't": "cannot",
  "couldn't": "could not",
  "didn't": "did not",
  "doesn't": "does not",
  "don't": "do not",
  "hadn't": "had not",
  "hasn't": "has not",
  "haven't": "have not",
  "he'll": "he will",
  "i'll": "I will",
  "i'm": "I am",
  "i've": "I have",
  "isn't": "is not",
  "it'll": "it will",
  "let's": "let us",
  "mightn't": "might not",
  "mustn't": "must not",
  "shan't": "shall not",
  "she'll": "she will",
  "shouldn't": "should not",
  "they'll": "they will",
  "they're": "they are",
  "they've": "they have",
  "wasn't": "was not",
  "we'll": "we will",
  "we're": "we are",
  "we've": "we have",
  "weren't": "were not",
  "won't": "will not",
  "wouldn't": "would not",
  "you'll": "you will",
  "you're": "you are",
  "you've": "you have",
};

const AMBIGUOUS_IS_HAS = new Set(["he's", "she's", "it's", "that's", "there's", "what's", "where's", "who's"]);
const AMBIGUOUS_WOULD_HAD = new Set(["he'd", "i'd", "it'd", "she'd", "they'd", "we'd", "you'd"]);

const IRREGULAR_PARTICIPLES = new Set([
  "been", "become", "begun", "beaten", "bitten", "blown", "borne", "bought", "broken",
  "brought", "built", "caught", "chosen", "come", "done", "drawn", "driven", "drunk", "eaten",
  "fallen", "felt", "flown", "forgotten", "found", "frozen", "given", "gone", "got", "gotten",
  "grown", "had", "heard", "held", "hidden", "kept", "known", "laid", "lain", "led", "left",
  "lost", "made", "meant", "met", "mistaken", "overcome", "overtaken", "paid", "ridden", "rung",
  "risen", "run", "said", "seen", "sent", "shaken", "shown", "shrunk", "sung", "sunk", "spoken",
  "spent", "sprung", "stolen", "stunk", "sworn", "swum", "taken", "taught", "thought",
  "thrown", "told", "torn", "undergone", "undertaken", "understood", "withdrawn", "woken", "won",
  "worn", "written",
]);

const REGULAR_PARTICIPLES = new Set([
  "accepted", "achieved", "added", "agreed", "answered", "appeared", "applied", "arranged",
  "arrived", "asked", "avoided", "based", "called", "changed", "checked", "closed", "completed",
  "considered", "continued", "covered", "created", "decided", "delivered", "described",
  "designed", "developed", "discussed", "ended", "expected", "failed", "finished", "followed",
  "happened", "helped", "hoped", "improved", "included", "increased", "joined", "learned",
  "liked", "listed", "listened", "lived", "located", "looked", "loved", "managed", "moved", "needed",
  "noticed", "offered", "opened", "organized", "passed", "planned", "played", "preferred",
  "prepared", "presented", "produced", "provided", "published", "reached", "received",
  "recommended", "recorded", "reduced", "refused", "remained", "remembered", "reported",
  "returned", "saved", "seemed", "served", "shared", "showed", "started", "stayed", "stopped",
  "studied", "suggested", "supported", "talked", "tried", "turned", "updated", "used",
  "visited", "wanted", "watched", "worked",
]);

// Participles that read as adjectives or passive states after "it's": "it's
// done", "it's based in Leeds", "it's supposed to". They take "is", not "has".
const IT_IS_ADJECTIVAL = new Set([
  "accepted", "agreed", "allowed", "arranged", "based", "broken", "built", "closed", "concerned",
  "confused", "considered", "covered", "created", "decided", "designed", "detailed", "done",
  "dressed", "excited", "expected", "experienced", "filled", "finished", "gone", "included",
  "interested", "involved", "known", "limited", "listed", "loaded", "located", "lost", "made",
  "married", "open", "organized", "packed", "planned", "pleased", "prepared", "published",
  "qualified", "ready", "recommended", "recorded", "related", "required", "satisfied", "seated",
  "skilled", "stuck", "suggested", "supposed", "surprised", "talented", "tired", "trapped",
  "updated", "used", "worried", "written",
]);

// Participles that take "is" before "to": "is expected to", "is allowed to",
// "is known to". Active perfects ("has begun to", "has decided to") are not here.
const IS_BEFORE_TO = new Set([
  "accepted", "allowed", "arranged", "based", "built", "considered", "covered", "created",
  "designed", "expected", "found", "given", "heard", "held", "kept", "known", "left", "limited",
  "located", "made", "meant", "paid", "prepared", "published", "qualified", "recommended",
  "recorded", "related", "required", "said", "seen", "sent", "shown", "supposed", "taken",
  "thought", "told", "understood", "updated", "used", "written",
]);

// "made of", "known for", "designed in": a following preposition marks the
// passive/adjectival reading rather than the perfect.
const PREPOSITION_AFTER_PARTICIPLE = new Set(["of", "from", "in", "by", "for", "with", "as", "at", "on", "about"]);
const PASSIVE_PREPOSITION_PARTICIPLES = new Set([
  "accepted", "agreed", "allowed", "arranged", "based", "built", "concerned", "considered",
  "covered", "created", "decided", "designed", "detailed", "dressed", "expected", "experienced",
  "filled", "included", "interested", "involved", "known", "limited", "listed", "loaded",
  "located", "made", "married", "organized", "packed", "planned", "prepared", "published",
  "qualified", "recommended", "recorded", "related", "required", "seated", "skilled", "stuck",
  "suggested", "supposed", "talented", "trapped", "updated", "used", "written",
]);

// Participles that read as adjectives when nothing follows them: "He's done.",
// "He's based." They take "is" at the end of a clause.
const ADJECTIVAL_AT_END = new Set([
  "allowed", "based", "broken", "closed", "concerned", "confused", "covered", "detailed",
  "done", "dressed", "drunk", "excited", "expected", "experienced", "filled", "finished",
  "gone", "included", "interested", "involved", "known", "limited", "listed", "loaded",
  "located", "lost", "married", "open", "organized", "packed", "pleased", "prepared",
  "qualified", "ready", "related", "required", "satisfied", "seated", "skilled", "stuck",
  "supposed", "surprised", "talented", "tired", "trapped", "used", "worried",
]);

const SKIPPED_BEFORE_PARTICIPLE = new Set([
  "not", "never", "always", "just", "already", "recently", "often", "sometimes", "rarely",
  "still", "ever", "also", "probably", "likely", "certainly", "definitely", "actually",
  "really", "only", "even", "once", "twice", "now", "then", "soon", "yet", "almost", "nearly",
  "quite", "simply", "merely", "finally", "eventually", "clearly", "obviously", "apparently",
  "reportedly", "supposedly",
]);

function normalise(value: string) {
  return value.toLocaleLowerCase().replaceAll("’", "'");
}

export function isContraction(value: string) {
  return CONTRACTIONS.has(normalise(value));
}

function applyCase(original: string, expansion: string) {
  if (original.length > 1 && original === original.toUpperCase()) return expansion.toUpperCase();
  if (/^i['’]/u.test(original) || original[0] === original[0]?.toUpperCase()) {
    return expansion[0].toUpperCase() + expansion.slice(1);
  }
  return expansion;
}

function followingWords(followingText: string) {
  return (followingText.toLocaleLowerCase().replaceAll("’", "'").match(/[\p{L}]+(?:'[\p{L}]+)*/gu) ?? []).slice(0, 6);
}

function nextSignificantIndex(words: string[]) {
  for (let index = 0; index < words.length; index += 1) {
    if (SKIPPED_BEFORE_PARTICIPLE.has(words[index])) continue;
    return index;
  }
  return -1;
}

function isParticiple(word: string) {
  return IRREGULAR_PARTICIPLES.has(word) || REGULAR_PARTICIPLES.has(word);
}

function takesHas(next: string, afterNext: string, immediate: boolean) {
  if (!isParticiple(next)) return false;
  if (immediate && afterNext === "" && ADJECTIVAL_AT_END.has(next)) return false;
  if (afterNext === "to" && IS_BEFORE_TO.has(next)) return false;
  if (PREPOSITION_AFTER_PARTICIPLE.has(afterNext) && PASSIVE_PREPOSITION_PARTICIPLES.has(next)) return false;
  return true;
}

function takesHad(next: string, afterNext: string) {
  if (!isParticiple(next)) return false;
  if (afterNext === "to" && IS_BEFORE_TO.has(next)) return false;
  if (PREPOSITION_AFTER_PARTICIPLE.has(afterNext) && PASSIVE_PREPOSITION_PARTICIPLES.has(next)) return false;
  return true;
}

/**
 * Expand one contraction, using the words that follow it to choose between
 * "is"/"has" and "would"/"had" where the contraction is ambiguous.
 */
export function expandContraction(value: string, followingText = ""): string | null {
  const lower = normalise(value);
  if (!CONTRACTIONS.has(lower)) return null;
  const unambiguous = UNAMBIGUOUS_EXPANSIONS[lower];
  if (unambiguous) return applyCase(value, unambiguous);
  const words = followingWords(followingText);
  const nextIndex = nextSignificantIndex(words);
  const next = nextIndex >= 0 ? words[nextIndex] : "";
  const afterNext = nextIndex >= 0 ? (words[nextIndex + 1] ?? "") : "";
  if (AMBIGUOUS_IS_HAS.has(lower)) {
    const stem = lower.slice(0, -2);
    const immediate = nextIndex === 0;
    if (lower === "it's") {
      if (immediate && IT_IS_ADJECTIVAL.has(next)) return applyCase(value, `${stem} is`);
      return applyCase(value, takesHas(next, afterNext, immediate) ? `${stem} has` : `${stem} is`);
    }
    return applyCase(value, takesHas(next, afterNext, immediate) ? `${stem} has` : `${stem} is`);
  }
  if (AMBIGUOUS_WOULD_HAD.has(lower)) {
    const stem = lower.slice(0, -2);
    return applyCase(value, takesHad(next, afterNext) ? `${stem} had` : `${stem} would`);
  }
  return null;
}

const CONTRACTION_PATTERN = /(?<![\p{L}\p{N}])[\p{L}]+['’][\p{L}]+(?![\p{L}\p{N}])/gu;

/** Expand every contraction in a passage, leaving everything else untouched. */
export function expandContractions(text: string) {
  return text.replace(CONTRACTION_PATTERN, (match, offset: number, whole: string) => {
    const following = whole.slice(offset + match.length, offset + match.length + 80);
    return expandContraction(match, following) ?? match;
  });
}

function contractionCase(original: string, contraction: string) {
  if (original.length > 1 && original === original.toUpperCase()) return contraction.toUpperCase();
  if (original[0] === original[0]?.toUpperCase()) return contraction[0].toUpperCase() + contraction.slice(1);
  return contraction;
}

const FORMAL_FORMS: Array<[RegExp, string]> = [
  [/\bcannot\b/giu, "can't"],
  [/\bwill not\b/giu, "won't"],
  [/\bshall not\b/giu, "shan't"],
  [/\bmight not\b/giu, "mightn't"],
  [/\bmust not\b/giu, "mustn't"],
  [/\bdo not\b/giu, "don't"],
  [/\bdoes not\b/giu, "doesn't"],
  [/\bdid not\b/giu, "didn't"],
  [/\bis not\b/giu, "isn't"],
  [/\bare not\b/giu, "aren't"],
  [/\bwas not\b/giu, "wasn't"],
  [/\bwere not\b/giu, "weren't"],
  [/\bhave not\b/giu, "haven't"],
  [/\bhas not\b/giu, "hasn't"],
  [/\bhad not\b/giu, "hadn't"],
  [/\bcould not\b/giu, "couldn't"],
  [/\bwould not\b/giu, "wouldn't"],
  [/\bshould not\b/giu, "shouldn't"],
  [/\bI am\b/gu, "I'm"],
  [/\bI will\b/gu, "I'll"],
  [/\bI would\b/gu, "I'd"],
  [/\byou are\b/giu, "you're"],
  [/\byou will\b/giu, "you'll"],
  [/\byou would\b/giu, "you'd"],
  [/\bwe are\b/giu, "we're"],
  [/\bwe will\b/giu, "we'll"],
  [/\bwe would\b/giu, "we'd"],
  [/\bthey are\b/giu, "they're"],
  [/\bthey will\b/giu, "they'll"],
  [/\bthey would\b/giu, "they'd"],
  [/\bhe is\b/giu, "he's"],
  [/\bhe will\b/giu, "he'll"],
  [/\bhe would\b/giu, "he'd"],
  [/\bshe is\b/giu, "she's"],
  [/\bshe will\b/giu, "she'll"],
  [/\bshe would\b/giu, "she'd"],
  [/\bit is\b/giu, "it's"],
  [/\bit will\b/giu, "it'll"],
  [/\bit would\b/giu, "it'd"],
  [/\bthat is\b/giu, "that's"],
  [/\bthere is\b/giu, "there's"],
  [/\bwhat is\b/giu, "what's"],
  [/\bwho is\b/giu, "who's"],
  [/\bwhere is\b/giu, "where's"],
];

const HAVE_FORMS: Array<[RegExp, string]> = [
  [/\bI have\b/gu, "I've"],
  [/\byou have\b/giu, "you've"],
  [/\bwe have\b/giu, "we've"],
  [/\bthey have\b/giu, "they've"],
  [/\bhe has\b/giu, "he's"],
  [/\bshe has\b/giu, "she's"],
  [/\bit has\b/giu, "it's"],
  [/\bthat has\b/giu, "that's"],
  [/\bthere has\b/giu, "there's"],
  [/\bwhat has\b/giu, "what's"],
  [/\bwho has\b/giu, "who's"],
  [/\bwhere has\b/giu, "where's"],
];

/** Contract formal wording for a casual register, keeping sentence case. */
export function contractFormal(text: string) {
  let result = text;
  for (const [pattern, contraction] of FORMAL_FORMS) {
    result = result.replace(pattern, (match) => contractionCase(match, contraction));
  }
  for (const [pattern, contraction] of HAVE_FORMS) {
    result = result.replace(pattern, (match, offset: number, whole: string) => {
      const following = whole.slice(offset + match.length, offset + match.length + 80);
      const words = followingWords(following);
      const nextIndex = nextSignificantIndex(words);
      const next = nextIndex >= 0 ? words[nextIndex] : "";
      const afterNext = nextIndex >= 0 ? (words[nextIndex + 1] ?? "") : "";
      if (!takesHas(next, afterNext, nextIndex === 0)) return match;
      return contractionCase(match, contraction);
    });
  }
  return result;
}
