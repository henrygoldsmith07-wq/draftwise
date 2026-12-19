import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  BACKUP_KIND,
  MAX_BACKUP_DOCUMENTS,
  MAX_EXPORTED_AT_CHARS,
  buildBackup,
  buildSecretsFreeBackup,
  oversizedBackupFile,
  parseBackup,
  readRawActivityLog,
  serializeBackup,
  stripBackupSecrets,
} from "../lib/backup.ts";
import { MemoryDocumentBackend, createDocument } from "../lib/documents.ts";
import { DocumentLifecycle } from "../lib/document-lifecycle.ts";
import { MAX_LEARNED_ITEMS, MAX_LEARNED_TEXT_CHARS, MAX_WORD_LIST_ITEMS } from "../lib/workspace-storage.ts";
import { MAX_TERMS_PER_LIST } from "../lib/terminology.ts";
import { DEFAULT_WORKSPACE } from "../packages/types/src/index.ts";

const seed = { title: "Untitled draft", draft: "" };

function workspace() {
  return DEFAULT_WORKSPACE();
}

function sampleBackup() {
  const essay = createDocument("Essay", "The essay body.", 1_000, { audience: "academic", intent: "explain", tone: "formal" });
  const email = createDocument("Email", "A quick note.", 2_000);
  return buildBackup({
    documents: [essay, email],
    workspace: workspace(),
    activity: { version: 1, days: [{ date: "2026-10-17", words: 120, activeMs: 60_000 }] },
    exportedAt: "2026-10-17T00:00:00.000Z",
  });
}

test("a backup round-trips documents, goals, settings, and activity", () => {
  const backup = sampleBackup();
  const result = parseBackup(serializeBackup(backup));
  assert.equal(result.ok, true);
  assert.equal(result.backup.documents.length, 2);
  assert.deepEqual(result.backup.documents[0].goals, { audience: "academic", intent: "explain", tone: "formal" });
  assert.deepEqual(result.backup.workspace.goals, workspace().goals);
  assert.deepEqual(result.backup.activity.days, [{ date: "2026-10-17", words: 120, activeMs: 60_000 }]);
  assert.equal(result.backup.exportedAt, "2026-10-17T00:00:00.000Z");
  assert.deepEqual(result.warnings, []);
});

test("hostile and malformed backups are refused without changing anything", () => {
  assert.equal(parseBackup("not json").ok, false);
  assert.equal(parseBackup(JSON.stringify({ kind: "draftwise-profile", version: 1 })).ok, false);
  assert.equal(
    parseBackup(JSON.stringify({ kind: BACKUP_KIND, version: 999, documents: [], workspace: workspace() })).ok,
    false,
  );
  // Settings must validate as a whole: a backup carrying a bad provider URL
  // cannot restore half a configuration over the writer's own.
  const badWorkspace = { ...workspace(), provider: { ...workspace().provider, baseUrl: "http://evil.invalid" } };
  const refused = parseBackup(serializeBackup(buildBackup({
    documents: [createDocument("Doc", "Text.")],
    workspace: badWorkspace,
    activity: { version: 1, days: [] },
  })));
  assert.equal(refused.ok, false);
  // No readable documents means nothing to restore.
  const empty = parseBackup(serializeBackup(buildBackup({
    documents: [{ id: "", draft: 42 }],
    workspace: workspace(),
    activity: { version: 1, days: [] },
  })));
  assert.equal(empty.ok, false);
});

test("unreadable document entries are skipped and reported, not fatal", () => {
  const backup = sampleBackup();
  backup.documents.push({ id: "", draft: 42 });
  const result = parseBackup(serializeBackup(backup));
  assert.equal(result.ok, true);
  assert.equal(result.backup.documents.length, 2);
  assert.equal(result.backup.skippedDocuments, 1);
  assert.equal(result.warnings.length, 1);
});

