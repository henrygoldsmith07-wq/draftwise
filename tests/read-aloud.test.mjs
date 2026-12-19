import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chooseVoice, speakableText, speechSegments } from "../lib/read-aloud.ts";

const hookUrl = new URL("../hooks/useReadAloud.ts", import.meta.url);

async function hookSource() {
  return readFile(hookUrl, "utf8");
}

// Read aloud is only useful if the highlight and the voice agree on what is
// being said, so the tests are mostly about offsets: every segment must be a
// contiguous piece of the draft, in order, covering the prose and nothing else.

test("segments are ordered, contiguous pieces of the draft", () => {
  const text = "The first sentence is here. The second one follows it! Is there a third?";
  const segments = speechSegments(text);
  assert.deepEqual(segments.map((segment) => segment.spoken), [
    "The first sentence is here.",
    "The second one follows it!",
    "Is there a third?",
  ]);
  for (const segment of segments) {
    assert.equal(text.slice(segment.start, segment.end), segment.spoken, "offsets must point at the spoken text");
  }
  assert.equal(segments.at(-1).end, text.length, "the last segment ends at the end of the draft");
});

test("headings and list markers are spoken as prose, not as punctuation", () => {
  const text = "# Quarterly update\n\n- Revenue grew by twelve percent.\n- Costs stayed flat.";
  const segments = speechSegments(text);
  assert.deepEqual(segments.map((segment) => segment.spoken), [
    "Quarterly update",
    "Revenue grew by twelve percent.",
    "Costs stayed flat.",
  ]);
  // The offset still covers the marker so the highlight includes the bullet.
  assert.equal(text.slice(segments[1].start, segments[1].end), "- Revenue grew by twelve percent.");
});

test("markdown emphasis and links are spoken without their syntax", () => {
  assert.equal(speakableText("This is **very** important and _fairly_ well `documented`."), "This is very important and fairly well documented.");
  assert.equal(speakableText("Read the [drafting guide](https://example.com/guide) first."), "Read the drafting guide first.");
  assert.equal(speakableText("![A chart of revenue](revenue.png) shows the trend."), "A chart of revenue shows the trend.");
  // A raw URL is not read out as a sequence of letters.
  assert.equal(speakableText("Contact <support@example.com> for help."), "Contact for help.");
});

test("fenced code is not read aloud", () => {
  const text = "Explain the function first.\n\n```js\nconst value = compute(1, 2);\n```\n\nThen describe the result.";
  const segments = speechSegments(text);
  assert.deepEqual(segments.map((segment) => segment.spoken), [
    "Explain the function first.",
    "Then describe the result.",
  ]);
  assert.ok(!segments.some((segment) => segment.spoken.includes("const value")), "source code is not prose");
});

test("a very long sentence is split so one utterance cannot be truncated", () => {
  // Chrome drops an utterance after roughly fifteen seconds of speech, so a
  // whole paragraph in one utterance stops silently. Each piece must stay
  // short, and every piece must still be a slice of the draft.
  const sentence = `${"The writer keeps adding clauses to a single sentence, ".repeat(12)}and then stops.`;
  const segments = speechSegments(sentence);
  assert.ok(segments.length > 1, "a long sentence needs more than one utterance");
  for (const segment of segments) {
    assert.ok(segment.spoken.length <= 220, `segment is ${segment.spoken.length} characters`);
    assert.ok(sentence.includes(segment.spoken), "the spoken text is a slice of the draft");
  }
  assert.equal(segments.map((segment) => segment.spoken).join(" ").replace(/\s+/gu, " "), sentence.replace(/\s+/gu, " "));
});

test("an empty or whitespace-only draft has nothing to read", () => {
  assert.deepEqual(speechSegments(""), []);
  assert.deepEqual(speechSegments("   \n\n \t"), []);
});

test("a draft that is only a code fence produces no segments", () => {
  assert.deepEqual(speechSegments("```\nconst value = 1;\n```"), []);
});

test("the voice matches the draft dialect, and prefers a local one", () => {
  const voices = [
    { name: "English (United States)", lang: "en-US", localService: true },
    { name: "English (United Kingdom)", lang: "en-GB", localService: false },
    { name: "Deutsch", lang: "de-DE", localService: true },
  ];
  assert.equal(chooseVoice(voices, "en-GB")?.lang, "en-GB", "the draft's dialect wins over the default");
  assert.equal(chooseVoice(voices, "en-US")?.lang, "en-US");
});

test("a local voice is preferred over a network voice in the same language", () => {
  const voices = [
    { name: "Network English", lang: "en-US", localService: false },
    { name: "System English", lang: "en-US", localService: true },
  ];
  assert.equal(chooseVoice(voices, "en-US")?.name, "System English", "offline reading must not depend on a server");
});

