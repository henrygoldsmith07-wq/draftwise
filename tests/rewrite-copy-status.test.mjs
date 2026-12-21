import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { copyTextToClipboard } from "../lib/clipboard.ts";
import { canCopyRewritePreview } from "../lib/rewrite-retry.ts";

const pageUrl = new URL("../app/page.tsx", import.meta.url);

async function copyHandlerBody() {
  const page = await readFile(pageUrl, "utf8");
  const callback = page.match(/const copyRewrite = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/u);
  assert.ok(callback, "the real copyRewrite callback should be readable");
  return callback[1];
}

function settle() {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
}

async function runCopy(body, preview, clipboard) {
  const writes = [];
  const toasts = [];
  const navigator = {
    clipboard: clipboard ? {
      writeText(text) {
        writes.push(text);
        return clipboard.writeText(text);
      },
    } : undefined,
  };
  const run = new Function(
    "rewritePreview",
    "canCopyRewritePreview",
    "navigator",
    "showToast",
    "copyTextToClipboard",
    `"use strict";\n${body}`,
  );
  await run(preview, canCopyRewritePreview, navigator, (toast) => toasts.push(toast), copyTextToClipboard);
  await settle();
  return { writes, toasts };
}

test("copying rewrite wording reports success without changing the preview", async () => {
  const body = await copyHandlerBody();
  const preview = {
    replacement: "Writer's wording",
    staleMessage: "The draft changed; this wording is still copyable.",
  };
  const { writes, toasts } = await runCopy(body, preview, {
    writeText: () => Promise.resolve(),
  });

  assert.deepEqual(writes, ["Writer's wording"]);
  assert.equal(preview.replacement, "Writer's wording");
  assert.equal(toasts.length, 1, "a successful copy needs visible feedback");
  assert.equal(toasts[0].type, "success");
  assert.match(toasts[0].message, /copied/iu);
});

test("an unavailable clipboard offers a manual copy route", async () => {
  const body = await copyHandlerBody();
  const { writes, toasts } = await runCopy(body, { replacement: "Writer's wording" }, undefined);

  assert.deepEqual(writes, []);
  assert.equal(toasts.length, 1, "an unavailable clipboard must not fail silently");
  assert.equal(toasts[0].type, "error");
  assert.match(toasts[0].message, /unavailable/iu);
  assert.match(toasts[0].message, /manually/iu);
});

test("a rejected clipboard write reports the failure and preserves the wording", async () => {
  const body = await copyHandlerBody();
  const preview = { replacement: "Writer's wording" };
  const { writes, toasts } = await runCopy(body, preview, {
    writeText: () => {
      const rejected = Promise.reject(new Error("permission denied"));
      // Keep the pre-fix fire-and-forget path from creating an unhandled
      // rejection while this regression demonstrates its missing feedback.
      rejected.catch(() => {});
      return rejected;
    },
  });

  assert.deepEqual(writes, ["Writer's wording"]);
  assert.equal(preview.replacement, "Writer's wording");
  assert.equal(toasts.length, 1, "a rejected copy needs visible feedback");
  assert.equal(toasts[0].type, "error");
  assert.match(toasts[0].message, /blocked|rejected/iu);
  assert.match(toasts[0].message, /manually/iu);
});

test("empty, loading and failed previews remain unable to copy", async () => {
  const body = await copyHandlerBody();
  for (const preview of [
    { replacement: "" },
    { replacement: "Writer's wording", loading: true },
    { replacement: "Writer's wording", failed: true },
  ]) {
    const { writes, toasts } = await runCopy(body, preview, {
      writeText: () => Promise.resolve(),
    });
    assert.deepEqual(writes, []);
    assert.deepEqual(toasts, []);
  }
});