test("duplicate document ids are relabelled so a backup cannot give two drafts one identity", async () => {
  const first = createDocument("First", "alpha");
  const second = { ...createDocument("Second", "beta"), id: first.id };
  const backup = buildBackup({
    documents: [first, second],
    workspace: workspace(),
    activity: { version: 1, days: [] },
  });
  const result = parseBackup(serializeBackup(backup));
  assert.equal(result.ok, true);
  const ids = result.backup.documents.map((document) => document.id);
  assert.equal(new Set(ids).size, 2);
  assert.equal(ids[0], first.id);
  assert.notEqual(ids[1], first.id);
  assert.deepEqual(result.backup.documents.map((document) => document.draft), ["alpha", "beta"]);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /fresh id/);

  // Both drafts survive a merge as distinct documents.
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), seed);
  const merged = await lifecycle.mergeAll(result.backup.documents);
  assert.equal(merged.ok, true);
  assert.equal(new Set(lifecycle.documents.map((document) => document.id)).size, 2);
});

test("unreadable activity is dropped with a warning while documents restore", () => {
  const backup = sampleBackup();
  backup.activity = { version: 1, days: [{ date: "yesterday", words: "lots", activeMs: -3 }] };
  const result = parseBackup(serializeBackup(backup));
  assert.equal(result.ok, true);
  assert.deepEqual(result.backup.activity.days, []);
  assert.equal(result.backup.activityDropped, true);
});

test("a secrets-free backup blanks keys but keeps everything else", () => {
  const ws = workspace();
  ws.provider = { ...ws.provider, apiKey: "sk-live", customHeaders: JSON.stringify({ "X-Tenant": "abc" }) };
  ws.classifier = { ...(ws.classifier ?? {}), baseUrl: "https://example.com", apiKey: "cls-live" };
  const backup = buildSecretsFreeBackup({
    documents: [createDocument("Doc", "Text.")],
    workspace: ws,
    activity: { version: 1, days: [] },
  });
  assert.equal(backup.workspace.provider.apiKey, "");
  assert.equal(backup.workspace.provider.customHeaders, "");
  assert.equal(backup.workspace.classifier?.apiKey, "");
  // Non-secret settings survive: endpoint, model, goals.
  assert.equal(backup.workspace.provider.baseUrl, ws.provider.baseUrl);
  assert.equal(backup.workspace.provider.model, ws.provider.model);
  // The source workspace is untouched.
  assert.equal(ws.provider.apiKey, "sk-live");
  // And the stripped file still restores.
  assert.equal(parseBackup(serializeBackup(backup)).ok, true);
  assert.equal(stripBackupSecrets(ws).provider.apiKey, "");
});

test("oversized backups are refused before and after reading", () => {
  assert.ok(oversizedBackupFile({ size: 26_000_000 }));
  assert.equal(oversizedBackupFile({ size: 100 }), null);
  assert.equal(parseBackup("x".repeat(21_000_000)).ok, false);
  const tooMany = { ...sampleBackup(), documents: new Array(MAX_BACKUP_DOCUMENTS + 1).fill(createDocument("D", "t")) };
  assert.equal(parseBackup(JSON.stringify(tooMany)).ok, false);
});

test("raw activity reads tolerate missing and corrupt storage", () => {
  assert.deepEqual(readRawActivityLog(null).days, []);
  assert.deepEqual(readRawActivityLog("garbage").days, []);
  const log = readRawActivityLog(JSON.stringify({ version: 1, days: [{ date: "2026-10-17", words: 5, activeMs: 9 }] }));
  assert.deepEqual(log.days, [{ date: "2026-10-17", words: 5, activeMs: 9 }]);
});

test("replaceAll swaps the whole library and persists it", async () => {
  const backend = new MemoryDocumentBackend();
  const lifecycle = new DocumentLifecycle(backend, seed);
  await lifecycle.load();
  const incoming = sampleBackup().documents;
  const result = await lifecycle.replaceAll(incoming, incoming[1].id);
  assert.deepEqual(result, { ok: true });
  assert.equal(lifecycle.activeId, incoming[1].id);
  assert.deepEqual(
    lifecycle.documents.map((document) => document.id).sort(),
    incoming.map((document) => document.id).sort(),
  );

  // A reload over the same backend sees the restored library.
  const reloaded = new DocumentLifecycle(backend, seed);
  await reloaded.load();
  assert.equal(reloaded.documents.length, 2);
  assert.deepEqual(reloaded.getDocument(incoming[0].id)?.goals, {
    audience: "academic",
    intent: "explain",
    tone: "formal",
  });
});

