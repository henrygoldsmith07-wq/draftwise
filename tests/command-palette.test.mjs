import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MAX_PALETTE_RESULTS,
  paletteKeyAllowed,
  flattenCommandGroups,
  groupCommands,
  rankCommands,
  resolvePaletteIndex,
  stepPaletteIndex,
} from "../lib/command-palette.ts";

const COMMANDS = [
  { id: "home", label: "Go to documents", group: "Navigate" },
  { id: "insights", label: "Open writing insights", group: "Navigate", keywords: ["scores", "report"] },
  { id: "find", label: "Find and replace in this draft", group: "This draft", shortcut: "Ctrl+F" },
  { id: "settings", label: "Open settings", group: "App", keywords: ["api key", "provider"] },
  { id: "theme", label: "Toggle dark mode", group: "App", keywords: ["light", "appearance"] },
];

test("an empty query keeps every enabled command in its supplied order", () => {
  assert.deepEqual(rankCommands(COMMANDS, "").map((command) => command.id), [
    "home", "insights", "find", "settings", "theme",
  ]);
  assert.deepEqual(rankCommands(COMMANDS, "   ").map((command) => command.id), [
    "home", "insights", "find", "settings", "theme",
  ]);
});

test("a literal substring in the label outranks a scattered match", () => {
  const ranked = rankCommands(COMMANDS, "settings");
  assert.equal(ranked[0].id, "settings");
  // The group name also contains "App" but no other label contains the word.
  assert.equal(ranked.length, 1);
});

test("matching is case-insensitive", () => {
  assert.deepEqual(rankCommands(COMMANDS, "FIND").map((command) => command.id), ["find"]);
  assert.deepEqual(rankCommands(COMMANDS, "Insights").map((command) => command.id), ["insights"]);
});

test("keywords match terms that are not in the label", () => {
  assert.deepEqual(rankCommands(COMMANDS, "api key").map((command) => command.id), ["settings"]);
  assert.deepEqual(rankCommands(COMMANDS, "report").map((command) => command.id), ["insights"]);
});

test("an ordered subsequence finds a command without the exact phrase", () => {
  const ranked = rankCommands(COMMANDS, "opnset");
  assert.equal(ranked[0].id, "settings");
});

test("disabled commands are hidden and unmatched queries return nothing", () => {
  const withDisabled = COMMANDS.map((command) => (
    command.id === "find" ? { ...command, enabled: false } : command
  ));
  assert.equal(rankCommands(withDisabled, "find").length, 0);
  assert.deepEqual(rankCommands(withDisabled, "").map((command) => command.id), [
    "home", "insights", "settings", "theme",
  ]);
  assert.deepEqual(rankCommands(COMMANDS, "no such command"), []);
});

test("results are bounded and grouping keeps contiguous categories in rank order", () => {
  const many = Array.from({ length: MAX_PALETTE_RESULTS + 25 }, (_, index) => ({
    id: `doc-${index}`, label: "Open document", group: "Documents",
  }));
  assert.equal(rankCommands(many, "").length, MAX_PALETTE_RESULTS);
  assert.equal(rankCommands(many, "", 5).length, 5);
  const groups = groupCommands(rankCommands(COMMANDS, ""));
  assert.deepEqual(groups.map((group) => group.group), ["Navigate", "This draft", "App"]);
  assert.deepEqual(groups[0].commands.map((command) => command.id), ["home", "insights"]);
});

test("grouped display order is explicit when ranking interleaves categories", () => {
  const ranked = [
    { id: "nav-first", label: "Open writing insights", group: "Navigate" },
    { id: "app-first", label: "Open settings", group: "App" },
    { id: "nav-second", label: "Go to documents", group: "Navigate" },
    { id: "doc-first", label: "Open Alpha", group: "Documents" },
  ];
  const display = flattenCommandGroups(groupCommands(ranked));
  assert.deepEqual(ranked.map((command) => command.id), ["nav-first", "app-first", "nav-second", "doc-first"]);
  assert.deepEqual(display.map((command) => command.id), ["nav-first", "nav-second", "app-first", "doc-first"]);

  // The next visible row, not the next row in the pre-grouping ranking, is the
  // row ArrowDown must select. Identity tracking still follows that command.
  const start = resolvePaletteIndex(display, "nav-first");
  const next = stepPaletteIndex(start, display.length, "next");
  assert.equal(display[next].id, "nav-second");
  assert.equal(display[resolvePaletteIndex(display, "nav-second")].id, "nav-second");
});

