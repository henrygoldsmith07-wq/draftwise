import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptAllKeyAllowed,
  issueForReviewAction,
  reviewActionForKey,
  reviewAnnouncement,
  reviewNoAutomaticChangeAnnouncement,
  rewriteEscapeAllowed,
  saveKeyAllowed,
  shortcutsKeyAllowed,
  stepReviewIndex,
} from "../lib/review-navigation.ts";

/**
 * Keyboard review.
 *
 * These cover the two ways this feature can do real damage: firing while the
 * writer is typing (corrupting their draft), and stealing a key the browser or
 * a focused control owns (making the app unusable without a mouse). The happy
 * path is the easy part; the guards are what the tests are for.
 */

const makeIssue = (overrides = {}) => ({
  id: "issue-1",
  ruleId: "style-wordy",
  source: "local",
  start: 0,
  end: 5,
  original: "utilize",
  replacement: "use",
  title: "Wordy phrase",
  category: "conciseness",
  tier: "improve",
  rank: 10,
  ...overrides,
});

test("stepping with no selection starts at the highest-priority finding", () => {
  assert.equal(stepReviewIndex(null, 3, "next"), 0);
  // Backwards from nothing is the last one, so the direction is never a no-op.
  assert.equal(stepReviewIndex(null, 3, "previous"), 2);
});

test("stepping wraps at both ends instead of dead-ending", () => {
  assert.equal(stepReviewIndex(2, 3, "next"), 0);
  assert.equal(stepReviewIndex(0, 3, "previous"), 2);
  assert.equal(stepReviewIndex(1, 3, "next"), 2);
});

test("walking to the last finding never wraps back to the first", () => {
  // The cursor wraps on purpose, so the number of presses it takes to reach the
  // end of a list depends on how long that list is. A caller that wants to
  // step through the whole list has to count the findings rather than press a
  // fixed number of times: with 12 or 13 findings, twelve presses from the
  // second card land back on the first, which reads as the cursor moving
  // backwards.
  //
  // The long-draft e2e asserted "the caret advanced" after twelve presses,
  // which held only when the density cap happened to yield fourteen or more
  // findings. The rule below is the one that actually matters: stepping
  // (total - 2) times from the second card lands exactly on the last card.
  for (let total = 2; total <= 40; total += 1) {
    const first = stepReviewIndex(null, total, "next");
    const second = stepReviewIndex(first, total, "next");
    let index = second;
    const steps = total - 2;
    for (let step = 0; step < steps; step += 1) index = stepReviewIndex(index, total, "next");
    assert.equal(index, total - 1, `total=${total} should land on the last finding`);
    assert.ok(index >= second, `total=${total} must never move backwards`);
    // With more than two findings there is somewhere further to go, and
    // reaching it must be a forward step rather than a wrap.
    if (total > 2) assert.ok(index > second, `total=${total} must move forward`);
  }
});

test("stepping on an empty list yields no target", () => {
  assert.equal(stepReviewIndex(null, 0, "next"), -1);
  assert.equal(issueForReviewAction([], 0), null);
});

test("an out-of-range index is ignored rather than crashing", () => {
  const issues = [makeIssue()];
  assert.equal(stepReviewIndex(99, 1, "next"), 0);
  assert.equal(issueForReviewAction(issues, -1), null);
  assert.equal(issueForReviewAction(issues, 5), null);
  assert.equal(issueForReviewAction(issues, 0)?.id, "issue-1");
});

test("review bindings require a modifier", () => {
  // Without one, arrows and Enter belong to the document and the browser.
  assert.equal(reviewActionForKey({ key: "ArrowDown", target: null }), null);
  assert.equal(reviewActionForKey({ key: "Enter", target: null }), null);
  assert.equal(reviewActionForKey({ key: "Backspace", target: null }), null);
  assert.equal(reviewActionForKey({ key: "ArrowUp", ctrlKey: true, target: null }), "previous");
  assert.equal(reviewActionForKey({ key: "ArrowDown", metaKey: true, target: null }), "next");
});

test("alt-modified keys are left alone", () => {
  // Alt+Arrow is a browser/OS navigation shortcut on several platforms.
  assert.equal(reviewActionForKey({ key: "ArrowDown", ctrlKey: true, altKey: true, target: null }), null);
});

