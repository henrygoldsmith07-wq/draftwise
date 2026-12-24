import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally, analyzeLocallyIncremental, detectChangedRange } from "../packages/grammar/src/index.ts";
import { parseDocument } from "../packages/grammar/src/parser.ts";

const sentences = (text) => parseDocument(text).sentences.map((sentence) => sentence.text);

test("the linear sentence scan keeps the same spans as the bounded pattern", () => {
  const cases = [
    ["First sentence here. Second one follows! Is this a third? Yes it is.", ["First sentence here.", "Second one follows!", "Is this a third?", "Yes it is."]],
    ["No terminator here", ["No terminator here"]],
    ["The meeting is at 9 a.m. tomorrow.", ["The meeting is at 9 a.m. tomorrow."]],
    ["We visited Washington, D.C. last week.", ["We visited Washington, D.C. last week."]],
    ["He works for the B.B.C. in London.", ["He works for the B.B.C. in London."]],
    ["She earned a Ph.D. in physics.", ["She earned a Ph.D. in physics."]],
    ["The U.S. economy grew last year.", ["The U.S. economy grew last year."]],
    ["The file is report.txt. next sentence", ["The file is report.txt.", "next sentence"]],
    ["A. B\nC. D", ["A. B\n", "C.", "D"]],
    ["Hello. .", ["Hello.", "."]],
    ["Hello... World!", ["Hello...", "World!"]],
    ["Wait?! Really?!", ["Wait?!", "Really?!"]],
    ["   Leading spaces. Next.", ["Leading spaces.", "Next."]],
    ["Line one\nLine two. Line three\nLine four.", ["Line one\n", "Line two. Line three\n", "Line four."]],
    ["Multiple dots.... Next sentence.", ["Multiple dots....", "Next sentence."]],
    ["Ellipsis… Next sentence.", ["Ellipsis…", "Next sentence."]],
    ["Trailing spaces after terminator.   Next.", ["Trailing spaces after terminator.", "Next."]],
    ["CRLF line\r\nNext sentence.", ["CRLF line\r\n", "Next sentence."]],
    ["Tab\tafter.\tNext.", ["Tab\tafter.", "Next."]],
    ["Emoji 😀. Next sentence.", ["Emoji 😀.", "Next sentence."]],
    ["The report (see fig. 2) is clear. Next.", ["The report (see fig.", "2) is clear.", "Next."]],
    ["He said \"Stop.\" Then he left.", ["He said \"Stop.\" Then he left."]],
    ["No space after dot.Next sentence.", ["No space after dot.Next sentence."]],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(sentences(text), expected, text);
  }
});

test("the 400-character body cap still bounds a long sentence without losing its head", () => {
  for (const length of [399, 400, 401]) {
    const token = "x".repeat(length);
    assert.deepEqual(sentences(`${token}. y`), [`${token}.`, "y"], `length ${length}`);
  }
});

test("a long terminator-less run is parsed in linear time", () => {
  const small = "word ".repeat(2_000).trimEnd();
  const large = "word ".repeat(8_000).trimEnd();
  const elapsed = (work) => {
    const started = performance.now();
    work();
    return performance.now() - started;
  };
  const median = (work, runs = 3) => {
    elapsed(work);
    const samples = Array.from({ length: runs }, () => elapsed(work)).sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
  };
  const smallMs = median(() => parseDocument(small));
  const largeMs = median(() => parseDocument(large));
  // 4x the input: linear work grows ~4x, the old per-position 400-char scan grew ~16x.
  assert.ok(largeMs < Math.max(1_000, smallMs * 12), `parseDocument scaled badly: ${smallMs.toFixed(1)}ms -> ${largeMs.toFixed(1)}ms`);
  const doc = parseDocument(large);
  assert.equal(doc.sentences.length, 1);
  assert.equal(doc.sentences[0].text, large);
});

test("a long unpunctuated draft falls back to full analysis instead of analysing twice", () => {
  const vocabulary = ["writing", "editor", "draft", "reader", "sentence", "clarity", "local", "suggestion", "review", "document", "interface", "message", "project", "answer", "result"];
  const text = Array.from({ length: 4_000 }, (_, index) => index % 97 === 0 ? "repeatd" : vocabulary[index % vocabulary.length]).join(" ") + ".";
  const nextText = text.slice(0, Math.floor(text.length / 2)) + "x" + text.slice(Math.floor(text.length / 2));
  const previous = analyzeLocally(text);
  const incremental = analyzeLocallyIncremental(text, nextText, previous.issues, detectChangedRange(text, nextText));
  const full = analyzeLocally(nextText);
  assert.equal(incremental.diagnostics?.engine, "local", "a window covering the whole draft falls back to full analysis");
  const key = (result) => result.issues.map((issue) => `${issue.ruleId}@${issue.start}:${issue.original}`);
  assert.deepEqual(key(incremental), key(full));
  assert.equal(incremental.scores.clarity, full.scores.clarity);
});

test("a small edit in a punctuated draft still uses the incremental path", () => {
  const text = "The committee reviewed the evidence carefully. Several members suggested alternative approaches to the problem. The final decision was deferred. Everyone agreed that more data would help.\n\n".repeat(8);
  const nextText = text.replace("more data would help", "more detailed data would help");
  const previous = analyzeLocally(text);
  const incremental = analyzeLocallyIncremental(text, nextText, previous.issues, detectChangedRange(text, nextText));
  assert.equal(incremental.diagnostics?.engine, "incremental");
  const full = analyzeLocally(nextText);
  const key = (result) => result.issues.map((issue) => `${issue.ruleId}@${issue.start}:${issue.original}`);
  assert.deepEqual(key(incremental), key(full));
});
