import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
  "utf8",
);

test("NAT RPC calls bypass LuCI request batching", () => {
  const declarations = [];
  new Function("rpc", source.slice(0, source.indexOf("function modem(")))({
    declare(options) {
      declarations.push(options);
      return () => {};
    },
  });
  const nat = declarations.filter((options) => options.object === "shadcn.nat");
  assert.equal(nat.length, 2);
  nat.forEach((options) => assert.equal(options.nobatch, true));
});

test("region persists across reopening and stale detection cannot overwrite it", async () => {
  const saved = new Map();
  const storage = {
    getItem: (key) => saved.get(key),
    setItem: (key, value) => saved.set(key, value),
  };
  const pending = [];
  const section = source.slice(
    source.indexOf("    var NAT_MODE_KEY ="),
    source.indexOf("    window.setTimeout(loadNatStatus, 0);"),
  );
  function open() {
    return new Function(
      "localStorage",
      "root",
      "safe",
      "natStatus",
      "natDetect",
      section +
        ";return {toggleNatMode,runNatDetect,state:()=>natState,mode:()=>natMode};",
    )(
      storage,
      { querySelector: () => null },
      (promise) => promise,
      () => new Promise(() => {}),
      () => new Promise((resolve) => pending.push(resolve)),
    );
  }
  const panel = open();
  panel.runNatDetect();
  panel.toggleNatMode();
  assert.equal(panel.mode(), "global");
  assert.equal(open().mode(), "global");
  panel.toggleNatMode();
  panel.runNatDetect();
  pending[0]({ type: "old" });
  await Promise.resolve();
  assert.equal(panel.state().loading, true);
  assert.equal(panel.state().data, null);
  pending[1]({ type: "new" });
  await Promise.resolve();
  assert.equal(panel.state().data.type, "new");
  assert.equal(panel.state().loading, false);
  assert.equal(open().mode(), "cn");
});
