import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const mergeHistory = new Function(
  "rpc",
  source.slice(0, source.indexOf("return view.extend(")) +
    "\nreturn mergeHistory;",
)({ declare: () => () => {} });
test("opening the panel restores the last 60 server samples", () => {
  const samples = Array.from({ length: 100 }, (_, i) => ({
    time: 9000 + i * 10,
    rx: i,
    tx: i * 2,
  }));
  const restored = mergeHistory([], samples, 10000);
  assert.equal(restored.length, 60);
  assert.equal(restored[0].time, 9400);
  assert.equal(restored[59].time, 9990);
});
test("refreshing merges duplicate timestamps without restarting the chart", () => {
  const merged = mergeHistory(
    [
      { time: 9970, rx: 1, tx: 2 },
      { time: 9980, rx: 3, tx: 4 },
    ],
    [
      { time: 9980, rx: 5, tx: 6 },
      { time: 9990, rx: 7, tx: 8 },
    ],
    10000,
  );
  assert.deepEqual(merged, [
    { time: 9970, rx: 1, tx: 2 },
    { time: 9980, rx: 5, tx: 6 },
    { time: 9990, rx: 7, tx: 8 },
  ]);
});
test("bad and expired samples are dropped and gaps are preserved", () => {
  const result = mergeHistory(
    [],
    [
      null,
      { time: 5000, rx: 1, tx: 1 },
      { time: 11000, rx: 1, tx: 1 },
      { time: 9999, rx: -1, tx: 1 },
      { time: 9990, rx: NaN, tx: 1 },
      { time: 9900, rx: 1, tx: 2 },
      { time: 9990, rx: 3, tx: 4 },
    ],
    10000,
  );
  assert.deepEqual(result, [
    { time: 9900, rx: 1, tx: 2 },
    { time: 9990, rx: 3, tx: 4 },
  ]);
});

const mergeRealtimeHistory = new Function(
  "rpc",
  source.slice(0, source.indexOf("return view.extend(")) +
    "\nreturn mergeRealtimeHistory;",
)({ declare: () => () => {} });

test("returning to the panel fills browser-only gaps with real router samples", () => {
  const cached = [
    { time: 940.3, rx: 1, tx: 2 },
    { time: 950.3, rx: 2, tx: 3 },
  ];
  const server = Array.from({ length: 7 }, (_, i) => ({
    time: 940 + i * 10,
    rx: i,
    tx: i * 2,
  }));
  const points = mergeRealtimeHistory(cached, server, 1000);
  assert.deepEqual(
    points.map((p) => p.time),
    [940.3, 950.3, 960, 970, 980, 990, 1000],
  );
  assert(points.every((p, i) => !i || p.time - points[i - 1].time <= 10));
});

test("restoring real-time data keeps timestamps and does not fabricate missing traffic", () => {
  const points = mergeRealtimeHistory(
    [{ time: 940, rx: 3, tx: 4 }],
    [{ time: 999, rx: 5, tx: 6 }],
    1000,
  );
  assert.deepEqual(points, [
    { time: 940, rx: 3, tx: 4 },
    { time: 999, rx: 5, tx: 6 },
  ]);
});

test("restored real-time samples discard stale and corrupt cache values and keep the newest per second", () => {
  const points = mergeRealtimeHistory(
    [
      null,
      { time: 800, rx: 1, tx: 2 },
      { time: 999.5, rx: 4, tx: 5 },
      { time: 998, rx: NaN, tx: 1 },
      { time: 997, rx: 1, tx: -1 },
    ],
    [
      { time: 999, rx: 1, tx: 2 },
      { time: 1006, rx: 1, tx: 2 },
    ],
    1000,
  );
  assert.deepEqual(points, [{ time: 999.5, rx: 4, tx: 5 }]);
});
