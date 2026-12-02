import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const { parseCpuStat, cpuUsage } = new Function(
  "rpc",
  source.slice(0, source.indexOf("return view.extend(")) +
    "\nreturn {parseCpuStat,cpuUsage};",
)({ declare: () => () => {} });
test("CPU utilization uses elapsed CPU ticks including iowait as idle and excludes duplicate guest ticks", () => {
  const a = parseCpuStat("cpu  100 20 30 400 50 10 5 5 80 10\ncpu0 0 0 0 0\n");
  const b = parseCpuStat("cpu  120 25 40 450 60 12 7 6 90 15\n");
  assert.deepEqual(a, { total: 620, idle: 450 });
  assert.equal(b.total, 720);
  assert.equal(cpuUsage(a, b), 40);
});
test("missing, malformed and reset CPU counters show unknown rather than fabricated utilization", () => {
  assert.equal(parseCpuStat(null), null);
  assert.equal(parseCpuStat("cpu0 1 2 3 4"), null);
  assert.equal(parseCpuStat("cpu 1 nope 3 4"), null);
  assert.equal(cpuUsage(null, { total: 10, idle: 5 }), null);
  assert.equal(
    cpuUsage({ total: 100, idle: 90 }, { total: 90, idle: 80 }),
    null,
  );
  assert.equal(
    cpuUsage({ total: 100, idle: 90 }, { total: 101, idle: 95 }),
    null,
  );
});
test("CPU percentage remains normalized over all cores", () => {
  assert.equal(
    cpuUsage({ total: 800, idle: 400 }, { total: 1600, idle: 800 }),
    50,
  );
  assert.equal(
    cpuUsage({ total: 100, idle: 10 }, { total: 200, idle: 10 }),
    100,
  );
  assert.equal(
    cpuUsage({ total: 100, idle: 10 }, { total: 200, idle: 110 }),
    0,
  );
});

const cpuDescription = new Function(
  "rpc",
  source.slice(0, source.indexOf("return view.extend(")) +
    "\nreturn cpuDescription;",
)({ declare: () => () => {} });
test("CPU description uses complete stat rows when rpcd truncates cpuinfo", () => {
  const truncated = Array.from(
    { length: 3 },
    (_, i) =>
      "processor : " +
      i +
      "\nmodel name : 12th Gen Intel(R) Core(TM) i7-12700\ncpu cores : 2\n",
  ).join("\n");
  const stat =
    "cpu 1 2 3 4\ncpu0 1 2 3 4\ncpu1 1 2 3 4\ncpu2 1 2 3 4\ncpu3 1 2 3 4\n";
  assert.equal(
    cpuDescription(truncated, stat),
    "Intel Core i7-12700 · 2核4线程",
  );
  assert.equal(cpuDescription(truncated, null), "Intel Core i7-12700 · 2核");
});
