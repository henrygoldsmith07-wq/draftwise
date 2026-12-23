import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { buildDocumentOutline } from "../packages/grammar/src/outline.ts";
import { contractFormal, expandContraction, expandContractions, isContraction } from "../packages/grammar/src/contractions.ts";
import { rewriteWithProvider } from "../packages/ai/src/index.ts";
import { rewriteActionsFor } from "../lib/rewrite-actions.ts";
import { DEFAULT_GOALS, DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const formalStyle = { ...DEFAULT_STYLE_PREFERENCES, allowContractions: false };
const settings = { provider: "openai-compatible", baseUrl: "https://example.com/v1", model: "test-model", apiKey: "", temperature: 0.2, maxTokens: 900, customHeaders: "" };
const goals = { audience: "general", intent: "inform", tone: "neutral" };

function contractionIssues(text, style = formalStyle) {
  return analyzeLocally(text, style).issues.filter((issue) => issue.ruleId === "style-contractions");
}

function multiTopicDraft(extra = "") {
  return [
    `The finance team reviewed the quarterly budget and found that spending on travel had fallen well below forecast. Their forecast assumed two overseas conferences, but the finance director's approval arrived after both events had been cancelled, so the travel line stayed unspent for the whole period.${extra}`,
    "Revenue from subscriptions grew steadily while costs for hosting remained flat across every region. The treasurer's report notes that cash reserves now cover six months of operating expenses, which the board considers adequate for the coming year and for any unexpected shortfall.",
    "Auditors will examine the ledger next month and have asked for receipts covering every transaction above the threshold. The accountant's schedule already lists each item with its supporting document, so the audit should proceed without delay and close before the end of the quarter.",
    "The budget committee also approved a small contingency fund for legal advice. Its chair's summary explains that the fund covers external counsel only when a contract dispute cannot be settled internally within thirty days.",
    "Engineers deployed the new search service across three regions and monitored latency for a full week. The service's response time stayed under the target during peak traffic, and no customer reported a failure while the rollout was in progress.",
    "Database replication lag briefly exceeded the alert threshold on Tuesday morning. The on-call engineer's notes show that a backlog of writes cleared within minutes once the queue was drained and the replica caught up with the primary.",
    "Capacity planning for next year assumes a twenty percent increase in requests. The platform team's model accounts for seasonal spikes and recommends adding two nodes before the holiday period so that headroom stays comfortable through the winter.",
    "Engineers also rewrote the deployment runbook so that a new joiner can follow it without asking for help. The runbook's checklist now covers rollback steps, health checks, and the exact dashboard that shows whether traffic has shifted.",
    "Marketing launched a campaign across social channels and measured sign-ups for fourteen days. The campaign's conversion rate beat the previous benchmark by a wide margin, largely because the landing page loaded faster and the sign-up form asked for fewer fields.",
    "Writers produced twelve articles about the product's newest features and published them on a weekly schedule. Readers' comments were mostly positive, though several asked for more detailed examples and clearer screenshots of the editor.",
    "The brand's visual identity was refreshed with a simpler palette and clearer typography. Designers' feedback suggests the new look reads better on small screens and in dark mode, and the style guide now documents every colour and type choice.",
    "The marketing team also tested two email subject lines against a small sample of subscribers. The shorter subject's open rate was higher, so the team adopted it for the next newsletter and will test a third variant in January.",
  ].join("\n\n");
}

test("the style rule flags every contraction, not just the six it used to know", () => {
  const text = "I've finished, and they're ready. It'll be fine, but let's check: he hasn't called, and we mustn't wait. She'd know, and you'll see.";
  const issues = contractionIssues(text);
  assert.deepEqual(issues.map((issue) => issue.original), ["I've", "they're", "It'll", "let's", "hasn't", "mustn't", "She'd", "you'll"]);
  assert.deepEqual(issues.map((issue) => issue.replacement), ["I have", "they are", "It will", "let us", "has not", "must not", "She would", "you will"]);
});

test("ambiguous contractions expand from the words that follow them", () => {
  const cases = [
    ["It's been a long day.", "It has"],
    ["It's a long day.", "It is"],
    ["It's done.", "It is"],
    ["It's started.", "It has"],
    ["It's made of wood.", "It is"],
    ["It's known for speed.", "It is"],
    ["He's finished the report.", "He has"],
    ["He's finished.", "He is"],
    ["He's tired.", "He is"],
    ["He's based in Leeds.", "He is"],
    ["He's used to it.", "He is"],
    ["He's prepared to go.", "He is"],
    ["He's prepared the report.", "He has"],
    ["He's supposed to call.", "He is"],
    ["He's never been late.", "He has"],
    ["He's never late.", "He is"],
    ["He's just finished.", "He has"],
    ["He's just a friend.", "He is"],
    ["He's already left.", "He has"],
    ["He's already here.", "He is"],
    ["He's still not finished.", "He has"],
    ["He's still working.", "He is"],
    ["He's not allowed to go.", "He is"],
    ["He's not expected to win.", "He is"],
    ["He's not finished.", "He has"],
    ["He's not here.", "He is"],
    ["He's made a mistake.", "He has"],
    ["He's made of steel.", "He is"],
    ["He's known the answer.", "He has"],
    ["He's taken the book.", "He has"],
    ["He's taken to it.", "He is"],
    ["He's begun to understand.", "He has"],
    ["He's decided to leave.", "He has"],
    ["He's closed the door.", "He has"],
    ["He's closed.", "He is"],
    ["He's opened the door.", "He has"],
    ["He's started the engine.", "He has"],
    ["He's worked hard.", "He has"],
    ["He's lived here.", "He has"],
    ["He's listed.", "He is"],
    ["He's expected.", "He is"],
    ["He's organized.", "He is"],
    ["She'd know.", "She would"],
    ["She'd finished.", "She had"],
    ["She'd been there.", "She had"],
    ["She'd never been.", "She had"],
    ["She'd never like it.", "She would"],
    ["She'd rather go.", "She would"],
    ["She'd already left.", "She had"],
    ["She'd just finished.", "She had"],
    ["She'd not finished.", "She had"],
    ["I'd like it.", "I would"],
    ["I'd finished.", "I had"],
    ["They'd gone.", "They had"],
    ["We'd finished.", "We had"],
    ["It'd be nice.", "It would"],
    ["It'd been nice.", "It had"],
    ["That's been done.", "That has"],
    ["There's been a mistake.", "There has"],
    ["What's happened?", "What has"],
    ["Who's done it?", "Who has"],
    ["Where's he gone?", "Where is"],
  ];
  for (const [sentence, expected] of cases) {
    const issues = contractionIssues(sentence);
    assert.equal(issues.length, 1, `expected one contraction issue in: ${sentence}`);
    assert.equal(issues[0].replacement, expected, `wrong expansion in: ${sentence}`);
  }
});

test("possessives and allowed contractions are not flagged as style-contractions", () => {
  const possessiveOnly = "The director's report, the committee's reasoning and the team's plan were all reviewed.";
  assert.deepEqual(contractionIssues(possessiveOnly), []);
  assert.deepEqual(contractionIssues("I've finished, and they're ready.", DEFAULT_STYLE_PREFERENCES), []);
});

test("the outline contraction note counts contractions, not possessives", () => {
  const possessiveDraft = multiTopicDraft();
  const { stats } = analyzeLocally(possessiveDraft, formalStyle, DEFAULT_GOALS);
  const outline = buildDocumentOutline(possessiveDraft, stats, undefined, { goals: DEFAULT_GOALS, preferences: formalStyle });
  assert.ok(outline.sections.length >= 3, "the fixture must produce enough sections for the preference note");
  assert.equal(outline.notes.some((note) => note.id === "note-pref-contractions"), false, "possessives alone must not be reported as contractions");

  const contractionDraft = multiTopicDraft(" I've checked it, and they're ready.");
  const contractionStats = analyzeLocally(contractionDraft, formalStyle, DEFAULT_GOALS).stats;
  const contractionOutline = buildDocumentOutline(contractionDraft, contractionStats, undefined, { goals: DEFAULT_GOALS, preferences: formalStyle });
  const note = contractionOutline.notes.find((entry) => entry.id === "note-pref-contractions");
  assert.ok(note, "real contractions should still raise the preference note");
  assert.match(note.detail, /contains 2 contractions/u);
});

test("local formal rewrites expand the full contraction set and keep case and curly apostrophes", async () => {
  const text = "I've finished, and they're ready. It'll be fine, but let's check: he hasn't called, and we mustn't wait. She'd know, and you'll see.";
  const result = await rewriteWithProvider(
    { text, instruction: "Expand contractions into their full forms for a formal tone; change as little else as possible", goals, preferences: formalStyle },
    settings,
  );
  assert.equal(result.source, "local");
  assert.equal(result.replacement, "I have finished, and they are ready. It will be fine, but let us check: he has not called, and we must not wait. She would know, and you will see.");

  const curly = await rewriteWithProvider(
    { text: "I’ve finished, and we’re ready. It’s been a long day.", instruction: "Make this formal.", goals, preferences: formalStyle },
    settings,
  );
  assert.equal(curly.replacement, "I have finished, and we are ready. It has been a long day.");

  const shouting = await rewriteWithProvider(
    { text: "DON'T WAIT. IT'S DONE.", instruction: "Make this formal.", goals, preferences: formalStyle },
    settings,
  );
  assert.equal(shouting.replacement, "DO NOT WAIT. IT IS DONE.");
});

test("local casual rewrites contract formal wording, including through the casual actions", async () => {
  const text = "We cannot wait, and I have finished. It is ready, but they are not here.";
  const casualGoals = { audience: "casual", intent: "inform", tone: "casual" };
  const actions = rewriteActionsFor(text, casualGoals, DEFAULT_STYLE_PREFERENCES);
  for (const label of ["Make more natural", "Make warmer"]) {
    const action = actions.find((candidate) => candidate.label === label);
    assert.ok(action, `expected the ${label} action`);
    const result = await rewriteWithProvider({ text, instruction: action.instruction, goals: casualGoals, preferences: DEFAULT_STYLE_PREFERENCES }, settings);
    assert.equal(result.replacement, "We can't wait, and I've finished. It's ready, but they aren't here.", `${label} should contract the formal wording locally`);
  }

  const direct = await rewriteWithProvider(
    { text: "I have not seen it, and she has not called. He has finished the report. I have to go.", instruction: "Make this casual.", goals: casualGoals, preferences: DEFAULT_STYLE_PREFERENCES },
    settings,
  );
  assert.equal(direct.replacement, "I haven't seen it, and she hasn't called. He's finished the report. I have to go.");
});

test("a formal rewrite is not undone by the word natural in its instruction", async () => {
  const text = "I can't rest, and we won't wait.";
  const formalGoals = { audience: "professional", intent: "inform", tone: "formal" };
  const action = rewriteActionsFor(text, formalGoals, DEFAULT_STYLE_PREFERENCES).find((candidate) => candidate.label === "Make more formal");
  assert.ok(action);
  const result = await rewriteWithProvider({ text, instruction: action.instruction, goals: formalGoals, preferences: DEFAULT_STYLE_PREFERENCES }, settings);
  assert.equal(result.replacement, "I cannot rest, and we will not wait.");
});

test("explain more simply uses the local simplification fallback", async () => {
  const text = "We should utilize the new process and commence the review.";
  const action = rewriteActionsFor(text, { audience: "general", intent: "explain", tone: "neutral" }, DEFAULT_STYLE_PREFERENCES).find((candidate) => candidate.label === "Explain more simply");
  assert.ok(action);
  const result = await rewriteWithProvider({ text, instruction: action.instruction, goals, preferences: DEFAULT_STYLE_PREFERENCES }, settings);
  assert.equal(result.replacement, "We should use the new process and start the review.");
});

test("contraction helpers agree on membership and expansion", () => {
  assert.equal(isContraction("I’ve"), true);
  assert.equal(isContraction("director's"), false);
  assert.equal(expandContraction("can’t"), "cannot");
  assert.equal(expandContraction("I'VE"), "I HAVE");
  assert.equal(expandContraction("i'm"), "I am");
  assert.equal(expandContraction("director's"), null);
  assert.equal(expandContractions("We're sure it's fine."), "We are sure it is fine.");
  assert.equal(contractFormal("It is not ready, and they have not finished."), "It isn't ready, and they haven't finished.");
});
