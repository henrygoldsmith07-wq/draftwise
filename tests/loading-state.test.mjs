import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const skeletonUrl = new URL("../components/draftwise/loading/DocumentDashboardSkeleton.tsx", import.meta.url);
const pageUrl = new URL("../app/page.tsx", import.meta.url);

test("the dashboard skeleton exposes its loading status outside the busy placeholder", async () => {
  const skeleton = await readFile(skeletonUrl, "utf8");
  const page = await readFile(pageUrl, "utf8");

  assert.match(
    skeleton,
    /<p className="sr-only" role="status" aria-live="polite">\s*Loading your drafts…\s*<\/p>/u,
    "the loading skeleton should give assistive technology a text status",
  );
  assert.match(
    skeleton,
    /<section className="full-view" aria-busy="true" aria-label="Document library">/u,
    "the placeholder should remain busy and name the region being loaded",
  );

  const statusPosition = skeleton.indexOf('role="status"');
  const busyPosition = skeleton.indexOf('aria-busy="true"');
  assert.ok(statusPosition >= 0 && statusPosition < busyPosition,
    "the status must sit outside aria-busy so the busy state cannot delay its announcement");

  assert.match(page, /shouldShowDashboardSkeleton \? \(\s*<DocumentDashboardSkeleton \/>/u,
    "the app should use this skeleton during the dashboard loading journey");
});
