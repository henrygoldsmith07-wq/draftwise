import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const skeletonUrl = new URL("../components/draftwise/loading/EditorSkeleton.tsx", import.meta.url);
const pageUrl = new URL("../app/page.tsx", import.meta.url);

test("the editor skeleton leaves loading announcements to the always-mounted page region", async () => {
  const skeleton = await readFile(skeletonUrl, "utf8");
  const page = await readFile(pageUrl, "utf8");

  assert.ok(
    !skeleton.includes('role="status"'),
    "the conditionally mounted skeleton must not mount its own pre-filled live region",
  );
  assert.match(
    skeleton,
    /<div className="workspace-grid" role="region" aria-busy="true" aria-label="Editor workspace">/u,
    "the placeholder should be a named busy region",
  );
  assert.match(
    skeleton,
    /<section className="editor-column" aria-hidden="true">/u,
    "the decorative editor placeholder should not add empty accessibility-tree content",
  );
  assert.match(
    skeleton,
    /<aside className="suggestions-column"[^>]*aria-hidden="true"/u,
    "the decorative suggestions placeholder should not add empty accessibility-tree content",
  );

  assert.ok(
    page.includes('hydrated && shouldShowEditorSkeleton ? "Loading your editor…"'),
    "the always-mounted page region should announce the editor loading state",
  );
});

test("the app uses the editor skeleton during the write loading journey", async () => {
  const page = await readFile(pageUrl, "utf8");
  assert.match(
    page,
    /shouldShowEditorSkeleton \? \(\s*<EditorSkeleton \/>/u,
    "the app should use this skeleton while the write view hydrates",
  );
});
