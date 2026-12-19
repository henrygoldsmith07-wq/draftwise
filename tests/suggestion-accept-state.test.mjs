import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { buildSuggestionState } from "../lib/suggestions.ts";
import { DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const viewUrl = new URL("../components/draftwise/EditorPrimitives.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

test("a real review-only finding reaches the card without an automatic replacement", () => {
  const text = "This is really clear.";
  const goals = { audience: "general", intent: "inform", tone: "neutral" };
  const analysis = analyzeLocally(text, DEFAULT_STYLE_PREFERENCES, goals);
  const state = buildSuggestionState({
    issues: analysis.issues,
    goals,
    style: DEFAULT_STYLE_PREFERENCES,
    dismissedKeys: [],
    text,
  });
  const finding = state.displayed.find((issue) => issue.ruleId === "conciseness-filler");
  assert.ok(finding, "the real analyser should display the filler finding");
  assert.equal(finding.original, "really");
  assert.equal(finding.replacement, "");
  assert.equal(finding.title, "Possible filler word");
});

test("review-only suggestions use static guidance and real replacements keep Accept", async () => {
  const source = await readFile(viewUrl, "utf8");
  const helper = section(source, "function SuggestionAcceptAction", "export function SuggestionCard");
  assert.ok(helper, "the accept action should have one semantic renderer");
  assert.match(helper, /const canAccept = Boolean\(issue\.replacement && issue\.replacement !== issue\.original\);/u);

  const staticBranch = section(helper, "if (!canAccept)", "return <Button");
  assert.match(staticBranch, /return <span className="suggestion-review-action">No automatic change; review the wording\.<\/span>/u);
  assert.doesNotMatch(staticBranch, /<Button|disabled|onClick=|title=/u,
    "a review-only finding must not render a dead button or tooltip-only explanation");

  const buttonStart = helper.indexOf("return <Button");
  const buttonBranch = buttonStart >= 0 ? helper.slice(buttonStart) : "";
  assert.match(buttonBranch, /onClick=\{onAccept\}/u);
  assert.match(buttonBranch, /<Check size=\{14\} aria-hidden="true" \/> Accept/u);
  assert.doesNotMatch(buttonBranch, /disabled/u, "a real replacement keeps the existing enabled action");
  assert.match(source, /<SuggestionAcceptAction issue=\{issue\} onAccept=\{onAccept\} \/>/u);
  assert.doesNotMatch(source, /disabled=\{!issue\.replacement \|\| issue\.replacement === issue\.original\}/u);
});

test("review-only guidance wraps instead of clipping at narrow widths", async () => {
  const css = await readFile(cssUrl, "utf8");
  const actions = css.match(/\.suggestion-actions \{([^}]*)\}/u);
  assert.ok(actions, "the suggestion action row should exist");
  assert.match(actions[1], /flex-wrap: wrap/u);

  const note = css.match(/\.suggestion-review-action \{([^}]*)\}/u);
  assert.ok(note, "the static review guidance needs its own readable layout rule");
  assert.match(note[1], /max-width: 100%/u);
  assert.match(note[1], /white-space: normal/u);
  assert.match(note[1], /overflow-wrap: anywhere/u);
  assert.doesNotMatch(note[1], /display:\s*none|visibility:\s*hidden/u);
});
