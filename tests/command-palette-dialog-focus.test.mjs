import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const palette = await import("../lib/command-palette.ts");

test("ordinary palette commands keep their existing dispatch order", () => {
  const events = [];
  const scheduled = [];
  palette.dispatchPaletteCommand(
    { id: "theme", label: "Toggle theme", group: "App" },
    (id) => events.push(`run:${id}`),
    (open) => events.push(`close:${open}`),
    (callback) => scheduled.push(callback),
  );

  assert.deepEqual(events, ["run:theme", "close:false"]);
  assert.equal(scheduled.length, 0);
});

test("a dialog command restores the opener before the next dialog runs", () => {
  const events = [];
  const timers = [];
  const [command] = palette.rankCommands([
    { id: "settings", label: "Open settings", group: "App", opensDialog: true },
  ], "settings");

  palette.dispatchPaletteCommand(
    command,
    (id) => events.push(`run:${id}`),
    (open) => {
      events.push(`close:${open}`);
      // The page registers its return-focus timer inside onOpenChange(false).
      timers.push(() => events.push("restore:opener"));
    },
    (callback) => timers.push(callback),
  );

  assert.deepEqual(events, ["close:false"]);
  assert.equal(timers.length, 2);
  timers[0]();
  assert.deepEqual(events, ["close:false", "restore:opener"]);
  timers[1]();
  assert.deepEqual(events, ["close:false", "restore:opener", "run:settings"]);
});

test("an empty palette selection does not run or close anything", () => {
  let called = false;
  palette.dispatchPaletteCommand(
    undefined,
    () => { called = true; },
    () => { called = true; },
    () => { called = true; },
  );
  assert.equal(called, false);
});

test("the component and page wire the focus handoff without changing ordinary commands", async () => {
  const [component, page] = await Promise.all([
    readFile(new URL("../components/draftwise/dialogs/CommandPalette.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);

  // The page's existing return-focus timer is the single owner for palette
  // close focus; the old palette must not pull focus out of a new dialog.
  assert.match(component, /onCloseAutoFocus=\{\(event\) => event\.preventDefault\(\)\}/u);
  assert.match(component, /dispatchPaletteCommand\(command, onRun, onOpenChange\)/u);

  const lines = page.split(/\r?\n/u);
  for (const id of ["find", "settings", "shortcuts"]) {
    const line = lines.find((candidate) => candidate.includes(`{ id: "${id}",`));
    assert.ok(line?.includes("opensDialog: true"), `${id} must declare its dialog handoff`);
  }
  const newDraft = lines.find((candidate) => candidate.includes('{ id: "new-draft",'));
  assert.ok(newDraft?.includes('opensDialog: Boolean((documents.active?.draft ?? "").trim())'), "new-draft must defer only when it will open its confirmation");
});
