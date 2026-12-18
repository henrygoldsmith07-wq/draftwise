import { test, expect } from "@playwright/test";
import { freshStart, waitForAppReady } from "./helpers.mjs";

/**
 * Two drafts can be in conflict at the same time. The old single-key record
 * let the second conflict overwrite the first, losing that draft's unsaved
 * text on reload. This journey creates both conflicts through two real tabs,
 * reloads, resolves them one at a time, and checks that every exact text is
 * still available in the library.
 *
 * Tab A's 500ms autosave is stretched by a page-scoped shim so its text is
 * genuinely unsaved when tab B writes. AI stays disabled; no network calls.
 */

const editor = (page) => page.getByLabel("Draft editor");
const titleInput = (page) => page.getByLabel("Document title");
const STRETCH_KEY = "draftwise-test-stretch-autosave";

async function enterEditor(page) {
  await page.goto("/");
  await waitForAppReady(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

async function openDocument(page, title) {
  await page.getByRole("button", { name: "Documents" }).click({ force: true });
  await waitForAppReady(page);
  // Exact title match: "(saved version)" copies share the original title as a
  // substring, so hasText alone can open the copy instead of the original.
  await page.locator(".document-card-main", { has: page.getByText(title, { exact: true }) }).first().click();
  await expect(editor(page)).toBeVisible();
}

async function saved(page, text) {
  await expect(page.locator(".saved-dot")).toHaveAttribute("title", /Saved locally/u, { timeout: 15_000 });
  await page.waitForTimeout(400);
  void text;
}

test("two drafts keep separate conflicts across reload and resolve independently", async ({ browser }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  const pageA = await context.newPage();
  const pageB = await context.newPage();
  try {
    await freshStart(pageA);
    await enterEditor(pageA);
    await titleInput(pageA).fill("First draft");
    await saved(pageA);
    await enterEditor(pageB);
    await expect(editor(pageB)).toHaveValue("");

    // Only tab A gets the shim; real timers stay intact in tab B.
    await pageA.addInitScript((key) => {
      if (sessionStorage.getItem(key) !== "1") return;
      const original = window.setTimeout;
      window.setTimeout = (handler, timeout, ...args) =>
        original(handler, timeout === 500 ? 60_000 : timeout, ...args);
    }, STRETCH_KEY);
    await pageA.evaluate((key) => sessionStorage.setItem(key, "1"), STRETCH_KEY);
    await pageA.reload();
    await waitForAppReady(pageA);
    await pageA.getByRole("button", { name: "Write", exact: true }).click();
    await expect(editor(pageA)).toBeVisible();

    // Create the second draft in B with normal timers so A adopts it.
    await pageB.getByRole("button", { name: "Documents" }).click({ force: true });
    await waitForAppReady(pageB);
    await pageB.getByRole("button", { name: "New document" }).click();
    await expect(editor(pageB)).toBeVisible();
    await titleInput(pageB).fill("Second draft");
    await saved(pageB);
    // A adopts B's new document through the cross-tab adapter.
    await pageA.getByRole("button", { name: "Documents" }).click({ force: true });
    await waitForAppReady(pageA);
    await expect(pageA.locator(".document-card-main", { hasText: "Second draft" })).toHaveCount(1);
    await pageA.getByRole("button", { name: "Write", exact: true }).click();
    await expect(editor(pageA)).toBeVisible();

    const firstLocal = "FIRST UNSAVED TEXT FROM TAB A";
    const firstSaved = "FIRST NEWER SAVED TEXT FROM TAB B";
    const secondLocal = "SECOND UNSAVED TEXT FROM TAB A";
    const secondSaved = "SECOND NEWER SAVED TEXT FROM TAB B";

    // Conflict one: A holds unsaved text in "First draft", B saves newer text.
    await editor(pageA).fill(firstLocal);
    await expect(editor(pageA)).toHaveValue(firstLocal);
    await openDocument(pageB, "First draft");
    await editor(pageB).fill(firstSaved);
    await saved(pageB);
    await expect(pageA.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
    // Put the first decision aside so the modal does not block navigation; the
    // record stays pending and both are reopened together below.
    await pageA.getByRole("dialog").getByRole("button", { name: "Decide later" }).click();
    await expect(pageA.getByRole("dialog")).toBeHidden();

    // Conflict two: switching drafts flushes A's first edit, but its conflict
    // record stays; A then holds unsaved text in "Second draft" as well.
    await openDocument(pageA, "Second draft");
    await editor(pageA).fill(secondLocal);
    await expect(editor(pageA)).toHaveValue(secondLocal);
    await openDocument(pageB, "Second draft");
    await editor(pageB).fill(secondSaved);
    await saved(pageB);

    // The second conflict reopened the dialog for one draft. Put it aside,
    // then use the top-bar action to reopen every still-unresolved conflict.
    await expect(pageA.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
    await pageA.getByRole("dialog").getByRole("button", { name: "Decide later" }).click();
    await expect(pageA.getByRole("dialog")).toBeHidden();
    await pageA.getByRole("button", { name: "Resolve draft conflict" }).click();
    const dialog = pageA.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    // Conflicts are ordered newest first, so the second draft is shown first.
    await expect(dialog.locator(".conflict-count")).toHaveText("Draft 1 of 2");
    await expect(dialog.getByLabel("Your unsaved text")).toHaveValue(secondLocal);
    await expect(dialog.getByLabel("Newer saved version")).toHaveValue(secondSaved);
    await dialog.getByRole("button", { name: "2. First draft" }).click();
    await expect(dialog.locator(".conflict-count")).toHaveText("Draft 2 of 2");
    await expect(dialog.getByLabel("Your unsaved text")).toHaveValue(firstLocal);
    await expect(dialog.getByLabel("Newer saved version")).toHaveValue(firstSaved);

    // Both records survive a reload, even though only one can be shown at once.
    await pageA.reload();
    await waitForAppReady(pageA);
    const reloaded = pageA.getByRole("dialog");
    await expect(reloaded).toBeVisible({ timeout: 15_000 });
    await expect(reloaded.locator(".conflict-count")).toHaveText("Draft 1 of 2");
    await expect(reloaded.getByLabel("Your unsaved text")).toHaveValue(secondLocal);
    await reloaded.getByRole("button", { name: "Keep both drafts" }).click();

    // Resolving one leaves the other pending in the same dialog. With a single
    // conflict left there is no picker, only the remaining exact versions.
    await expect(pageA.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
    await expect(pageA.getByRole("dialog").locator(".conflict-count")).toHaveCount(0);
    await expect(pageA.getByRole("dialog").getByLabel("Your unsaved text")).toHaveValue(firstLocal);
    await expect(pageA.getByRole("dialog").getByLabel("Newer saved version")).toHaveValue(firstSaved);
    await pageA.getByRole("dialog").getByRole("button", { name: "Keep both drafts" }).click();
    await expect(pageA.getByRole("dialog")).toBeHidden();

    // Every exact text is still in the library, under its own document.
    await openDocument(pageA, "First draft");
    await expect(editor(pageA)).toHaveValue(firstLocal);
    await openDocument(pageA, "Second draft");
    await expect(editor(pageA)).toHaveValue(secondLocal);
    await openDocument(pageA, "First draft (saved version)");
    await expect(editor(pageA)).toHaveValue(firstSaved);
    await openDocument(pageA, "Second draft (saved version)");
    await expect(editor(pageA)).toHaveValue(secondSaved);
  } finally {
    await context.close();
  }
});
