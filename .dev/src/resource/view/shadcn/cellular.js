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
  var history = [],
    cellKey = "",
    since = 0,
    switched = 0,
    graph,
    track = "RSRP";
  var fields = ["RSRP", "RSRQ", "SINR", "温度", "电压"];
  function trends() {
    var tabs = E(
      "div",
      { style: "display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px" },
      fields.map((k) =>
        E(
          "button",
          {
            type: "button",
            class: "cbi-button" + (track === k ? " cbi-button-action" : ""),
            "aria-pressed": String(track === k),
            click: () => {
              track = k;
              render();
            },
          },
          k,
        ),
      ),
    );
    var now = Date.now() / 1000;
    var points = history
      .filter((r) => now - r.time <= 900 && Number.isFinite(r[track]))
      .map((r) => [r.time, r[track]]);
    var unit = { 温度: "℃", 电压: "mV", RSRP: "dBm" }[track] || "dB";
    var children = [E("h4", {}, "最近 15 分钟 · 本页采样"), tabs];
    if (points.length >= 2) {
      var values = points.map((p) => p[1]),
        min = Math.min(...values),
        max = Math.max(...values);
      var plot = graph(
        points,
        now,
        900,
        track,
        min - Math.max(1, (max - min) * 0.15),
        20,
      );
      plot.style.height = "110px";
      children.push(
        plot,
        E(
          "p",
          { class: "cpe-muted" },
          "最低 " +
            min +
            " · 最高 " +
            max +
            " · 最近 " +
            values.at(-1) +
            " " +
            unit,
        ),
      );
    } else
      children.push(
        E(
          "p",
          { class: "cpe-muted" },
          points.length ? "等待下一次采样…" : "暂无有效数据",
        ),
      );
    return E("section", {}, children);
  }
  function render() {
    if (!current) {
      body.replaceChildren(E("p", { class: "cpe-muted" }, "正在读取模组信息…"));
      return;
    }
    var scroll = body.scrollTop;
    var general = [],
      carriers = [],
      counts = {};
    var items = rows(current.cell);
    (current.cell?.modem_info || []).forEach((raw, i) => {
      var key = String(raw.key || "").replace(/ \(CA\)$/, "");
      if (
        ![
          "Band",
          "Physical Cell ID",
          "ARFCN",
          "EARFCN",
          "UL Bandwidth",
          "DL Bandwidth",
          "RSRP",
          "RSRQ",
          "SINR",
          "RSSI",
        ].includes(key)
      ) {
        general.push(items[i]);
        return;
      }
      var ca = / \(CA\)$/.test(raw.key);
      var start = ca ? counts[key] || 1 : 0;
      var parts = String(raw.value ?? "—").split(/\s*[/+]\s*/);
      parts.forEach((v, j) => {
        var idx = start + j;
        var group = (carriers[idx] ??= {
          items: [],
          extra: raw.extra_info || "",
        });
        group.items.push({
          label: items[i].label,
          value:
            key === "Band" && /^\d+$/.test(v)
              ? (/NR|5G/i.test(raw.extra_info)
                  ? "n"
                  : /LTE|4G/i.test(raw.extra_info)
                    ? "B"
                    : "") + v
              : parts.length === 1
                ? items[i].value
                : v,
        });
      });
      counts[key] = start + parts.length;
    });
    if (since)
      general.push({
        label: "本页连续观测",
        value: Math.floor((Date.now() - since) / 60000) + " 分钟",
      });
    if (switched)
      general.push({
        label: "上次观测到小区切换",
        value: new Date(switched).toLocaleTimeString(),
      });
    body.replaceChildren(
      section("SIM 信息", rows(current.sim)),
      section("网络信息", general),
      ...carriers
        .filter(Boolean)
        .map((g, i, groups) =>
          section(
            (i ? "辅载波 SCC" + (groups.length > 2 ? i : "") : "主载波 PCC") +
              (g.extra ? " · " + g.extra : ""),
            g.items,
          ),
        ),
      trends(),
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
    update: function (sim, cell, title, base, stamp, draw) {
      graph = draw;
      if (stamp && stamp !== history.at(-1)?.stamp) {
        var info = Object.fromEntries(
          (cell?.modem_info || []).map((x) => [x.key, x.value]),
        );
        var key = info["Cell ID"]
          ? [info.MCC, info.MNC, info.TAC, info["Cell ID"]].join(":")
          : "";
        if (!key || stamp - (history.at(-1)?.stamp || 0) > 30000) {
          since = 0;
          cellKey = "";
        }
        if (key && key !== cellKey) {
          if (cellKey) switched = stamp;
          since = stamp;
          cellKey = key;
        }
        history.push({
          stamp,
          time: stamp / 1000,
          RSRP: parseFloat(info.RSRP),
          RSRQ: parseFloat(info.RSRQ),
          SINR: parseFloat(info.SINR),
          温度: parseFloat(base?.temperature),
          电压: parseFloat(base?.voltage),
        });
        history = history.filter((r) => stamp - r.stamp <= 900000);
      }
      current = { sim: sim, cell: cell };
      name.textContent = title || "当前模组";
      if (dialog.open) render();
    },
    reset: function (title) {
      history = [];
      since = switched = 0;
      cellKey = "";
      current = null;
      name.textContent = title || "正在读取模组信息…";
      if (dialog.open) render();
    },
  };
}
return L.Class.extend({ create: create, rows: rows });
