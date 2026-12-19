import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const dialogUrl = new URL("../components/draftwise/ProviderSettingsDialog.tsx", import.meta.url);
const sectionUrl = new URL("../components/draftwise/AppInstallSection.tsx", import.meta.url);

test("the app shell captures the one-time install event before Settings mounts", async () => {
  const [page, dialog, section] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(dialogUrl, "utf8"),
    readFile(sectionUrl, "utf8"),
  ]);

  const homeAt = page.indexOf("export default function Home()");
  const settingsAt = page.indexOf("const [settingsOpen", homeAt);
  const promptAt = page.indexOf("const installPrompt = useInstallPrompt();", homeAt);
  assert.ok(homeAt >= 0 && settingsAt > homeAt, "the app shell and its Settings state should be readable");
  assert.ok(
    promptAt > homeAt && promptAt < settingsAt,
    "the install listener must be owned by the always-mounted app shell, not the lazy dialog",
  );
  assert.match(page, /import \{ useInstallPrompt \} from "@\/hooks\/useInstallPrompt";/u);
  assert.ok(page.includes("installPrompt={installPrompt}"), "the captured state must reach Settings");
  assert.match(page, /settingsOpen \|\| settingsDialogMounted/u, "the lazy Settings rendering must remain intact");

  assert.match(dialog, /installPrompt: InstallState;/u);
  assert.match(dialog, /<AppInstallSection installPrompt=\{installPrompt\} \/>/u);
  assert.match(section, /installPrompt: InstallState/u);
  assert.doesNotMatch(section, /useInstallPrompt\(\)/u, "the section must not register a second listener");
});

test("the install section consumes the supplied state and keeps its existing controls", async () => {
  const section = await readFile(sectionUrl, "utf8");
  assert.match(
    section,
    /export function AppInstallSection\(\{ installPrompt \}: \{ installPrompt: InstallState \}\)/u,
  );
  assert.match(section, /const \{ canInstall, installed, installing, install \} = installPrompt;/u);
  assert.match(section, /disabled=\{installing\}/u);
  assert.match(section, /role="status" aria-live="polite" aria-atomic="true"/u);
  assert.match(section, /Install Draftwise/u);
});
