import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const hookUrl = new URL("../hooks/useInstallPrompt.ts", import.meta.url);
const sectionUrl = new URL("../components/draftwise/AppInstallSection.tsx", import.meta.url);

function section(source, start, end) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  return startAt >= 0 && endAt > startAt ? source.slice(startAt, endAt) : "";
}

// The repo has no component harness, so these source assertions pin the
// one-use browser-event contract while the real prompt remains a parked
// browser journey.
test("each captured install event is single-flight and retired after every attempt", async () => {
  const source = await readFile(hookUrl, "utf8");
  const install = section(source, "const install = useCallback", "return { canInstall");

  assert.match(source, /installing: boolean;/u, "the hook must expose its pending state");
  assert.match(install, /if \(pendingRef\.current\) return pendingRef\.current;/u,
    "rapid repeated calls must share the active attempt");
  assert.match(install, /const promptEvent = event;/u,
    "the attempt must keep the exact event it started with");
  assert.match(install, /pendingRef\.current = pending;/u);
  assert.match(install, /setInstalling\(true\);[\s\S]*promptResult = Promise\.resolve\(promptEvent\.prompt\(\)\);/u,
    "the browser prompt must be called synchronously from the user action");
  assert.match(install, /await promptEvent\.userChoice;/u);
  assert.match(install, /setEvent\(\(current\) => \(current === promptEvent \? null : current\)\);/u,
    "the used event must be retired without clearing a newer event");
  assert.match(install, /if \(pendingRef\.current === pending\) pendingRef\.current = null;/u);
  assert.match(install, /setInstalling\(false\);/u,
    "success, dismissal and failure must all release the pending state");
});

test("the install button exposes waiting and outcome states accessibly", async () => {
  const source = await readFile(sectionUrl, "utf8");

  assert.match(source, /const \{ canInstall, installed, installing, install \} = installPrompt;/u);
  assert.match(source, /disabled=\{installing\}/u,
    "the native button must be disabled while the browser choice is pending");
  assert.match(source, /setMessage\("Waiting for your browser's install choice…"\);/u);
  assert.match(source, /installing \? "Waiting for browser…" : "Install Draftwise"/u);
  assert.match(source, /<p className="writing-profile-transfer-message" role="status" aria-live="polite" aria-atomic="true">\{message \?\? ""\}<\/p>/u,
    "the polite status must stay mounted so waiting and outcome text can be announced");
  assert.match(source, /Install accepted\. Your browser will finish adding Draftwise/u,
    "acceptance must not claim the browser has already finished installing");
  assert.doesNotMatch(source, /install it later from here/u,
    "a dismissed one-use event cannot leave a promise to reuse the same button");
});
