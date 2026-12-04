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
