import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLocally } from "../packages/grammar/src/index.ts";
import { buildSuggestionState } from "../lib/suggestions.ts";

// Issue ids embed offsets, so an id computed against one document is only
// meaningful there. These tests pin what a stale id does when it meets different
// text — which is what happens when a writer opens a held-back finding, then
// switches, creates, clears or imports a document.
const MISSES = [
  "seperate", "occured", "definately", "accomodate", "untill", "wich",
  "teh", "adress", "arguement", "becuase", "calender", "embarass", "foriegn",
  "goverment", "independant", "occassion", "priviledge", "publically",
  "refered", "tommorow",
];

const goals = { register: "formal", tone: "neutral", audience: "professional", intent: "inform", readability: "standard" };
const style = { dialect: "en-GB", voice: "neutral", formality: "neutral" };

const draftWith = (words) => words.map((word, index) => (
  `Section ${index + 1} of the plan. The manager ${word} the update on Thursday. We reviewed the figures twice.\n\n`
)).join("");

const stateFor = (text, extra) => {
  const issues = analyzeLocally(text, style, goals).issues;
  return buildSuggestionState({ issues, goals, style, dismissedKeys: [], text, ...extra });
};

const firstDraft = draftWith(MISSES.slice(0, 12));

test("an id from one draft is inert against a different draft", () => {
  // The failure this guards: a stale id force-shows a finding in a document the
  // writer never opened anything in, because the id happens to collide with a
  // different finding at the same offset.
  const first = stateFor(firstDraft);
  const staleId = first.suppressed[0].issue.id;

  const otherDraft = "A short unrelated note about invoices and deadlines. Nothing similar here at all.";
  const other = stateFor(otherDraft);
  const withStale = stateFor(otherDraft, { unhiddenIssueIds: [staleId] });

  assert.equal(withStale.displayed.length, other.displayed.length,
    "an id from another document must not force anything into the list");
});

test("a stale id does not inflate a longer draft either", () => {
  const first = stateFor(firstDraft);
  const staleIds = first.suppressed.slice(0, 8).map((entry) => entry.issue.id);

  const secondDraft = draftWith(MISSES.slice(8, 20));
  const before = stateFor(secondDraft);
  const after = stateFor(secondDraft, { unhiddenIssueIds: staleIds });

  // None of the first draft's ids exist in the second, so the two must agree.
  const idsInSecond = new Set(before.displayed.map((issue) => issue.id));
  const forced = after.displayed.filter((issue) => !idsInSecond.has(issue.id));
  assert.equal(forced.length, 0, "no finding from the previous document should reappear");
});

test("an id is honoured within its own draft", () => {
  // The override must still work for the document it was computed against,
  // otherwise the fix would simply disable the feature.
  const base = stateFor(firstDraft);
  const target = base.suppressed[0];
  const after = stateFor(firstDraft, { unhiddenIssueIds: [target.issue.id] });
  assert.equal(after.displayed.length, base.displayed.length + 1);
  assert.ok(after.displayed.some((issue) => issue.id === target.issue.id));
});

test("the same text at the same offset does share an id", () => {
  // Honest statement of the residual risk: ids are offset-derived, not
  // document-scoped. Two drafts containing identical text at identical offsets
  // will share a key. Clearing the override on document change is what makes
  // this unreachable in the app; this pins the underlying property.
  const a = stateFor(firstDraft);
  const b = stateFor(firstDraft);
  assert.equal(a.suppressed[0].issue.id, b.suppressed[0].issue.id);
});

