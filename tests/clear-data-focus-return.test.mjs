import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const pageUrl = new URL("../app/page.tsx", import.meta.url);
const dialogUrl = new URL("../components/draftwise/dialogs/ClearDataDialog.tsx", import.meta.url);
const sharedDialogUrl = new URL("../components/ui/dialog.tsx", import.meta.url);

test("clear-data close restores the original Settings opener when the old trigger is gone", async () => {
  const [page, dialog, shared] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(dialogUrl, "utf8"),
    readFile(sharedDialogUrl, "utf8"),
  ]);

  assert.match(page, /const settingsReturnFocus = useRef<HTMLElement \| null>\(null\);/u);
  const openSettings = page.match(/const openSettings = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[\]\);/u);
  assert.ok(openSettings, "the Settings opener should have one captured return target");
  assert.match(
    openSettings[1],
    /settingsReturnFocus\.current = document\.activeElement instanceof HTMLElement \? document\.activeElement : null;/u,
  );
  assert.match(page, /<ClearDataDialogComponent[^>]*returnFocusRef=\{settingsReturnFocus\}/u);

  const handler = dialog.match(/function restoreClearDataFocus\([^)]*\) \{([\s\S]*?)\n\}/u);
  assert.ok(handler, "Clear data needs an explicit logical focus-return handler");
  const runHandler = new Function("event", "returnFocusRef", handler[1]);
  const focusCalls = [];
  const target = { isConnected: true, focus: (options) => focusCalls.push(options) };
  const event = {
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  };

  runHandler(event, { current: target });
  assert.equal(event.defaultPrevented, true, "the named target must own close focus");
  assert.deepEqual(focusCalls, [{ preventScroll: true }]);

  const detachedEvent = {
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  };
  runHandler(detachedEvent, {
    current: {
      isConnected: false,
      focus() { throw new Error("a detached Settings trigger must not be focused"); },
    },
  });
  assert.equal(detachedEvent.defaultPrevented, false, "a missing target leaves the shared opener fallback intact");

  // The shared wrapper calls the local handler first and honors its ownership.
  assert.match(shared, /onCloseAutoFocus\?\.\(event\)/u);
  assert.match(shared, /if \(event\.defaultPrevented\) return/u);
});

test("clear-data confirmation, cancellation and lazy Settings mounting stay unchanged", async () => {
  const [page, dialog] = await Promise.all([
    readFile(pageUrl, "utf8"),
    readFile(dialogUrl, "utf8"),
  ]);

  assert.match(dialog, /Delete all local data\?/u);
  assert.match(dialog, /This action cannot be undone\./u);
  assert.match(dialog, /<Button variant="outline" onClick=\{\(\) => onOpenChange\(false\)\}>Cancel<\/Button>/u);
  assert.match(dialog, /<Button variant="destructive" onClick=\{onConfirm\}>Delete everything<\/Button>/u);
  assert.match(page, /settingsOpen \|\| settingsDialogMounted \? <ProviderSettingsDialog/u);
  assert.match(page, /onClearData=\{\(\) => \{ setSettingsOpen\(false\); setClearDataOpen\(true\); \}\}/u);
});
