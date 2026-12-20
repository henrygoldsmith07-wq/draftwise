import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { findStatus } from "../lib/find-replace.ts";

const dialogUrl = new URL("../components/draftwise/dialogs/FindReplaceDialog.tsx", import.meta.url);
const pageUrl = new URL("../app/page.tsx", import.meta.url);

async function readDialog() {
  return readFile(dialogUrl, "utf8");
}

test("the visible match status is not a second live region", async () => {
  const source = await readDialog();
  const visible = source.match(/<p className="find-replace-status"([^>]*)>\{status\}<\/p>/u);
  assert.ok(visible, "the visible status should keep rendering the existing status prop");
  assert.doesNotMatch(visible[1], /role="status"|aria-live/u,
    "the conditionally mounted visible paragraph must not be the live region");
  assert.match(visible[1], /aria-hidden="true"/u,
    "the dedicated listener speaks the message, so the visible copy must not repeat it");
});

test("the dialog has an empty, text-only, polite atomic listener", async () => {
  const source = await readDialog();
  const region = source.match(/<p ref=\{statusRegionRef\} className="sr-only" role="status" aria-live="polite" aria-atomic="true" \/>/u);
  assert.ok(region, "an sr-only status region should start empty and stay mounted while the dialog is open");
  assert.doesNotMatch(region[0], /\{status\}|<(?:button|input|textarea)\b/u,
    "the listener must contain text only, not the input or action controls");
});

test("the listener receives the existing status after mount and clears when closed", async () => {
  const source = await readDialog();
  assert.match(source, /const statusRegionRef = useRef<HTMLParagraphElement>\(null\);/u);
  assert.match(source, /useEffect\(\(\) => \{[\s\S]*?const region = statusRegionRef\.current;[\s\S]*?const next = open \? status : "";[\s\S]*?region\.textContent !== next[\s\S]*?region\.textContent = next;[\s\S]*?\}, \[open, status\]\);/u,
    "the effect should change text only after the empty region has committed, and avoid duplicate writes");
});

test("the listener is inside the dialog and separate from the visible status", async () => {
  const source = await readDialog();
  const contentAt = source.indexOf("<DialogContent");
  const regionAt = source.indexOf("ref={statusRegionRef}");
  const visibleAt = source.indexOf('<p className="find-replace-status"');
  const actionsAt = source.indexOf('<div className="find-replace-actions"');
  assert.ok(contentAt >= 0 && regionAt > contentAt, "the listener must be inside the modal, not in inert page content");
  assert.ok(visibleAt > regionAt && actionsAt > visibleAt,
    "the listener should be a sibling before the visible status and actions");
});

test("the existing search and replace wiring is preserved", async () => {
  const [dialog, page] = await Promise.all([readDialog(), readFile(pageUrl, "utf8")]);
  assert.match(dialog, /value=\{query\}[\s\S]*?onChange=\{\(event\) => onQueryChange\(event\.target\.value\)\}/u);
  assert.match(dialog, /value=\{replacement\}[\s\S]*?onChange=\{\(event\) => onReplacementChange\(event\.target\.value\)\}/u);
  assert.match(dialog, /onClick=\{onReplace\}/u);
  assert.match(dialog, /onClick=\{onReplaceAll\}/u);
  assert.match(page, /status=\{findStatus\(findMatchesList, findIndex, findQuery, findHasMoreMatches\)\}/u);
  assert.match(page, /onQueryChange=\{changeFindQuery\}/u);
});

test("the shared wording still covers empty, no-match, and match-count states", () => {
  assert.equal(findStatus([], 0, ""), "Type a word or phrase to search this draft.");
  assert.equal(findStatus([], 0, "cat"), "No matches");
  assert.equal(findStatus([{ start: 0, end: 3 }, { start: 4, end: 7 }], 1, "cat"), "2 of 2");
});
