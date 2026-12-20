import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const noticeUrl = new URL("../components/draftwise/OfflineNotice.tsx", import.meta.url);

async function readNotice() {
  return readFile(noticeUrl, "utf8");
}

test("the offline live region is always mounted, not conditionally returned", async () => {
  const source = await readNotice();
  // The old pattern returned null when online, so the live region entered the
  // DOM with content already present. Some screen reader/browser pairs do not
  // announce initial content of a newly added live region. The toast region
  // already documents the fix: keep the region mounted even when empty.
  assert.doesNotMatch(
    source,
    /if \(online\) return null/u,
    "OfflineNotice must not return null when online; the live region must stay mounted",
  );
  assert.match(
    source,
    /role="status"\s+aria-live="polite"/u,
    "the always-mounted region must be a polite status region",
  );
});

test("the live region is visually hidden but the visible banner is aria-hidden", async () => {
  const source = await readNotice();
  // The sr-only live region carries the announcement; the visible banner is
  // aria-hidden so screen readers do not read the same message twice.
  assert.match(
    source,
    /className="sr-only"[^>]*role="status"/u,
    "the live region must use the sr-only class so it stays mounted without visual impact",
  );
  assert.match(
    source,
    /className="offline-notice"[^>]*aria-hidden="true"/u,
    "the visible banner must be aria-hidden to avoid a duplicate announcement",
  );
});

test("the offline message still explains what keeps working", async () => {
  const source = await readNotice();
  assert.match(source, /keeps checking your draft locally/u);
  assert.match(source, /only AI suggestions need a connection/u);
});

test("the region content toggles with the online prop, empty when online", async () => {
  const source = await readNotice();
  // The live region must render empty when online and the message when
  // offline, so the announcement fires on the transition rather than on mount.
  assert.match(
    source,
    /\{online \? "" : /u,
    "the live region content must toggle: empty when online, message when offline",
  );
});

test("the visible banner still renders only when offline", async () => {
  const source = await readNotice();
  assert.match(
    source,
    /\{!online \?/u,
    "the visible banner must still be conditionally rendered on !online",
  );
});
