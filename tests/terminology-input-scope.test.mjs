import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { terminologyInputKey } from "../lib/terminology.ts";

test("terminology input identity separates documents with identical saved values", () => {
  const terms = ["runbook"];
  const first = terminologyInputKey("doc-a", "required", terms);

  assert.equal(terminologyInputKey("doc-a", "required", terms), first,
    "an unchanged document and value keeps the field mounted");
  assert.notEqual(terminologyInputKey("doc-b", "required", terms), first,
    "the same saved terms in another document must not reuse local input state");
  assert.notEqual(terminologyInputKey("doc-a", "forbidden", terms), first,
    "different fields must not share local input state");
  assert.notEqual(
    terminologyInputKey("doc-a", "swaps", { login: "sign in" }),
    terminologyInputKey("doc-b", "swaps", { login: "sign in" }),
    "word swaps are scoped to their document too",
  );
});

test("the editor and app boundary use document-scoped terminology input keys", async () => {
  const [editor, page] = await Promise.all([
    readFile(new URL("../components/draftwise/EditorWorkspace.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(editor, /documentId: string;/u);
  for (const field of ["required", "forbidden", "swaps"]) {
    assert.match(
      editor,
      new RegExp(`terminologyInputKey\\(props\\.documentId, "${field}"`, "u"),
      `${field} must include the active document identity`,
    );
  }
  assert.match(page, /<EditorWorkspace documentId=\{documents\.activeId\}/u,
    "the app must supply the active document identity to the editor");
});
