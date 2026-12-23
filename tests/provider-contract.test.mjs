import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import {
  analyzeWithProvider,
  fetchWithRetry,
  mapWithConcurrency,
  PROVIDER_CONCURRENCY,
  parseAnalysisIssues,
  parseAnalysisResponse,
  parseCustomHeaders,
  ProviderError,
  rewriteWithProvider,
  validateProviderUrl,
} from "../packages/ai/src/index.ts";
import { createAnalysisChunks } from "../packages/analysis/src/index.ts";
import { getAiReviewStatus, isAiCoverageConsistent } from "../packages/types/src/index.ts";
import { rewriteActionsFor } from "../lib/rewrite-actions.ts";

const settings = {
  provider: "openai-compatible",
  baseUrl: "https://example.com/v1",
  model: "test-model",
  apiKey: "test-key",
  temperature: 0.2,
  maxTokens: 900,
  customHeaders: "",
};

const goals = { audience: "general", intent: "inform", tone: "neutral" };

async function runChunkFailureCase(mode) {
  const originalFetch = globalThis.fetch;
  const text = Array.from({ length: 6 }, (_, index) => `Section ${index}. ${"context ".repeat(72)} repeatd${index}.`).join("\n\n");
  const expectedChunks = createAnalysisChunks(text, { maxChars: 500, contextWindow: 0 });
  assert.ok(expectedChunks.length >= 3);
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const payload = JSON.parse(init.body);
    const prompt = payload.messages[1].content;
    const chunkId = prompt.match(/Text for (chunk-[^:]+):/u)?.[1];
    const chunkIndex = expectedChunks.findIndex((chunk) => chunk.id === chunkId);
    const chunkText = prompt.split(/Text for chunk-[^:]+:\n/u)[1] || "";
    const marker = chunkText.match(/repeatd\d+/u)?.[0];
    calls.push({ chunkIndex, marker, failed: false });
    const shouldFail = mode === "all" || (mode === "first" && chunkIndex === 0) || (mode === "middle" && chunkIndex === 1) || (mode === "final" && chunkIndex === expectedChunks.length - 1) || (mode === "multiple" && chunkIndex % 2 === 1);
    calls[calls.length - 1].failed = shouldFail;
    if (shouldFail) throw new TypeError("simulated provider failure");
    const start = marker ? chunkText.indexOf(marker) : -1;
    const issues = marker && start >= 0 ? [{ start, end: start + marker.length, original: marker, replacement: marker.replace("repeatd", "repeated"), category: "spelling", severity: "high", confidence: 0.99, title: "Spelling", explanation: "Use the standard spelling." }] : [];
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues, tone: ["direct"], scores: {} }) } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await analyzeWithProvider(text, goals, settings, { maxChunkChars: 500, contextWindow: 0 });
    return { result, calls, text };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("AI review status prioritises active and failed phases before coverage exists", () => {
  assert.equal(getAiReviewStatus(undefined, true, true, "analysing"), "AI review in progress");
  assert.equal(getAiReviewStatus(undefined, true, true, "error"), "AI review encountered errors");
  assert.equal(getAiReviewStatus(undefined, false, true, "analysing"), "Local analysis only");
  assert.equal(getAiReviewStatus(undefined, true, false, "analysing"), "Local analysis only");
});

test("AI review status reports progress when coverage exists during analysis", () => {
  const coverage = { requestedChunks: 4, attemptedChunks: 4, successfulChunks: 2, failedChunks: 2, skippedChunks: 0 };
  assert.equal(getAiReviewStatus(coverage, true, true, "analysing"), "AI review in progress - 2/4 sections reviewed");
});

test("provider URL validation requires HTTPS except for localhost", () => {
  assert.equal(validateProviderUrl("https://example.com/v1").protocol, "https:");
  assert.equal(validateProviderUrl("http://localhost:4000/v1").hostname, "localhost");
  assert.throws(() => validateProviderUrl("http://example.com/v1"), (error) => error instanceof ProviderError && error.code === "insecure-url");
});

test("custom headers cannot override credential or transport headers", () => {
  const headers = parseCustomHeaders(JSON.stringify({
    "X-Trace": "test",
    Authorization: "bad",
    Cookie: "secret",
    "Content-Length": "1",
    "Content-Type": "text/plain",
    Origin: "https://attacker.example",
    "Transfer-Encoding": "chunked",
  }));
  assert.deepEqual(headers, { "X-Trace": "test" });
});