test("a failed replaceAll preserves the original library in storage and memory", async () => {
  class FailSecondPutBackend extends MemoryDocumentBackend {
    puts = 0;
    async put(document) {
      this.puts += 1;
      if (this.puts === 2) throw new Error("disk is full");
      return super.put(document);
    }
  }
  const backend = new FailSecondPutBackend();
  const lifecycle = new DocumentLifecycle(backend, seed);
  await lifecycle.load();
  backend.puts = 0; // arm the failure for the 2nd put of the restore itself
  const original = lifecycle.getActive();
  const originalIds = lifecycle.documents.map((document) => document.id).sort();

  const result = await lifecycle.replaceAll(sampleBackup().documents);
  assert.equal(result.ok, false, "the partial restore must be reported as a failure");

  // In-memory state is unchanged: the writer still sees their own library.
  assert.deepEqual(lifecycle.documents.map((document) => document.id).sort(), originalIds);
  assert.equal(lifecycle.activeId, original.id);

  // Storage was rolled back to the original library, not left erased/partial.
  assert.deepEqual((await backend.list()).map((document) => document.id).sort(), originalIds);
  const reloaded = new DocumentLifecycle(backend, seed);
  await reloaded.load();
  assert.deepEqual(reloaded.documents.map((document) => document.id).sort(), originalIds);
});

test("mergeAll adds alongside current work without touching it", async () => {
  const backend = new MemoryDocumentBackend();
  const lifecycle = new DocumentLifecycle(backend, seed);
  await lifecycle.load();
  const current = lifecycle.getActive();
  lifecycle.updateActive({ draft: "My current work." });
  await lifecycle.flush();

  const incoming = sampleBackup().documents;
  const result = await lifecycle.mergeAll(incoming);
  assert.equal(result.ok, true);
  assert.deepEqual(result.merged, { added: 2, skipped: 0, renamed: 0 });
  // Current work survives untouched and stays the active document.
  assert.equal(lifecycle.activeId, current.id);
  assert.equal(lifecycle.getActive()?.draft, "My current work.");
  assert.equal(lifecycle.documents.length, 3);
  // Imported history, goals and timestamps arrive intact.
  assert.deepEqual(lifecycle.getDocument(incoming[0].id)?.goals, {
    audience: "academic",
    intent: "explain",
    tone: "formal",
  });
  await lifecycle.flush();

  // A reload over the same backend sees the merged library.
  const reloaded = new DocumentLifecycle(backend, seed);
  await reloaded.load();
  assert.equal(reloaded.documents.length, 3);
});

test("mergeAll skips identical documents and copies conflicting ones", async () => {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), seed);
  await lifecycle.load();
  const current = lifecycle.getActive();

  const identical = { ...current, draft: current.draft };
  const conflicting = { ...current, draft: "Different text under the same identity." };
  const fresh = createDocument("Fresh", "New words.");
  const result = await lifecycle.mergeAll([identical, conflicting, fresh]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.merged, { added: 1, skipped: 1, renamed: 1 });
  // The conflicting text is kept as a titled copy under a fresh identity;
  // the original is never overwritten.
  const copy = lifecycle.documents.find((document) => document.title === `${current.title} (imported)`);
  assert.ok(copy);
  assert.notEqual(copy.id, current.id);
  assert.equal(copy.draft, "Different text under the same identity.");
  assert.equal(lifecycle.getDocument(current.id)?.draft, current.draft);
  assert.equal(lifecycle.documents.length, 3);
});