test("opening another document clears held-back overrides when the text is identical", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const open = page.match(/const openDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(open, "the real openDocument callback should be readable");
  const baseline = stateFor(firstDraft);
  const staleId = baseline.suppressed[0].issue.id;
  let overrides = [staleId];
  const resetTexts = [];
  const documents = {
    activeId: "doc-a",
    documents: [{ id: "doc-a", draft: firstDraft }, { id: "doc-b", draft: firstDraft }],
    flush: () => {},
    open(id) { this.activeId = id; },
  };
  const noop = () => {};
  const run = new Function(
    "documents", "historyStore", "cancelRewrite", "setSelection", "setDismissedIssueKeys",
    "setActiveIssueId", "setView", "resetUnhidden", "id",
    `"use strict";\n${open[1]}`,
  );
  run(
    documents,
    { open: noop },
    noop,
    noop,
    noop,
    noop,
    noop,
    (text) => { resetTexts.push(text); overrides = []; },
    "doc-b",
  );

  // The preceding test proves that identical drafts share this id. Executing
  // the real page callback must clear it, not merely rely on different text.
  assert.deepEqual(resetTexts, [firstDraft]);
  assert.equal(documents.activeId, "doc-b");
  assert.equal(stateFor(firstDraft, { unhiddenIssueIds: overrides }).displayed.length, baseline.displayed.length);
  assert.match(open[2], /resetUnhidden/u, "the callback must declare its reset dependency");
  assert.match(page, /onHistory=\{\(id\) => \{ if \(openDocument\(id\)\) setView\("history"\); \}\}/u,
    "the history entry route must advance only after the same document transition succeeds");
});

