"use strict";
"require rpc";
var snapshot = rpc.declare({
  object: "shadcn.connections",
  method: "snapshot",
  expect: {},
});
var hints = rpc.declare({
  object: "luci-rpc",
  method: "getHostHints",
  expect: {},
});
var interfaces = rpc.declare({
  object: "network.interface",
  method: "dump",
  expect: {},
});
function addressKey(address) {
  var value = String(address || "")
    .toLowerCase()
    .split("%")[0];
  if (!value.includes(":")) return value;
  // Canonicalize compressed/expanded IPv6 without depending on browser URL parsing.
  var halves = value.split("::"),
    left = halves[0] ? halves[0].split(":") : [];
  var right = halves[1] ? halves[1].split(":") : [];
  if (halves.length === 2)
    left = left.concat(
      Array(Math.max(0, 8 - left.length - right.length)).fill("0"),
      right,
    );
  return left
    .map(function (part) {
      return parseInt(part, 16).toString(16);
    })
    .join(":");
}
var localDevices = rpc.declare({
  object: "luci-rpc",
  method: "getNetworkDevices",
  expect: {},
});
function hostIndex(hosts, networks, local) {
  var index = new Map(),
    own = new Set([addressKey("127.0.0.1"), addressKey("::1")]);
  (networks.interface || []).forEach(function (net) {
    ["ipv4-address", "ipv6-address"].forEach(function (key) {
      (net[key] || []).forEach(function (item) {
        own.add(addressKey(item.address));
      });
    });
    (net["ipv6-prefix-assignment"] || []).forEach(function (item) {
      if (item["local-address"])
        own.add(addressKey(item["local-address"].address));
    });
  });
  Object.values(local || {}).forEach(function (device) {
    (device.ipaddrs || [])
      .concat(device.ip6addrs || [])
      .forEach(function (item) {
        own.add(addressKey(item.address));
      });
  });
  Object.keys(hosts).forEach(function (mac) {
    var host = hosts[mac],
      entry = {
        key: mac.toLowerCase(),
        name: host.name || (host.ipaddrs || [])[0] || mac,
      };
    (host.ipaddrs || []).concat(host.ip6addrs || []).forEach(function (ip) {
      index.set(addressKey(ip), entry);
    });
  });
  return function (ip) {
    var key = addressKey(ip);
    return own.has(key)
      ? { key: "router", name: "路由器自身" }
      : index.get(key) || { key: key, name: ip };
  };
}
function size(value) {
  var n = Number(value) || 0,
    unit = 0,
    units = ["B", "KB", "MB", "GB", "TB"];
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit++;
  }
  return n.toFixed(unit ? 1 : 0) + " " + units[unit];
}
function endpoint(ip, port) {
  return (ip.includes(":") ? "[" + ip + "]" : ip) + (port ? ":" + port : "");
}
function stateLabel(row) {
  if (row.offload) return "加速转发";
  var states = {
    ESTABLISHED: "已建立",
    SYN_SENT: "等待响应",
    SYN_RECV: "正在建立",
    FIN_WAIT: "正在关闭",
    CLOSE_WAIT: "等待关闭",
    LAST_ACK: "等待确认",
    TIME_WAIT: "等待关闭",
    CLOSE: "已关闭",
  };
  return (
    states[row.state] ||
    (row.unreplied ? "未回复" : row.protocol === "udp" ? "UDP 会话" : "—")
  );
}
function create() {
  var data = { rows: [] },
    identify = hostIndex({}, {}),
    protocol = "all",
    status = "all",
    selected = "all";
  var focusedDevice = null;
  function sourceHost(ip) {
    return focusedDevice && focusedDevice.addresses.has(addressKey(ip))
      ? focusedDevice
      : identify(ip);
  }
  var paused = false,
    busy = false,
    timer = null,
    epoch = 0,
    metadataAt = 0;
  var summary = E("div", { class: "cpe-connection-summary" });
  var devices = E("div", {
    class: "cpe-connection-devices",
    "aria-label": "按来源设备筛选",
  });
  var body = E("tbody"),
    note = E(
      "span",
      { role: "status", "aria-live": "polite" },
      "正在读取连接…",
    );
  var count = E("span", { class: "cpe-muted" });
  var search = E("input", {
    type: "text",
    role: "searchbox",
    placeholder: "搜索设备、IP 或端口…",
    "aria-label": "搜索连接",
  });
  var pause = E(
    "button",
    {
      type: "button",
      class: "cbi-button",
      click: function () {
        paused = !paused;
        pause.textContent = paused ? "继续刷新" : "暂停刷新";
        pause.setAttribute("aria-pressed", String(paused));
        clearTimeout(timer);
        if (!paused) refresh();
        else note.textContent = "已暂停自动刷新";
      },
    },
    "暂停刷新",
  );
  var manual = E(
    "button",
    {
      type: "button",
      class: "cbi-button",
      click: function () {
        refresh(true);
      },
    },
    "刷新",
  );
  var close = E(
    "button",
    {
      type: "button",
      class: "cbi-button",
      "aria-label": "关闭连接详情",
      click: function () {
        dialog.close();
      },
    },
    "关闭",
  );
  var filters = [];
  function filter(options, change, label) {
    var select = E(
      "select",
      { "aria-label": label },
      options.map(function (item) {
        return E("option", { value: item[0] }, item[1]);
      }),
    );
    select.addEventListener("change", function () {
      change(select.value);
      renderRows();
    });
    filters.push(select);
    return select;
  }
  var dialog = E(
    "dialog",
    {
      class: "cpe-connections-dialog",
      "aria-labelledby": "cpe-connections-title",
    },
    [
      E("header", {}, [
        E("div", { class: "cpe-connection-heading" }, [
          E("h3", { id: "cpe-connections-title" }, "实时连接"),
          count,
        ]),
        E("div", { class: "cpe-connection-actions" }, [pause, manual, close]),
      ]),
      E("div", { class: "cpe-connection-content" }, [
        summary,
        E("p", { class: "cpe-muted" }, "来源设备"),
        devices,
        E("div", { class: "cpe-connection-filters" }, [
          filter(
            [
              ["all", "全部协议"],
              ["tcp", "TCP"],
              ["udp", "UDP"],
              ["other", "其他协议"],
            ],
            function (v) {
              protocol = v;
            },
            "协议",
          ),
          filter(
            [
              ["all", "全部状态"],
              ["established", "已建立"],
              ["closing", "等待关闭"],
              ["unreplied", "未回复"],
            ],
            function (v) {
              status = v;
            },
            "连接状态",
          ),
          search,
        ]),
        E("div", { class: "cpe-connection-table" }, [
          E("table", {}, [
            E(
              "thead",
              {},
              E(
                "tr",
                {},
                [
                  "协议",
                  "来源终端",
                  "目标地址",
                  "状态",
                  "超时",
                  "累计流量",
                ].map(function (label) {
                  return E("th", {}, label);
                }),
              ),
            ),
            body,
          ]),
        ]),
      ]),
      E("footer", {}, note),
    ],
  );
  search.addEventListener("input", renderRows);
  dialog.addEventListener("close", function () {
    epoch++;
    clearTimeout(timer);
  });
  function renderRows() {
    var query = search.value.trim().toLowerCase();
    var rows = data.rows
      .filter(function (row) {
        var host = sourceHost(row.src),
          proto = row.protocol;
        if (selected !== "all" && host.key !== selected) return false;
        if (
          protocol !== "all" &&
          (protocol === "other"
            ? proto === "tcp" || proto === "udp"
            : proto !== protocol)
        )
          return false;
        if (
          status === "established" &&
          row.state !== "ESTABLISHED" &&
          !row.offload
        )
          return false;
        if (
          status === "closing" &&
          !/^(FIN_WAIT|CLOSE_WAIT|LAST_ACK|TIME_WAIT|CLOSE)$/.test(row.state)
        )
          return false;
        if (status === "unreplied" && !row.unreplied) return false;
        return (
          !query ||
          [host.name, row.src, row.dst, row.sport, row.dport]
            .join(" ")
            .toLowerCase()
            .includes(query)
        );
      })
      .sort(function (a, b) {
        return b.bytes - a.bytes || a.src.localeCompare(b.src);
      });
    body.replaceChildren.apply(
      body,
      rows.slice(0, 200).map(function (row) {
        return E("tr", {}, [
          E(
            "td",
            {},
            E(
              "span",
              { class: "cpe-connection-protocol" },
              row.protocol.toUpperCase(),
            ),
          ),
          E("td", {}, [
            E("strong", {}, sourceHost(row.src).name),
            E("small", { class: "cpe-muted" }, endpoint(row.src, row.sport)),
          ]),
          E(
            "td",
            { class: "cpe-connection-destination" },
            endpoint(row.dst, row.dport),
          ),
          E("td", {}, stateLabel(row)),
          E("td", {}, row.timeout == null ? "—" : row.timeout + "s"),
          E("td", {}, size(row.bytes)),
        ]);
      }),
    );
    if (!rows.length)
      body.append(E("tr", {}, E("td", { colspan: 6 }, "没有匹配的连接")));
    note.textContent =
      (paused ? "已暂停 · 匹配 " : "每 3 秒刷新 · 匹配 ") +
      rows.length +
      " 条，显示前 " +
      Math.min(rows.length, 200) +
      " 条" +
      (data.truncated ? " · 仅读取前 10,000 条连接" : "");
  }
  function render() {
    var groups = new Map(),
      tcp = 0,
      udp = 0,
      established = 0,
      closing = 0;
    data.rows.forEach(function (row) {
      var host = sourceHost(row.src),
        group = groups.get(host.key) || {
          key: host.key,
          name: host.name,
          count: 0,
        };
      group.count++;
      groups.set(host.key, group);
      if (row.protocol === "tcp") tcp++;
      else if (row.protocol === "udp") udp++;
      if (
        row.protocol === "tcp" &&
        (row.state === "ESTABLISHED" || row.offload)
      )
        established++;
      if (/^(FIN_WAIT|CLOSE_WAIT|LAST_ACK|TIME_WAIT|CLOSE)$/.test(row.state))
        closing++;
    });
    if (focusedDevice && !groups.has(focusedDevice.key))
      groups.set(focusedDevice.key, Object.assign({ count: 0 }, focusedDevice));
    if (selected !== "all" && !groups.has(selected)) selected = "all";
    count.textContent =
      "共 " + data.rows.length.toLocaleString("zh-CN") + " 条";
    var ratio = data.max
      ? ((data.total / data.max) * 100).toFixed(1) + "%"
      : "—";
    summary.replaceChildren.apply(
      summary,
      [
        [
          "TCP 连接",
          tcp,
          "已建立 / 加速转发 " + established + " · 等待关闭 " + closing,
        ],
        ["UDP 连接", udp, "连接跟踪会话"],
        ["其他协议", data.rows.length - tcp - udp, "ICMP 等"],
        [
          "连接池占用",
          ratio,
          data.total.toLocaleString("zh-CN") +
            " / " +
            (data.max || "—").toLocaleString("zh-CN"),
        ],
      ].map(function (item) {
        return E("div", {}, [
          E("span", { class: "cpe-muted" }, item[0]),
          E("strong", {}, String(item[1])),
          E("small", { class: "cpe-muted" }, item[2]),
        ]);
      }),
    );
    var list = [
      { key: "all", name: "全部设备", count: data.rows.length },
    ].concat(
      Array.from(groups.values()).sort(function (a, b) {
        return b.count - a.count;
      }),
    );
    devices.replaceChildren.apply(
      devices,
      list.map(function (group) {
        return E(
          "button",
          {
            type: "button",
            class:
              "cpe-connection-device" +
              (selected === group.key ? " is-selected" : ""),
            "aria-pressed": String(selected === group.key),
            click: function () {
              selected = group.key;
              render();
            },
          },
          [E("span", {}, group.name), E("strong", {}, group.count + " 条")],
        );
      }),
    );
    renderRows();
  }
  function refresh(force) {
    clearTimeout(timer);
    if (!dialog.open || !dialog.isConnected || busy || (paused && !force))
      return;
    busy = true;
    manual.disabled = true;
    var ticket = epoch,
      needMetadata = Date.now() - metadataAt > 30000;
    Promise.all([
      snapshot(),
      needMetadata
        ? Promise.all([hints(), interfaces(), localDevices()])
        : null,
    ])
      .then(function (result) {
        if (ticket !== epoch || !dialog.open) return;
        if (result[0].error || !Array.isArray(result[0].rows))
          throw new Error(result[0].error || "连接数据不可用");
        data = result[0];
        if (result[1]) {
          identify = hostIndex(result[1][0], result[1][1], result[1][2]);
          metadataAt = Date.now();
        }
        render();
      })
      .catch(function (error) {
        if (ticket === epoch && dialog.open)
          note.textContent = "读取失败：" + error.message;
      })
      .finally(function () {
        busy = false;
        manual.disabled = false;
        if (dialog.open && !paused && dialog.isConnected)
          timer = setTimeout(refresh, 3000);
      });
  }
  return {
    dialog: dialog,
    open: function (device) {
      if (dialog.open) return;
      focusedDevice =
        device && device.macaddr
          ? {
              key: device.macaddr.toLowerCase(),
              name: device.hostname || device.ipaddr || device.macaddr,
              addresses: new Set(device.addresses.map(addressKey)),
            }
          : null;
      selected = focusedDevice ? focusedDevice.key : "all";
      search.value = "";
      protocol = status = "all";
      filters.forEach(function (node) {
        node.value = "all";
      });
      data = { rows: [] };
      summary.replaceChildren();
      devices.replaceChildren();
      body.replaceChildren();
      count.textContent = "";
      note.textContent = "正在读取连接…";
      epoch++;
      dialog.showModal();
      refresh(true);
    },
  };
}
return L.Class.extend({
  create: create,
  deviceAddresses: function (mac, known) {
    return hints().then(function (hosts) {
      var key = Object.keys(hosts || {}).find(function (key) {
        return key.toLowerCase() === mac.toLowerCase();
      });
      var host = key ? hosts[key] : {};
      var addresses = new Map();
      (host.ipaddrs || [])
        .concat(host.ip6addrs || [], known)
        .forEach(function (ip) {
          if (typeof ip === "string" && ip) addresses.set(addressKey(ip), ip);
        });
      return Array.from(addresses.values());
    });
  },
  countDevice: function (addresses) {
    var keys = new Set(addresses.map(addressKey));
    return snapshot().then(function (data) {
      if (data.error || !Array.isArray(data.rows)) return null;
      return data.rows.filter(function (row) {
        return keys.has(addressKey(row.src));
      }).length;
    });
  },
  addressKey: addressKey,
  hostIndex: hostIndex,
  stateLabel: stateLabel,
});
