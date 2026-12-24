
export const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

export interface Token  {
  value: string;
  lower: string;
  start: number;
  end: number;
}

export interface SentenceSpan  {
  text: string;
  start: number;
  end: number;
  tokens: Token[];
}


export interface ParsedDocument {
  text: string;
  tokens: Token[];
  sentences: SentenceSpan[];
  paragraphs: Array<{ text: string; start: number; end: number; tokens: Token[] }>;
  frequencies: Map<string, number>;
  sentenceLengths: number[];
  paragraphLengths: number[];
}

function tokensIn(text: string, offset = 0): Token[] {
  return [...text.matchAll(WORD_PATTERN)].map((match) => ({
    value: match[0],
    lower: match[0].toLocaleLowerCase(),
    start: offset + (match.index ?? 0),
    end: offset + (match.index ?? 0) + match[0].length,
  }));
}

/**
 * Words whose full stop does not end a sentence.
 *
 * Without this, "Mr. smith", "Dr. jones", "St. mary parish", "etc. the rest"
 * and "vs. the other option" were all reported as lowercase sentence starts,
 * at 0.99 confidence, counting against correctness.
 */
export const SENTENCE_ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "eg", "ie",
  "approx", "est", "dept", "univ", "vol", "ch", "pp", "fig", "no", "al",
  "inc", "ltd", "co", "corp", "ave", "blvd", "min", "max",
]);

/**
 * Dotted abbreviations ("U.S.", "a.m.", "Ph.D.", "B.B.C.") are not in the
 * list above because their letters do not spell a word. Each dot-separated
 * group is one or two letters, which keeps filenames and domains
 * ("report.txt", "bit.ly") out.
 */
export function isDottedAbbreviation(word: string) {
  return /^(?:\p{L}{1,2}\.)+\p{L}{1,2}\.?$/u.test(word);
}

export function isAbbreviationWord(word: string) {
  const normalised = word.toLowerCase().replace(/\./gu, "");
  if (normalised.length > 0 && SENTENCE_ABBREVIATIONS.has(normalised)) return true;
  return isDottedAbbreviation(word);
}

/** The word immediately before a full stop, including any internal dots. */
function wordEndingAt(text: string, dotIndex: number) {
  let start = dotIndex;
  while (start > 0 && /[\p{L}.]/u.test(text[start - 1])) start -= 1;
  return text.slice(start, dotIndex);
}

/**
 * Merge spans the terminator scan split inside a dotted abbreviation.
 *
 * "The meeting is at 9 a.m. tomorrow." was parsed as three sentences
 * ("The meeting is at 9 a.", "m.", "tomorrow."), which made the tail look
 * like a missing-verb fragment and skewed sentence statistics. A full stop
 * with no space after it is inside a token, never a sentence end; a full stop
 * after a dotted abbreviation is not a boundary either. Single-word
 * abbreviations ("Mr.", "etc.") keep their existing split so a sentence that
 * genuinely ends with "Inc." is not merged into the next one.
 */
function mergeAbbreviationSpans(text: string, spans: SentenceSpan[]): SentenceSpan[] {
  const merged: SentenceSpan[] = [];
  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (previous && shouldMergeAbbreviationSpan(text, previous, span)) {
      const start = previous.start;
      const end = span.end;
      merged[merged.length - 1] = {
        text: text.slice(start, end),
        start,
        end,
        tokens: [...previous.tokens, ...span.tokens],
      };
      continue;
    }
    merged.push(span);
  }
  return merged;
}

function shouldMergeAbbreviationSpan(text: string, left: SentenceSpan, right: SentenceSpan) {
  const trimmed = left.text.trimEnd();
  if (!trimmed.endsWith(".")) return false;
  // No whitespace after the full stop: the scan split a dotted token such as
  // "U.S." into "U." and "S.".
  if (left.end === right.start) return true;
  const dotIndex = left.start + trimmed.length - 1;
  return isDottedAbbreviation(wordEndingAt(text, dotIndex));
}

