import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { buildSuggestionState } from "../lib/suggestions.ts";
import { buildActionableInsights } from "../lib/insight-actions.ts";
import { DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const viewUrl = new URL("../components/draftwise/InsightsView.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

function insightsFor(text, targetLength) {
  const goals = { audience: "general", intent: "inform", tone: "neutral", targetLength };
  const style = DEFAULT_STYLE_PREFERENCES;
  const analysis = analyzeLocally(text, style, goals);
  const suggestions = buildSuggestionState({ issues: analysis.issues, goals, style, dismissedKeys: [], text });
  const actionable = buildActionableInsights({
    analysis,
    issues: analysis.issues,
    displayed: suggestions.displayed,
    report: suggestions.report,
    goals,
    style,
  });
  return { analysis, actionable };
}

test("length-goal guidance is a real note state without a jump target", () => {
  const short = insightsFor("This is seperate.", 300);
  assert.equal(short.analysis.stats.words, 3);
  assert.equal(short.actionable.nextAction?.family, "goal-length");
  assert.equal(short.actionable.nextAction?.target, undefined);
  assert.equal(short.actionable.nextAction?.label, "Expand towards your ~300-word target");
  assert.equal(short.actionable.nextAction?.reason, "This draft is 3 words against a target of 300.");

  const longText = `This is seperate. ${Array(500).fill("plain").join(" ")}`;
  const long = insightsFor(longText, 300);
  assert.ok(long.analysis.stats.words / 300 > 1.6);
  assert.equal(long.actionable.nextAction?.family, "goal-length");
  assert.equal(long.actionable.nextAction?.target, undefined);
  assert.equal(long.actionable.nextAction?.label, "Trim towards your ~300-word target");
});

test("only recommendations with a real target render as buttons", async () => {
  const source = await readFile(viewUrl, "utf8");
  const card = section(source, "function NextActionCard", "export function InsightsView");
  assert.ok(card, "the next action should have one semantic renderer");

  const staticBranch = section(card, "if (!target)", "return <button");
  assert.match(staticBranch, /return <div className="insights-next-action insights-next-action-static">\{content\}<\/div>/u);
  assert.doesNotMatch(staticBranch, /<button|disabled|title=|onClick=/u,
    "guidance without a passage must not render as a dead interactive control");

  const buttonStart = card.indexOf("return <button");
  const buttonBranch = buttonStart >= 0 ? card.slice(buttonStart) : "";
  assert.match(buttonBranch, /onClick=\{\(\) => onJump\(target\)\}/u);
  assert.match(buttonBranch, /className="insights-next-action"/u);
  assert.match(card, /\{target \? <em>Go to it <ArrowRight size=\{12\} \/><\/em> : null\}/u);
  assert.match(card, /\{action\.affectedCount > 1 \?/u);
  assert.match(source, /<NextActionCard action=\{actionable\.nextAction\} onJump=\{onJumpToIssue\} \/>/u);
  assert.doesNotMatch(source, /disabled=\{!actionable\.nextAction\.target\}/u);
});

test("static length guidance does not imitate a hover control", async () => {
  const css = await readFile(cssUrl, "utf8");
  assert.match(css, /button\.insights-next-action:hover \{/u,
    "only the actionable button should receive hover treatment");
  const staticRule = css.match(/\.insights-next-action-static \{([^}]*)\}/u);
  assert.ok(staticRule, "the static note needs its own cursor rule");
  assert.match(staticRule[1], /cursor: default/u);
  assert.doesNotMatch(staticRule[1], /opacity|display:\s*none|visibility:\s*hidden/u);
  assert.doesNotMatch(css, /\.insights-next-action:disabled/u);
});
