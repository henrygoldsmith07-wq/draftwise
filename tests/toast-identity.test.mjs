import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const toastUrl = new URL("../components/draftwise/utilities/Toast.tsx", import.meta.url);

async function showToastBody() {
  const source = await readFile(toastUrl, "utf8");
  const start = source.indexOf("export function showToast");
  const signatureEnd = source.indexOf(") {", start);
  const bodyStart = signatureEnd + 3;
  const end = source.indexOf("\n}", bodyStart);
  assert.ok(start >= 0 && signatureEnd > start && end > bodyStart, "the real toast dispatcher should be readable");
  return source.slice(bodyStart, end);
}

function dispatch(body, { events, sequence, now }, toast) {
  class CustomEventStub {
    constructor(type, init) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const windowStub = {
    dispatchEvent(event) {
      events.push(event);
    },
  };
  const execute = new Function(
    "window",
    "CustomEvent",
    "Date",
    "sequence",
    "toast",
    `"use strict";\nlet toastSequence = sequence.value;\nconst showToast = ({ message, type = "info", duration = 4000 }) => {${body}\n};\nconst result = showToast(toast);\nsequence.value = toastSequence;\nreturn result;`,
  );
  return execute(windowStub, CustomEventStub, { now: () => now }, sequence, toast);
}

test("same-millisecond toasts have independent identities", async () => {
  const body = await showToastBody();
  const events = [];
  const sequence = { value: 0 };
  const options = { events, sequence, now: 1700000000000 };

  const first = dispatch(body, options, { message: "First notification", type: "error", duration: 1000 });
  const second = dispatch(body, options, { message: "Second notification", type: "success", duration: 2000 });

  assert.notEqual(first, second, "one clock tick must not give two notifications the same React key");
  assert.equal(events.length, 2);
  const remaining = events.filter((event) => event.detail.id !== first);
  assert.equal(remaining.length, 1, "dismissing one toast must not remove its same-tick neighbour");
  assert.equal(remaining[0].detail.message, "Second notification");
});

test("toast event payloads and defaults stay intact", async () => {
  const body = await showToastBody();
  const events = [];
  const sequence = { value: 0 };

  const first = dispatch(body, { events, sequence, now: 1700000000000 }, {
    message: "Saved locally",
    type: "success",
    duration: 1250,
  });
  const second = dispatch(body, { events, sequence, now: 1700000000001 }, { message: "Information" });

  assert.equal(events[0].type, "draftwise-toast");
  assert.deepEqual(events[0].detail, {
    id: first,
    message: "Saved locally",
    type: "success",
    duration: 1250,
  });
  assert.equal(events[1].detail.id, second);
  assert.equal(events[1].detail.message, "Information");
  assert.equal(events[1].detail.type, "info");
  assert.equal(events[1].detail.duration, 4000);
});
