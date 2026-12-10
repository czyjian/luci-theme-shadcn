"use strict";
var labels = {
  "SIM Status": "SIM 卡状态",
  ISP: "运营商",
  "SIM Slot": "SIM 卡槽",
  "SIM Number": "SIM 卡号",
  IMEI: "IMEI",
  IMSI: "IMSI",
  ICCID: "ICCID",
  network_mode: "网络模式",
  MCC: "移动国家码（MCC）",
  MNC: "移动网络码（MNC）",
  TAC: "追踪区域码（TAC）",
  "Cell ID": "小区标识",
  "Physical Cell ID": "物理小区 ID（PCI）",
  ARFCN: "绝对射频信道号（ARFCN）",
  EARFCN: "绝对射频信道号（EARFCN）",
  Band: "频段",
  "UL Bandwidth": "上行带宽",
  "DL Bandwidth": "下行带宽",
  RSRP: "参考信号接收功率（RSRP）",
  RSRQ: "参考信号接收质量（RSRQ）",
  SINR: "信噪比（SINR）",
  RSSI: "接收信号强度（RSSI）",
  "TX Power": "发射功率",
  RSSNR: "信噪比（RSSNR）",
  RxLev: "接收电平",
};
function rows(data) {
  return ((data || {}).modem_info || []).map(function (item) {
    var key = String(item.key || ""),
      base = key.replace(/ \(CA\)$/, ""),
      label = labels[base] || item.full_name || key;
    var value =
      item.value == null || String(item.value).trim() === ""
        ? "—"
        : String(item.value).trim();
    if (key === "SIM Status")
      value =
        {
          ready: "已就绪",
          READY: "已就绪",
          SIM_READY: "已就绪",
          "SIM Ready": "已就绪",
          "not ready": "未就绪",
          "SIM PIN": "需要 PIN 码",
          "SIM PUK": "需要 PUK 码",
        }[value] || value;
    if (item.unit && value !== "—" && !value.endsWith(item.unit))
      value += " " + item.unit;
    return {
      label: label,
      extra: [/ \(CA\)$/.test(key) ? "聚合载波" : null, item.extra_info]
        .filter(Boolean)
        .join(" · "),
      value: value,
    };
  });
}
function create() {
  var current = null,
    name = E("p", { class: "cpe-muted" }, "正在读取模组信息…"),
    body = E("div", { class: "cpe-cellular-body" });
  var dialog = E(
    "dialog",
    { class: "cpe-cellular-drawer", "aria-labelledby": "cpe-cellular-title" },
    [
      E("header", {}, [
        E("div", {}, [E("h3", { id: "cpe-cellular-title" }, "蜂窝网络"), name]),
        E(
          "button",
          {
            type: "button",
            class: "cbi-button",
            "aria-label": "关闭蜂窝网络详情",
            click: function () {
              dialog.close();
            },
          },
          "关闭",
        ),
      ]),
      body,
    ],
  );
  function section(title, items) {
    return E("section", {}, [
      E("h4", {}, title),
      items.length
        ? E(
            "dl",
            {},
            items.flatMap(function (item) {
              return [
                E("dt", {}, [
                  E("span", {}, item.label),
                  item.extra
                    ? E("small", { class: "cpe-muted" }, item.extra)
                    : "",
                ]),
                E("dd", {}, item.value),
              ];
            }),
          )
        : E("p", { class: "cpe-muted" }, "暂时无法读取此项信息"),
    ]);
  }
  function render() {
    if (!current) {
      body.replaceChildren(E("p", { class: "cpe-muted" }, "正在读取模组信息…"));
      return;
    }
    var scroll = body.scrollTop;
    var groups = [];
    rows(current.cell).forEach(function (item) {
      var group = groups[groups.length - 1];
      if (!group || group.extra !== item.extra) {
        group = { extra: item.extra, items: [] };
        groups.push(group);
      }
      group.items.push({ label: item.label, value: item.value, extra: "" });
    });
    body.replaceChildren(
      section("SIM 信息", rows(current.sim)),
      ...(groups.length
        ? groups.map(function (group) {
            return section(
              "网络信息" + (group.extra ? " · " + group.extra : ""),
              group.items,
            );
          })
        : [section("网络信息", [])]),
    );
    body.scrollTop = scroll;
  }
  dialog.addEventListener("click", function (event) {
    if (event.target !== dialog) return;
    var r = dialog.getBoundingClientRect();
    if (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    )
      dialog.close();
  });
  return {
    dialog: dialog,
    open: function () {
      if (dialog.open) return;
      render();
      dialog.showModal();
    },
    update: function (sim, cell, title) {
      current = { sim: sim, cell: cell };
      name.textContent = title || "当前模组";
      if (dialog.open) render();
    },
    reset: function (title) {
      current = null;
      name.textContent = title || "正在读取模组信息…";
      if (dialog.open) render();
    },
  };
}
return L.Class.extend({ create: create, rows: rows });
