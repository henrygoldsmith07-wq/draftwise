import assert from "node:assert/strict";
import test from "node:test";
import { canApplyRewritePreview, canCopyRewritePreview, canRetryRewritePreview, createRewriteRetryArgs, rewritePreviewForDocument, rewritePreviewForDraft, STALE_REWRITE_MESSAGE } from "../lib/rewrite-retry.ts";
import { ProviderError, rewriteWithProvider } from "../packages/ai/src/index.ts";

const settings = { provider: "openai-compatible", baseUrl: "https://example.com/v1", model: "test-model", apiKey: "key", temperature: 0.2, maxTokens: 900, customHeaders: "" };
const goals = { audience: "technical", intent: "explain", tone: "professional" };
const style = { dialect: "en-GB", personalDictionary: [], names: [], ignoredWords: [], ignoredRuleIds: [], preferredTerminology: {}, oxfordComma: true, allowContractions: true, passiveVoiceSensitivity: "normal", preferredSentenceLength: "balanced", blockedWords: [] };

test("rewrite retry preserves the exact instruction and original context", () => {
  const instructions = [
    ["Improve", "Improve writing while preserving meaning"],
    ["Shorten", "Shorten without losing facts"],
    ["Formal", "Make more formal and professional"],
    ["Custom rewrite", "Rewrite this for a skeptical CTO without changing the API names"],
  ];
  for (const [label, instruction] of instructions) {
    const preview = { label, instruction, original: "Use the Draftwise API.", selection: { start: 4, end: 25 }, goals, style, aiEnabled: true, documentId: "doc-1", replacement: "Use Draftwise's API.", alternatives: [], explanation: "", source: "ai" };
    const retry = createRewriteRetryArgs(preview, settings);
    assert.equal(retry.instruction, instruction);
    assert.deepEqual(retry.goals, goals);
    assert.deepEqual(retry.style, style);
    assert.deepEqual(retry.selection, preview.selection);
    assert.equal(retry.text, preview.original);
    assert.equal(retry.documentId, "doc-1", "retry must stay in the originating document");
  }
});

test("rewrite previews are exposed only in their originating document", () => {
  const preview = { documentId: "doc-a", original: "Same text", replacement: "Changed text" };
  assert.equal(rewritePreviewForDocument(preview, "doc-a"), preview);
  assert.equal(rewritePreviewForDocument(preview, "doc-b"), null, "identical text must not make another document the owner");
  assert.equal(rewritePreviewForDocument({ ...preview, documentId: "" }, "doc-a"), null, "an empty id fails closed");
  assert.equal(rewritePreviewForDocument({ ...preview, documentId: undefined }, "doc-a"), null, "a missing id fails closed");
  assert.equal(rewritePreviewForDocument(preview, ""), null, "an empty active id fails closed");
  assert.equal(rewritePreviewForDocument(null, "doc-a"), null);
});

test("draft changes pause an applicable preview without discarding its wording", () => {
  const base = {
    original: "cat",
    selection: { start: 4, end: 7 },
    replacement: "writer's wording",
    suggested: "dog",
  };
  const unchanged = rewritePreviewForDraft(base, "the cat sat");
  assert.equal(unchanged, base);
  assert.equal(canApplyRewritePreview(unchanged), true);

  for (const draft of ["the  cat sat", "the caat sat"]) {
    const stale = rewritePreviewForDraft(base, draft);
    assert.equal(stale.staleMessage, STALE_REWRITE_MESSAGE);
    assert.equal(stale.replacement, "writer's wording", "hand-edited wording survives the derived pause");
    assert.equal(canApplyRewritePreview(stale), false);
    assert.equal(canCopyRewritePreview(stale), true, "the wording remains rescuable");
    assert.equal(canRetryRewritePreview(stale), false, "retry cannot overwrite the wording");
  }

  assert.equal(rewritePreviewForDraft(base, "the cat sat quietly"), base, "a later edit does not move the stored passage");
  assert.equal(rewritePreviewForDraft(null, "the  cat sat"), null);
});

