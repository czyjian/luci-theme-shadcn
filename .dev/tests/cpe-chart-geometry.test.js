import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const { chartViewport, curvePath, mergeRealtimeHistory, nextChartScale } =
  new Function(
    "rpc",
    source.slice(0, source.indexOf("return view.extend(")) +
      "\nreturn {chartViewport, curvePath, mergeRealtimeHistory, nextChartScale};",
  )({ declare: () => () => {} });
const point = (time) => ({ time, rx: time, tx: time * 2 });

test("refreshing with sparse router history clips both edges to the exact chart bounds", () => {
  const v = chartViewport([930, 950, 970, 990, 1000].map(point), 1002);
  assert.equal(v.left, 941);
  assert.equal(v.right, 1000);
  assert.equal(v.segments[0][0].time, v.left);
  assert.equal(v.segments.at(-1).at(-1).time, v.right);
  assert.equal(v.segments[0][0].rx, 941);
});

test("short restored history starts at the left edge instead of leaving blank space", () => {
  const v = chartViewport([980.3, 990.5, 1000].map(point), 1002);
  assert.equal(v.left, 980.3);
  assert.equal((v.segments[0][0].time - v.left) / v.span, 0);
  assert.equal((v.segments[0].at(-1).time - v.left) / v.span, 1);
});

test("the moving right edge is interpolated without changing stored sample timestamps", () => {
  const samples = [940, 950, 960, 970, 980, 990, 1000].map(point);
  const before = structuredClone(samples);
  const v = chartViewport(samples, 1000.5);
  assert.equal(v.right, 998.5);
  assert.equal(v.segments.at(-1).at(-1).time, 998.5);
  assert.deepEqual(samples, before);
});

test("genuine outages stay separate and frozen tooltips retain the paused time window", () => {
  const samples = [940, 950, 990, 1000].map(point);
  const v = chartViewport(samples, 1100, 999);
  assert.equal(v.right, 999);
  assert.equal(v.segments.length, 2);
  assert.equal(v.segments[0].at(-1).time, 950);
  assert.equal(v.segments[1][0].time, 990);
});

test("empty and single-sample initialization have finite coordinates", () => {
  assert.equal(chartViewport([], 1000), null);
  const v = chartViewport([point(1000)], 1000);
  assert(v.span > 0);
  assert.equal(v.left, v.right);
  assert.equal(curvePath([{ x: 0, rx: 5 }], "rx"), "");
});

test("smooth curves remain bounded with mixed one-second and ten-second samples", () => {
  const points = [
    { x: 0, rx: 160 },
    { x: 120, rx: 40 },
    { x: 125, rx: 80 },
    { x: 700, rx: 120 },
    { x: 720, rx: 30 },
  ];
  const controls = [...curvePath(points, "rx").matchAll(/C([^C]+)/g)].map((m) =>
    m[1].trim().split(/\s+/).map(Number),
  );
  assert.equal(controls.length, points.length - 1);
  controls.forEach((c, i) => {
    assert(c.every(Number.isFinite));
    const a = points[i].rx,
      b = points[i + 1].rx;
    for (let step = 0; step <= 20; step++) {
      const t = step / 20,
        u = 1 - t;
      const y =
        u * u * u * a +
        3 * u * u * t * c[1] +
        3 * u * t * t * c[3] +
        t * t * t * b;
      assert(y >= Math.min(a, b) - 0.1 && y <= Math.max(a, b) + 0.1);
    }
  });
});

test("ten-second history transitions to live data without changing the 59-second window", () => {
  let history = Array.from({ length: 8 }, (_, i) => point(930 + i * 10));
  let previousLeft;
  for (let i = 0; i < 100; i++) {
    const now = 1001 + i;
    history = mergeRealtimeHistory(history, [point(now)], now);
    const viewport = chartViewport(history, now);
    assert.equal(viewport.span, 59);
    if (previousLeft != null) assert.equal(viewport.left - previousLeft, 1);
    assert(viewport.curveSegments[0][0].time <= viewport.left);
    previousLeft = viewport.left;
  }
});

test("moving the window translates existing curve controls instead of rebuilding boundary tangents", () => {
  const history = [930, 940, 950, 960, 970, 980, 990, 1000].map((time, i) => ({
    time,
    rx: Math.sin(i) * 100 + 200,
    tx: 10,
  }));
  function controls(now) {
    const v = chartViewport(history, now);
    const points = v.curveSegments[0].map((p) => ({
      x: ((p.time - v.left) / v.span) * 720,
      rx: p.rx,
    }));
    return [...curvePath(points, "rx").matchAll(/C([^C]+)/g)].map((m) =>
      m[1].trim().split(/\s+/).map(Number),
    );
  }
  const a = controls(1000),
    b = controls(1000.25),
    shift = (0.25 / 59) * 720;
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < 6; j++) {
      assert(Math.abs(b[i][j] - a[i][j] - (j % 2 === 0 ? -shift : 0)) < 0.11);
    }
});

test("axis scale eases when an old peak leaves the window, independent of display refresh rate", () => {
  function animate(fps) {
    let scale = 1000000;
    for (let i = 0; i < fps; i++)
      scale = nextChartScale(scale, 125000, 1000 / fps);
    return scale;
  }
  assert(Math.abs(animate(60) - animate(120)) < 0.01);
  const first = nextChartScale(1000000, 125000, 1000 / 60);
  assert(first > 980000 && first < 1000000);
  assert(nextChartScale(125000, 1000000, 16) > 125000);
  assert(nextChartScale(125000, 1000000, 16) < 1000000);
});

test("a small amount of request jitter does not stop the presentation clock each second", () => {
  let previous;
  for (let frame = 0; frame < 300; frame++) {
    const now = 1005 + frame / 60;
    const newest = 1000 + Math.floor((now - 1000) / 1.15) * 1.15;
    const view = chartViewport([point(900), point(newest)], now);
    if (previous != null)
      assert(Math.abs(view.right - previous - 1 / 60) < 1e-8);
    previous = view.right;
  }
});