test("duplicate, active-delete and snapshot routes clear held-back overrides", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const duplicate = page.match(/const duplicateDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(duplicate, "the real duplicate callback should be readable");
  assert.match(duplicate[1], /resetUnhidden\(copy\.draft\)/u);
  assert.match(duplicate[2], /resetUnhidden/u, "the duplicate callback must declare its reset dependency");

  const remove = page.match(/const deleteDocument = useCallback\(\(id: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(remove, "the real delete callback should be readable");
  assert.match(remove[1], /const nextActive = wasActive[\s\S]*?documents\.documents\.find/u);
  assert.match(remove[1], /if \(!wasActive\) return;/u, "deleting another document must not clear the active draft's overrides");
  assert.match(remove[1], /resetUnhidden\(nextActive\?\.draft \?\? ""\)/u);
  assert.match(remove[2], /resetUnhidden/u, "the delete callback must declare its reset dependency");

  const snapshot = page.match(/onDuplicateSnapshot=\{\(snapshot\) => \{([^\n]*?)\}\}/u);
  assert.ok(snapshot, "the real snapshot-duplication route should be readable");
  assert.match(snapshot[1], /const copy = documents\.duplicateSnapshot/u);
  assert.match(snapshot[1], /if \(!copy\) \{[\s\S]*?showToast\(/u);
  assert.match(snapshot[1], /if \(!copy\) \{[\s\S]*?return;/u,
    "a missing snapshot must return before changing the current draft or review state");
  assert.match(snapshot[1], /resetUnhidden\(copy\.draft\)/u);
});

test("snapshot duplication resets transient state only after a copy exists", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const route = page.match(/onDuplicateSnapshot=\{\(snapshot\) => \{([^\n]*?)\}\}/u);
  assert.ok(route, "the real snapshot-duplication route should be readable");

  const runSnapshot = (copy) => {
    const transitions = [];
    const documents = {
      activeId: "doc-a",
      duplicateSnapshot(id, snapshotId) {
        transitions.push(["duplicate", id, snapshotId]);
        if (!copy) return null;
        this.activeId = copy.id;
        return copy;
      },
    };
    const run = new Function(
      "documents", "historyStore", "setSelection", "setDismissedIssueKeys",
      "setActiveIssueId", "setView", "resetUnhidden", "showToast", "snapshot",
      `"use strict";\n${route[1]}`,
    );
    run(
      documents,
      { open: (...args) => transitions.push(["history", ...args]) },
      (value) => transitions.push(["selection", value]),
      (value) => transitions.push(["dismissals", value]),
      (value) => transitions.push(["activeIssue", value]),
      (value) => transitions.push(["view", value]),
      (value) => transitions.push(["unhidden", value]),
      (value) => transitions.push(["toast", value]),
      { id: "snapshot-1", text: "snapshot wording" },
    );
    return transitions;
  };

  const success = runSnapshot({ id: "copy-1", draft: "snapshot wording" });
  assert.ok(success.some(([name, value]) => name === "selection" && value.start === 0 && value.end === 0));
  assert.ok(success.some(([name, value]) => name === "dismissals" && value.length === 0));
  assert.ok(success.some(([name, value]) => name === "activeIssue" && value === null));
  assert.ok(success.some(([name, value]) => name === "unhidden" && value === "snapshot wording"));
  assert.ok(success.some(([name, value]) => name === "view" && value === "write"));
  assert.ok(success.some(([name, id, text]) => name === "history" && id === "copy-1" && text === "snapshot wording"));

  const failure = runSnapshot(null);
  assert.ok(failure.some(([name]) => name === "duplicate"), "the real duplication action must still be attempted");
  for (const name of ["history", "selection", "dismissals", "activeIssue", "view", "unhidden"]) {
    assert.equal(failure.some(([key]) => key === name), false, `a missing snapshot must not change ${name}`);
  }
  assert.ok(failure.some(([name, value]) => name === "toast" && value.type === "error"));
});

test("clear-all resets held-back overrides only after confirmed success", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const clear = page.match(/const clearLocalData = useCallback\(async \(\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(clear, "the real clear-all callback should be readable");
  const baseline = stateFor(firstDraft);
  const staleId = baseline.suppressed[0].issue.id;
  const ordinaryIds = new Set(baseline.displayed.map((issue) => issue.id));
  const forcedCount = (ids) => stateFor(firstDraft, { unhiddenIssueIds: ids }).displayed
    .filter((issue) => issue.id === staleId && !ordinaryIds.has(issue.id)).length;
  const noop = () => {};

  const runClear = async (outcome) => {
    let overrides = [staleId];
    const resetTexts = [];
    const toasts = [];
    let historyClears = 0;
    let freshSeed = null;
    const documents = {
      backend: {},
      async clearAll(seed) { freshSeed = seed; },
    };
    const run = new Function(
      "cancelRewrite", "documents", "clearPersistedData", "clearAllLocalData", "showToast",
      "historyStore", "setSettingsOpen", "setNewDraftOpen", "setClearDataOpen", "setSelection",
      "setDismissedIssueKeys", "setActiveIssueId", "resetUnhidden",
      `"use strict"; return (async () => {\n${clear[1]}\n})();`,
    );
    await run(
      noop,
      documents,
      noop,
      async () => outcome === "success" ? { ok: true } : { ok: false, errors: ["blocked"] },
      (toast) => toasts.push(toast),
      { clear() { historyClears += 1; } },
      noop,
      noop,
      noop,
      noop,
      noop,
      noop,
      (text) => { resetTexts.push(text); overrides = []; },
    );
    return { overrides, resetTexts, toasts, historyClears, freshSeed };
  };

  const success = await runClear("success");
  assert.deepEqual(success.freshSeed, { title: "Untitled draft", draft: "" });
  assert.deepEqual(success.resetTexts, [""], "the fresh blank draft must not inherit the old review override");
  assert.equal(forcedCount(success.overrides), 0);
  assert.equal(success.historyClears, 1);
  assert.match(clear[2], /resetUnhidden/u, "the callback must declare its reset dependency");

  const failure = await runClear("failure");
  assert.deepEqual(failure.resetTexts, [], "a blocked clear must preserve the current review state");
  assert.equal(forcedCount(failure.overrides), 1);
  assert.equal(failure.historyClears, 0);
  assert.equal(failure.toasts[0]?.type, "error", "the existing failure feedback must remain");
});

test("undo and redo reset held-back overrides only when history restores text", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const history = page.match(/const applyHistory = useCallback\(\(next: string \| null\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(history, "the real applyHistory callback should be readable");
  const baseline = stateFor(firstDraft);
  const staleId = baseline.suppressed[0].issue.id;
  const ordinaryIds = new Set(baseline.displayed.map((issue) => issue.id));
  const forcedCount = (ids) => stateFor(firstDraft, { unhiddenIssueIds: ids }).displayed
    .filter((issue) => issue.id === staleId && !ordinaryIds.has(issue.id)).length;
  const noop = () => {};

  const runHistory = (next) => {
    let overrides = [staleId];
    const resetTexts = [];
    const updates = [];
    const run = new Function(
      "cancelRewrite", "updateDraft", "setSelection", "setActiveIssueId", "resetUnhidden", "next",
      `"use strict";\n${history[1]}`,
    );
    run(
      noop,
      (text, recordHistory) => updates.push([text, recordHistory]),
      noop,
      noop,
      (text) => { resetTexts.push(text); overrides = []; },
      next,
    );
    return { overrides, resetTexts, updates };
  };

  const restored = runHistory(firstDraft);
  assert.deepEqual(restored.updates, [[firstDraft, false]], "history must still restore the exact text without a second history commit");
  assert.deepEqual(restored.resetTexts, [firstDraft], "the restored text must start with a fresh held-back review slate");
  assert.equal(forcedCount(restored.overrides), 0);
  assert.match(history[2], /resetUnhidden/u, "the callback must declare its reset dependency");
  assert.match(page, /applyHistory\(historyStore\.undo\(activeId \|\| "draft"\)\)/u);
  assert.match(page, /applyHistory\(historyStore\.redo\(activeId \|\| "draft"\)\)/u);

  const unavailable = runHistory(null);
  assert.deepEqual(unavailable.updates, [], "an unavailable history step must not replace the draft");
  assert.deepEqual(unavailable.resetTexts, [], "an unavailable history step must preserve the current review state");
  assert.equal(forcedCount(unavailable.overrides), 1);
});

test("saved conflict recovery resets only the active draft's held-back overrides", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  const recovery = page.match(/const recoverDocumentConflict = useCallback\(\(mode: ConflictMode, documentId\?: string\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/u);
  assert.ok(recovery, "the real conflict recovery callback should be readable");
  const baseline = stateFor(firstDraft);
  const staleId = baseline.suppressed[0].issue.id;
  const ordinaryIds = new Set(baseline.displayed.map((issue) => issue.id));
  const forcedCount = (ids) => stateFor(firstDraft, { unhiddenIssueIds: ids }).displayed
    .filter((issue) => issue.id === staleId && !ordinaryIds.has(issue.id)).length;

  const runRecovery = ({ mode = "use-saved", recordId = "doc-a", includeRecord = true, recoveryResult = true } = {}) => {
    let overrides = [staleId];
    const resetTexts = [];
    const transitions = [];
    const calls = [];
    const record = {
      documentId: recordId,
      localDraft: "LOCAL-UNSAVED",
      localTitle: "Local",
      savedDraft: firstDraft,
      savedTitle: "Saved",
      savedUpdatedAt: 2,
      detectedAt: 3,
    };
    const documents = {
      activeId: "doc-a",
      pendingConflict: includeRecord ? record : null,
      pendingConflicts: includeRecord ? [record] : [],
      documents: [{ id: "doc-a", draft: "OLD-ACTIVE" }, { id: "doc-b", draft: "OLD-OTHER" }],
      recoverConflict(receivedMode, receivedId) {
        calls.push([receivedMode, receivedId]);
        return Promise.resolve(recoveryResult);
      },
    };
    const run = new Function(
      "documents", "resetUnhidden", "setSelection", "setActiveIssueId", "mode", "documentId",
      `"use strict";\n${recovery[1]}`,
    );
    run(
      documents,
      (text) => { resetTexts.push(text); overrides = []; },
      (value) => transitions.push(["selection", value]),
      (value) => transitions.push(["activeIssueId", value]),
      mode,
      recordId,
    );
    return { overrides, resetTexts, transitions, calls };
  };

  const active = runRecovery();
  assert.deepEqual(active.resetTexts, [firstDraft], "the saved text must start with a fresh review slate");
  assert.equal(forcedCount(active.overrides), 0);
  assert.equal(active.calls.length, 1, "the real recovery action must still run");
  assert.ok(active.transitions.some(([key]) => key === "selection"));
  assert.ok(active.transitions.some(([key]) => key === "activeIssueId"));

  const flushFailed = runRecovery({ recoveryResult: false });
  assert.deepEqual(flushFailed.resetTexts, [firstDraft],
    "a false flush result can follow the in-memory replacement, so it must not preserve stale ids");
  assert.equal(forcedCount(flushFailed.overrides), 0);

  const untouched = [
    runRecovery({ recordId: "doc-b" }),
    runRecovery({ mode: "keep-mine" }),
    runRecovery({ mode: "keep-both" }),
    runRecovery({ includeRecord: false }),
  ];
  for (const scenario of untouched) {
    assert.deepEqual(scenario.resetTexts, [], "other choices and documents must preserve the current review state");
    assert.equal(forcedCount(scenario.overrides), 1);
    assert.equal(scenario.calls.length, 1, "the recovery action must not be swallowed");
  }
  assert.match(recovery[2], /resetUnhidden/u, "the callback must declare its reset dependency");
  assert.match(page, /onRecover=\{recoverDocumentConflict\}/u, "the dialog must use the guarded callback");
});