test("voice selection falls back sensibly and never invents a voice", () => {
  assert.equal(chooseVoice([], "en-GB"), null);
  // Only a different English dialect is installed: still better than a German
  // voice reading English, and the dialect preference is a preference.
  assert.equal(chooseVoice([{ name: "English", lang: "en-AU" }], "en-GB")?.lang, "en-AU");
  // No English at all: leave the utterance's default in charge.
  assert.equal(chooseVoice([{ name: "Deutsch", lang: "de-DE" }], "en-GB"), null);
  assert.equal(chooseVoice([{ name: "English", lang: "en_GB" }], "en-GB")?.lang, "en_GB", "underscore locales are common");
});

// The hook itself drives the browser's speech engine, which cannot be exercised
// in this suite: it needs a React renderer and `window.speechSynthesis` /
// `SpeechSynthesisUtterance`, neither of which exists in Node, and it imports
// the `@/...` path alias that Node's ESM loader does not resolve. This repo has
// no jsdom / react-test-renderer / testing-library harness (see package.json),
// and its established way to pin hook lifecycle rules — e.g.
// `rewrite-lifecycle.test.mjs` and `editor-state.test.mjs` — is to assert on the
// hook's source. The pure, browser-free behaviour (segmentation, voice choice)
// is covered behaviourally by the tests above; the lifecycle invariants below
// are pinned statically so a queued start cannot leak into a new view.