function sentenceSpans(text: string, allTokens?: Token[]): SentenceSpan[] {
  const spans: SentenceSpan[] = [];
  const tokens = allTokens ?? tokensIn(text);
  let tokenIndex = 0;

  // A sentence is a run of text ending in .!?…, and the terminator must be
  // followed by whitespace or the end of the document. The body cannot contain
  // a terminator or a newline and is capped at 400 characters, so a sentence
  // whose terminator is more than 400 characters away falls through to the
  // tail span below and ordinary prose is unaffected.
  //
  // The scan below finds each terminator run once and walks backwards to the
  // start of its body. The previous lazy pattern tried a match at every start
  // position in a terminator-less run (minified code, a long URL or base64
  // blob), which was O(run length × 400) — ~380ms on a 20,000-word draft with
  // no sentence breaks. Walking the terminators is linear in the text length.
  const addSpan = (start: number, end: number) => {
    const value = text.slice(start, end);
    if (!value.trim()) return;
    while (tokenIndex < tokens.length && tokens[tokenIndex].end <= start) tokenIndex += 1;
    const sentenceTokens: Token[] = [];
    while (tokenIndex < tokens.length && tokens[tokenIndex].start < end) {
      sentenceTokens.push(tokens[tokenIndex]);
      tokenIndex += 1;
    }
    spans.push({ text: value, start, end, tokens: sentenceTokens });
  };

  let consumedTo = 0;
  let previousEnd = 0;
  for (const match of text.matchAll(/[.!?…]+(?=\s|$)/gu)) {
    const terminatorStart = match.index ?? 0;
    const terminatorEnd = terminatorStart + match[0].length;
    if (terminatorStart < previousEnd) continue;
    // The body cannot cross a terminator or a newline, so the earliest start
    // is just after the last one before this terminator.
    let segmentStart = terminatorStart;
    while (segmentStart > 0 && !/[.!?…\n]/u.test(text[segmentStart - 1])) segmentStart -= 1;
    let start = Math.max(segmentStart, terminatorStart - 400, previousEnd);
    while (start < terminatorStart && /\s/u.test(text[start])) start += 1;
    if (start > terminatorStart) {
      previousEnd = terminatorEnd;
      continue;
    }
    const end = terminatorEnd;
    // Text between two matched runs (a line without a full stop, a bullet, a
    // heading, a URL whose terminator is more than 400 chars away) is not
    // matched at all. Adding only the matched runs let those words fall
    // through the gap: a document like "A. B\nC. D" lost "B" from its sentence
    // spans entirely, so sentence-level stats counted 3 of 4 words. Treat
    // each gap as its own sentence so every token appears in exactly one span.
    if (start > consumedTo) {
      // A 400-char-capped match can begin mid-word, leaving the head of a long
      // sentence in the gap. When a token straddles the boundary, the gap and
      // the match are one sentence, so extend the match back to the gap start.
      let boundary = tokenIndex;
      while (boundary < tokens.length && tokens[boundary].end <= start) boundary += 1;
      const straddles = boundary < tokens.length && tokens[boundary].start < start;
      if (straddles) {
        addSpan(consumedTo, end);
      } else {
        addSpan(consumedTo, start);
        addSpan(start, end);
      }
    } else {
      addSpan(start, end);
    }
    consumedTo = end;
    previousEnd = end;
  }

  // Whatever follows the last terminator is a sentence in its own right.
  const tailStart = text.slice(consumedTo).search(/\S/u);
  if (tailStart >= 0) {
    const start = consumedTo + tailStart;
    addSpan(start, text.length);
  }
  return mergeAbbreviationSpans(text, spans);
}

export function parseDocument(text: string): ParsedDocument {
  const tokens = tokensIn(text);
  const sentences = sentenceSpans(text, tokens);
  const paragraphs: ParsedDocument["paragraphs"] = [];
  let cursor = 0;
  let tokenCursor = 0;
  for (const paragraph of text.split(/\n\s*\n/gu)) {
    const start = text.indexOf(paragraph, cursor);
    cursor = Math.max(cursor, start + paragraph.length);
    if (!paragraph.trim() || start < 0) continue;
    const end = start + paragraph.length;
    while (tokenCursor < tokens.length && tokens[tokenCursor].end <= start) tokenCursor += 1;
    const paragraphTokens: Token[] = [];
    while (tokenCursor < tokens.length && tokens[tokenCursor].end <= end) {
      paragraphTokens.push(tokens[tokenCursor]);
      tokenCursor += 1;
    }
    paragraphs.push({ text: paragraph, start, end, tokens: paragraphTokens });
  }
  const frequencies = new Map<string, number>();
  for (const token of tokens) frequencies.set(token.lower, (frequencies.get(token.lower) ?? 0) + 1);
  return {
    text,
    tokens,
    sentences,
    paragraphs,
    frequencies,
    sentenceLengths: sentences.map((sentence) => sentence.tokens.length),
    paragraphLengths: paragraphs.map((paragraph) => paragraph.tokens.length),
  };
}

export const analyzeDocument = parseDocument;