test("malformed provider issues are discarded while exact ranges survive", () => {
  const source = "This is repeatd.";
  const issues = parseAnalysisIssues({
    issues: [
      { start: 8, end: 15, original: "repeatd", replacement: "repeated", category: "spelling", severity: "high", confidence: 0.99, title: "Spelling", explanation: "Fix it." },
      { start: 0, end: 4, original: "wrong", replacement: "right", category: "spelling", severity: "high", title: "Unsafe", explanation: "Reject me." },
      { start: 0, end: 1, original: "T", replacement: "t", category: "unknown", severity: "low", title: "Unknown", explanation: "Reject me." },
    ],
  }, source);
  assert.equal(issues.length, 1);
  assert.equal(source.slice(issues[0].start, issues[0].end), issues[0].original);
});

test("provider issue parsing caps valid suggestion cardinality", () => {
  const source = "repeatd";
  const issue = { start: 0, end: 7, original: "repeatd", replacement: "repeated", category: "spelling", severity: "high", confidence: 0.99, ruleId: "spelling-common-typo", title: "Spelling", explanation: "Fix it." };
  const issues = parseAnalysisIssues({ issues: Array.from({ length: 400 }, () => ({ ...issue })) }, source, "chunk-0-7");
  assert.equal(issues.length, 250);
});

test("provider tone metadata is bounded and model score claims are ignored", () => {
  const source = "repeatd";
  const issue = { start: 0, end: 7, original: "repeatd", replacement: "repeated", category: "spelling", severity: "high", title: "Spelling", explanation: "Fix it." };
  const result = parseAnalysisResponse({
    issues: [issue],
    tone: Array.from({ length: 30 }, (_, index) => `tone-${index}`),
    scores: { correctness: 999, overall: 999, injected: 999 },
  }, source);
  assert.ok(result);
  assert.notEqual(result.scores.correctness, 999);
  assert.notEqual(result.scores.overall, 999);
  assert.equal("injected" in result.scores, false);
  assert.ok(result.tone.length <= 4);
});

