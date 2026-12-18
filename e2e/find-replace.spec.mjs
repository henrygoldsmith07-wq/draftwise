import { test, expect } from "@playwright/test";
import { freshStart, waitForAppReady } from "./helpers.mjs";

/** In-draft find and replace, driven through the real editor and keyboard. */

const DRAFT = "The cat sat. The cat slept. A CAT napped.";
const AFTER_ONE = "The dog sat. The cat slept. A CAT napped.";
const AFTER_ALL = "The dog sat. The dog slept. A dog napped.";

async function openWriteEditor(page) {
  await freshStart(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  const editor = page.getByLabel("Draft editor");
  await expect(editor).toBeVisible();
  return editor;
}

test("Ctrl+F finds every match, steps through them, and replaces one or all", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openWriteEditor(page);
  await editor.fill(DRAFT);
  await expect(editor).toHaveValue(DRAFT);

  // The browser's page search must not open: Draftwise owns Ctrl+F in the draft.
  await editor.focus();
  await page.keyboard.press("Control+f");
  const find = page.getByLabel("Find in draft");
  await expect(find).toBeVisible();
  const status = page.locator(".find-replace-status");

  // An empty Find field has not searched anything yet: it shows what to do
  // next, not a "No matches" result for a search that never ran.
  await find.fill("");
  await expect(status).toHaveText("Type a word or phrase to search this draft.");

  await find.fill("cat");
  await expect(status).toHaveText("1 of 3");
  const selected = await editor.evaluate((element) => [element.selectionStart, element.selectionEnd]);
  expect(selected).toEqual([4, 7]);

  await page.getByRole("button", { name: "Next" }).click();
  await expect(status).toHaveText("2 of 3");
  await page.getByRole("button", { name: "Previous" }).click();
  await expect(status).toHaveText("1 of 3");

  await page.getByLabel("Replace with").fill("dog");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(editor).toHaveValue(AFTER_ONE);
  await expect(status).toHaveText("1 of 2");

  await page.getByRole("button", { name: "Replace all" }).click();
  await expect(editor).toHaveValue(AFTER_ALL);
  await expect(status).toHaveText("No matches");

  await page.getByRole("button", { name: "Done" }).click();
  await expect(find).toHaveCount(0);

  // The replaced text is the writer's draft: it survives a reload.
  await page.reload();
  await waitForAppReady(page);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(page.getByLabel("Draft editor")).toHaveValue(AFTER_ALL);
});

test("match case and whole words narrow the matches in the open draft", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openWriteEditor(page);
  await editor.fill("Cat scatter CAT cat");

  await editor.focus();
  await page.keyboard.press("Control+f");
  await page.getByLabel("Find in draft").fill("cat");
  const status = page.locator(".find-replace-status");

  await expect(status).toHaveText("1 of 4");
  await page.getByLabel("Whole words only").check();
  await expect(status).toHaveText("1 of 3");
  await page.getByLabel("Match case").check();
  await expect(status).toHaveText("1 of 1");
  await page.getByLabel("Match case").uncheck();
  await expect(status).toHaveText("1 of 3");
  await page.getByLabel("Whole words only").uncheck();
  await expect(status).toHaveText("1 of 4");
});

test("widening the options after an empty search lands on a real match, not 0 of N", async ({ page }) => {
  test.setTimeout(120_000);
  const editor = await openWriteEditor(page);
  await editor.fill("Cat CAT dog");

  await editor.focus();
  await page.keyboard.press("Control+f");
  const find = page.getByLabel("Find in draft");
  const status = page.locator(".find-replace-status");

  // Match case leaves no match for "cat"; stepping then parks the index at
  // "nothing to select". Widening the options must land on a real match,
  // not a "0 of 2" status with Replace doing nothing.
  await page.getByLabel("Match case").check();
  await find.fill("cat");
  await expect(status).toHaveText("No matches");
  await find.press("Enter");
  await expect(status).toHaveText("No matches");

  await page.getByLabel("Match case").uncheck();
  await expect(status).toHaveText("1 of 2");
  const selected = await editor.evaluate((element) => [element.selectionStart, element.selectionEnd]);
  expect(selected).toEqual([0, 3]);

  // Replace acts on the match that is shown, immediately.
  await page.getByLabel("Replace with").fill("dog");
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(editor).toHaveValue("dog CAT dog");
});
