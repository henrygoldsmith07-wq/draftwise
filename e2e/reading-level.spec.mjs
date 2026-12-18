import { test, expect } from "@playwright/test";
import { freshStart, waitForAppReady } from "./helpers.mjs";

/** A reader-target choice must be visible where the writer reviews scores. */

test("reading-level goal guidance appears in the insights score breakdown", async ({ page }) => {
  test.setTimeout(90_000);
  await freshStart(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  const editor = page.getByLabel("Draft editor");
  await expect(editor).toBeVisible();

  // Synthetic dense fixture: low Flesch score, outside the accessible band.
  await editor.fill("The extraordinarily complicated dissemination of information necessitates considerable deliberation regarding subsequently implemented methodologies and their operational ramifications.");
  await page.getByLabel("Reading").selectOption("accessible");
  await expect(page.getByLabel("Reading")).toHaveValue("accessible");
  await page.waitForTimeout(600);

  await page.getByRole("button", { name: /Insights/u }).click();
  await expect(page.getByText(/easier than your accessible target/u).first()).toBeVisible();

  // Without a target, the breakdown makes no claim about one.
  await page.getByRole("button", { name: /Back to draft/u }).click();
  await page.getByLabel("Reading").selectOption("");
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: /Insights/u }).click();
  await expect(page.getByText(/target \(\d+-\d+\)/u)).toHaveCount(0);
  await waitForAppReady(page);
});