test("mergeAll refuses an empty backup and reports storage failure", async () => {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), seed);
  await lifecycle.load();
  assert.equal((await lifecycle.mergeAll([])).ok, false);

  const failing = new DocumentLifecycle(
    {
      list: async () => [],
      get: async () => null,
      put: async () => { throw new Error("disk is full"); },
      remove: async () => {},
      clear: async () => {},
    },
    seed,
  );
  await failing.load();
  const result = await failing.mergeAll(sampleBackup().documents);
  assert.equal(result.ok, false);
});

test("replaceAll refuses an empty library and reports storage failure", async () => {
  const lifecycle = new DocumentLifecycle(new MemoryDocumentBackend(), seed);
  await lifecycle.load();
  assert.equal((await lifecycle.replaceAll([])).ok, false);

  const failing = new DocumentLifecycle(
    {
      list: async () => [],
      get: async () => null,
      put: async () => { throw new Error("disk is full"); },
      remove: async () => {},
      clear: async () => {},
    },
    seed,
  );
  await failing.load();
  const result = await failing.replaceAll(sampleBackup().documents);
  assert.equal(result.ok, false);
});

// --- Bounded restore (security/availability audit) -------------------------

test("a hostile backup's oversized settings are bounded on parse, not adopted raw", () => {
  const base = workspace();
  const words = (prefix) => Array.from({ length: 2_000 }, (_, index) => `${prefix}-${index}`);
  const hostileWorkspace = {
    ...base,
    goals: {
      ...base.goals,
      requiredTerminology: words("required"),
      forbiddenTerminology: words("forbidden"),
    },
    style: {
      ...base.style,
      // An overlong single word plus thousands of ordinary ones: the first is
      // dropped by the length bound, the rest are cut by the count bound.
      personalDictionary: ["x".repeat(5_000), ...words("dict")],
      names: words("name"),
      ignoredWords: words("ignored"),
      blockedWords: words("blocked"),
      ignoredRuleIds: words("rule"),
      learned: Array.from({ length: 1_000 }, (_, index) => ({
        id: `learned-${index}`,
        kind: "accepted-pattern",
        label: "A label",
        detail: "d".repeat(3_000),
        family: "a-family",
        createdAt: 1,
        source: "learned",
      })),
    },
  };
  const result = parseBackup(serializeBackup(buildBackup({
    documents: [createDocument("Doc", "Text.")],
    workspace: hostileWorkspace,
    activity: { version: 1, days: [] },
  })));
  assert.equal(result.ok, true);
  const { goals, style } = result.backup.workspace;

  assert.equal(goals.requiredTerminology.length, MAX_TERMS_PER_LIST);
  assert.equal(goals.forbiddenTerminology.length, MAX_TERMS_PER_LIST);
  for (const list of ["personalDictionary", "names", "ignoredWords", "blockedWords", "ignoredRuleIds"]) {
    assert.equal(style[list].length, MAX_WORD_LIST_ITEMS, `${list} must be count-bounded`);
    assert.ok(style[list].every((word) => word.length <= 120), `${list} words must be length-bounded`);
  }
  assert.equal(style.learned.length, MAX_LEARNED_ITEMS);
  assert.equal(style.learned[0].detail.length, MAX_LEARNED_TEXT_CHARS);
  // The hostile source object is untouched; only the restored copy is bounded.
  assert.equal(hostileWorkspace.style.personalDictionary.length, 2_001);
  assert.equal(hostileWorkspace.style.learned.length, 1_000);
});

