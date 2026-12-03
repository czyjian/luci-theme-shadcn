import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(
  new URL("../src/resource/view/shadcn/connections.js", import.meta.url),
  "utf8",
);
const api = new Function("rpc", "L", source)(
  { declare: () => () => {} },
  { Class: { extend: (x) => x } },
);
test("connection grouping canonicalizes IPv6, combines host addresses and identifies router exits", () => {
  const lookup = api.hostIndex(
    {
      "AA:BB": { name: "PC", ipaddrs: ["192.168.88.2"], ip6addrs: ["240e::2"] },
    },
    {
      interface: [
        {
          "ipv4-address": [{ address: "10.52.133.119" }],
          "ipv6-prefix-assignment": [
            { "local-address": { address: "240e::1" } },
          ],
        },
      ],
    },
  );
  assert.equal(lookup("10.52.133.119").name, "路由器自身");
  assert.equal(lookup("::1").key, "router");
  assert.equal(lookup("240e:0:0:0:0:0:0:1").key, "router");
  assert.equal(lookup("240e:0:0:0:0:0:0:2").key, lookup("192.168.88.2").key);
  assert.equal(lookup("192.168.88.3").name, "192.168.88.3");
});
test("connection state labels preserve real state without guessing from timeout", () => {
  assert.equal(
    api.stateLabel({ protocol: "tcp", state: "TIME_WAIT" }),
    "等待关闭",
  );
  assert.equal(
    api.stateLabel({ protocol: "tcp", state: "", timeout: 7400 }),
    "—",
  );
  assert.equal(api.stateLabel({ protocol: "tcp", offload: true }), "加速转发");
  assert.equal(api.stateLabel({ protocol: "udp", unreplied: true }), "未回复");
});

test("connection dialog serializes refreshes and drops responses after close", async () => {
  const requests = [],
    timers = new Map();
  let nextTimer = 0,
    calls = 0;
  function E(tag, attrs = {}, children) {
    const el = {
      tag,
      attrs,
      children: Array.isArray(children)
        ? children
        : children == null
          ? []
          : [children],
      value: "",
      isConnected: true,
      open: false,
      disabled: false,
      events: {},
      textContent: "",
      addEventListener(key, fn) {
        this.events[key] = fn;
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      append(node) {
        this.children.push(node);
      },
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
        this.events.close?.();
      },
    };
    return el;
  }
  const api = new Function(
    "rpc",
    "L",
    "E",
    "setTimeout",
    "clearTimeout",
    source,
  )(
    {
      declare: (spec) =>
        spec.method === "snapshot"
          ? () => {
              calls++;
              return new Promise((resolve) => requests.push(resolve));
            }
          : async () => ({}),
    },
    { Class: { extend: (x) => x } },
    E,
    (fn) => {
      timers.set(++nextTimer, fn);
      return nextTimer;
    },
    (id) => timers.delete(id),
  );
  const view = api.create(),
    flush = async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    };
  const summary = view.dialog.children[1].children[0];
  view.open();
  view.open();
  assert.equal(calls, 1);
  view.dialog.close();
  requests.shift()({ rows: [], total: 7, max: 100 });
  await flush();
  assert.equal(summary.children.length, 0);
  assert.equal(timers.size, 0);
  view.open();
  assert.equal(calls, 2);
  requests.shift()({ rows: [], total: 0, max: 100 });
  await flush();
  assert.equal(summary.children.length, 4);
  assert.equal(timers.size, 1);
  view.dialog.close();
  assert.equal(timers.size, 0);
});
