import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const railUrl = new URL("../components/draftwise/navigation/RailNavigation.tsx", import.meta.url);

async function readRail() {
  return readFile(railUrl, "utf8");
}

test("every inline icon in the section rail is hidden from assistive technology", async () => {
  const rail = await readRail();
  // The rail's four hand-written SVGs sit next to visible text: the audience,
  // intent and tone values, and the "Edit goals" button label. Every lucide
  // icon in the app carries aria-hidden="true"; these four did not, so a
  // screen reader could stop on each one as an unnamed graphic between the
  // words that actually carry the meaning.
  const allSvgs = [...rail.matchAll(/<svg\b[^>]*>/gu)];
  assert.equal(allSvgs.length, 4, "the rail should contain exactly its four decorative icons");
  for (const [tag] of allSvgs) {
    assert.match(tag, /aria-hidden="true"/u,
      `decorative icon must be hidden from assistive technology: ${tag}`);
  }
});

test("hiding the icons keeps the visible goal labels and button name intact", async () => {
  const rail = await readRail();
  // The icons are decorative: the meaning lives in the adjacent text, which
  // must stay visible and unchanged for everyone.
  assert.match(rail, /<span>\{audience\}<\/span>/u);
  assert.match(rail, /<span>\{intent\}<\/span>/u);
  assert.match(rail, /<span>\{tone\}<\/span>/u);
  assert.match(rail, /<button className="rail-edit"[\s\S]{0,200}?Edit goals/u,
    "the edit button keeps its visible text name");
});

test("the icon fix hides no interactive control or landmark", async () => {
  const rail = await readRail();
  // aria-hidden belongs on the decorative svg tags only, never on a control
  // or the navigation landmark itself.
  assert.doesNotMatch(rail, /<button[^>]*aria-hidden/u);
  assert.doesNotMatch(rail, /<aside[^>]*aria-hidden/u);
  assert.doesNotMatch(rail, /<div[^>]*aria-hidden/u);
  assert.match(rail, /<aside className="left-rail" aria-label="Draftwise sections">/u,
    "the rail landmark keeps its accessible name");
});
