import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { exportProfile } from "../lib/profile-transfer.ts";
import { DEFAULT_STYLE_PREFERENCES } from "../packages/types/src/index.ts";

const settingsUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);

async function handlerBody() {
  const settings = await readFile(settingsUrl, "utf8");
  const marker = "  const exportStyleProfile = () => {";
  const start = settings.indexOf(marker);
  const end = settings.indexOf("\n  };", start + marker.length);
  assert.ok(start >= 0 && end > start, "the real profile export handler should be readable");
  return settings.slice(start + marker.length, end);
}

function styleFixture(overrides = {}) {
  return {
    ...DEFAULT_STYLE_PREFERENCES,
    personalDictionary: ["brontosaurus"],
    preferredTerminology: { utilise: "use" },
    learned: [],
    ...overrides,
  };
}

function runHandler(body, {
  style = styleFixture(),
  downloadError = null,
  exportError = null,
  circularExport = false,
} = {}) {
  const downloads = [];
  const messages = [];
  const run = new Function(
    "style",
    "exportProfile",
    "downloadFile",
    "setTransferMessage",
    `"use strict";\n${body}`,
  );
  const execute = () => run(
    style,
    () => {
      if (exportError) throw exportError;
      const exported = exportProfile(style);
      if (circularExport) exported.circular = exported;
      return exported;
    },
    (file) => {
      downloads.push(file);
      if (downloadError) throw downloadError;
    },
    (message) => messages.push(message),
  );
  return { execute, downloads, messages, style };
}

test("a blocked profile download is explained without changing the profile", async () => {
  const body = await handlerBody();
  const harness = runHandler(body, { downloadError: new Error("synthetic blocked profile download") });
  const before = JSON.stringify(harness.style);

  assert.doesNotThrow(harness.execute, "a browser download exception must not escape Settings");
  assert.equal(JSON.stringify(harness.style), before);
  assert.equal(harness.messages.length, 1);
  assert.match(harness.messages[0], /could not start the profile download/iu);
  assert.match(harness.messages[0], /unchanged/iu);
  assert.match(harness.messages[0], /download settings/iu);
  assert.doesNotMatch(harness.messages[0], /profile exported/iu);
});

test("profile construction and serialization failures have the same recovery path", async () => {
  const body = await handlerBody();
  for (const options of [
    { exportError: new Error("synthetic profile construction failure") },
    { circularExport: true },
  ]) {
    const harness = runHandler(body, options);
    assert.doesNotThrow(harness.execute);
    assert.equal(harness.downloads.length, 0);
    assert.equal(harness.messages.length, 1);
    assert.match(harness.messages[0], /could not start the profile download/iu);
    assert.match(harness.messages[0], /unchanged/iu);
  }
});

test("a successful handoff says the download started and preserves the private profile payload", async () => {
  const body = await handlerBody();
  const harness = runHandler(body);
  assert.doesNotThrow(harness.execute);

  assert.equal(harness.downloads.length, 1);
  assert.equal(harness.downloads[0].filename, "draftwise-profile.json");
  const payload = JSON.parse(harness.downloads[0].content);
  assert.equal(payload.kind, "draftwise-profile");
  assert.deepEqual(payload.profile.personalDictionary, ["brontosaurus"]);
  assert.equal(payload.profile.preferredTerminology.utilise, "use");
  assert.equal(JSON.stringify(payload).includes("apiKey"), false);
  assert.equal(harness.messages.length, 1);
  assert.match(harness.messages[0], /^Profile download started/iu);
  assert.match(harness.messages[0], /Check your browser’s downloads to confirm the file saved/iu);
  assert.match(harness.messages[0], /no keys, no drafts/iu);
  assert.doesNotMatch(harness.messages[0], /^Profile exported/iu);
});

test("an empty profile remains exportable", async () => {
  const body = await handlerBody();
  const harness = runHandler(body, {
    style: styleFixture({ personalDictionary: [], preferredTerminology: {}, learned: [] }),
  });
  assert.doesNotThrow(harness.execute);
  assert.equal(harness.downloads.length, 1);
  assert.deepEqual(JSON.parse(harness.downloads[0].content).profile.personalDictionary, []);
});
