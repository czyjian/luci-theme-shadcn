import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const stats = new Function(
  source.slice(
    source.indexOf("function qualityStats("),
    source.indexOf("function trendGraph("),
  ) + "return qualityStats;",
)();
test("timeouts count as loss without distorting latency and jitter", () => {
  assert.deepEqual(
    stats([
      [1, 10],
      [4, 12],
      [7, -1],
      [10, 14],
      [13, -2],
    ]),
    [null, 12, 2, 40],
  );
});
test("no synthetic latency or jitter across inactive periods", () => {
  assert.deepEqual(stats([]), [null, null, null, null]);
  assert.deepEqual(
    stats([
      [1, 10],
      [121, 50],
    ]),
    [50, 30, null, 0],
  );
});
test("all failed probes have no RTT", () => {
  assert.deepEqual(
    stats([
      [1, -1],
      [4, -2],
    ]),
    [null, null, null, 100],
  );
});
