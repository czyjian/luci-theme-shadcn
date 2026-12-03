import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const previewMessages = new Function(
  source.slice(
    source.indexOf("function previewMessages"),
    source.indexOf("var listContactNotes"),
  ) + "return previewMessages;",
)();
test("sent-only contacts and both directions share the SMS page canonical contact", () => {
  const sent = {
    type: "sent",
    recipient: "+8617607123407",
    timestamp: 200,
    content: "out",
  };
  const received = {
    type: "received",
    sender: "17607123407",
    timestamp: 100,
    content: "in",
    is_read: false,
  };
  const result = previewMessages({
    conversations: [
      { contact: "+8617607123407", messages: [received, sent] },
      { contact: "10001", messages: [{ type: "sent", timestamp: 300 }] },
    ],
  });
  assert.equal(result.length, 3);
  assert.equal(result[0].preview_contact, "10001");
  assert.equal(result[1].preview_contact, result[2].preview_contact);
  assert.equal(result[2].is_read, false);
  assert.equal(sent.preview_contact, undefined);
});
test("mixed UTC text and epoch timestamps sort newest first", () => {
  const result = previewMessages({
    conversations: [
      {
        contact: "1",
        messages: [
          { timestamp: "2026-12-03 09:10:00" },
          { timestamp: Date.parse("2026-12-03T09:11:00Z") / 1000 },
        ],
      },
    ],
  });
  assert.equal(typeof result[0].timestamp, "number");
  assert.deepEqual(previewMessages(null), []);
});
