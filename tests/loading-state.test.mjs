import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const skeletonUrl = new URL("../components/draftwise/loading/DocumentDashboardSkeleton.tsx", import.meta.url);
const pageUrl = new URL("../app/page.tsx", import.meta.url);

// A live region only reliably announces text inserted into a region that
// already exists (the rule the Toast component documents). The skeletons
// mount conditionally, so they must not carry a pre-filled status region of
// their own; the page owns one always-mounted region whose text appears only
// while a skeleton is on screen.
const regionMarkup = '<div className="sr-only" role="status" aria-live="polite">{hydrated && shouldShowDashboardSkeleton ? "Loading your drafts…" : hydrated && shouldShowEditorSkeleton ? "Loading your editor…" : ""}</div>';

test("the dashboard skeleton leaves loading announcements to the always-mounted page region", async () => {
  const skeleton = await readFile(skeletonUrl, "utf8");
  const page = await readFile(pageUrl, "utf8");

  assert.ok(
    !skeleton.includes('role="status"'),
    "the conditionally mounted skeleton must not mount its own pre-filled live region",
  );
  assert.match(
    skeleton,
    /<section className="full-view" aria-busy="true" aria-label="Document library">/u,
    "the placeholder should remain busy and name the region being loaded",
  );

  const regionPosition = page.indexOf(regionMarkup);
  assert.ok(
    regionPosition >= 0,
    "the page should own one always-mounted loading status region carrying both loading messages",
  );
  const splashPosition = page.indexOf("{shouldShowSplash ? (");
  assert.ok(
    splashPosition >= 0 && regionPosition < splashPosition,
    "the loading region must sit outside the splash/skeleton conditional so it exists before its text arrives",
  );

  assert.match(
    page,
    /shouldShowDashboardSkeleton \? \(\s*<DocumentDashboardSkeleton \/>/u,
    "the app should use this skeleton during the dashboard loading journey",
  );
});
