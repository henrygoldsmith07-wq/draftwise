import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const paletteUrl = new URL("../components/draftwise/dialogs/CommandPalette.tsx", import.meta.url);

async function readPalette() {
  return readFile(paletteUrl, "utf8");
}

test("the empty-state live region is always mounted, not conditionally rendered", async () => {
  const source = await readPalette();
  // The old pattern mounted <p className="palette-empty" role="status"> with
  // "No matching commands." already inside, only when the list was empty. A
  // live region that enters the DOM carrying its text is not reliably
  // announced by some screen reader/browser pairs. The codebase rule (Toast,
  // OfflineNotice, page.tsx view-status) is: keep the region mounted even
  // when empty, then insert the text.
  assert.doesNotMatch(
    source,
    /className="palette-empty"[^>]*role="status"/u,
    "the visible empty state must not carry role=status; a conditionally mounted live region with pre-filled text is not reliably announced",
  );
});

test("an sr-only polite live region exists outside the listbox and toggles its text", async () => {
  const source = await readPalette();
  // The always-mounted region must be sr-only (no visual impact), polite, and
  // its content must toggle on displayCommands.length === 0 so the
  // announcement fires on the transition rather than on mount.
  assert.match(
    source,
    /className="sr-only"[^>]*role="status"[^>]*aria-live="polite"/u,
    "an sr-only polite status region must exist for the empty-state announcement",
  );
  assert.match(
    source,
    /displayCommands\.length === 0 \? "No matching commands\." : ""/u,
    "the live region text must toggle: message when empty, empty string when there are matches",
  );
});

test("the visible empty state is aria-hidden so the message is not announced twice", async () => {
  const source = await readPalette();
  // The sr-only region speaks the message; the visible paragraph must be
  // aria-hidden to prevent a duplicate announcement, matching the OfflineNotice
  // pattern fixed in C97.
  assert.match(
    source,
    /className="palette-empty"[^>]*aria-hidden="true"/u,
    "the visible empty state must be aria-hidden to avoid a duplicate announcement",
  );
});

test("the visible empty state still renders only when there are no matches", async () => {
  const source = await readPalette();
  assert.match(
    source,
    /displayCommands\.length === 0 \? \(\s*<p className="palette-empty"/u,
    "the visible empty state must still be conditionally rendered on displayCommands.length === 0",
  );
});

test("the live region sits outside the listbox, which must contain only options and groups", async () => {
  const source = await readPalette();
  // role="listbox" may only contain role="option" or role="group" children.
  // The old pattern placed the status paragraph inside the listbox. The
  // always-mounted sr-only region must be a sibling of the listbox, not a
  // child, so the listbox contains only valid children.
  const listboxStart = source.indexOf('role="listbox"');
  assert.notEqual(listboxStart, -1, "the listbox must exist");
  const srOnlyBeforeListbox = source.slice(0, listboxStart);
  assert.match(
    srOnlyBeforeListbox,
    /className="sr-only"[^>]*role="status"/u,
    "the sr-only live region must appear before the listbox in the source, as a sibling rather than a child",
  );
});
