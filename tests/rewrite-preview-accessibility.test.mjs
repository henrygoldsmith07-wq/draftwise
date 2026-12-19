import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const previewUrl = new URL("../components/draftwise/RewritePreview.tsx", import.meta.url);

async function readPreview() {
  return readFile(previewUrl, "utf8");
}

function statusMarkup(source) {
  return source.match(
    /<p className="sr-only" role="status" aria-live="polite" aria-atomic="true">\{([\s\S]*?)\}<\/p>/u,
  );
}

test("rewrite preview keeps its interactive panel out of the polite live region", async () => {
  const source = await readPreview();
  const section = source.match(/<section className="rewrite-preview"([^>]*)>/u);
  assert.ok(section, "the rewrite preview section should exist");
  assert.doesNotMatch(section[1], /aria-live/u,
    "buttons, alternatives and the wording editor must not sit inside a live region");
  assert.match(section[1], /aria-label="Rewrite preview"/u,
    "the preview should remain a named region");

  const status = statusMarkup(source);
  assert.ok(status, "a dedicated, always-mounted polite status should exist");
  const statusEnd = status.index + status[0].length;
  assert.ok(statusEnd <= source.indexOf('<div className="rewrite-preview-header">'),
    "the status should be separate from the header and its close button");
  assert.ok(source.indexOf('id="rewrite-replacement"') > statusEnd,
    "the wording editor should be outside the status");
  assert.ok(source.indexOf('className="rewrite-actions"') > statusEnd,
    "the action buttons should be outside the status");
  assert.doesNotMatch(status[0], /<(?:button|textarea|input)\b/u,
    "the status should contain text only");

  // Failure and stale messaging already have their own urgent alerts. The
  // polite region must not duplicate those announcements.
  assert.match(source, /preview\.failed \? <><p className="rewrite-explanation" role="alert">/u);
  assert.match(source, /preview\.staleMessage \? <p className="rewrite-explanation" role="alert">/u);
});

test("rewrite preview status describes loading, ready and validation without repeating errors", async () => {
  const source = await readPreview();
  const status = statusMarkup(source);
  assert.ok(status, "the dedicated status expression should exist");
  const messageFor = new Function("preview", `"use strict"; return (${status[1]});`);

  assert.equal(messageFor({ loading: true }), "Drafting a rewrite preview…");
  assert.equal(
    messageFor({ loading: false, failed: false, staleMessage: "", explanation: "" }),
    "Rewrite preview ready. Review the wording before applying it.",
  );
  assert.equal(
    messageFor({ loading: false, failed: false, staleMessage: "", explanation: "Nothing to apply." }),
    "Nothing to apply.",
    "validation feedback should remain available to assistive technology",
  );
  assert.equal(messageFor({ loading: false, failed: true, explanation: "Provider failed" }), "",
    "the existing failure alert owns that announcement");
  assert.equal(messageFor({ loading: false, failed: false, staleMessage: "Draft changed" }), "",
    "the existing stale alert owns that announcement");
});
