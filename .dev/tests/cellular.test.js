import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(
  new URL("../src/resource/view/shadcn/cellular.js", import.meta.url),
  "utf8",
);
const api = new Function("L", source)({ Class: { extend: (x) => x } });
test("cellular drawer retains SIM zero values, units and individual carrier details", () => {
  const rows = api.rows({
    modem_info: [
      { key: "SIM Status", value: "ready" },
      { key: "SIM Slot", value: 0 },
      { key: "RSRP", value: -61, unit: "dBm", extra_info: "NR5G-SA" },
      { key: "Band (CA)", value: 78, extra_info: "CA-NR" },
    ],
  });
  assert.equal(rows[0].value, "已就绪");
  assert.equal(rows[1].value, "0");
  assert.equal(rows[2].value, "-61 dBm");
  assert.equal(rows[3].label, "频段");
  assert.equal(rows[3].extra, "聚合载波 · CA-NR");
  assert.deepEqual(api.rows(null), []);
});
test("cellular drawer updates while open and uses text nodes for modem-supplied strings", () => {
  function E(tag, attrs = {}, children) {
    return {
      tag,
      attrs,
      children: Array.isArray(children)
        ? children
        : children == null
          ? []
          : [children],
      textContent: "",
      scrollTop: 0,
      open: false,
      events: {},
      addEventListener(k, v) {
        this.events[k] = v;
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
    };
  }
  const api = new Function("L", "E", source)(
      { Class: { extend: (x) => x } },
      E,
    ),
    view = api.create();
  view.update(
    { modem_info: [{ key: "SIM Number", value: "<script>test</script>" }] },
    null,
    "T99W640",
  );
  view.open();
  const body = view.dialog.children[1];
  assert.equal(
    body.children[0].children[1].children[1].children[0],
    "<script>test</script>",
  );
  body.scrollTop = 125;
  view.update(
    null,
    { modem_info: [{ key: "network_mode", value: "NR5G-SA" }] },
    "RG520",
  );
  assert.equal(body.scrollTop, 125);
  assert.equal(
    view.dialog.children[0].children[0].children[1].textContent,
    "RG520",
  );
  view.reset("切换模组");
  assert.equal(body.children.length, 1);
});
