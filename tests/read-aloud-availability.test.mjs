import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readAloudAvailabilityReason } from "../lib/read-aloud.ts";

const editorUrl = new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url);
const controlsUrl = new URL("../components/draftwise/ReadAloudControls.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

test("Listen explains loading, unsupported, empty and ready states", () => {
  const loading = readAloudAvailabilityReason({ supported: true, hasText: true, loading: true });
  assert.equal(loading, "The editor is still loading. Listen will be available when your draft is ready.");
  assert.equal(
    readAloudAvailabilityReason({ supported: false, hasText: false, loading: true }),
    loading,
    "temporary loading takes precedence over the other reasons",
  );
  assert.equal(
    readAloudAvailabilityReason({ supported: false, hasText: true, loading: false }),
    "This browser cannot read text aloud: it has no speech voices installed.",
  );
  assert.equal(
    readAloudAvailabilityReason({ supported: true, hasText: false, loading: false }),
    "Write something first, then listen to it.",
  );
  assert.equal(readAloudAvailabilityReason({ supported: true, hasText: true, loading: false }), null);
});

test("the editor renders one visible reason below the toolbar and associates it with Listen", async () => {
  const editor = await readFile(editorUrl, "utf8");
  const controls = await readFile(controlsUrl, "utf8");

  assert.match(editor, /const readAloudReason = readAloudAvailabilityReason\(\{[\s\S]*?supported: readAloud\.supported,[\s\S]*?hasText: hasReadAloudText,[\s\S]*?loading: props\.loading,/u);
  assert.match(editor, /<ReadAloudControls[^>]*availabilityReason=\{readAloudReason\}[^>]*availabilityReasonId=\{readAloudReasonId\}/u);
  assert.match(editor, /<p id=\{readAloudReasonId\} className="read-aloud-reason">\{readAloudReason\}<\/p>/u);

  const toolbarAt = editor.indexOf('<div className="editor-toolbar">');
  const reasonAt = editor.indexOf('<p id={readAloudReasonId}');
  const scrollAt = editor.indexOf('<div className="editor-scroll-wrap">');
  assert.ok(toolbarAt >= 0 && reasonAt > toolbarAt && scrollAt > reasonAt,
    "the explanation sits between the fixed toolbar and the editor scroll area");

  assert.match(controls, /aria-describedby=\{unavailable \? reasonId : undefined\}/u);
  assert.match(controls, /status === "idle" && availabilityReasonId === undefined && unavailable/u,
    "standalone callers retain a description without duplicating the editor's visible paragraph");
});

test("ready and active speech keep their controls and draft input unchanged", async () => {
  const editor = await readFile(editorUrl, "utf8");
  const controls = await readFile(controlsUrl, "utf8");

  assert.match(editor, /\{readAloud\.status === "idle" && readAloudReason \? \(/u,
    "active speech never renders a stale availability reason");
  assert.match(editor, /<textarea[^>]*value=\{props\.draft\}[^>]*onChange=\{props\.onDraftChange\}/u);
  assert.match(controls, /onClick=\{controller\.start\}/u);
  assert.match(controls, /onClick=\{status === "paused" \? controller\.resume : controller\.pause\}/u);
  assert.match(controls, /onClick=\{controller\.stop\}/u);
  assert.match(controls, /<span className="sr-only" role="status" aria-live="polite">\{controller\.message\}<\/span>/u);
});

test("the visible reason has wrapping and contained padding", async () => {
  const css = await readFile(cssUrl, "utf8");
  const rule = css.match(/\.read-aloud-reason \{([\s\S]*?)\}/u);
  assert.ok(rule, "the reason has its own layout rule");
  assert.match(rule[1], /white-space: normal;/u);
  assert.match(rule[1], /overflow-wrap: anywhere;/u);
  assert.match(rule[1], /padding: 7px 14px;/u, "the reason uses the editor card's horizontal gutter");
});