test("shift+Enter is not treated as accept", () => {
  // Shift+Enter inserts a line break. Claiming it would make multi-paragraph
  // writing impossible from the keyboard.
  assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, shiftKey: true, target: null }), null);
  assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target: null }), "accept");
});

test("review keys never fire while typing", () => {
  // Plain objects, not real elements: this module is environment-agnostic, and
  // the tests assert the same duck-typed contract it relies on.
  const targets = [
    { tagName: "TEXTAREA" },
    { tagName: "SELECT" },
    { isContentEditable: true },
    { getAttribute: (name) => (name === "role" ? "textbox" : null) },
    { tagName: "DIV", isContentEditable: true, getAttribute: () => null },
    // The draft textarea and the rewrite box both opt in with this attribute.
    { tagName: "TEXTAREA", getAttribute: (name) => (name === "data-review-guard" ? "" : null) },
  ];

  for (const target of targets) {
    assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target }), null);
    assert.equal(reviewActionForKey({ key: "Backspace", ctrlKey: true, target }), null);
    assert.equal(reviewActionForKey({ key: "ArrowDown", ctrlKey: true, target }), null);
  }
});

test("a single-line field still receives review keys", () => {
  // The document title is an <input>. Guarding every input made the bindings
  // unreachable, because focus rests there after clicking the title — the
  // feature existed but no keypress could ever trigger it.
  const titleInput = { tagName: "INPUT", getAttribute: () => null, closest: () => null };
  assert.equal(reviewActionForKey({ key: "ArrowDown", ctrlKey: true, target: titleInput }), "next");
  assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target: titleInput }), "accept");

  const button = { tagName: "BUTTON", getAttribute: () => null, closest: () => null };
  assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target: button }), "accept");
});

test("review keys stand down inside an open dialog or menu", () => {
  // The dialog's own keyboard model owns Enter/Escape while it is open.
  const insideDialog = {
    isContentEditable: false,
    getAttribute: () => null,
    closest: (selector) => (selector.includes("dialog") ? {} : null),
  };
  assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target: insideDialog }), null);
});

test("unrelated keys are ignored", () => {
  assert.equal(reviewActionForKey({ key: "a", ctrlKey: true, target: null }), null);
  assert.equal(reviewActionForKey({ key: "ArrowLeft", ctrlKey: true, target: null }), null);
  assert.equal(reviewActionForKey({ key: "Delete", ctrlKey: true, target: null }), "dismiss");
  assert.equal(reviewActionForKey({ key: "Backspace", ctrlKey: true, target: null }), "dismiss");
});

test("announcement names the position, the change, and the modified keys", () => {
  const issue = makeIssue();
  const text = reviewAnnouncement(issue, 2, 8);
  assert.match(text, /3 of 8/u);
  assert.match(text, /Wordy phrase/u);
  assert.match(text, /Suggested: use\./u);
  // The handler requires Ctrl/Cmd, so the spoken hints must say so too.
  assert.match(text, /Control or Command plus Enter to accept/u);
  assert.match(text, /Control or Command plus Backspace to ignore/u);
  assert.doesNotMatch(text, /Press Enter to accept/u);
  assert.doesNotMatch(text, /Press Backspace to ignore/u);
});

test("the no-change announcement gives the modified dismiss key", () => {
  const text = reviewNoAutomaticChangeAnnouncement(makeIssue({ replacement: "", title: "Review wording" }));
  assert.match(text, /Review wording has no automatic change/u);
  assert.match(text, /Control or Command plus Backspace to ignore it/u);
  assert.doesNotMatch(text, /Press Backspace to ignore/u);
});

test("a finding with no automatic change says so instead of implying one", () => {
  const issue = makeIssue({ replacement: "", title: "Review wording" });
  const text = reviewAnnouncement(issue, 0, 1);
  assert.match(text, /No automatic change/u);
  // A single finding carries no "1 of 1" — it adds nothing.
  assert.doesNotMatch(text, /of 1/u);
});

test("the announcement falls back to the category when there is no title", () => {
  const issue = makeIssue({ title: "" });
  assert.match(reviewAnnouncement(issue, 0, 1), /conciseness/u);
});

/**
 * Bulk accept (accept-all) routing.
 *
 * The old inline branch shared plain Ctrl+Enter with the single accept and
 * had no view or dialog guard, so it bulk-rewrote the active draft from the
 * Documents search box, from other views and from inside open dialogs, while
 * never firing in the editor where the shortcuts dialog promised it. These
 * tests pin the replacement: a distinct shifted binding, confined to the
 * write view, standing down wherever the review keys stand down.
 */