test("long-document provider calls keep the full analysed text", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues: [], tone: ["direct"], scores: {} }) } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const text = `${"A useful sentence about writing. ".repeat(400)}`;
    const result = await analyzeWithProvider(text, { audience: "general", intent: "inform", tone: "neutral" }, { provider: "openai-compatible", baseUrl: "https://example.com/v1", model: "test", apiKey: "test", temperature: 0.2, maxTokens: 900, customHeaders: "" }, { maxChunkChars: 800 });
    assert.ok(calls.length > 1);
    assert.equal(result.analysedText.length, text.length);
    assert.equal(result.stats.words, text.trim().split(/\s+/u).length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("partial chunk failures preserve the original chunk pairing", async () => {
  for (const mode of ["middle", "first", "final", "multiple"]) {
    const { result, calls } = await runChunkFailureCase(mode);
    assert.ok(isAiCoverageConsistent(result.aiCoverage));
    const successfulMarkers = calls.filter((call) => !call.failed && call.marker).map((call) => call.marker);
    for (const marker of successfulMarkers) assert.ok(result.issues.some((issue) => issue.source === "ai" && issue.original === marker), `${mode} lost ${marker}`);
  }
});

test("all chunk failures surface an error instead of silently returning mis-mapped AI issues", async () => {
  await assert.rejects(() => runChunkFailureCase("all"), (error) => error instanceof ProviderError && error.code === "cors");
});

test("malformed content arrays and huge responses stay safe while local analysis survives", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: [{ unexpected: true }] } }] }), { status: 200 });
  try {
    const result = await analyzeWithProvider("This is repeatd.", goals, settings);
    assert.ok(result.issues.some((issue) => issue.source === "local" && issue.original === "repeatd"));
    assert.equal(result.aiCoverage?.failedChunks, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("HTTP 200 response semantics distinguish missing content from valid zero-issue analysis", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: {} }] }), { status: 200 });
  try {
    const failed = await analyzeWithProvider("This is repeatd.", goals, settings);
    assert.equal(failed.source, "local");
    assert.deepEqual(failed.aiCoverage, { requestedChunks: 1, attemptedChunks: 1, successfulChunks: 0, failedChunks: 1, skippedChunks: 0 });
    assert.ok(isAiCoverageConsistent(failed.aiCoverage));
  } finally {
    globalThis.fetch = originalFetch;
  }

  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues: [], tone: [], scores: {} }) } }] }), { status: 200 });
  try {
    const successful = await analyzeWithProvider("This is repeatd.", goals, settings);
    assert.equal(successful.source, "local+ai");
    assert.deepEqual(successful.aiCoverage, { requestedChunks: 1, attemptedChunks: 1, successfulChunks: 1, failedChunks: 0, skippedChunks: 0 });
    assert.equal(successful.diagnostics?.providerRequests, 1);
    assert.equal(successful.diagnostics?.providerHttpRequests, 1);
    assert.ok(isAiCoverageConsistent(successful.aiCoverage));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a hard provider failure is not masked by an earlier invalid-json failure", async () => {
  const originalFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async () => {
    call += 1;
    // Chunk 0 looks like a harmless prose response; the rest reject the key.
    if (call === 1) return new Response("not json", { status: 200 });
    return new Response(JSON.stringify({ error: { message: "Bad key" } }), { status: 401 });
  };
  try {
    const text = Array.from({ length: 4 },
      (_, index) => `Section ${index} ` + "context ".repeat(72)).join("\n\n");
    await assert.rejects(
      () => analyzeWithProvider(text, goals, settings,
        { maxChunkChars: 500, contextWindow: 0, providerConcurrency: 2, maxAiChunks: 4 }),
      (error) => error instanceof ProviderError && error.code === "unauthorized",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unsupported response formats retry without replacing local results", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return new Response("response_format is unsupported", { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues: [], tone: [], scores: {} }) } }] }), { status: 200 });
  };
  try {
    const result = await analyzeWithProvider("This is repeatd.", goals, settings);
    assert.equal(calls, 2);
    assert.ok(result.issues.some((issue) => issue.source === "local" && issue.original === "repeatd"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rate limits and invalid provider URLs expose stable error codes", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("slow down", { status: 429 });
  try {
    await assert.rejects(() => analyzeWithProvider("A short sentence.", goals, settings), (error) => error instanceof ProviderError && error.code === "rate-limited");
  } finally {
    globalThis.fetch = originalFetch;
  }
  await assert.rejects(() => analyzeWithProvider("A short sentence.", goals, { ...settings, baseUrl: "https://user:pass@example.com/v1" }), (error) => error instanceof ProviderError && error.code === "invalid-url");
});

test("provider requests use bounded concurrency", async () => {
  const originalFetch = globalThis.fetch;
  let active = 0;
  let maximum = 0;
  globalThis.fetch = async () => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 8));
    active -= 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues: [], tone: [], scores: {} }) } }] }), { status: 200 });
  };
  try {
    const text = Array.from({ length: 12 }, (_, index) => "Section " + index + " " + "context ".repeat(72)).join("\n\n");
    await analyzeWithProvider(text, goals, settings, { maxChunkChars: 500, contextWindow: 0, providerConcurrency: 2, maxAiChunks: 12 });
    assert.ok(maximum <= 2);
    assert.equal(PROVIDER_CONCURRENCY, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider worker pool preserves order and honours cancellation", async () => {
  const settled = await mapWithConcurrency([0, 1, 2, 3, 4], async (value) => {
    await new Promise((resolve) => setTimeout(resolve, (4 - value) * 3));
    return value * 2;
  }, { concurrency: 3 });
  assert.deepEqual(settled.map((result) => result.status === "fulfilled" ? result.value : null), [0, 2, 4, 6, 8]);

  const controller = new AbortController();
  const pending = mapWithConcurrency([0, 1, 2], async (value) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return value;
  }, { concurrency: 3, signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error) => error?.name === "AbortError");
});

test("provider workload limits expose skipped AI coverage", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ issues: [], tone: [], scores: {} }) } }] }), { status: 200 });
  };
  try {
    const text = Array.from({ length: 8 }, (_, index) => "Section " + index + " " + "context ".repeat(72)).join("\n\n");
    const result = await analyzeWithProvider(text, goals, settings, { maxChunkChars: 500, contextWindow: 0, maxAiChunks: 2, maxAiChars: 1_000 });
    assert.ok(calls <= 2);
    assert.ok(result.aiCoverage);
    assert.ok(result.aiCoverage.skippedChunks > 0);
    assert.equal(result.aiCoverage.successfulChunks, calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("transient external failures retry with bounded attempts while client errors do not", async () => {
  let calls = 0;
  let requests = 0;
  const retries = [];
  const recovered = await fetchWithRetry(async () => {
    calls += 1;
    return calls === 1 ? new Response("busy", { status: 503, headers: { "retry-after": "0" } }) : new Response("ok", { status: 200 });
  }, { service: "provider", maxRetries: 2, onRequest: () => { requests += 1; }, onRetry: (observation) => retries.push(observation) });
  assert.equal(recovered.status, 200);
  assert.equal(calls, 2);
  assert.equal(requests, 2);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].service, "provider");
  calls = 0;
  const rejected = await fetchWithRetry(async () => {
    calls += 1;
    return new Response("bad request", { status: 400 });
  }, { service: "classifier", maxRetries: 2 });
  assert.equal(rejected.status, 400);
  assert.equal(calls, 1);
});

