import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const source = fs.readFileSync(
  new URL("../src/resource/view/shadcn/wireless.js", import.meta.url),
  "utf8",
);
const api = new Function("rpc", "L", source)(
  { declare: () => () => {} },
  { Class: { extend: (x) => x } },
);
test("wireless card reports active AP runtime channel and security without leaking keys", () => {
  const rows = api.entries({
    radio0: {
      up: true,
      config: { htmode: "HE160", band: "5g" },
      interfaces: [
        {
          ifname: "phy0-ap0",
          config: {
            mode: "ap",
            ssid: "AP",
            key: "secret",
            encryption: "sae-mixed",
          },
          iwinfo: {
            signal: -53,
            noise: 0,
            channel: 44,
            frequency: 5220,
            encryption: { enabled: true, wpa: [2, 3] },
          },
        },
        { config: { mode: "sta", ssid: "upstream" } },
      ],
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].signal, -53);
  assert.equal(rows[0].noise, 0);
  assert.equal(rows[0].band, "5G");
  assert.equal(rows[0].security, "WPA2/WPA3");
  assert.equal(rows[0].detail, "信道 44 · Wi-Fi 6 · 160 MHz");
  assert(!JSON.stringify(rows).includes("secret"));
});
test("disabled radios and APs are omitted, open 6GHz is reported truthfully", () => {
  assert.deepEqual(
    api.entries({
      radio: { up: false, interfaces: [{ config: { mode: "ap" } }] },
    }),
    [],
  );
  const rows = api.entries({
    radio: {
      up: true,
      config: { htmode: "EHT320" },
      interfaces: [
        {
          config: { mode: "ap", ssid: "test" },
          iwinfo: { frequency: 6115, encryption: { enabled: false } },
        },
      ],
    },
  });
  assert.equal(rows[0].signal, null);
  assert.equal(rows[0].noise, null);
  assert.equal(rows[0].band, "6G");
  assert.equal(rows[0].security, "开放网络");
  assert.equal(rows[0].detail, "信道 — · Wi-Fi 7 · 320 MHz");
});

test("dashboard preserves wireless results when normalizing modem responses", () => {
  const source = fs.readFileSync(
    new URL("../src/resource/view/shadcn/cpe.js", import.meta.url),
    "utf8",
  );
  const begin =
    source.indexOf("function paint(r, id, loaded) {") +
    "function paint(r, id, loaded) {".length;
  const end = source.indexOf("      var sys = r[0]", begin);
  const normalize = new Function(
    "r",
    "id",
    "loaded",
    source.slice(begin, end) + "return wifiItems;",
  );
  const wifi = [{ ssid: "AP", clients: 1 }];
  assert.equal(
    normalize(
      [
        null,
        null,
        null,
        null,
        [null, null, null, null],
        null,
        "0",
        null,
        null,
        wifi,
      ],
      null,
      false,
    ),
    wifi,
  );
});

test("client access type uses association MACs and does not assume wired on failed Wi-Fi reads", () => {
  const items = [{ clientMacs: ["aa:bb:cc:dd:ee:ff"] }];
  assert.equal(api.connectionType("AA:BB:CC:DD:EE:FF", items), "无线");
  assert.equal(api.connectionType("11:22:33:44:55:66", items), "有线");
  assert.equal(
    api.connectionType("11:22:33:44:55:66", [{ clientMacs: null }]),
    "未知",
  );
  assert.equal(api.connectionType("11:22:33:44:55:66", null), "未知");
});
