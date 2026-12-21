import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { describeDiff, diffText } from "../lib/text-diff.ts";

const historyUrl = new URL("../components/draftwise/VersionHistoryView.tsx", import.meta.url);

async function readHistory() {
  return readFile(historyUrl, "utf8");
}

test("the comparison status region is mounted before the preview conditional", async () => {
  const history = await readHistory();
  const rootStart = history.indexOf('return <section className="full-view">');
  assert.ok(rootStart >= 0, "the history root should be readable");
  const previewStart = history.indexOf("{preview ? (", rootStart);
  assert.ok(previewStart > rootStart, "the preview conditional should be readable");
  const beforePreview = history.slice(rootStart, previewStart);
  assert.ok(
    beforePreview.includes('<span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{diffSummary}</span>'),
    "the polite listener must exist while the preview is closed, not mount with its text",
  );
});

test("the visible comparison is not a second live region", async () => {
  const history = await readHistory();
  assert.doesNotMatch(history, /<span className="history-diff-summary" role="status"/u);
  assert.ok(
    history.includes('<span className="history-diff-summary" aria-hidden="true">{diffSummary}</span>'),
    "the visible summary should be hidden from the accessibility tree while the mounted listener speaks it",
  );
});

test("the shared summary is empty when closed and uses the real diff wording when open", async () => {
  const history = await readHistory();
  const declaration = history.match(/const diffSummary = (diff \? describeDiff\(diff\) : "");/u);
  assert.ok(declaration, "one derived summary should feed both the visible text and the listener");
  const readSummary = new Function(
    "diff",
    "describeDiff",
    `"use strict"; return (${declaration[1]});`,
  );
  assert.equal(readSummary(null, describeDiff), "", "a closed preview must not announce invisible content");
  const changed = diffText("The report was sent yesterday.", "The report was sent today.");
  assert.equal(readSummary(changed, describeDiff), "1 change · +1 word · −1 word");
  const identical = diffText("Same draft.", "Same draft.");
  assert.equal(readSummary(identical, describeDiff), "This version is identical to the current draft.");
});

test("both comparison surfaces use the same derived wording", async () => {
  const history = await readHistory();
  assert.equal((history.match(/\{diffSummary\}/gu) ?? []).length, 2);
  assert.equal((history.match(/describeDiff\(diff\)/gu) ?? []).length, 1);
});

test("the existing preview conditional and comparison wording remain intact", async () => {
  const history = await readHistory();
  assert.match(history, /\{preview \? \(/u);
  assert.match(history, /className="history-diff-summary"/u);
  assert.equal(
    describeDiff(diffText("The report was sent yesterday.", "The report was sent today.")),
    "1 change · +1 word · −1 word",
  );
  assert.equal(describeDiff(diffText("Same draft.", "Same draft.")), "This version is identical to the current draft.");
});