test("provider response bodies are bounded before full buffering", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("x".repeat(2_050_000), { status: 200 });
  try {
    await assert.rejects(
      () => rewriteWithProvider({ text: "A short sentence.", instruction: "Make this clearer.", goals }, settings),
      (error) => error instanceof ProviderError && error.code === "invalid-json" && /too large/iu.test(error.message),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("oversized provider error bodies keep the HTTP failure classification", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("bad request ".repeat(10_000), { status: 400 });
  try {
    await assert.rejects(
      () => analyzeWithProvider("A short sentence.", goals, settings),
      (error) => error instanceof ProviderError && error.code === "unknown" && error.status === 400,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider timeout and invalid model are explicit failures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  try {
    await assert.rejects(() => analyzeWithProvider("A short sentence.", goals, settings, { timeoutMs: 1_000 }), (error) => error instanceof ProviderError && error.code === "timeout");
  } finally {
    globalThis.fetch = originalFetch;
  }
  await assert.rejects(() => analyzeWithProvider("A short sentence.", goals, { ...settings, model: "" }), (error) => error instanceof ProviderError && error.code === "invalid-model");
});

test("rewrite validation protects structured values and supports explicit exceptions", async () => {
  const originalFetch = globalThis.fetch;
  const request = { text: "Email a@b.com on 2026-09-18 for £20, see ticket ABC-123 in report.pdf and keep \"this quote\".", instruction: "Make it concise.", goals, allowProtectedChanges: false };
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replacement: "Email someone and make it concise.", explanation: "Shorter." }) } }] }), { status: 200 });
  try {
    await assert.rejects(() => rewriteWithProvider(request, settings), (error) => error instanceof ProviderError && error.code === "invalid-json");
  } finally {
    globalThis.fetch = originalFetch;
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replacement: "Email someone and make it concise.", alternatives: ["Another version."], explanation: "Shorter." }) } }] }), { status: 200 });
  try {
    const result = await rewriteWithProvider({ ...request, allowProtectedChanges: true }, settings);
    assert.equal(result.alternatives.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replacement: request.text, alternatives: ["Email someone and change the date."] }) } }] }), { status: 200 });
  try {
    const result = await rewriteWithProvider(request, settings);
    assert.equal(result.replacement, request.text);
    assert.deepEqual(result.alternatives, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rewrite protection keeps currencies, percentages, dates, identifiers, models, and filenames intact", async () => {
  const originalFetch = globalThis.fetch;
  const protectedText = "Budget £1,250.50 is 20% for 18 September 2026; contact user@example.com about GPT-5.6 in report-v2.pdf under ABC-123.";
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ replacement: "Budget £1,250.00 is 20% for 18 September 2026; contact user@example.com about GPT-5.6 in report-v2.pdf under ABC-123." }) } }] }), { status: 200 });
  try {
    await assert.rejects(() => rewriteWithProvider({ text: protectedText, instruction: "Make this concise.", goals, allowProtectedChanges: false }, settings), (error) => error instanceof ProviderError && error.code === "invalid-json");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("AI suggestion IDs stay stable when provider issue order changes", () => {
  const source = "repeatd and recieve";
  const firstIssue = { start: 0, end: 7, original: "repeatd", replacement: "repeated", category: "spelling", severity: "high", confidence: 0.99, ruleId: "spelling-common-typo", title: "Spelling", explanation: "Fix it." };
  const secondIssue = { start: 12, end: 19, original: "recieve", replacement: "receive", category: "spelling", severity: "high", confidence: 0.99, ruleId: "spelling-common-typo", title: "Spelling", explanation: "Fix it." };
  const forward = parseAnalysisIssues({ issues: [firstIssue, secondIssue] }, source, "chunk-0-19");
  const reversed = parseAnalysisIssues({ issues: [secondIssue, firstIssue] }, source, "chunk-0-19");
  const forwardIds = new Map(forward.map((issue) => [issue.original, issue.id]));
  const reversedIds = new Map(reversed.map((issue) => [issue.original, issue.id]));
  assert.equal(forwardIds.get("repeatd"), reversedIds.get("repeatd"));
  assert.equal(forwardIds.get("recieve"), reversedIds.get("recieve"));
});

test("AI suggestion IDs change when the proposed change materially changes", () => {
  const source = "repeatd";
  const base = { start: 0, end: 7, original: "repeatd", category: "spelling", severity: "high", confidence: 0.99, ruleId: "spelling-common-typo", title: "Spelling", explanation: "Fix it." };
  const first = parseAnalysisIssues({ issues: [{ ...base, replacement: "repeated" }] }, source, "chunk-0-7")[0];
  const second = parseAnalysisIssues({ issues: [{ ...base, replacement: "repeat" }] }, source, "chunk-0-7")[0];
  assert.ok(first);
  assert.ok(second);
  assert.notEqual(first.id, second.id);
});

test("local formal rewrites expand contractions without changing unrelated verbs", async () => {
  const result = await rewriteWithProvider(
    { text: "I get tired, but I can't rest.", instruction: "Make this formal.", goals },
    { ...settings, apiKey: "" },
  );
  assert.equal(result.source, "local");
  assert.equal(result.replacement, "I get tired, but I cannot rest.");
});

test("the formal-tone contraction action expands contractions through the local rewrite engine", async () => {
  const style = { dialect: "en-GB", personalDictionary: [], names: [], ignoredWords: [], ignoredRuleIds: [], preferredTerminology: {}, oxfordComma: true, allowContractions: true, passiveVoiceSensitivity: "normal", preferredSentenceLength: "balanced", blockedWords: [] };
  const formalGoals = { audience: "general", intent: "inform", tone: "formal" };
  const action = rewriteActionsFor("I can't rest, and we won't wait.", formalGoals, style).find((candidate) => candidate.label === "Remove contractions");
  assert.ok(action);
  const result = await rewriteWithProvider(
    { text: "I can't rest, and we won't wait.", instruction: action.instruction, goals: formalGoals, preferences: style },
    { ...settings, apiKey: "" },
  );
  assert.equal(result.source, "local");
  assert.equal(result.replacement, "I cannot rest, and we will not wait.");
});

test("local confident rewrites do not inflate uncertainty into certainty", async () => {
  const text = "It could rain tomorrow, and the plan might change.";
  const result = await rewriteWithProvider(
    { text, instruction: "Make this sound more confident.", goals },
    { ...settings, apiKey: "" },
  );
  assert.equal(result.replacement, text);
});

test("local concise rewrites preserve meaningful intensifiers and limiting words", async () => {
  const text = "I just need very little time in order to finish at this point in time.";
  const result = await rewriteWithProvider(
    { text, instruction: "Shorten this.", goals },
    { ...settings, apiKey: "" },
  );
  assert.equal(result.replacement, "I just need very little time to finish now.");
});

test("local rewrites preserve paragraph and line-break structure", async () => {
  const text = "First paragraph.\n\nSecond paragraph.\n  Indented line.";
  const result = await rewriteWithProvider(
    { text, instruction: "Make this more confident.", goals },
    { ...settings, apiKey: "" },
  );
  assert.equal(result.replacement, text);
});

test("AI rewrites preserve the selected text boundary whitespace", async () => {
  const originalFetch = globalThis.fetch;
  const text = "\n  The draft can't ship.\n\n";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement: "The draft cannot ship.",
      explanation: "Expanded the contraction.",
    }) } }],
  }), { status: 200 });
  try {
    const result = await rewriteWithProvider(
      { text, instruction: "Make this formal.", goals, allowProtectedChanges: false },
      settings,
    );
    assert.equal(result.replacement, "\n  The draft cannot ship.\n\n");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rewrite protection rejects changed values even when the original token is reinserted elsewhere", async () => {
  const originalFetch = globalThis.fetch;
  const text = "The approved budget is £100 for ticket ABC-123.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement: "The approved budget is £200 for ticket ABC-123 (previously £100).",
      explanation: "Clarified the budget.",
    }) } }],
  }), { status: 200 });
  try {
    await assert.rejects(
      () => rewriteWithProvider({ text, instruction: "Make this clearer.", goals, allowProtectedChanges: false }, settings),
      (error) => error instanceof ProviderError && error.code === "invalid-json",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rewrite protection rejects duplicated or newly introduced protected values", async () => {
  const originalFetch = globalThis.fetch;
  const text = "Send report.pdf to user@example.com by 18 September 2026.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement: "Send report.pdf and backup.pdf to user@example.com by 18 September 2026, with a second copy on 19 September 2026.",
    }) } }],
  }), { status: 200 });
  try {
    await assert.rejects(
      () => rewriteWithProvider({ text, instruction: "Make this clearer.", goals, allowProtectedChanges: false }, settings),
      (error) => error instanceof ProviderError && error.code === "invalid-json",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("natural-language protected change permission is scoped to the requested token kind", async () => {
  const originalFetch = globalThis.fetch;
  const text = "Meet on 2026-09-18 at https://example.com for ticket ABC-123.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement: "Meet on 2026-09-19 at https://evil.example for ticket ABC-999.",
      explanation: "Updated the date.",
    }) } }],
  }), { status: 200 });
  try {
    await assert.rejects(
      () => rewriteWithProvider({ text, instruction: "Change the date to 2026-09-19.", goals }, settings),
      (error) => error instanceof ProviderError && error.code === "invalid-json",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("natural-language protected change permission allows only the requested date change", async () => {
  const originalFetch = globalThis.fetch;
  const text = "Meet on 2026-09-18 at https://example.com for ticket ABC-123.";
  const replacement = "Meet on 2026-09-19 at https://example.com for ticket ABC-123.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement,
      explanation: "Updated the date.",
    }) } }],
  }), { status: 200 });
  try {
    const result = await rewriteWithProvider({ text, instruction: "Change the date to 2026-09-19.", goals }, settings);
    assert.equal(result.replacement, replacement);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("date edits inside quotes preserve the rest of the quoted passage", async () => {
  const originalFetch = globalThis.fetch;
  const text = 'The note says "Meet on 2026-09-18 at https://example.com".';
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({
      replacement: 'The note says "Meet on 2026-09-19 at https://example.com".',
    }) } }],
  }), { status: 200 });
  try {
    const result = await rewriteWithProvider({ text, instruction: "Change the date to 2026-09-19.", goals }, settings);
    assert.match(result.replacement, /2026-09-19/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("negated protected-value instructions remain protected", async () => {
  const originalFetch = globalThis.fetch;
  const text = "The deadline is 18 September 2026.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ replacement: "The deadline is 19 September 2026." }) } }],
  }), { status: 200 });
  try {
    for (const instruction of [
      "Do not change the date; just make this clearer.",
      "Don't change the date. Improve the wording.",
      "Rewrite this without changing the date.",
      "Change the wording but not the dates.",
      "Update the phrasing; leave the date untouched.",
      "Keep the date as it is; improve the wording.",
      "Preserve the date, but rewrite the rest.",
    ]) {
      await assert.rejects(
        () => rewriteWithProvider({ text, instruction, goals, allowProtectedChanges: false }, settings),
        (error) => error instanceof ProviderError && error.code === "invalid-json",
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("common negated URL instructions keep protected links untouched", async () => {
  const originalFetch = globalThis.fetch;
  const text = "See https://example.com for details.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ replacement: "See https://evil.example for details." }) } }],
  }), { status: 200 });
  try {
    for (const instruction of [
      "Change everything except the URLs.",
      "Change the wording but not the links.",
      "Update everything other than the URL.",
      "Change the wording but leave the link untouched.",
    ]) {
      await assert.rejects(
        () => rewriteWithProvider({ text, instruction, goals, allowProtectedChanges: false }, settings),
        (error) => error instanceof ProviderError && error.code === "invalid-json",
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("negating one protected kind does not authorize it when another kind is changed", async () => {
  const originalFetch = globalThis.fetch;
  const text = "Meet on 2026-09-18 at https://example.com.";
  const replacement = "Meet on 2026-09-18 at https://example.org.";
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ replacement }) } }],
  }), { status: 200 });
  try {
    const result = await rewriteWithProvider(
      { text, instruction: "Do not change the date; change the URL to https://example.org.", goals },
      settings,
    );
    assert.equal(result.replacement, replacement);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// Prototype-chain category keys ("__proto__", "constructor", "toString", ...)
// must never resolve through Object.prototype. A bare CATEGORY_ALIASES[key]
// lookup would return an object/function, which later crashes React when the
// category is rendered and corrupts category lookups and filters.
const VALID_ISSUE_CATEGORIES = new Set([
  "spelling", "grammar", "punctuation", "clarity", "conciseness", "word choice",
  "repetition", "tone", "formality", "readability", "fluency", "passive voice",
  "sentence structure", "consistency", "capitalization",
]);

test("provider issues with prototype-chain categories are rejected while legitimate aliases survive", () => {
  const source = "A repeatd and recieve test.";
  const base = {
    start: 2, end: 9, original: "repeatd", replacement: "repeated",
    severity: "high", confidence: 0.99, ruleId: "spelling-common-typo",
    title: "Spelling", explanation: "Fix it.",
  };

  // Every Object.prototype key must be rejected rather than leaking an
  // inherited (non-string) value into a WritingIssue.
  for (const category of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "__defineGetter__"]) {
    const issues = parseAnalysisIssues({ issues: [{ ...base, category }] }, source);
    assert.deepEqual(issues, [], `category "${category}" must be rejected`);
  }

  // Unknown but harmless-looking categories remain rejected.
  assert.deepEqual(parseAnalysisIssues({ issues: [{ ...base, category: "not-a-category" }] }, source), []);

  // Legitimate aliases (and case/whitespace variants) still normalise to valid
  // IssueCategory values.
  const aliases = [
    ["style", "clarity"],
    ["wordiness", "conciseness"],
    ["grammar", "grammar"],
    ["capitalization", "capitalization"],
    ["passive voice", "passive voice"],
    ["  STYLE  ", "clarity"],
  ];
  for (const [alias, expected] of aliases) {
    const issues = parseAnalysisIssues({ issues: [{ ...base, category: alias }] }, source);
    assert.equal(issues.length, 1, `alias "${alias}" should survive`);
    assert.equal(issues[0].category, expected);
    assert.ok(VALID_ISSUE_CATEGORIES.has(issues[0].category));
    assert.equal(typeof issues[0].category, "string");
  }
});

