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

test("repeated findings can require individual review instead of one bulk edit", () => {
  const text = "This is very very important. This is very very clear.";
  const goals = { audience: "general", intent: "inform", tone: "neutral" };
  const analysis = analyzeLocally(text, DEFAULT_STYLE_PREFERENCES, goals);
  const state = buildSuggestionState({
    issues: analysis.issues,
    goals,
    style: DEFAULT_STYLE_PREFERENCES,
    dismissedKeys: [],
    text,
  });
  const group = state.groups.find((candidate) => candidate.key === "style-intensifier:very");
  assert.ok(group, "the real analyser should produce a repeated intensifier group");
  const count = group.members.reduce((total, member) => total + 1 + (member.groupedCount ?? 0), 0);
  assert.ok(count > 1, "the group should represent multiple occurrences");
  assert.equal(group.safeToApplyAll, false, "empty replacements must not enable bulk apply");
});

test("unsafe group guidance is visible static text and safe bulk apply remains a button", async () => {
  const source = await readFile(viewUrl, "utf8");
  const helper = section(source, "function GroupApplyAction", "export function SuggestionCard");
  assert.ok(helper, "group apply should have one semantic renderer");

  const unsafe = section(helper, "if (!groupActions.safeToApplyAll)", "return <button");
  assert.match(unsafe, /<div className="suggestion-group-review">/u);
  assert.match(unsafe, /Review one by one/u);
  assert.match(unsafe, /No single replacement is safe for every occurrence/u);
  assert.doesNotMatch(unsafe, /<button|disabled|title=|onClick=/u,
    "a group without one safe replacement must not render a dead button or tooltip-only explanation");

  const safeStart = helper.indexOf("return <button");
  const safe = safeStart >= 0 ? helper.slice(safeStart) : "";
  assert.match(safe, /onClick=\{groupActions\.onApplyAll\}/u);
  assert.match(safe, /Replace all \{groupActions\.count\}/u);
  assert.doesNotMatch(safe, /disabled/u, "safe bulk apply should remain available");

  assert.match(source, /onClick=\{onAccept\}/u, "individual Accept must remain unchanged");
  assert.match(source, /onClick=\{onDismiss\}/u, "individual Ignore must remain unchanged");
  assert.match(source, /onClick=\{groupActions\.onDismissAll\}/u, "Dismiss all must remain unchanged");
  assert.doesNotMatch(source, /disabled=\{!groupActions\.safeToApplyAll\}/u);
});

test("the individual-review explanation wraps instead of clipping at narrow widths", async () => {
  const css = await readFile(cssUrl, "utf8");
  const row = css.match(/\.suggestion-group-actions \{([^}]*)\}/u);
  assert.ok(row, "the group action row should exist");
  assert.match(row[1], /flex-wrap: wrap/u);

  const note = css.match(/\.suggestion-group-review \{([^}]*)\}/u);
  assert.ok(note, "the static review note needs its own layout rule");
  assert.match(note[1], /flex-wrap: wrap/u);
  assert.match(note[1], /min-width: 0/u);
  assert.doesNotMatch(note[1], /display:\s*none|visibility:\s*hidden/u);

  const detail = css.match(/\.suggestion-group-review small \{([^}]*)\}/u);
  assert.ok(detail, "the explanation should have a readable wrapping rule");
  assert.match(detail[1], /flex-basis: 100%/u);
  assert.match(detail[1], /white-space: normal/u);
  assert.match(detail[1], /overflow-wrap: anywhere/u);
  assert.match(detail[1], /line-height: 1\.45/u);
});
