import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const skeletonUrl = new URL("../components/draftwise/loading/EditorSkeleton.tsx", import.meta.url);
const pageUrl = new URL("../app/page.tsx", import.meta.url);

test("the editor skeleton exposes its loading status outside the busy placeholder", async () => {
  const skeleton = await readFile(skeletonUrl, "utf8");

  assert.match(
    skeleton,
    /<p className="sr-only" role="status" aria-live="polite">\s*Loading your editor…\s*<\/p>/u,
    "the editor loading skeleton should give assistive technology a text status",
  );
  assert.match(
    skeleton,
    /<div className="workspace-grid" role="region" aria-busy="true" aria-label="Editor workspace">/u,
    "the placeholder should be a named busy region",
  );

  const statusPosition = skeleton.indexOf('role="status"');
  const busyPosition = skeleton.indexOf('aria-busy="true"');
  assert.ok(statusPosition >= 0 && statusPosition < busyPosition,
    "the status must sit outside aria-busy so the busy state cannot delay its announcement");

  assert.match(skeleton, /<section className="editor-column" aria-hidden="true">/u,
    "the decorative editor placeholder should not add empty accessibility-tree content");
  assert.match(skeleton, /<aside className="suggestions-column"[^>]*aria-hidden="true"/u,
    "the decorative suggestions placeholder should not add empty accessibility-tree content");
});

test("the app uses the editor skeleton during the write loading journey", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(page, /shouldShowEditorSkeleton \? \(\s*<EditorSkeleton \/>/u,
    "the app should use this skeleton while the write view hydrates");
});
