import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const viewUrl = new URL("../components/draftwise/InsightsView.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

// The repo has no component harness. These source assertions pin the semantic
// distinction while the real keyboard, touch and screen-reader journey remains
// a parked browser check.
test("read-only score explanations are visible text, not disabled buttons", async () => {
  const source = await readFile(viewUrl, "utf8");
  const row = section(source, "function ScoreReasonRow", "export function InsightsView");
  assert.ok(row, "score reasons should have one semantic row renderer");

  const staticBranch = section(row, "if (reason.issues.length === 0) {", "return <button");
  assert.match(staticBranch, /return <div className="score-reason score-reason-static">/u);
  assert.match(staticBranch, /<span>\{reason\.label\}<\/span>/u);
  assert.match(staticBranch, /<small className="score-reason-detail">\{reason\.detail\}<\/small>/u,
    "the explanation must be visible in the page, not only in a title tooltip");
  assert.doesNotMatch(staticBranch, /disabled|title=|onClick=/u,
    "read-only guidance must not be a dead interactive control");

  assert.match(row, /return <button type="button" className="score-reason" onClick=\{\(\) => onJump\(reason\)\} title=\{reason\.detail\}>/u,
    "issue-backed reasons must remain actionable buttons");
  assert.match(row, /Review \{reason\.issues\.length\} \{reason\.issues\.length === 1 \? "issue" : "issues"\}/u);
  assert.match(source, /<ScoreReasonRow key=\{reason\.label\} reason=\{reason\} onJump=\{jumpToReason\} \/>/u);
  assert.doesNotMatch(source, /disabled=\{reason\.issues\.length === 0\}/u);
});

test("score explanation details wrap and static rows do not imitate hover controls", async () => {
  const css = await readFile(cssUrl, "utf8");
  const staticRule = css.match(/\.score-reason-static \{([^}]*)\}/u);
  assert.ok(staticRule, "static score reasons need their own layout rule");
  assert.match(staticRule[1], /cursor: default/u);
  assert.match(staticRule[1], /flex-wrap: wrap/u);

  const detailRule = css.match(/\.score-reason-detail \{([^}]*)\}/u);
  assert.ok(detailRule, "score explanation details need a readable wrapping rule");
  assert.match(detailRule[1], /flex-basis: 100%/u);
  assert.match(detailRule[1], /min-width: 0/u);
  assert.match(detailRule[1], /white-space: normal/u);
  assert.match(detailRule[1], /overflow-wrap: anywhere/u);
  assert.match(detailRule[1], /line-height: 1\.45/u);
  assert.doesNotMatch(detailRule[1], /display:\s*none|visibility:\s*hidden/u);

  assert.match(css, /button\.score-reason:hover \{/u,
    "only the actionable button should receive hover treatment");
  assert.doesNotMatch(css, /\.score-reason:not\(:disabled\):hover|\.score-reason:disabled/u);
});