test("draft pause survives invalid edits without blocking a safe retry", () => {
  const base = { original: "cat", selection: { start: 4, end: 7 }, replacement: "dog" };
  for (const preview of [
    { ...base, loading: true, replacement: "" },
    { ...base, failed: true },
    { ...base, staleMessage: "Existing explanation" },
  ]) {
    assert.equal(rewritePreviewForDraft(preview, "the  cat sat"), preview);
  }

  for (const preview of [{ ...base, replacement: "" }, { ...base, replacement: "cat" }]) {
    const stale = rewritePreviewForDraft(preview, "the  cat sat");
    assert.equal(stale.staleMessage, STALE_REWRITE_MESSAGE, "clearing wording does not hide the draft mismatch");
    assert.equal(stale.replacement, preview.replacement);
    assert.equal(canApplyRewritePreview(stale), false);
    assert.equal(canRetryRewritePreview(stale), true, "there is no valid wording for retry to discard");
  }
});

test("provider-failure previews retain retry context", () => {
  const preview = { label: "Custom rewrite", instruction: "Keep the legal terms and shorten this", original: "A long contract sentence.", selection: { start: 0, end: 25 }, goals, style, aiEnabled: true, replacement: "A long contract sentence.", alternatives: [], explanation: "The provider is unavailable.", source: "local" };
  const retry = createRewriteRetryArgs(preview, settings);
  assert.equal(retry.instruction, "Keep the legal terms and shorten this");
  assert.equal(retry.aiEnabled, true);
});

test("AI rewrite success receives each preset and custom instruction unchanged", async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.messages[1].content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replacement: "A clearer sentence.", alternatives: [], explanation: "Preserved the meaning." }) } }] }), { status: 200 });
  };
  try {
    for (const instruction of ["Improve clarity", "Shorten without losing facts", "Make it formal", "Rewrite this for a skeptical CTO without changing API names"]) {
      const result = await rewriteWithProvider({ text: "A sentence.", instruction, goals, preferences: style }, settings);
      assert.equal(result.source, "ai");
    }
    for (const instruction of ["Improve clarity", "Shorten without losing facts", "Make it formal", "Rewrite this for a skeptical CTO without changing API names"]) assert.ok(seen.some((prompt) => prompt.includes(`Instruction: ${instruction}`)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AI provider failure remains an explicit retryable failure", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("provider unavailable"); };
  try {
    await assert.rejects(() => rewriteWithProvider({ text: "A sentence.", instruction: "Shorten this", goals, preferences: style }, settings), (error) => error instanceof ProviderError && error.code === "cors");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("failed or unchanged rewrite previews cannot be applied", () => {
  assert.equal(canApplyRewritePreview({ original: "Keep this.", replacement: "Keep this.", failed: true }), false);
  assert.equal(canApplyRewritePreview({ original: "Keep this.", replacement: "Keep this." }), false);
  assert.equal(canApplyRewritePreview({ original: "Keep this.", replacement: "", loading: true }), false);
  assert.equal(canApplyRewritePreview({ original: "Keep this.", replacement: "Use this." }), true);
});

test("a preview whose draft moved on cannot be applied but stays copyable", () => {
  // Applying at stale offsets could corrupt the draft, so the apply is paused...
  const stale = { original: "Keep this.", replacement: "Use this.", staleMessage: "The draft changed since this preview." };
  assert.equal(canApplyRewritePreview(stale), false);
  // ...but copying is read-only, so the writer can still rescue wording they
  // edited by hand instead of watching it discarded with the preview.
  assert.equal(canCopyRewritePreview(stale), true);
  assert.equal(canCopyRewritePreview({ original: "Keep this.", replacement: "Use this." }), true);
  assert.equal(canCopyRewritePreview({ original: "Keep this.", replacement: "", staleMessage: "x" }), false);
  assert.equal(canCopyRewritePreview({ original: "Keep this.", replacement: "Use this.", loading: true }), false);
  assert.equal(canCopyRewritePreview({ original: "Keep this.", replacement: "Use this.", failed: true }), false);
});

test("retry remains available normally but cannot replace a stale or loading preview", () => {
  const ordinary = { original: "Keep this.", replacement: "Use this." };
  assert.equal(canRetryRewritePreview(ordinary), true);
  assert.equal(canRetryRewritePreview({ ...ordinary, failed: true }), true);
  assert.equal(canRetryRewritePreview({ ...ordinary, loading: true }), false);
  // A stale preview may hold wording edited by hand. Retry starts a fresh
  // loading state, so it must not replace that wording behind the writer.
  assert.equal(canRetryRewritePreview({ ...ordinary, replacement: "Hand-edited wording", staleMessage: "The draft changed." }), false);
});
