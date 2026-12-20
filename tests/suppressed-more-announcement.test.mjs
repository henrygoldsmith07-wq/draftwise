import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL("../components/draftwise/DocumentOverview.tsx", import.meta.url);

async function readComponent() {
  return readFile(componentUrl, "utf8");
}

test("the visible status line no longer mounts its own live region with pre-filled text", async () => {
  const source = await readComponent();
  // The old pattern mounted <p className="suppressed-more" role="status"
  // aria-live="polite"> with "Showing X of Y ..." already inside, only when
  // the window had more rows. A live region that enters the DOM carrying its
  // text is not reliably announced by some screen reader/browser pairs. The
  // codebase rule (Toast, OfflineNotice, page.tsx view-status) is: keep the
  // region mounted even when empty, then insert the text.
  assert.doesNotMatch(
    source,
    /className="suppressed-more"[^>]*role="status"/u,
    "the visible status line must not carry role=status; a conditionally mounted live region with pre-filled text is not reliably announced",
  );
  assert.doesNotMatch(
    source,
    /className="suppressed-more"[^>]*aria-live/u,
    "the visible status line must not carry aria-live either",
  );
});

test("an sr-only polite live region exists and toggles its text on the list state", async () => {
  const source = await readComponent();
  // The always-mounted region must be sr-only (no visual impact), polite, and
  // its content must toggle on the list state so the announcement fires on
  // the transition rather than on mount. It speaks only while the held-back
  // body is open, because a collapsed list shows no such message.
  assert.match(
    source,
    /className="sr-only"[^>]*role="status"[^>]*aria-live="polite">\{open \? suppressedMore : ""\}/u,
    "an sr-only polite status region must exist, speaking the shared message only while the body is open",
  );
});

test("the region is mounted outside the collapsed-body conditional", async () => {
  const source = await readComponent();
  // If the region sat inside {open ? ( ... ) : null} it would mount together
  // with its first message whenever the writer expands a list that already
  // has hidden rows — the same missable mount this fix removes. It must be a
  // child of the always-rendered root, before the toggle button.
  const rootIndex = source.indexOf('className="suppressed-findings"');
  const regionIndex = source.indexOf('className="sr-only" role="status"');
  const openIndex = source.indexOf("{open ? (");
  const toggleIndex = source.indexOf('className="suppressed-toggle"');
  assert.notEqual(rootIndex, -1, "the root element must exist");
  assert.notEqual(regionIndex, -1, "the sr-only region must exist");
  assert.ok(regionIndex > rootIndex, "the region must sit inside the always-rendered root");
  assert.ok(regionIndex < toggleIndex, "the region must be mounted before the toggle button");
  assert.ok(openIndex === -1 || regionIndex < openIndex, "the region must be mounted outside the {open ? ...} conditional");
});

test("the visible line is aria-hidden so the message is not announced twice", async () => {
  const source = await readComponent();
  // The sr-only region speaks the message; the visible paragraph must be
  // aria-hidden to prevent a duplicate announcement, matching the
  // OfflineNotice pattern fixed in C97.
  assert.match(
    source,
    /className="suppressed-more" aria-hidden="true">\{suppressedMore\}/u,
    "the visible status line must be aria-hidden and render the shared message",
  );
});

test("the visible line still renders only when rows are hidden", async () => {
  const source = await readComponent();
  assert.match(
    source,
    /listWindow\.hasMore \? \(\s*<>\s*<p className="suppressed-more"/u,
    "the visible status line must still be conditionally rendered on listWindow.hasMore",
  );
});

test("spoken and visible text share one wording source", async () => {
  const source = await readComponent();
  // The message is built once by suppressedMoreText and rendered by both the
  // region and the visible paragraph, so the two cannot drift apart.
  assert.match(
    source,
    /const suppressedMore = suppressedMoreText\(visibleLimit, shown\.length, needle, listWindow\.atCap\)/u,
    "the component must derive the message once via suppressedMoreText",
  );
  assert.equal(
    (source.match(/suppressedMoreText/g) ?? []).length,
    2,
    "suppressedMoreText must appear exactly twice: the import and the single call",
  );
});
