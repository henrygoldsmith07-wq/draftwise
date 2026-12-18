import { test, expect } from "@playwright/test";
import { freshStart, waitForAppReady } from "./helpers.mjs";

/** The keyboard command palette, driven through the real app UI. */

test("Ctrl+K filters by keyword, moves the highlight with arrows, and runs a command", async ({ page }) => {
  test.setTimeout(120_000);
  await freshStart(page);

  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeVisible();
  await expect(search).toBeFocused();

  // "report" is a keyword, not part of the label — the keyword index must work.
  await search.fill("report");
  const insights = page.getByRole("option", { name: "Open writing insights" });
  await expect(insights).toHaveCount(1);
  await expect(insights).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "See what makes the draft work." })).toBeVisible();

  // Arrow keys move the highlight; Escape closes without running anything.
  await page.keyboard.press("Control+k");
  await expect(search).toBeVisible();
  await search.fill("o");
  const selected = page.locator('.palette-option[aria-selected="true"]');
  const before = await selected.getAttribute("id");
  await page.keyboard.press("ArrowDown");
  await expect(selected).not.toHaveAttribute("id", before ?? "");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "See what makes the draft work." })).toBeVisible();
});

test("the palette opens a named draft and returns focus to where it started", async ({ page }) => {
  test.setTimeout(120_000);
  await freshStart(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  const editor = page.getByLabel("Draft editor");
  await expect(editor).toBeVisible();
  await editor.fill("Distinct palette sentence.");
  await expect(editor).toHaveValue("Distinct palette sentence.");

  const title = page.getByLabel("Document title");
  await title.fill("Synthetic palette draft");
  // Focus is in the title field when the palette opens; closing must give it back.
  await title.focus();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeVisible();
  await search.fill("Go to documents");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Everything you have written, on this device." })).toBeVisible();
  await expect(title).toBeFocused();

  await page.keyboard.press("Control+k");
  await expect(search).toBeVisible();
  await search.fill("Synthetic palette draft");
  await expect(page.getByRole("option", { name: "Open Synthetic palette draft" })).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Draft editor")).toHaveValue("Distinct palette sentence.");

  // The chosen draft is the one that is now open and survives a reload.
  await page.reload();
  await waitForAppReady(page);
  await expect(page.getByLabel("Draft editor")).toHaveValue("Distinct palette sentence.");
});