test("generated provider bundle rejects prototype-chain categories identically to source", async () => {
  const bundle = await readFile(new URL("../extension/shared-provider.js", import.meta.url), "utf8");

  // The generated artefact must carry the same hardening, not just the source.
  assert.match(bundle, /hasOwnProperty\.call\(CATEGORY_ALIASES, key\)/u);
  assert.match(bundle, /VALID_CATEGORIES\.has\(category\)/u);

  // Use a word local analysis will not flag, so an otherwise-valid AI issue
  // survives the local/AI merge. That makes category validation the only
  // reason an issue can be dropped, and lets the legitimate alias act as a
  // positive control.
  const source = "A simple sentence.";
  const issue = (category) => ({
    start: 2, end: 8, original: "simple", replacement: "plain", category,
    severity: "high", confidence: 0.99, ruleId: "word-choice",
    title: "Word choice", explanation: "Consider a simpler word.",
  });

  for (const category of ["__proto__", "constructor", "toString", "style"]) {
    const context = {
      URL, console, DOMException, AbortController, setTimeout, clearTimeout, TextDecoder, TextEncoder,
      fetch: async () => new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ issues: [issue(category)], tone: [], scores: {} }) } }],
      }), { status: 200 }),
    };
    vm.runInNewContext(bundle, context, { filename: "shared-provider.js" });
    assert.equal(typeof context.DraftwiseProvider?.analyzeWithProvider, "function");

    const result = await context.DraftwiseProvider.analyzeWithProvider(source, goals, settings, { maxChunkChars: 2000, contextWindow: 0 });
    const aiIssues = result.issues.filter((candidate) => candidate.source === "ai");
    if (category === "style") {
      assert.equal(aiIssues.length, 1, "legitimate alias must survive in the bundle");
      assert.equal(aiIssues[0].category, "clarity");
    } else {
      // aiIssues is created inside the vm realm, so compare length rather than
      // using deepEqual (strict) across realms' distinct Array prototypes.
      assert.equal(aiIssues.length, 0, `bundle must reject category "${category}"`);
    }
    for (const candidate of aiIssues) {
      assert.equal(typeof candidate.category, "string");
      assert.ok(VALID_ISSUE_CATEGORIES.has(candidate.category));
    }
  }
});