const writeView = { inWriteView: true, rewritePreviewOpen: false, conflictOpen: false, dialogOpen: false };
const bodyTarget = { tagName: "BODY", getAttribute: () => null, closest: () => null };
const buttonTarget = { tagName: "BUTTON", getAttribute: () => null, closest: () => null };
const titleInputTarget = { tagName: "INPUT", getAttribute: () => null, closest: () => null };
const ctrlShiftEnter = (target) => ({ key: "Enter", ctrlKey: true, shiftKey: true, target });

test("bulk accept fires on its own shifted binding in the write view", () => {
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(bodyTarget), writeView), true);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(buttonTarget), writeView), true);
  assert.equal(acceptAllKeyAllowed({ key: "Enter", metaKey: true, shiftKey: true, target: bodyTarget }, writeView), true);
  // A single-line field keeps the review keys (see the test above), and the
  // bulk binding obeys the same target guard, so it works from the title too.
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(titleInputTarget), writeView), true);
  // No target information at all is the body-equivalent case.
  assert.equal(acceptAllKeyAllowed({ key: "Enter", ctrlKey: true, shiftKey: true, target: null }, writeView), true);
});

test("bulk accept never fires outside the write view", () => {
  // The reproduced defect: Ctrl+Enter in the Documents search box and on
  // Insights bulk-rewrote the active draft. Every non-write view (home,
  // insights, history, extension) maps to inWriteView: false.
  const outsideWriteView = { ...writeView, inWriteView: false };
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(bodyTarget), outsideWriteView), false);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(buttonTarget), outsideWriteView), false);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(titleInputTarget), outsideWriteView), false);
});

test("bulk accept stands down during a rewrite preview, conflict, or any dialog", () => {
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(bodyTarget), { ...writeView, rewritePreviewOpen: true }), false);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(bodyTarget), { ...writeView, conflictOpen: true }), false);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(bodyTarget), { ...writeView, dialogOpen: true }), false);
  assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(null), { ...writeView, dialogOpen: true }), false);
});

test("bulk accept requires the shifted binding, so it cannot collide with single accept", () => {
  // Plain Ctrl+Enter stays the single-suggestion accept: the review branch
  // claims it and bulk accept must not also fire.
  const plainCtrlEnter = { key: "Enter", ctrlKey: true, target: bodyTarget };
  assert.equal(acceptAllKeyAllowed(plainCtrlEnter, writeView), false);
  assert.equal(reviewActionForKey(plainCtrlEnter), "accept");
  // And the shifted binding is not claimed by the review branch either.
  assert.equal(reviewActionForKey(ctrlShiftEnter(bodyTarget)), null);
  // No modifier, or alt, means the key belongs to the document or the OS.
  assert.equal(acceptAllKeyAllowed({ key: "Enter", shiftKey: true, target: bodyTarget }, writeView), false);
  assert.equal(acceptAllKeyAllowed({ key: "Enter", ctrlKey: true, altKey: true, shiftKey: true, target: bodyTarget }, writeView), false);
  // A different key is never bulk accept.
  assert.equal(acceptAllKeyAllowed({ key: "a", ctrlKey: true, shiftKey: true, target: bodyTarget }, writeView), false);
});

test("save shortcut stands down while a dialog owns the keyboard", () => {
  const ctrlS = { key: "s", ctrlKey: true };
  const cmdS = { key: "S", metaKey: true };
  assert.equal(saveKeyAllowed(ctrlS, { dialogOpen: false }), true);
  assert.equal(saveKeyAllowed(cmdS, { dialogOpen: false }), true);
  assert.equal(saveKeyAllowed(ctrlS, { dialogOpen: true }), false);
  assert.equal(saveKeyAllowed(cmdS, { dialogOpen: true }), false);
  assert.equal(saveKeyAllowed({ key: "s" }, { dialogOpen: false }), false);
  assert.equal(saveKeyAllowed({ key: "a", ctrlKey: true }, { dialogOpen: false }), false);
});

