import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const first = source.indexOf(
  "        start: function () {",
  source.indexOf("function createLiveSpeed()"),
);
const last = source.indexOf("\n      };", first);
const factory = new Function(
  "window",
  "document",
  "root",
  "restoreTrafficHistory",
  "sampleTraffic",
  "tickChart",
  "onVisibilityChange",
  "var started = false, frame, timer; return ({" +
    source.slice(first, last) +
    "});",
);

function fixture() {
  const frames = [],
    root = { isConnected: false };
  const calls = { restore: 0, sample: 0, chart: 0, timer: 0, listener: 0 };
  const controller = factory(
    {
      requestAnimationFrame: (fn) => (frames.push(fn), frames.length),
      setInterval: () => ++calls.timer,
    },
    { addEventListener: () => ++calls.listener },
    root,
    () => (calls.restore++, Promise.resolve()),
    () => calls.sample++,
    () => calls.chart++,
    () => {},
  );
  return { frames, root, calls, controller };
}

test("initial detached render waits for mounting before sampling or starting timers", async () => {
  const f = fixture();
  f.controller.start();
  assert.deepEqual(f.calls, {
    restore: 0,
    sample: 0,
    chart: 0,
    timer: 0,
    listener: 0,
  });
  f.root.isConnected = true;
  f.frames.shift()();
  await Promise.resolve();
  assert.deepEqual(f.calls, {
    restore: 1,
    sample: 1,
    chart: 1,
    timer: 1,
    listener: 1,
  });
  f.controller.start();
  assert.equal(f.frames.length, 0);
  assert.equal(f.calls.timer, 1);
});

test("a view not mounted on the first frame can start on a later connected paint", async () => {
  const f = fixture();
  f.controller.start();
  f.frames.shift()();
  assert.equal(f.calls.timer, 0);
  f.root.isConnected = true;
  f.controller.start();
  f.frames.shift()();
  await Promise.resolve();
  assert.equal(f.calls.sample, 1);
  assert.equal(f.calls.timer, 1);
});
