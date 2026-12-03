import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(
  new URL("../src/resource/view/shadcn/updates.js", import.meta.url),
  "utf8",
);
const module = new Function("rpc", "L", source)(
  { declare: () => () => {} },
  { Class: { extend: (x) => x } },
);
test("update dialog keeps statuses concise and never calls unrecorded revisions current", () => {
  assert.equal(
    module.sourceState({ state: "identical" }, { modified: true }),
    "暂无版本更新",
  );
  assert.equal(module.sourceState({ state: "ahead" }), "有更新");
  assert.equal(module.sourceState({ state: "behind" }), "暂无版本更新");
  assert.equal(module.sourceState({ state: "failed" }), "检查失败");
  assert.equal(
    module.sourceState({ state: "unrecorded" }),
    "未记录源码版本，无法比较",
  );
  assert(!source.includes("版本详情"));
  assert(!source.includes("本地修改"));
});

for (const component of ["theme", "qmodem"])
  test(`${component} installer renders phases and refreshes only on close`, async () => {
    let modal,
      pending = [];
    function element(tag, attrs = {}, children) {
      const list =
        children == null ? [] : Array.isArray(children) ? children : [children];
      return {
        tag,
        attrs,
        style: {},
        children: list,
        disabled: !!attrs.disabled,
        firstChild:
          typeof list[0] === "object" ? list[0] : { textContent: list[0] },
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        remove() {
          this.removed = true;
        },
      };
    }
    const states = [
      { phase: "downloading", percent: 42 },
      { phase: "installing", percent: 65 },
      { phase: "complete", percent: 100 },
    ];
    const api = new Function(
      "rpc",
      "L",
      "E",
      "ui",
      "window",
      source.replace(
        "return L.Class.extend({",
        "return {showThemeUpdate,showQModemUpdate}; return L.Class.extend({",
      ),
    )(
      {
        declare: (spec) =>
          spec.object === "shadcn.update" &&
          spec.method === (component === "theme" ? "start" : "qmodem_start")
            ? async () => ({ started: true })
            : async () => states.shift(),
      },
      {},
      element,
      {
        showModal: (title, nodes) => {
          modal = nodes;
        },
        hideModal() {},
      },
      {
        setTimeout: (fn) => pending.push(fn),
        location: {
          reload() {
            reloaded = true;
          },
        },
      },
    );
    let reloaded = false;
    api[component === "theme" ? "showThemeUpdate" : "showQModemUpdate"]();
    const flush = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };
    await flush();
    assert.equal(modal[0].textContent, "正在下载...");
    assert.equal(modal[1].children[1].attrs["aria-valuenow"], "42");
    assert.equal(modal[1].children[0].textContent, "42%");
    assert.equal(modal[1].children[1].attrs.title, undefined);
    assert.equal(modal[1].children[1].children[0].children.length, 0);
    pending.shift()();
    await flush();
    assert.equal(modal[0].textContent, "正在安装...");
    assert.equal(modal[1].children[1].attrs["aria-valuenow"], "65");
    pending.shift()();
    await flush();
    assert.equal(modal[0].textContent, "更新完成");
    assert.equal(modal[1].removed, true);
    assert.equal(modal[2].children[0].disabled, false);
    assert.equal(reloaded, false);
    assert.equal(pending.length, 0);
    modal[2].children[0].onclick();
    assert.equal(reloaded, true);
  });

test("mirror switch defaults on, persists off, and ignores the stale result", async () => {
  const values = new Map();
  const requests = [];
  let modal;
  function element(tag, attrs = {}, children) {
    return {
      tag,
      attrs,
      isConnected: true,
      children:
        children == null ? [] : Array.isArray(children) ? children : [children],
      addEventListener(event, fn) {
        this[event] = fn;
      },
      appendChild(child) {
        this.children.push(child);
      },
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
    };
  }
  const api = new Function("rpc", "L", "E", "ui", "window", source)(
    {
      declare: (spec) => {
        if (spec.method === "check") {
          assert.deepEqual(spec.params, ["mirror"]);
          return (mode) =>
            new Promise((resolve) => requests.push({ mode, resolve }));
        }
        return async () => ({ components: [] });
      },
    },
    { Class: { extend: (x) => x } },
    element,
    {
      showModal: (_title, nodes) => {
        modal = nodes;
      },
      hideModal() {},
    },
    {
      localStorage: {
        getItem: (key) => values.get(key),
        setItem: (key, value) => values.set(key, value),
      },
    },
  );
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const button = api.render().children[0];
  button.click();
  await flush();
  const [toggle, cards] = modal;
  const state = cards.children[0].children[1].children[0];
  assert.equal(toggle.attrs.role, "switch");
  assert.equal(toggle.attrs["aria-checked"], "true");
  assert.deepEqual(
    requests.map((item) => item.mode),
    ["on"],
  );
  toggle.click();
  assert.equal(toggle.attrs["aria-checked"], "false");
  assert.equal(values.get("shadcn.update.mirror"), "off");
  assert.deepEqual(
    requests.map((item) => item.mode),
    ["on"],
  );
  const payload = (component) => ({
    components: [{ name: "qmodem", version: "3.4.1-r282" }],
    remote: { components: [{ name: "qmodem", ...component }] },
  });
  requests[0].resolve(payload({ state: "ahead", source: "mirror" }));
  await flush();
  assert.equal(state.textContent, "正在检查…");
  assert.deepEqual(
    requests.map((item) => item.mode),
    ["on", "off"],
  );
  requests[1].resolve(payload({ state: "identical", source: "github" }));
  await flush();
  assert.equal(state.textContent, "暂无版本更新");
  button.click();
  await flush();
  assert.equal(modal[0].attrs["aria-checked"], "false");
  assert.equal(requests[2].mode, "off");
  requests[2].resolve(payload({ state: "failed" }));
  await flush();
});

test("inventory and release checks are owned by the theme RPC, independently of QModem", () => {
  const declared = [];
  new Function("rpc", "L", source)(
    { declare: (spec) => (declared.push(spec), () => {}) },
    { Class: { extend: (value) => value } },
  );
  assert(!declared.some((spec) => spec.object === "qmodem.update"));
  assert(
    declared.some(
      (spec) => spec.object === "shadcn.update" && spec.method === "inventory",
    ),
  );
  assert(
    declared.some(
      (spec) => spec.object === "shadcn.update" && spec.method === "check",
    ),
  );
  assert.equal(module.sourceState({ state: "not_installed" }), "未安装");
});