test("the palette uses rendered order for highlight, arrows, ARIA and Enter", async () => {
  const component = await readFile(
    new URL("../components/draftwise/dialogs/CommandPalette.tsx", import.meta.url), "utf8");
  assert.match(component, /const displayCommands = useMemo\(\(\) => flattenCommandGroups\(groups\)/u);
  assert.match(component, /displayCommands\.forEach/u);
  assert.match(component, /resolvePaletteIndex\(displayCommands, activeId\)/u);
  assert.match(component, /displayCommands\[position\]\?\.id/u);
  assert.match(component, /stepPaletteIndex\(index, displayCommands\.length, "next"\)/u);
  assert.match(component, /stepPaletteIndex\(index, displayCommands\.length, "previous"\)/u);
  assert.match(component, /run\(displayCommands\[index\]\)/u);
  assert.match(component, /aria-activedescendant=\{index >= 0 && displayCommands\[index\]/u);
});

test("navigation wraps and reports an empty list honestly", () => {
  assert.equal(stepPaletteIndex(-1, 3, "next"), 0);
  assert.equal(stepPaletteIndex(0, 3, "previous"), 2);
  assert.equal(stepPaletteIndex(2, 3, "next"), 0);
  assert.equal(stepPaletteIndex(0, 0, "next"), -1);
  assert.equal(stepPaletteIndex(0, 0, "previous"), -1);
});

test("the highlight follows the command when the live list shifts under it", () => {
  const before = rankCommands(COMMANDS, "");
  const activeId = before[2].id; // the writer is on "find", row 2
  assert.equal(activeId, "find");

  // A command above the highlight leaves the list (cross-tab deletion).
  const shrunk = rankCommands(COMMANDS.filter((command) => command.id !== "home"), "");
  const shrunkIndex = resolvePaletteIndex(shrunk, activeId);
  assert.equal(shrunkIndex, 1);
  assert.equal(shrunk[shrunkIndex].id, "find");
  // The old bare row number would have landed on a different command.
  assert.notEqual(shrunk[2].id, "find");

  // A command arriving above the highlight pushes it down; it still follows.
  const grown = rankCommands([{ id: "new", label: "New arrival", group: "App" }, ...COMMANDS], "");
  const grownIndex = resolvePaletteIndex(grown, activeId);
  assert.equal(grownIndex, 3);
  assert.equal(grown[grownIndex].id, "find");
});

test("the highlight falls back to a visible row when the command leaves the list", () => {
  const results = rankCommands(COMMANDS, "");
  const index = resolvePaletteIndex(results, "deleted-cross-tab");
  assert.equal(index, 0);
  assert.equal(results[index].id, "home");
});

test("no highlight yet means the first row, and an empty list means nothing", () => {
  const results = rankCommands(COMMANDS, "");
  assert.equal(resolvePaletteIndex(results, null), 0);
  assert.equal(resolvePaletteIndex([], null), -1);
  assert.equal(resolvePaletteIndex([], "find"), -1);
});

test("the palette shortcut stands down behind another dialog but always closes itself", () => {
  const ctrlK = { key: "k", ctrlKey: true };
  const cmdK = { key: "K", metaKey: true };
  assert.equal(paletteKeyAllowed(ctrlK, { paletteOpen: false, dialogOpen: false }), true);
  assert.equal(paletteKeyAllowed(cmdK, { paletteOpen: false, dialogOpen: false }), true);
  assert.equal(paletteKeyAllowed(ctrlK, { paletteOpen: true, dialogOpen: true }), true);
  assert.equal(paletteKeyAllowed(ctrlK, { paletteOpen: false, dialogOpen: true }), false);
  assert.equal(paletteKeyAllowed(cmdK, { paletteOpen: false, dialogOpen: true }), false);
});

test("the palette guard still requires its own modified key", () => {
  assert.equal(paletteKeyAllowed({ key: "k" }, { paletteOpen: false, dialogOpen: false }), false);
  assert.equal(paletteKeyAllowed({ key: "a", ctrlKey: true }, { paletteOpen: false, dialogOpen: false }), false);
  assert.equal(paletteKeyAllowed({ key: "k" }, { paletteOpen: true, dialogOpen: true }), false);
});