test("the deferred first segment keeps its timer id so a queued start can be cancelled", async () => {
  const source = await hookSource();
  // Cancelling and speaking in the same task makes Chrome drop the utterance,
  // so the zero-delay setTimeout is load-bearing and must stay.
  assert.match(source, /same task makes Chrome/u, "the reason for the deferred start is preserved");
  assert.match(source, /useRef<number \| null>\(null\)/u, "the deferred start's timer id is held in a ref");
  assert.match(source, /clearPendingStart/u, "a helper clears the pending timer");

  const start = source.match(/const start = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[/u);
  assert.ok(start, "start callback should exist");
  const body = start[1];
  // A new run supersedes any start still queued from the previous one.
  const clearAt = body.indexOf("clearPendingStart()");
  const scheduleAt = body.indexOf("window.setTimeout(");
  assert.ok(clearAt !== -1 && scheduleAt !== -1 && clearAt < scheduleAt, "the previous timer is cleared before a new one is queued");
  assert.match(body, /startTimerRef\.current = window\.setTimeout\(\(\) => \{[\s\S]*?speakFrom\(0, run\)[\s\S]*?\}, 0\);/u);
  assert.match(body, /startTimerRef\.current = null;/u, "a timer that fires clears its own id");
});

test("unmount clears a queued start and invalidates its run token", async () => {
  const source = await hookSource();
  const cleanupStart = source.indexOf("useEffect(() => () => {");
  const returnStart = source.indexOf("return { supported,", cleanupStart);
  assert.notEqual(cleanupStart, -1, "unmount cleanup should exist");
  assert.notEqual(returnStart, -1, "the hook return should follow cleanup");
  const cleanup = source.slice(cleanupStart, returnStart);
  assert.match(cleanup, /clearPendingStart\(\)/u, "the queued first-segment timer is cleared");
  assert.match(cleanup, /runRef\.current \+= 1/u, "the run token is invalidated if the callback was already dispatched");
  assert.match(cleanup, /cancelEngine\(\)/u, "the engine is still stopped");
  const clearAt = cleanup.indexOf("clearPendingStart()");
  const invalidateAt = cleanup.indexOf("runRef.current += 1");
  const cancelAt = cleanup.indexOf("cancelEngine()");
  assert.ok(clearAt < invalidateAt && invalidateAt < cancelAt, "both guards run before the engine is cancelled");
});

test("stopping or a draft change also drops a queued start", async () => {
  const source = await hookSource();
  const resetStart = source.indexOf("const reset = useCallback((");
  const speakStart = source.indexOf("const speakFrom = useCallback((", resetStart);
  assert.notEqual(resetStart, -1, "reset callback should exist");
  assert.notEqual(speakStart, -1, "speakFrom callback should follow reset");
  const reset = source.slice(resetStart, speakStart);
  assert.match(reset, /clearPendingStart\(\)/u, "reset clears a start queued for the next tick");
  assert.match(reset, /runRef\.current \+= 1/u, "reset also invalidates the run token");
});

test("a stale queued callback still cannot start speech on its own", async () => {
  const source = await hookSource();
  const speak = source.match(/const speakFrom = useCallback\(\(index: number, run: number\) => \{([\s\S]*?)\n  \}, \[/u);
  assert.ok(speak, "speakFrom callback should exist");
  assert.match(speak[1], /if \(!engine \|\| run !== runRef\.current\) return;/u, "the run token gates every utterance");
});

test("browser cancellation resets the current run without touching a newer one", async () => {
  const source = await hookSource();
  const match = source.match(/utterance\.onerror = \(event\) => \{([\s\S]*?)\n      \};/u);
  assert.ok(match, "the real utterance error handler should be readable");

  function run(error, eventRun = 4, currentRun = 4) {
    const state = { status: "speaking", range: { start: 0, end: 12 }, message: "Reading 1 of 1" };
    const transitions = [];
    const runRef = { current: currentRun };
    const reset = (announcement) => {
      runRef.current += 1;
      state.status = "idle";
      state.range = null;
      state.message = announcement;
      transitions.push(["reset", announcement]);
    };
    const setMessage = (message) => {
      state.message = message;
      transitions.push(["message", message]);
    };
    const handler = new Function(
      "event", "run", "runRef", "reset", "setMessage",
      `"use strict";\n${match[1]}`,
    );
    handler({ error }, eventRun, runRef, reset, setMessage);
    return { state, transitions };
  }

  for (const error of ["canceled", "interrupted"]) {
    const result = run(error);
    assert.equal(result.state.status, "idle", `${error} must leave the reading state`);
    assert.equal(result.state.range, null, `${error} must clear the spoken highlight`);
    assert.equal(result.state.message, "Reading stopped by the browser.");
  }
  assert.deepEqual(run("canceled", 3, 4).transitions, [], "a stale event must not reset a newer run");
  assert.deepEqual(run("synthesis-failed").transitions, [
    ["reset", ""],
    ["message", "Your browser could not read this draft aloud."],
  ], "genuine speech failures keep their existing feedback");
});

test("pause during startup cancels the deferred utterance and resume restarts it", async () => {
  const source = await hookSource();
  const body = (name) => {
    const match = source.match(new RegExp(`const ${name} = useCallback\\(\\(\\) => \\{([\\s\\S]*?)\\n  \\}, \\[`, "u"));
    assert.ok(match, `${name} callback should be readable`);
    return match[1];
  };
  const events = [];
  const timers = new Map();
  let nextTimer = 0;
  const state = { status: "idle", position: 0, total: 0, range: null, message: "" };
  const runRef = { current: 0 };
  const startTimerRef = { current: null };
  const positionRef = { current: 0 };
  const segmentsRef = { current: [] };
  const spokenTextRef = { current: null };
  const windowObject = {
    speechSynthesis: {
      pause: () => events.push(["engine.pause"]),
      resume: () => events.push(["engine.resume"]),
      cancel: () => events.push(["engine.cancel"]),
    },
    setTimeout: (callback) => {
      const id = ++nextTimer;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  const scope = {
    window: windowObject,
    text: "First passage.",
    speechSegments: () => [{ spoken: "First passage.", start: 0, end: 15 }],
    runRef,
    startTimerRef,
    positionRef,
    segmentsRef,
    spokenTextRef,
    setTotal: (value) => { state.total = value; },
    setPosition: (value) => { state.position = value; },
    setRange: (value) => { state.range = value; },
    setStatus: (value) => { state.status = value; },
    setMessage: (value) => { state.message = value; },
    cancelEngine: () => windowObject.speechSynthesis.cancel(),
    clearPendingStart: () => {
      if (startTimerRef.current === null) return;
      windowObject.clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    },
    speakFrom: (index, run) => {
      if (run === runRef.current) events.push(["speakFrom", index, run]);
    },
  };
  const execute = (name) => new Function("scope", `with (scope) { ${body(name)} }`)(scope);
  const flush = () => {
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach((callback) => callback());
  };
  const count = (name) => events.filter((event) => event[0] === name).length;

  execute("start");
  const firstRun = runRef.current;
  execute("pause");
  assert.equal(timers.size, 0, "Pause clears the deferred first utterance");
  assert.notEqual(runRef.current, firstRun, "Pause invalidates a callback that may already be dispatched");
  flush();
  assert.equal(count("speakFrom"), 0, "no speech starts after startup Pause");
  assert.equal(state.status, "paused");
  assert.equal(state.message, "Reading paused.");
  assert.equal(state.range, null);

  execute("resume");
  assert.equal(timers.size, 1, "Resume queues a fresh first utterance");
  flush();
  assert.equal(count("speakFrom"), 1, "the retained draft starts exactly once");
  assert.equal(state.status, "speaking");

  // Once an utterance has started, the existing native engine controls remain.
  positionRef.current = 1;
  state.position = 1;
  const cancelsBeforeActivePause = count("engine.cancel");
  execute("pause");
  execute("resume");
  assert.equal(count("engine.pause"), 1);
  assert.equal(count("engine.resume"), 1);
  assert.equal(count("engine.cancel"), cancelsBeforeActivePause, "active playback is not cancelled");
  assert.equal(count("speakFrom"), 1, "active pause/resume does not restart the segment");

  const controls = await readFile(new URL("../components/draftwise/ReadAloudControls.tsx", import.meta.url), "utf8");
  const progress = controls.match(/const progress = ([\s\S]*?);\r?\n\r?\n  return \(/u);
  assert.ok(progress, "the real progress label should be readable");
  const label = new Function("status", "position", "total", `return (${progress[1]});`)("paused", 0, 2);
  assert.equal(label, "Paused before reading", "startup Pause is not mislabeled as Preparing");
});
