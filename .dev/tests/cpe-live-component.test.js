import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);
const prefix = source.slice(0, source.indexOf("return view.extend("));
const begin = source.indexOf("    function createLiveSpeed() {");
const component = source.slice(
  begin,
  source.indexOf("    var liveSpeed = createLiveSpeed();", begin),
);

function fixture(currentReply) {
  const nodes = [],
    frames = new Map(),
    timers = new Map(),
    events = new Map();
  let serial = 0;
  class Element {
    constructor(tag, attrs = {}, children = []) {
      this.tag = tag;
      this.attrs = { ...attrs };
      this.children = [];
      this.writes = {};
      this.style = {};
      this.events = new Map();
      this.textContent = "";
      nodes.push(this);
      this.append(...(Array.isArray(children) ? children : [children]));
    }
    append(...children) {
      this.children.push(...children.flat().filter((x) => x != null));
    }
    appendChild(child) {
      this.append(child);
      return child;
    }
    setAttribute(key, value) {
      this.attrs[key] = String(value);
      this.writes[key] = (this.writes[key] || 0) + 1;
    }
    addEventListener(key, handler) {
      this.events.set(key, handler);
    }
    replaceChildren(...children) {
      this.children = [];
      this.append(...children);
    }
    querySelector(selector) {
      return this.children
        .filter((x) => x instanceof Element)
        .flatMap(function walk(x) {
          return [
            x,
            ...x.children.filter((c) => c instanceof Element).flatMap(walk),
          ];
        })
        .find((x) =>
          !selector.startsWith(".")
            ? x.tag === selector
            : x.attrs.class === selector.slice(1),
        );
    }
  }
  const E = (tag, attrs, children) => new Element(tag, attrs, children);
  const document = {
    hidden: false,
    createElementNS: (_, tag) => E(tag),
    addEventListener: (name, fn) => events.set(name, fn),
    removeEventListener: (name, fn) => {
      if (events.get(name) === fn) events.delete(name);
    },
  };
  const window = {
    requestAnimationFrame: (fn) => (frames.set(++serial, fn), serial),
    cancelAnimationFrame: (id) => frames.delete(id),
    setInterval: (fn) => (timers.set(++serial, fn), serial),
    clearInterval: (id) => timers.delete(id),
  };
  const metric = (_, value) => E("div", {}, [E("strong", {}, value)]);
  const card = (_, children) =>
    E("div", {}, [E("div", { class: "cpe-card-heading" }), ...children]);
  const storage = { setItem() {} };
  const rpc = {
    declare: (spec) => (id) => {
      if (spec.method === "get")
        return Promise.resolve({
          live: [940, 950, 960, 970, 980, 990, 1000].map((time) => ({
            time,
            rx: time,
            tx: time * 2,
          })),
        });
      if (spec.method === "current")
        return currentReply
          ? currentReply(id)
          : Promise.resolve({
              config: { enabled: true },
              stale: false,
              rx_rate: 100,
              tx_rate: 200,
            });
      return Promise.resolve({});
    },
  };
  class Clock extends Date {
    static now() {
      return 1001000;
    }
  }
  const controller = new Function(
    "rpc",
    "E",
    "document",
    "window",
    "metric",
    "card",
    "sessionStorage",
    "Date",
    prefix +
      `
    var root={isConnected:false}, selected="m0", generation=0, rtHistory=[],
      rtBusy=false, chartHover=null, displayMax=125000;
    var monitor;
    function publishMonitor(values) { monitor=values; }
    ${component}
    var api=createLiveSpeed();
    return {api,root,history:()=>rtHistory,monitor:()=>monitor,select:(id)=>{selected=id;generation++;rtHistory=[];api.reset();}};
  `,
  )(rpc, E, document, window, metric, card, storage, Clock);
  return {
    ...controller,
    frames,
    timers,
    events,
    document,
    nodes,
    frame() {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((fn) => fn());
    },
    path() {
      return nodes.find((n) => n.attrs.class === "cpe-line rx").attrs.d || "";
    },
    switch() {
      nodes.find((n) => n.attrs.role === "switch").events.get("click")();
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the actual live component draws from the left boundary after detached render and restore", async () => {
  const f = fixture();
  f.api.start();
  f.root.isConnected = true;
  f.frame();
  await settle();
  f.frame();
  assert(Number(f.path().match(/^M(-?[0-9.]+)/)[1]) <= 0);
  assert.equal(f.nodes.find((n) => n.tag === "svg").style.overflow, "hidden");
  assert(!f.path().includes("NaN"));
  assert.deepEqual(f.monitor(), { rxRate: 100, txRate: 200 });
  assert.equal(f.timers.size, 1);
  f.api.start();
  assert.equal(f.timers.size, 1);
  f.root.isConnected = false;
  f.frame();
  assert.equal(f.timers.size, 0);
  assert.equal(f.frames.size, 0);
  assert.equal(f.events.size, 0);
});

test("pause freezes the actual rendered path and resume restores collection", async () => {
  const f = fixture();
  f.api.start();
  f.root.isConnected = true;
  f.frame();
  await settle();
  f.frame();
  const before = f.path();
  f.switch();
  assert.equal(f.api.paused(), true);
  for (const sample of f.timers.values()) sample();
  await settle();
  f.frame();
  assert.equal(f.path(), before);
  f.switch();
  await settle();
  f.frame();
  assert.equal(f.api.paused(), false);
  assert.equal(f.timers.size, 1);
});

test("a late response from a previous modem selection cannot overwrite current history", async () => {
  let finish;
  const f = fixture(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  f.api.start();
  f.root.isConnected = true;
  f.frame();
  await settle();
  assert(finish);
  f.select("m1");
  finish({
    config: { enabled: true },
    stale: false,
    rx_rate: 987654,
    tx_rate: 123456,
  });
  await settle();
  assert.deepEqual(f.history(), []);
  assert.equal(f.path(), "");
});

test("animation frames reuse SVG geometry instead of rebuilding every path", async () => {
  const f = fixture();
  f.api.start();
  f.root.isConnected = true;
  f.frame();
  await settle();
  f.frame();
  const paths = f.nodes.filter((n) =>
    /^(cpe-line|cpe-chart-area)/.test(n.attrs.class || ""),
  );
  const before = paths.map((n) => n.writes.d);
  for (let i = 0; i < 120; i++) f.frame();
  assert.deepEqual(
    paths.map((n) => n.writes.d),
    before,
  );
  const plot = f.nodes.find((n) => n.tag === "g");
  assert(plot.writes.transform >= 120);
});

test("time range controls preserve sampling and select only 1, 3 and 15 minutes", async () => {
  const f = fixture();
  const tabs = f.nodes.find((n) => n.attrs.class === "cpe-range-tabs");
  assert.deepEqual(
    tabs.children.map((n) => n.children[0]),
    ["1 分钟", "3 分钟", "15 分钟"],
  );
  for (const index of [1, 2, 0]) {
    tabs.children[index].attrs.click();
    assert.equal(tabs.children[index].attrs["aria-pressed"], "true");
    assert.equal(
      tabs.children.filter((n) => n.attrs["aria-pressed"] === "true").length,
      1,
    );
  }
  f.api.start();
  f.root.isConnected = true;
  f.frame();
  await settle();
  f.frame();
  assert(f.path());
});
