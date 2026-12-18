import { test, expect } from "@playwright/test";
import { freshStart, waitForAppReady } from "./helpers.mjs";

/**
 * Two real browser tabs sharing one local document store.
 *
 * Tab A types text but its 500ms autosave is stretched by a page-scoped test
 * shim, so the text stays genuinely unsaved. Tab B saves newer text. Tab A
 * must offer a conflict, keep it across a reload, preserve both exact texts
 * through an explicit recovery action, and then autosave normally again.
 *
 * No AI/provider calls: AI stays disabled, so the run is deterministic.
 */

const editor = (page) => page.getByLabel("Draft editor");
const STRETCH_KEY = "draftwise-test-stretch-autosave";

async function enterEditor(page) {
  await page.goto("/");
  await waitForAppReady(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

test("two tabs: simultaneous edits, reload with conflict, recover both, autosave again", async ({ browser }) => {
  test.setTimeout(150_000);
  const context = await browser.newContext();
  const pageA = await context.newPage();
  const pageB = await context.newPage();
  try {
    // Clear storage with only A loaded, then open B on the same session.
    await freshStart(pageA);
    await pageA.getByRole("button", { name: "Write", exact: true }).click();
    await expect(editor(pageA)).toBeVisible();
    await enterEditor(pageB);

    // Only tab A gets the shim; it delays the lifecycle's 500ms autosave so
    // A's text is still unsaved when B writes. Real timers stay intact.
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

    const localText = "LOCAL UNSAVED TEXT FROM TAB A";
    const savedText = "NEWER SAVED TEXT FROM TAB B";
    await editor(pageA).fill(localText);
    await expect(editor(pageA)).toHaveValue(localText);
    await editor(pageB).fill(savedText);
    await expect(pageB.locator(".saved-dot")).toHaveAttribute(
      "title", /Saved locally/u, { timeout: 10_000 },
    );
    await pageB.waitForTimeout(700);

    // A sees the conflict and can compare both exact texts.
    const dialog = pageA.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByLabel("Your unsaved text")).toHaveValue(localText);
    await expect(dialog.getByLabel("Newer saved version")).toHaveValue(savedText);

    // The comparison is read-only and does not own the draft's history.
    // Neither history shortcut may change the draft behind the modal.
    await dialog.getByLabel("Your unsaved text").click();
    await pageA.keyboard.press("Control+z");
    await expect(editor(pageA)).toHaveValue(localText);
    await pageA.keyboard.press("Control+y");
    await expect(editor(pageA)).toHaveValue(localText);

    // Unresolved conflict survives a reload. Restore normal timers first so
    // autosave after resolution can be verified.
    await pageA.evaluate((key) => sessionStorage.setItem(key, "0"), STRETCH_KEY);
    await pageA.reload();
    await waitForAppReady(pageA);
    await expect(pageA.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
    await expect(pageA.getByRole("dialog").getByLabel("Your unsaved text")).toHaveValue(localText);
    await expect(pageA.getByRole("dialog").getByLabel("Newer saved version")).toHaveValue(savedText);
    // The dialog itself is the recovery entry point here; the top-bar button
    // is for reopening it after the writer chooses "Decide later".

    // Explicit recovery keeps both versions, exactly as shown.
    await pageA.getByRole("dialog").getByRole("button", { name: "Keep both drafts" }).click();
    await expect(pageA.getByRole("dialog")).toBeHidden();
    await expect(editor(pageA)).toHaveValue(localText);
    await expect(pageA.getByRole("button", { name: "Resolve draft conflict" })).toHaveCount(0);

    const savedTitle = `${await pageA.getByLabel("Document title").inputValue()} (saved version)`;
    await pageA.getByRole("button", { name: "Documents" }).click({ force: true });
    await waitForAppReady(pageA);
    await pageA.locator(".document-card-main", { hasText: savedTitle }).first().click();
    await expect(editor(pageA)).toHaveValue(savedText);

    // Ordinary autosave still works after resolution.
    const afterResolution = `${localText} THEN RESOLVED`;
    await editor(pageA).fill(afterResolution);
    await expect(pageA.locator(".saved-dot")).toHaveAttribute(
      "title", /Saved locally/u, { timeout: 10_000 },
    );
    await pageA.waitForTimeout(800);
    await pageA.reload();
    await waitForAppReady(pageA);
    await expect(editor(pageA)).toHaveValue(afterResolution);
  } finally {
    await context.close();
  }
});
