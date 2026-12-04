import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const { mergeRealtimeHistory, chartViewport } = new Function(
  "rpc",
  source.slice(0, source.indexOf("return view.extend(")) +
    ";return {mergeRealtimeHistory,chartViewport}",
)({ declare: () => () => {} });
test("15-minute samples survive merging while the selected viewport remains independent", () => {
  const samples = Array.from({ length: 906 }, (_, i) => ({
    time: 1000 + i,
    rx: i,
    tx: i * 2,
  }));
  const merged = mergeRealtimeHistory([], samples, 1905, 905);
  assert.equal(merged.length, 906);
  for (const seconds of [59, 179, 899]) {
    const viewport = chartViewport(merged, 1907, null, seconds);
    assert.equal(viewport.span, seconds);
    assert.equal(viewport.right, 1905);
  }
});

test("range scale completes in 250ms for both large and small peaks", () => {
  const { rangeChartScale } = new Function(
    "rpc",
    source.slice(0, source.indexOf("return view.extend(")) +
      ";return {rangeChartScale}",
  )({ declare: () => () => {} });
  for (const [from, target] of [
    [100000000, 125000],
    [125000, 100000000],
  ]) {
    assert(Math.abs(rangeChartScale(from, target, 0) - from) < 0.001);
    assert.equal(rangeChartScale(from, target, 250), target);
    assert.equal(rangeChartScale(from, target, 300), target);
    const halfway = rangeChartScale(from, target, 125);
    assert(
      halfway > Math.min(from, target) && halfway < Math.max(from, target),
    );
  }
});
