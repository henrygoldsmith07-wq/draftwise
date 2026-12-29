import type {
  FrequencyItem,
  WritingStats,
} from "../../types/src/index.js";
import {
  COMMON_WORDS,
  FILLER_WORDS,
} from "./lexicon.ts";
import {
  type SentenceSpan,
  parseDocument,
} from "./parser.ts";
import {
  clamp,
} from "./util.ts";

const PASSIVE_PARTICIPLE = String.raw`(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))`;
const PASSIVE_VOICE_PATTERN = new RegExp(String.raw`\b(?:was|were|is|are|be|been|being)\s+(?:being\s+)?${PASSIVE_PARTICIPLE}\b`, "giu");
const STATIVE_ED_ADJECTIVES = new Set(
  "red tired naked sacred beloved aged wicked learned crooked jagged ragged blessed cursed diseased supposed used pleased prepared concerned involved married unmarried talented gifted limited unlimited reserved content confident silent violent".split(" "));

function isPassiveMatch(match: RegExpMatchArray) {
  return !STATIVE_ED_ADJECTIVES.has(match[0].replace(/^\S+\s+/u, "").toLocaleLowerCase());
}

// Counts vowel groups the way /[aeiouy]{1,2}/gu did, without allocating a
// normalised string and a match array for every token.
function countSyllables(lower: string) {
  let end = lower.length;
  if (lower.endsWith("es")) end -= 2;
  else if (lower.endsWith("ed")) end -= 2;
  else if (lower.endsWith("e")) end -= 1;
  let groups = 0;
  let run = 0;
  for (let index = 0; index < end; index += 1) {
    const code = lower.charCodeAt(index);
    if (code === 97 || code === 101 || code === 105 || code === 111 || code === 117 || code === 121) {
      run += 1;
    } else {
      groups += (run + 1) >> 1;
      run = 0;
    }
  }
  groups += (run + 1) >> 1;
  return Math.max(1, groups);
}

function rankByCount(counts: Map<string, number>, limit = 8): FrequencyItem[] {
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value, count]) => ({ value, count }));
}

/**
 * Hard ceiling on how many distinct bigrams are tracked.
 *
 * Every entry is a string plus a Map slot, so on a very long draft this is the
 * single largest allocation in the analysis. Past the ceiling, only bigrams
 * already being tracked keep counting; new ones are dropped. This bounds the
 * cost without changing results for documents of any realistic length, and a
 * phrase first seen after the ceiling simply is not counted a second time.
 */
const MAX_TRACKED_BIGRAMS = 20_000;

/**
 * Word pairs that repeat, restricted to pairs carrying at least one content
 * word.
 *
 * Counting every adjacent pair built a map of tens of thousands of entries on
 * a long draft — "of the", "in a", "it is" — and none of those is a repeated
 * phrase in any sense a writer would recognise. Requiring a content word keeps
 * the same useful results for a fraction of the memory, and makes the reported
 * phrases better advice.
 */
