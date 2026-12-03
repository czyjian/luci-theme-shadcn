"use strict";
"require rpc";
var radios = rpc.declare({
  object: "luci-rpc",
  method: "getWirelessDevices",
  expect: {},
});
var associations = rpc.declare({
  object: "iwinfo",
  method: "assoclist",
  params: ["device"],
  expect: {},
});
var cached = null,
  updated = 0;
function entries(data) {
  var result = [];
  Object.values(data || {}).forEach(function (radio) {
    (radio.interfaces || []).forEach(function (iface) {
      var config = iface.config || {},
        info = iface.iwinfo || {};
      if (
        config.mode !== "ap" ||
        !radio.up ||
        radio.disabled ||
        config.disabled
      )
        return;
      var mode = String((radio.config || {}).htmode || "");
      var frequency = Number(info.frequency),
        band =
          frequency >= 5925
            ? "6G"
            : frequency >= 4000
              ? "5G"
              : frequency > 0
                ? "2.4G"
                : { "2g": "2.4G", "5g": "5G", "6g": "6G" }[
                    (radio.config || {}).band
                  ] || "Wi-Fi";
      var generation = mode.startsWith("EHT")
        ? "Wi-Fi 7"
        : mode.startsWith("HE")
          ? band === "6G"
            ? "Wi-Fi 6E"
            : "Wi-Fi 6"
          : mode.startsWith("VHT")
            ? "Wi-Fi 5"
            : mode.startsWith("HT")
              ? "Wi-Fi 4"
              : "Wi-Fi";
      var width = mode.match(/(20|40|80|160|320)$/),
        encryption = info.encryption;
      var security =
        encryption && encryption.enabled === false
          ? "开放网络"
          : encryption && Array.isArray(encryption.wpa) && encryption.wpa.length
            ? encryption.wpa
                .map(function (n) {
                  return "WPA" + (n === 1 ? "" : n);
                })
                .join("/")
            : config.encryption === "none"
              ? "开放网络"
              : config.encryption === "sae-mixed"
                ? "WPA2/WPA3"
                : config.encryption === "sae"
                  ? "WPA3"
                  : config.encryption
                    ? "已加密"
                    : "—";
      result.push({
        ifname: iface.ifname,
        ssid: info.ssid || config.ssid || iface.ifname,
        band: band,
        signal:
          info.signal != null && Number.isFinite(Number(info.signal))
            ? Number(info.signal)
            : null,
        noise:
          info.noise != null && Number.isFinite(Number(info.noise))
            ? Number(info.noise)
            : null,
        security: security,
        detail: [
          info.channel ? "信道 " + info.channel : "信道 —",
          generation,
          width ? width[1] + " MHz" : null,
        ]
          .filter(Boolean)
          .join(" · "),
      });
    });
  });
  return result;
}
function load() {
  if (cached && Date.now() - updated < 10000) return cached;
  updated = Date.now();
  cached = radios()
    .then(function (data) {
      return Promise.all(
        entries(data).map(function (item) {
          return associations(item.ifname)
            .then(function (reply) {
              item.clients = Array.isArray(reply.results)
                ? reply.results.length
                : null;
              item.clientMacs = Array.isArray(reply.results)
                ? reply.results
                    .map(function (station) {
                      return String(station.mac || "").toLowerCase();
                    })
                    .filter(Boolean)
                : null;
              return item;
            })
            .catch(function () {
              item.clients = null;
              return item;
            });
        }),
      );
    })
    .catch(function (error) {
      cached = null;
      throw error;
    });
  return cached;
}
function connectionType(mac, items) {
  var normalized = String(mac || "").toLowerCase();
  if (!normalized || !Array.isArray(items)) return "未知";
  if (
    items.some(function (item) {
      return (item.clientMacs || []).includes(normalized);
    })
  )
    return "无线";
  return items.every(function (item) {
    return Array.isArray(item.clientMacs);
  })
    ? "有线"
    : "未知";
}
return L.Class.extend({
  load: load,
  entries: entries,
  connectionType: connectionType,
});