test("a normal profile round-trips through the bounded backup path unchanged", () => {
  const base = workspace();
  const normal = {
    ...base,
    goals: {
      ...base.goals,
      audience: "academic",
      documentType: "essay",
      targetLength: 800,
      requiredTerminology: ["API", "REST"],
      forbiddenTerminology: ["sort of"],
      preferredReplacements: { login: "sign in" },
    },
    style: {
      ...base.style,
      personalDictionary: ["SaaS", "Kubernetes"],
      names: ["Ada", "Grace"],
      ignoredWords: ["etc"],
      blockedWords: ["very"],
      ignoredRuleIds: ["style-passive-voice"],
      reducedRuleIds: ["wordiness"],
      dismissalCounts: { "style-passive-voice": 3 },
      acceptanceCounts: { concision: 2 },
      preferredTerminology: { login: "log in" },
      learned: [{ id: "learned-1", kind: "accepted-pattern", label: "Passive voice", detail: "You kept this.", family: "style-passive-voice", createdAt: 42, source: "learned" }],
    },
  };
  const result = parseBackup(serializeBackup(buildBackup({
    documents: [createDocument("Doc", "Text.")],
    workspace: normal,
    activity: { version: 1, days: [] },
    exportedAt: "2026-10-17T00:00:00.000Z",
  })));
  assert.equal(result.ok, true);
  assert.deepEqual(result.backup.workspace.goals, normal.goals);
  assert.deepEqual(result.backup.workspace.style, normal.style);
  assert.equal(result.backup.workspace.provider.apiKey, normal.provider.apiKey);
  assert.equal(result.backup.exportedAt, "2026-10-17T00:00:00.000Z");
});

test("exportedAt is truncated so the restore confirmation cannot render a giant date", () => {
  const result = parseBackup(serializeBackup(buildBackup({
    documents: [createDocument("Doc", "Text.")],
    workspace: workspace(),
    activity: { version: 1, days: [] },
    exportedAt: "2".repeat(2_000_000),
  })));
  assert.equal(result.ok, true);
  assert.equal(result.backup.exportedAt.length, MAX_EXPORTED_AT_CHARS);
  assert.equal(result.backup.exportedAt, "2".repeat(MAX_EXPORTED_AT_CHARS));
});

test("merge restore preserves the current rewrite preview on success and failure", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const match = page.match(/const restoreBackup = useCallback\(async \(backup: RestorableBackup, mode: "replace" \| "merge"\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(match, "the real restoreBackup callback is available");
  // Execute the real routing logic without TypeScript-only type assertions.
  const body = match[1].replace(/\s+as const\b/gu, "");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = new AsyncFunction(
    "cancelRewrite", "documents", "activityStore", "window", "setWorkspace", "saveNow", "backup", "mode",
    `"use strict";\n${body}`,
  );

  async function execute(mode, options = {}) {
    const transitions = [];
    const documents = {
      async mergeAll() {
        transitions.push("mergeAll");
        return options.mergeResult ?? { ok: true, merged: { added: 1, skipped: 0, renamed: 0 } };
      },
      async flush() {
        transitions.push("flush");
        return options.flushResult ?? true;
      },
      async replaceAll() {
        transitions.push("replaceAll");
        return options.replaceResult ?? { ok: true };
      },
    };
    const backup = {
      documents: [{ id: "incoming", draft: "Incoming wording" }],
      workspace: { activeDocumentId: "doc-a" },
      activity: { version: 1, days: [] },
    };
    const result = await run(
      () => transitions.push("cancelRewrite"),
      documents,
      { replace: () => transitions.push("activityReplace") },
      { localStorage: {}, location: { reload: () => transitions.push("reload") } },
      () => transitions.push("setWorkspace"),
      () => ({ ok: true }),
      backup,
      mode,
    );
    return { result, transitions };
  }

  const success = await execute("merge");
  assert.equal(success.result.ok, true);
  assert.deepEqual(success.transitions, ["mergeAll", "flush"]);

  const rejected = await execute("merge", { mergeResult: { ok: false, error: "Merge failed." } });
  assert.equal(rejected.result.ok, false);
  assert.deepEqual(rejected.transitions, ["mergeAll"]);

  const flushFailure = await execute("merge", { flushResult: false });
  assert.equal(flushFailure.result.ok, false);
  assert.deepEqual(flushFailure.transitions, ["mergeAll", "flush"]);

  const replaceFailure = await execute("replace", { replaceResult: { ok: false, error: "Replace failed." } });
  assert.equal(replaceFailure.result.ok, false);
  assert.deepEqual(replaceFailure.transitions, ["cancelRewrite", "replaceAll"]);
});
