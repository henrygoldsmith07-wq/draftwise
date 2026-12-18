import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { scoreWriting } from "../packages/grammar/src/scoring.ts";
import { getWritingStats } from "../packages/grammar/src/statistics.ts";
import { sanitiseWorkspace, isWritingGoals } from "../lib/workspace-storage.ts";
import { sanitiseStoredDocument } from "../lib/documents.ts";
import { DEFAULT_GOALS, DEFAULT_WORKSPACE } from "../packages/types/src/index.ts";

const text = "The committee reviewed the proposal. It was clear and short.";
const stats = getWritingStats(text);
const goals = (readingLevel) => ({ ...DEFAULT_GOALS, readingLevel });

test("a reading-level goal adds target guidance without changing the score", () => {
  const baseline = scoreWriting(stats, [], DEFAULT_GOALS, text);
  const withTarget = scoreWriting(stats, [], goals("accessible"), text);
  assert.equal(withTarget.readability, baseline.readability);
  assert.equal(withTarget.overall, baseline.overall);
  assert.ok(withTarget.breakdown.readability.signals.some((signal) => /accessible reading target/u.test(signal)));
  assert.equal(baseline.breakdown.readability.signals.some((signal) => /reading target/u.test(signal)), false);
});

test("guidance says when the draft is easier or harder than the chosen band", () => {
  const dense = "The extraordinarily complicated dissemination of information necessitates considerable deliberation regarding subsequently implemented methodologies.";
  const denseStats = getWritingStats(dense);
  const accessible = scoreWriting(denseStats, [], goals("accessible"), dense);
  assert.ok(accessible.breakdown.readability.signals.some((signal) => /easier than your accessible target/u.test(signal)));
  const technical = scoreWriting(stats, [], goals("technical"), text);
  assert.ok(technical.breakdown.readability.signals.some((signal) => /harder than your technical target/u.test(signal)));
});

test("the normal analysis entry point carries the guidance", () => {
  const result = analyzeLocally(text, {}, goals("default"));
  assert.ok(result.scores.breakdown.readability.signals.some((signal) => /default reading target/u.test(signal)));
});

test("stored goals keep a valid reading level and drop an invalid one", () => {
  assert.equal(isWritingGoals(goals("technical")), true);
  assert.equal(isWritingGoals({ ...DEFAULT_GOALS, readingLevel: "genius" }), false);

  const workspace = sanitiseWorkspace(DEFAULT_WORKSPACE(), { ...DEFAULT_WORKSPACE(), goals: goals("accessible") });
  assert.equal(workspace.goals.readingLevel, "accessible");
  const invalid = sanitiseWorkspace(DEFAULT_WORKSPACE(), { ...DEFAULT_WORKSPACE(), goals: { ...DEFAULT_GOALS, readingLevel: "genius" } });
  assert.equal(invalid.goals.readingLevel, undefined);

  const stored = sanitiseStoredDocument({
    id: "doc-1", title: "T", draft: text, createdAt: 1, updatedAt: 1,
    goals: { ...DEFAULT_GOALS, readingLevel: "technical" },
  });
  assert.equal(stored?.goals?.readingLevel, "technical");
});