test("bulk accept never fires while focus is in a field or an open overlay", () => {
  // The reproduced defect: Ctrl+Enter inside the find dialog and the conflict
  // dialog bulk-rewrote the draft mid-task.
  const guarded = [
    { tagName: "TEXTAREA" },
    { tagName: "SELECT" },
    { tagName: "INPUT", getAttribute: (name) => (name === "role" ? "textbox" : null) },
    { isContentEditable: true },
    { tagName: "TEXTAREA", getAttribute: (name) => (name === "data-review-guard" ? "" : null) },
    // Inside the find or conflict dialog, a menu, or the command palette list.
    { tagName: "INPUT", getAttribute: () => null, closest: (s) => (s.includes("dialog") ? {} : null) },
    { tagName: "BUTTON", getAttribute: () => null, closest: (s) => (s.includes("dialog") ? {} : null) },
    { tagName: "BUTTON", getAttribute: () => null, closest: (s) => (s.includes("menu") ? {} : null) },
    { tagName: "INPUT", getAttribute: () => null, closest: (s) => (s.includes("listbox") ? {} : null) },
  ];
  for (const target of guarded) {
    assert.equal(acceptAllKeyAllowed(ctrlShiftEnter(target), writeView), false);
    // The single-accept review keys stand down in the same contexts.
    assert.equal(reviewActionForKey({ key: "Enter", ctrlKey: true, target }), null);
  }
});

test("help shortcut opens from ordinary page controls", () => {
  const context = { dialogOpen: false, rewritePreviewOpen: false };
  assert.equal(shortcutsKeyAllowed({ key: "?", target: bodyTarget }, context), true);
  assert.equal(shortcutsKeyAllowed({ key: "?", target: buttonTarget }, context), true);
  assert.equal(shortcutsKeyAllowed({ key: "?", ctrlKey: true, target: bodyTarget }, context), false);
  assert.equal(shortcutsKeyAllowed({ key: "?", metaKey: true, target: bodyTarget }, context), false);
  assert.equal(shortcutsKeyAllowed({ key: "a", target: bodyTarget }, context), false);
});

test("help shortcut leaves text entry and editable content alone", () => {
  const context = { dialogOpen: false, rewritePreviewOpen: false };
  const targets = [
    { tagName: "INPUT", getAttribute: () => null, closest: () => null },
    { tagName: "TEXTAREA", getAttribute: () => null, closest: () => null },
    { tagName: "SELECT", getAttribute: () => null, closest: () => null },
    { tagName: "DIV", isContentEditable: true, getAttribute: () => null, closest: () => null },
    { tagName: "DIV", getAttribute: (name) => (name === "role" ? "textbox" : null), closest: () => null },
  ];
  for (const target of targets) {
    assert.equal(shortcutsKeyAllowed({ key: "?", target }, context), false);
  }
});

test("help shortcut stands down for dialogs and rewrite previews", () => {
  assert.equal(shortcutsKeyAllowed(
    { key: "?", target: buttonTarget },
    { dialogOpen: true, rewritePreviewOpen: false },
  ), false);
  assert.equal(shortcutsKeyAllowed(
    { key: "?", target: buttonTarget },
    { dialogOpen: false, rewritePreviewOpen: true },
  ), false);

  // Hand-rolled inline confirmations do not all share the page's dialog state.
  const insideAlertdialog = {
    tagName: "BUTTON",
    getAttribute: () => null,
    closest: (selector) => (selector.includes("alertdialog") ? {} : null),
  };
  assert.equal(shortcutsKeyAllowed(
    { key: "?", target: insideAlertdialog },
    { dialogOpen: false, rewritePreviewOpen: false },
  ), false);
});

test("rewrite preview Escape stands down while any dialog is open", () => {
  // Ordinary cancellation with no dialog open is unchanged.
  assert.equal(rewriteEscapeAllowed(
    { key: "Escape" },
    { dialogOpen: false, rewritePreviewOpen: true },
  ), true);

  // A modal owns Escape: the find dialog or conflict recovery closing on the
  // same keydown must not also cancel the preview behind it.
  assert.equal(rewriteEscapeAllowed(
    { key: "Escape" },
    { dialogOpen: true, rewritePreviewOpen: true },
  ), false);

  // No preview, nothing to cancel; other keys never cancel the preview.
  assert.equal(rewriteEscapeAllowed(
    { key: "Escape" },
    { dialogOpen: false, rewritePreviewOpen: false },
  ), false);
  assert.equal(rewriteEscapeAllowed(
    { key: "Enter" },
    { dialogOpen: false, rewritePreviewOpen: true },
  ), false);
});