function repeatedPhraseCounts(sentences: SentenceSpan[]): FrequencyItem[] {
  const ids = new Map<string, number>();
  const words: string[] = [];
  const idOf = (word: string) => {
    const existing = ids.get(word);
    if (existing !== undefined) return existing;
    const id = words.length;
    ids.set(word, id);
    words.push(word);
    return id;
  };
  const counts = new Map<number, number>();
  for (const sentence of sentences) {
    const tokens = sentence.tokens;
    for (let index = 0; index + 1 < tokens.length; index += 1) {
      const first = tokens[index].lower;
      const second = tokens[index + 1].lower;
      if (COMMON_WORDS.has(first) && COMMON_WORDS.has(second)) continue;
      const key = idOf(first) * 16_777_216 + idOf(second);
      if (!counts.has(key) && counts.size >= MAX_TRACKED_BIGRAMS) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const repeated: Array<[string, number]> = [];
  for (const [key, count] of counts) {
    if (count <= 1) continue;
    const first = Math.floor(key / 16_777_216);
    repeated.push([words[first] + " " + words[key % 16_777_216], count]);
  }
  return repeated
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([value, count]) => ({ value, count }));
}

export function getWritingStats(text: string, document = parseDocument(text)): WritingStats {
  const tokens = document.tokens;
  const sentences = document.sentences;
  const paragraphs = document.paragraphs.length;
  const sentenceLengths = document.sentenceLengths;
  const paragraphLengths = document.paragraphLengths;
  const words = tokens.length;
  const syllables = tokens.reduce((total, token) => total + countSyllables(token.lower), 0);
  const readability = words && sentences.length
    ? clamp(206.835 - 1.015 * (words / sentences.length) - 84.6 * (syllables / words))
    : 0;
  const repeatedPhrases = repeatedPhraseCounts(sentences);
  const repeatedCounts = new Map<string, number>();
  const fillerCounts = new Map<string, number>();
  const commonCounts = new Map<string, number>();
  const vocabulary = new Set<string>();
  let fillerWords = 0;
  for (const sentence of sentences) {
    for (const token of sentence.tokens) {
      const word = token.lower;
      vocabulary.add(word);
      if (FILLER_WORDS.has(word)) {
        fillerWords += 1;
        fillerCounts.set(word, (fillerCounts.get(word) ?? 0) + 1);
      }
      if (COMMON_WORDS.has(word)) commonCounts.set(word, (commonCounts.get(word) ?? 0) + 1);
      else repeatedCounts.set(word, (repeatedCounts.get(word) ?? 0) + 1);
    }
  }
  const repeatedWords = rankByCount(repeatedCounts);
  const fillerWordFrequency = rankByCount(fillerCounts);
  const commonWords = rankByCount(commonCounts).slice(0, 8);
  const longest = sentences.reduce((current, sentence) => sentence.tokens.length > current.tokens.length ? sentence : current, { text: "", start: 0, end: 0, tokens: [] } as SentenceSpan);
  // This statistic feeds the clarity score, so it must agree with the
  // passive-voice rule in style.ts. A bare -en suffix matched "are open" and
  // "is green", and a bare -ed suffix matched "was tired", inflating the
  // passive rate to 100% on clean prose and costing 12 clarity points.
  // Both the reported count and the percentage that feeds the clarity score
  // must use the same stative filter. Testing the raw pattern per sentence
  // counted "He was tired." as 100% passive even though the count above was 0,
  // costing clean prose 12 clarity points. A sentence is passive only when it
  // has at least one match that survives the filter.
  let passiveVoice = 0;
  for (const match of text.matchAll(PASSIVE_VOICE_PATTERN)) {
    if (isPassiveMatch(match)) passiveVoice += 1;
  }
  let passiveVoiceSentences = 0;
  for (const sentence of sentences) {
    for (const match of sentence.text.matchAll(PASSIVE_VOICE_PATTERN)) {
      if (isPassiveMatch(match)) {
        passiveVoiceSentences += 1;
        break;
      }
    }
  }
  return {
    words,
    characters: text.length,
    sentences: sentences.length,
    paragraphs,
    readingTime: words ? Math.max(1, Math.ceil(words / 200)) : 0,
    readability,
    longSentences: sentenceLengths.filter((length) => length > 32).length,
    fillerWords,
    passiveVoice,
    passiveVoicePercentage: sentences.length ? Math.round((passiveVoiceSentences / sentences.length) * 100) : 0,
    averageSentenceLength: sentenceLengths.length ? Math.round((words / sentenceLengths.length) * 10) / 10 : 0,
    longestSentence: longest.text,
    sentenceLengths,
    paragraphLengths,
    vocabularyDiversity: words ? Math.round((vocabulary.size / words) * 100) / 100 : 0,
    repeatedWords,
    repeatedPhrases,
    fillerWordFrequency,
    commonWords,
  };
}

export function inferTone(text: string, document = parseDocument(text)): string[] {
  const words = document.tokens.map((token) => token.lower);
  const confident = words.filter((word) => ["clear", "strong", "will", "can", "decisive", "proven"].includes(word)).length;
  const cautious = words.filter((word) => ["might", "maybe", "perhaps", "could", "possibly", "uncertain"].includes(word)).length;
  const direct = words.filter((word) => ["we", "you", "your", "our"].includes(word)).length;
  const tone: string[] = [];
  if (confident > cautious) tone.push("confident");
  if (cautious > 0) tone.push("thoughtful");
  if (direct > 0) tone.push("direct");
  if (text.includes("!")) tone.push("energetic");
  return [...new Set(tone)].slice(0, 3).length ? [...new Set(tone)].slice(0, 3) : ["neutral"];
}
