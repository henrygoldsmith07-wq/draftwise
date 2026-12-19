import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { copyTextToClipboard } from "../lib/clipboard.ts";

const viewUrl = new URL("../components/draftwise/ExtensionGuide.tsx", import.meta.url);
const cssUrl = new URL("../app/globals.css", import.meta.url);

test("the clipboard boundary preserves the path and turns browser failures into results", async () => {
  const writes = [];
  const copied = await copyTextToClipboard("extension/", {
    writeText: async (text) => { writes.push(text); },
  });
  assert.equal(copied, "copied");
  assert.deepEqual(writes, ["extension/"]);

  assert.equal(await copyTextToClipboard("extension/", undefined), "unavailable");
  assert.equal(await copyTextToClipboard("extension/", null), "unavailable");
  assert.equal(await copyTextToClipboard("extension/", {
    writeText: async () => { throw new Error("permission denied"); },
  }), "rejected");
  assert.equal(await copyTextToClipboard("extension/", {
    writeText: () => { throw new Error("synchronous denial"); },
  }), "rejected");
});

test("the guide exposes pending, success and manual recovery states accessibly", async () => {
  const source = await readFile(viewUrl, "utf8");

  assert.match(source, /copyTextToClipboard\(INSTALL_FOLDER, navigator\.clipboard\)/u);
  assert.match(source, /if \(pendingRef\.current\) return;/u,
    "a rapid second press must not start another clipboard write");
  assert.match(source, /pendingRef\.current = true;/u);
  assert.match(source, /finally \{[\s\S]*?pendingRef\.current = false;/u,
    "every attempt must release the single-flight guard");
  assert.match(source, /disabled=\{copyState === "copying"\}/u);
  assert.match(source, /aria-describedby="extension-copy-status"/u);
  assert.match(source, /copyState === "copying" \? "Copying…"/u);
  assert.match(source, /copyState === "copied" \? "Folder path copied"/u);

  const status = source.match(/<p\s+id="extension-copy-status"[\s\S]*?<\/p>/u)?.[0] ?? "";
  assert.ok(status, "the outcome status should stay mounted");
  assert.match(status, /role="status"/u);
  assert.match(status, /aria-live="polite"/u);
  assert.match(status, /aria-atomic="true"/u);
  assert.match(status, /\{copyMessage\}/u);
  assert.doesNotMatch(status, /sr-only/u, "recovery instructions must be visible, not tooltip-only");

  assert.match(source, /copyState === "unavailable"/u);
  assert.match(source, /copyState === "rejected"/u);
  assert.match(source, /Clipboard copying is unavailable here/u);
  assert.match(source, /Your browser blocked the copy/u);
  assert.match(source, /copy it manually/u);
  assert.match(source, /window\.clearTimeout\(resetTimerRef\.current\)/u,
    "a newer attempt or unmount must not leave a stale reset timer");
  assert.doesNotMatch(source, /if \(!clipboard\) return;/u);
});

test("the copy status wraps long recovery guidance and uses the existing error token", async () => {
  const css = await readFile(cssUrl, "utf8");
  const rule = css.match(/\.extension-hero-copy > p\.extension-copy-status \{([^}]*)\}/u);
  assert.ok(rule, "the status needs its own readable layout rule");
  assert.match(rule[1], /overflow-wrap: anywhere/u);
  assert.match(rule[1], /line-height: 1\.5/u);
  assert.match(css, /\.extension-hero-copy > p\.extension-copy-status\.is-error \{[^}]*color: var\(--text-rose\)/u);
});
