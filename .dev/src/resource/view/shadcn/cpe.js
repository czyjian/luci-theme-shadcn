"use strict";
"require view";
"require ui";
"require rpc";
"require uci";
"require poll";
"require network";
"require fs";
"require qmodem.sms as smsService";
"require view.shadcn.updates as updates";
"require view.shadcn.connections as connections";
"require view.shadcn.wireless as wireless";
"require view.shadcn.cellular as cellular";

var info = rpc.declare({ object: "system", method: "info" });
var board = rpc.declare({ object: "system", method: "board" });
var devices = rpc.declare({ object: "network.device", method: "status" });
var leases = rpc.declare({
  object: "luci-rpc",
  method: "getDHCPLeases",
  params: ["family"],
  expect: {},
});
var iwinfoInfo = rpc.declare({
  object: "iwinfo",
  method: "info",
  params: ["device"],
  expect: {},
});
var iwinfoAssoc = rpc.declare({
  object: "iwinfo",
  method: "assoclist",
  params: ["device"],
  expect: {},
});
var natStatus = rpc.declare({
  object: "shadcn.nat",
  method: "status",
  params: ["mode"],
  expect: {},
  nobatch: true,
});
var natDetect = rpc.declare({
  object: "shadcn.nat",
  method: "detect",
  params: ["mode"],
  expect: {},
  nobatch: true,
});
function modem(method) {
  return rpc.declare({
    object: "qmodem",
    method: method,
    params: ["config_section"],
  });
}
var base = modem("base_info"),
  cell = modem("cell_info"),
  sim = modem("sim_info");
var current = rpc.declare({
  object: "qmodem.traffic",
  method: "current",
  params: ["config_section"],
});
var trafficHistory = rpc.declare({
  object: "qmodem.traffic",
  method: "get",
  params: ["config_section"],
});
// Server samples survive page navigation and browser restarts.
function mergeHistory(previous, samples, now) {
  var points = new Map();
  previous.concat(samples || []).forEach(function (p) {
    if (
      !p ||
      !Number.isFinite(p.time) ||
      p.time > now + 5 ||
      p.time < now - 3600 ||
      !Number.isFinite(p.rx) ||
      !Number.isFinite(p.tx) ||
      p.rx < 0 ||
      p.tx < 0
    )
      return;
    points.set(p.time, { time: p.time, rx: p.rx, tx: p.tx });
  });
  return Array.from(points.values())
    .sort(function (a, b) {
      return a.time - b.time;
    })
    .slice(-60);
}
// Merge real browser and router samples; navigation must not create gaps.
function mergeRealtimeHistory(previous, samples, now, retention = 65) {
  var points = new Map();
  (previous || []).concat(samples || []).forEach(function (p) {
    if (
      !p ||
      !Number.isFinite(p.time) ||
      p.time < now - 3600 ||
      p.time > now + 5 ||
      !Number.isFinite(p.rx) ||
      !Number.isFinite(p.tx) ||
      p.rx < 0 ||
      p.tx < 0
    )
      return;
    var key = Math.floor(p.time),
      old = points.get(key);
    if (!old || p.time >= old.time)
      points.set(key, { time: p.time, rx: p.rx, tx: p.tx });
  });
  var sorted = Array.from(points.values()).sort(function (a, b) {
    return a.time - b.time;
  });
  // Retain two predecessors for the boundary segment and its curve tangent.
  while (sorted.length > 2 && sorted[2].time < now - retention) sorted.shift();
  if (!sorted.length || sorted[sorted.length - 1].time < now - retention)
    return [];
  while (
    sorted.length > 1 &&
    sorted[0].time < now - retention &&
    sorted[1].time - sorted[0].time > 30
  )
    sorted.shift();
  return sorted.slice(-(retention + 7));
}
// Clip real samples to the visible range, including exact boundary intersections.
function chartViewport(points, now, frozenRight, seconds = 59) {
  if (!points.length) return null;
  var right = Math.max(
    points[0].time,
    Math.min(
      frozenRight == null ? now - 2 : frozenRight,
      points[points.length - 1].time,
    ),
  );
  var left = Math.max(points[0].time, right - seconds),
    span = Math.max(1, right - left);
  var groups = [];
  points.forEach(function (p, i) {
    if (!i || p.time - points[i - 1].time > 30) groups.push([]);
    groups[groups.length - 1].push(p);
  });
  function interpolate(a, b, time) {
    var f = (time - a.time) / (b.time - a.time);
    return {
      time: time,
      rx: a.rx + (b.rx - a.rx) * f,
      tx: a.tx + (b.tx - a.tx) * f,
    };
  }
  var segments = [];
  groups.forEach(function (group) {
    var clipped = [];
    group.forEach(function (p, i) {
      var previous = group[i - 1];
      if (previous && previous.time < left && p.time > left)
        clipped.push(interpolate(previous, p, left));
      if (p.time >= left && p.time <= right) clipped.push(p);
      if (previous && previous.time < right && p.time > right)
        clipped.push(interpolate(previous, p, right));
    });
    if (clipped.length) segments.push(clipped);
  });
  var curveSegments = groups.filter(function (group) {
    return group[0].time <= right && group[group.length - 1].time >= left;
  });
  return {
    left: left,
    right: right,
    span: span,
    segments: segments,
    curveSegments: curveSegments,
  };
}
function curvePath(points, key) {
  if (points.length < 2) return "";
  var steps = points.slice(1).map(function (point, i) {
    return (point[key] - points[i][key]) / (point.x - points[i].x);
  });
  var slopes = points.map(function (_, i) {
    if (!i) return steps[0];
    if (i === steps.length) return steps[i - 1];
    var before = steps[i - 1],
      after = steps[i];
    return before * after > 0 ? (2 * before * after) / (before + after) : 0;
  });
  return points
    .slice(1)
    .map(function (point, i) {
      var start = points[i],
        dx = (point.x - start.x) / 3;
      return (
        "C" +
        [
          start.x + dx,
          start[key] + slopes[i] * dx,
          point.x - dx,
          point[key] - slopes[i + 1] * dx,
          point.x,
          point[key],
        ]
          .map(function (n) {
            return n.toFixed(1);
          })
          .join(" ")
      );
    })
    .join(" ");
}
function nextChartScale(current, target, elapsed) {
  var dt = Math.max(0, Math.min(100, elapsed));
  var duration = (target > current ? 200 : 1200) / 1.2;
  return current + (target - current) * (1 - Math.exp(-dt / duration));
}
// A range change has a bounded transition even when peaks differ by orders of magnitude.
function rangeChartScale(from, target, elapsed) {
  var progress = Math.max(0, Math.min(1, elapsed / 250));
  if (progress === 1) return target;
  var eased = 1 - Math.pow(1 - progress, 3);
  return Math.exp(
    Math.log(Math.max(1, from)) +
      (Math.log(Math.max(1, target)) - Math.log(Math.max(1, from))) * eased,
  );
}
// Keep the animated SVG mounted while slower dashboard cards refresh.
function replaceLiveCards(container, previous, hero, stats, speed, signals) {
  if (!previous) {
    container.append(
      hero,
      stats,
      E("div", { class: "cpe-main-grid" }, [speed, signals]),
    );
  } else {
    previous.hero.replaceWith(hero);
    previous.stats.replaceWith(stats);
    previous.signals.replaceWith(signals);
  }
  return { hero: hero, stats: stats, signals: signals };
}
function cpuDescription(text, statText) {
  var blocks = String(text || "")
      .trim()
      .split(/\n\s*\n/),
    cores = 0,
    threads = 0,
    model = "";
  blocks.forEach(function (block) {
    var fields = {};
    block.split("\n").forEach(function (line) {
      var index = line.indexOf(":");
      if (index >= 0)
        fields[line.slice(0, index).trim()] = line.slice(index + 1).trim();
    });
    if (/^\d+$/.test(fields.processor || "")) threads++;
    model =
      model || fields["model name"] || fields.Hardware || fields.Model || "";
    cores = Math.max(cores, Number(fields["cpu cores"]) || 0);
  });
  // rpcd may truncate /proc/cpuinfo; per-CPU stat rows remain compact.
  if (statText !== undefined)
    threads = (String(statText || "").match(/^cpu[0-9]+\s/gm) || []).length;
  model = model
    .replace(/\(R\)|\(TM\)/gi, "")
    .replace(/^\d+(?:st|nd|rd|th) Gen\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!model) return threads ? threads + " vCPU" : "CPU 参数未提供";
  return (
    model +
    (cores
      ? " · " + cores + "核" + (threads ? threads + "线程" : "")
      : threads
        ? " · " + threads + "线程"
        : "")
  );
}
function parseCpuStat(text) {
  var line = String(text || "")
    .split("\n")
    .find(function (line) {
      return /^cpu\s/.test(line);
    });
  if (!line) return null;
  // guest and guest_nice are already included in user and nice.
  var values = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (
    values.length < 4 ||
    values.some(function (n) {
      return !Number.isFinite(n) || n < 0;
    })
  )
    return null;
  return {
    total: values.reduce(function (sum, n) {
      return sum + n;
    }, 0),
    idle: values[3] + (values[4] || 0),
  };
}
function cpuUsage(previous, current) {
  if (
    !previous ||
    !current ||
    current.total <= previous.total ||
    current.idle < previous.idle
  )
    return null;
  var elapsed = current.total - previous.total,
    idle = current.idle - previous.idle;
  if (idle > elapsed) return null;
  return Math.max(0, Math.min(100, (100 * (elapsed - idle)) / elapsed));
}
function safe(p) {
  return p.catch(function () {
    return null;
  });
}
function bytes(n) {
  n = Number(n) || 0;
  var u = ["B", "KB", "MB", "GB", "TB"],
    i = 0;
  while (n >= 1024 && i < 4) {
    n /= 1024;
    i++;
  }
  return n.toFixed(i ? 2 : 0) + " " + u[i];
}
function fields(data) {
  var out = {};
  ((data || {}).modem_info || []).forEach(function (x) {
    if (out[x.key] == null)
      out[x.key] = String(x.value == null ? "" : x.value).trim();
  });
  return out;
}
function carrierValues(data, key, keepSlots = false) {
  var items = (data || {}).modem_info || [];
  function values(name) {
    return items
      .filter(function (item) {
        return item.key === name;
      })
      .flatMap(function (item) {
        return String(item.value == null ? "" : item.value)
          .split(/\s*[/+]\s*/)
          .map(function (value) {
            return { value: value.trim(), extra: item.extra_info || "" };
          })
          .filter(function (part) {
            return keepSlots || /\d/.test(part.value);
          });
      });
  }
  var primary = values(key);
  // Some modems already include all carriers in the base field.
  const extra = values(key + " (CA)");
  if (keepSlots && !primary.length && extra.length)
    primary.push({ value: "", extra: "" });
  return primary.length > 1 ? primary : primary.concat(extra);
}
function bandwidth(data, direction) {
  return (
    carrierValues(data, direction + " Bandwidth")
      .map(function (part) {
        return part.value;
      })
      .join("+") || "—"
  );
}
function bands(data, keepSlots = false) {
  var mode = fields(data).network_mode || "";
  return (
    carrierValues(data, "Band", keepSlots)
      .map(function (part) {
        if (!/\d/.test(part.value)) return "—";
        if (/^[nBb]\d/.test(part.value)) return part.value;
        var rat = part.extra || mode;
        return (
          (/NR|5G/i.test(rat) ? "n" : /LTE|4G/i.test(rat) ? "B" : "") +
          part.value
        );
      })
      .join(" / ") || "—"
  );
}
function carrierIds(data, key) {
  return (
    carrierValues(data, key)
      .map(function (part) {
        return part.value;
      })
      .join(" + ") || "—"
  );
}
function carrierRows(data) {
  const column = (key) =>
    carrierValues(data, key, true).map((part) =>
      /\d/.test(part.value) ? part.value : "—",
    );
  const band = bands(data, true).split(" / "),
    pci = column("Physical Cell ID"),
    nr = column("ARFCN"),
    lte = column("EARFCN"),
    dl = column("DL Bandwidth"),
    ul = column("UL Bandwidth");
  const count = Math.max(
    ...[band, pci, nr, lte, dl, ul].map((col) => col.length),
  );
  const rows = [
    [
      "载波",
      "频段",
      "PCI",
      lte.length ? (nr.length ? "频点" : "EARFCN") : "ARFCN",
      "下行 / 上行",
    ],
  ];
  for (let i = 0; i < count; i++) {
    const freq = nr[i] && nr[i] !== "—" ? nr[i] : lte[i];
    rows.push([
      i ? (count > 2 ? "辅载波 " + i : "辅载波") : "主载波",
      band[i] || "—",
      pci[i] || "—",
      freq || "—",
      (dl[i] || "—") + " / " + (ul[i] || "—"),
    ]);
  }
  return rows;
}
function carrierTable(data) {
  return carrierRows(data).map((row, index) =>
    E(
      "div",
      {
        class: "cpe-detail",
        style:
          "display:grid;grid-template-columns:1fr .8fr .75fr 1.2fr 1.8fr;gap:4px;align-items:center",
      },
      row.map((v, i) =>
        i === 4
          ? E(
              index ? "strong" : "span",
              {
                class: index ? "" : "cpe-muted",
                style:
                  "display:grid;justify-self:end;width:max-content;grid-template-columns:auto auto 4.5ch;gap:.25em;align-items:center;white-space:nowrap;font-variant-numeric:tabular-nums",
              },
              v
                .split(" / ")
                .flatMap((speed, j) => [
                  ...(j ? [E("span", {}, "/")] : []),
                  E(
                    "span",
                    { style: j ? "text-align:left" : "text-align:right" },
                    j && speed === "—" ? "\u00a0\u00a0—" : speed,
                  ),
                ]),
            )
          : E(
              index && i ? "strong" : "span",
              {
                class: index ? "" : "cpe-muted",
                style:
                  "text-align:" +
                  (i === 0 ? "left" : i === 4 ? "right" : "center") +
                  ";overflow-wrap:anywhere",
              },
              v,
            ),
      ),
    ),
  );
}
function isp(v, mcc, mnc) {
  v = String(v || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  if (/^(?:[0-9a-f]{4}){2,}$/i.test(v))
    v = v.replace(/.{4}/g, function (x) {
      return String.fromCharCode(parseInt(x, 16));
    });
  v = v.replace(/\0/g, "").trim();
  if (!v || /^[?\s-]+$/.test(v)) {
    var country = String(mcc || "").trim(),
      network = String(mnc || "").trim();
    if (/^\d{3}$/.test(country) && /^\d{1,3}$/.test(network))
      v = country + network.padStart(2, "0");
  }
  var names = [
    [
      "中国电信",
      "China Telecom",
      [
        "chinatelecom",
        "中国电信",
        "中国电信通信",
        "ctcc",
        "ct",
        "chnct",
        "chnctcc",
        "chntelecom",
        "46003",
        "46005",
        "46011",
        "46059",
      ],
    ],
    [
      "中国移动",
      "China Mobile",
      [
        "chinamobile",
        "中国移动",
        "中国移动通信",
        "cmcc",
        "chncmcc",
        "chnmobile",
        "46000",
        "46002",
        "46004",
        "46007",
        "46008",
        "46013",
      ],
    ],
    [
      "中国联通",
      "China Unicom",
      [
        "chinaunicom",
        "中国联通",
        "中国联合网络通信",
        "cucc",
        "unicom",
        "chnunicom",
        "chncucc",
        "46001",
        "46006",
        "46009",
      ],
    ],
    [
      "中国广电",
      "China Broadnet",
      [
        "chinabroadnet",
        "chinabroadcastingnetwork",
        "中国广电",
        "中国广播电视网络",
        "cbn",
        "chncbn",
        "46015",
      ],
    ],
    [
      "中国铁通",
      "China Tietong",
      ["chinatietong", "中国铁通", "tietong", "crtc", "46020"],
    ],
  ];
  var key = v
    .toLowerCase()
    .replace(/[\s_\-().（）]/g, "")
    .replace(/(?:[2345]g|lte|nr)+$/g, "");
  for (var i = 0; i < names.length; i++) {
    if (
      names[i][2].indexOf(key) !== -1 ||
      key === (names[i][0] + names[i][1]).toLowerCase().replace(/\s+/g, "")
    )
      return names[i][0] + "（" + names[i][1] + "）";
  }
  return v || "运营商未知";
}
var markSmsRead = rpc.declare({
  object: "qmodem.sms",
  method: "mark_read",
  params: ["modem_id", "id"],
  reject: true,
});

// Share canonical contacts and both message directions with the SMS page.
function previewMessages(result) {
  function time(message) {
    var raw = message.timestamp;
    if (raw == null || raw === "") return 0;
    if (Number.isFinite(Number(raw)))
      return Number(raw) > 1e12 ? Number(raw) : Number(raw) * 1000;
    return (
      Date.parse(
        String(raw).replace(" ", "T") +
          (/Z$|[+-]\d\d:\d\d$/.test(raw) ? "" : "Z"),
      ) || 0
    );
  }
  return ((result && result.conversations) || [])
    .flatMap(function (conversation) {
      return conversation.messages.map(function (message) {
        return Object.assign({}, message, {
          preview_contact: conversation.contact,
        });
      });
    })
    .sort(function (a, b) {
      return time(b) - time(a);
    });
}

var listContactNotes = rpc.declare({
  object: "shadcn.contacts",
  method: "list",
  reject: true,
});
var saveContactNote = rpc.declare({
  object: "shadcn.contacts",
  method: "set",
  params: ["contact", "note"],
  reject: true,
});

var getArchives = rpc.declare({
  object: "cpe.archive",
  method: "list",
  params: ["modem"],
});
var setArchive = rpc.declare({
  object: "cpe.archive",
  method: "set",
  params: ["modem", "contact", "marker", "previous"],
});
var getQuality = rpc.declare({
  object: "cpe.health",
  method: "sample",
  params: ["modem"],
});
var getEvents = rpc.declare({
  object: "cpe.health",
  method: "events",
  params: ["modem"],
});
function smsPreview() {
  var marking = new Set();
  var contactNotes = Object.create(null);
  var SMS_VISIBLE_KEY = "shadcn-cpe-sms-visible";
  var previewLimit = 4;
  var expanded = false;
  var actionSender = null;
  var deleting = false;
  var archived = new Map(),
    archiveVersion = 0,
    showArchived = false;
  var manage = E(
    "button",
    {
      type: "button",
      class: "topbar-icon-btn",
      title: "已归档会话",
      "aria-label": "已归档会话",
      click: function () {
        showArchived = !showArchived;
        actionSender = null;
        render();
      },
    },
    icon("archive"),
  );
  var archiveKey = "shadcn-cpe-sms-archive:";
  var modemId = null,
    activeSender = null,
    pending = false,
    sending = false,
    visible = false,
    messages = [];
  try {
    visible = localStorage.getItem(SMS_VISIBLE_KEY) === "1";
  } catch {}
  var preview = card("快捷短信", [], "cpe-sms");
  var unreadBadge = E("span", {
    class: "cpe-sms-unread",
    "aria-live": "polite",
    hidden: "",
  });
  preview.querySelector("h3").appendChild(unreadBadge);
  function toggleNoteEditor() {
    if (!activeSender) return;
    if (!noteEditor.hidden) {
      closeNoteEditor();
      return;
    }
    noteStatus.textContent = "";
    noteInput.value = contactNotes[activeSender] || "";
    noteEditor.hidden = false;
    editNote.setAttribute("aria-expanded", "true");
    noteInput.focus();
  }
  var title = E("h3", {
    id: "cpe-sms-dialog-title",
    style: "margin:0;line-height:28px",
    click: function (event) {
      if (!activeSender || !contactNotes[activeSender]) return;
      if (event.target === editNote || editNote.contains(event.target)) return;
      toggleNoteEditor();
    },
  });

  var numberLabel = E("p", { class: "cpe-muted" });
  var editNote = E(
    "button",
    {
      type: "button",
      class: "cpe-sms-note-toggle",
      title: "编辑备注",
      "aria-expanded": "false",
      click: toggleNoteEditor,
    },
    "备注",
  );
  var noteInput = E("input", {
    type: "text",
    maxlength: "80",
    placeholder: "输入备注，留空可删除",
    "aria-label": "号码备注",
    class: "cbi-input-text cpe-sms-note-input",
  });
  var noteStatus = E("span", { class: "cpe-muted", "aria-live": "polite" });
  var noteSave = E(
    "button",
    { type: "submit", class: "cbi-button cbi-button-action" },
    "保存",
  );
  var noteEditor = E(
    "form",
    {
      hidden: "",
      class: "cpe-sms-note-editor",
      keydown: function (event) {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (noteSave.disabled) return;
        closeNoteEditor();
      },
      submit: function (event) {
        event.preventDefault();
        var contact = activeSender,
          note = noteInput.value.trim();
        noteSave.disabled = true;
        saveContactNote(contact, note)
          .then(function (result) {
            if (!result || !result.success)
              throw new Error((result && result.error) || "保存失败");
            if (note) contactNotes[contact] = note;
            else delete contactNotes[contact];
            if (dialog.open && activeSender === contact) {
              noteSave.disabled = false;
              closeNoteEditor();
              updateTitle();
            }
            noteStatus.textContent = "";
            render();
          })
          .catch(function (error) {
            if (dialog.open && activeSender === contact)
              noteStatus.textContent = error.message || "保存失败";
          })
          .finally(function () {
            noteSave.disabled = false;
          });
      },
    },
    [
      noteInput,
      noteSave,
      E(
        "button",
        {
          type: "button",
          class: "cbi-button",
          click: function () {
            if (noteSave.disabled) return;
            closeNoteEditor();
          },
        },
        "取消",
      ),
      noteStatus,
    ],
  );
  function closeNoteEditor() {
    if (noteSave.disabled && !noteEditor.hidden) return;
    noteEditor.hidden = true;
    editNote.setAttribute("aria-expanded", "false");
    editNote.focus();
  }
  function updateTitle() {
    const note = contactNotes[activeSender];
    title.hidden = false;
    title.textContent = note || "";
    title.style.cursor = note ? "pointer" : "";
    title.title = note ? "编辑备注" : "";
    numberLabel.textContent = note ? "" : "短信会话";
    editNote.textContent = activeSender;
    (note ? numberLabel : title).appendChild(editNote);
  }
  var thread = E("div", { class: "cpe-sms-thread" });
  var recipientInput = E("input", {
    id: "cpe-sms-recipient",
    type: "tel",
    class: "cbi-input-text",
    autocomplete: "tel",
    placeholder: "输入收件人号码",
  });
  var recipientField = E("div", { class: "cpe-sms-recipient-field" }, [
    E("label", { for: recipientInput.id }, "收件人号码"),
    recipientInput,
  ]);
  var replyInput = E("textarea", {
    rows: "2",
    placeholder: "输入短信内容…",
    "aria-label": "快速回复内容",
  });
  var replyStatus = E("span", {
    class: "cpe-muted",
    "aria-live": "polite",
  });
  var replyButton = E(
    "button",
    {
      type: "submit",
      class: "cpe-sms-send",
      "aria-label": "发送短信",
      title: "发送短信（Ctrl+Enter）",
    },
    icon("send"),
  );
  var replyForm = E("form", { class: "cpe-sms-reply" }, [
    E("div", { class: "cpe-sms-composer" }, [
      replyInput,
      E("div", { class: "cpe-sms-reply-actions" }, [
        E("span", { class: "cpe-muted cpe-sms-shortcut" }, "Ctrl+Enter 发送"),
        replyButton,
      ]),
    ]),
    replyStatus,
  ]);
  var dialog = E(
    "dialog",
    {
      class: "cpe-sms-dialog",
      tabindex: "-1",
      "aria-labelledby": "cpe-sms-dialog-title",
    },
    [
      E("header", {}, [
        E("div", { class: "cpe-sms-dialog-heading" }, [title, numberLabel]),
        E(
          "button",
          {
            type: "button",
            class: "cpe-sms-close",
            "aria-label": "关闭会话",
            title: "关闭",
            click: function () {
              dialog.close();
            },
          },
          icon("close"),
        ),
      ]),
      noteEditor,
      thread,
      replyForm,
    ],
  );
  dialog.addEventListener("close", function () {
    if (!dialog.open) {
      activeSender = null;
      replyInput.value = "";
      replyStatus.textContent = "";
      thread.replaceChildren();
    }
  });
  var list = E("div", {
    id: "cpe-sms-conversations",
    class: "cpe-sms-list",
    style: "max-height:none",
    tabindex: "0",
    "aria-label": "短信会话列表",
  });
  function sizeConversationList() {
    var last = list.children[previewLimit - 1];
    if (
      expanded ||
      list.children.length <= previewLimit ||
      !last.offsetHeight
    ) {
      list.style.maxHeight = "none";
      return;
    }
    var padding = getComputedStyle(list);
    var height =
      last.offsetTop - list.firstElementChild.offsetTop + last.offsetHeight;
    list.style.maxHeight =
      Math.ceil(
        height +
          parseFloat(padding.paddingTop) +
          parseFloat(padding.paddingBottom),
      ) + "px";
  }
  var listResize = new ResizeObserver(sizeConversationList);
  listResize.observe(list);
  var eye = E("img", { width: 16, height: 16, alt: "" });
  var eyeMask = E("span", { class: "cpe-sms-eye", "aria-hidden": "true" });
  var toggle = E(
    "button",
    {
      type: "button",
      class: "topbar-icon-btn",
      click: function () {
        visible = !visible;
        try {
          localStorage.setItem(SMS_VISIBLE_KEY, visible ? "1" : "0");
        } catch {}
        render();
      },
    },
    [eyeMask, eye],
  );
  var compose = E(
    "button",
    {
      type: "button",
      class: "topbar-icon-btn",
      title: "发送短信",
      "aria-label": "发送短信",
      click: function () {
        if (!modemId || sending) return;
        activeSender = null;
        title.textContent = "发送短信";
        title.style.cursor = "";
        title.title = "";
        numberLabel.textContent = "";
        title.hidden = false;
        noteEditor.hidden = true;
        editNote.hidden = true;
        recipientInput.value = "";
        replyInput.value = "";
        replyStatus.textContent = "";
        dialog.classList.add("is-composing");
        thread.replaceChildren(recipientField);
        dialog.showModal();
        dialog.focus({ preventScroll: true });
      },
    },
    icon("edit"),
  );
  var listAnimation = null;
  var expandButton = E("button", {
    type: "button",
    class: "topbar-icon-btn",
    "aria-controls": list.id,
    click: function () {
      const startHeight = list.getBoundingClientRect().height;
      if (listAnimation) listAnimation.cancel();
      expanded = !expanded;
      render();
      const endHeight = list.getBoundingClientRect().height;
      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      function revealBottom() {
        const viewport = window.visualViewport;
        const viewportBottom = viewport
          ? viewport.offsetTop + viewport.height
          : document.documentElement.clientHeight;
        if (expanded && list.getBoundingClientRect().bottom > viewportBottom) {
          list.scrollIntoView({
            block: "end",
            behavior: reduceMotion ? "instant" : "smooth",
          });
        }
      }
      if (startHeight !== endHeight && !reduceMotion) {
        listAnimation = list.animate(
          [{ maxHeight: startHeight + "px" }, { maxHeight: endHeight + "px" }],
          { duration: 100, easing: expanded ? "ease-out" : "ease-in" },
        );
        listAnimation.onfinish = revealBottom;
      } else {
        revealBottom();
      }
    },
  });
  preview
    .querySelector(".cpe-card-heading")
    .append(
      E("div", { class: "flex items-center gap-1" }, [
        manage,
        compose,
        expandButton,
        toggle,
      ]),
    );
  preview.appendChild(list);

  function address(message) {
    return (
      message.preview_contact ||
      (message.type === "sent"
        ? message.conversation_contact || message.recipient
        : message.sender)
    );
  }

  function formatSmsTime(message) {
    var raw =
      message.type === "received" &&
      message.received_at != null &&
      message.received_at !== ""
        ? message.received_at
        : message.timestamp;
    if (raw == null || raw === "") return "";
    var date;
    if (typeof raw === "number") {
      date = new Date(raw > 1e12 ? raw : raw * 1000);
    } else {
      var text = String(raw).trim();
      if (/^\d+$/.test(text)) {
        var num = Number(text);
        date = new Date(num > 1e12 ? num : num * 1000);
      } else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(text)) {
        date = new Date(text.replace(" ", "T") + "Z");
      } else {
        date = new Date(text);
      }
    }
    if (!date || Number.isNaN(date.getTime())) return "";
    return (
      String(date.getMonth() + 1).padStart(2, "0") +
      "/" +
      String(date.getDate()).padStart(2, "0") +
      " " +
      String(date.getHours()).padStart(2, "0") +
      ":" +
      String(date.getMinutes()).padStart(2, "0")
    );
  }

  function renderThread(sender, scrollBottom) {
    var atBottom =
      scrollBottom ||
      thread.scrollHeight - thread.clientHeight - thread.scrollTop <= 24;
    thread.replaceChildren(
      ...messages
        .filter(function (message) {
          return address(message) === sender;
        })
        .reverse()
        .map(function (message) {
          var label = message.type === "sent" ? "已发送" : "已接收";
          var time = formatSmsTime(message);
          return E(
            "div",
            {
              class:
                "cpe-sms-bubble" + (message.type === "sent" ? " is-sent" : ""),
            },
            [
              E(
                "small",
                { class: "cpe-muted" },
                time ? label + " · " + time : label,
              ),
              E("div", {}, String(message.content || "")),
            ],
          );
        }),
    );
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }

  function submitReply() {
    if (sending) return;
    var content = replyInput.value.trim();
    var newConversation = activeSender === null;
    var targetSender = activeSender || recipientInput.value.trim();
    var targetModem = modemId;
    if (newConversation && !targetSender) {
      replyStatus.textContent = "请输入收件人号码";
      recipientInput.focus();
      return;
    }
    if (!content) {
      replyStatus.textContent = "请输入回复内容";
      replyInput.focus();
      return;
    }
    if (!targetSender || !targetModem) return;
    sending = true;
    recipientInput.disabled = true;
    replyInput.disabled = true;
    replyButton.disabled = true;
    replyButton.textContent = "…";
    replyButton.setAttribute("aria-label", "正在发送短信");
    replyStatus.textContent = "正在发送…";
    var recipient;
    Promise.all([
      smsService.getCountryCode(targetModem),
      smsService.getNumberContext(targetModem),
    ])
      .then(function ([code, country]) {
        recipient = smsService.resolveRecipient(
          targetSender,
          code,
          country,
          !code,
        );
        return smsService.sendSms(
          targetModem,
          recipient,
          content,
          undefined,
          newConversation ? undefined : targetSender,
        );
      })
      .then(function (result) {
        if (!result || result.status !== "success") {
          throw new Error(
            (result && (result.error || result.message)) || "发送失败",
          );
        }
        pending = false;
        if (modemId === targetModem) {
          if (!newConversation && recipient !== targetSender) {
            messages.forEach(function (message) {
              if (address(message) === targetSender)
                message.preview_contact = recipient;
            });
          }
          messages.unshift({
            type: "sent",
            recipient: recipient,
            preview_contact: recipient,
            content: content,
            timestamp: Math.floor(Date.now() / 1000),
          });
          render();
        }
        if (
          dialog.open &&
          modemId === targetModem &&
          newConversation &&
          activeSender === null
        ) {
          openConversation(recipient);
          replyStatus.textContent = "已发送";
        } else if (
          dialog.open &&
          modemId === targetModem &&
          activeSender === targetSender
        ) {
          activeSender = recipient;
          updateTitle();
          replyInput.value = "";
          replyStatus.textContent = "已发送";
          renderThread(recipient, true);
        }
      })
      .catch(function (err) {
        if (
          dialog.open &&
          modemId === targetModem &&
          (activeSender === targetSender ||
            (newConversation && activeSender === null))
        ) {
          replyStatus.textContent =
            "发送失败：" + ((err && err.message) || "未知错误");
        }
      })
      .finally(function () {
        sending = false;
        recipientInput.disabled = false;
        replyInput.disabled = false;
        replyButton.disabled = false;
        replyButton.replaceChildren(icon("send"));
        replyButton.setAttribute("aria-label", "发送短信");
        if (dialog.open && activeSender === recipient && !replyInput.value)
          replyInput.focus();
      });
  }

  replyForm.addEventListener("submit", function (event) {
    event.preventDefault();
    submitReply();
  });
  replyInput.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      submitReply();
    }
  });

  function markConversationRead(sender) {
    if (!sender || !modemId || document.hidden || !preview.isConnected) return;
    var activeWrites = marking;
    var id = modemId;
    messages.forEach(function (message) {
      if (
        message.type !== "received" ||
        address(message) !== sender ||
        message.is_read !== false ||
        !message.id ||
        activeWrites.has(message.id)
      )
        return;
      pending = false;
      activeWrites.add(message.id);
      safe(markSmsRead(id, message.id)).then(function (result) {
        activeWrites.delete(message.id);
        if (marking !== activeWrites || !preview.isConnected) return;
        if (result && result.status === "success") message.is_read = true;
        if (!activeWrites.size) {
          render();
        }
      });
    });
  }

  function openConversation(sender) {
    dialog.classList.remove("is-composing");
    activeSender = sender;
    updateTitle();
    noteEditor.hidden = true;
    editNote.hidden = false;
    editNote.setAttribute("aria-expanded", "false");
    noteStatus.textContent = "";
    replyInput.value = "";
    replyStatus.textContent = "";
    renderThread(sender, true);
    if (!dialog.open) dialog.showModal();
    dialog.focus({ preventScroll: true });
    thread.scrollTop = thread.scrollHeight;
    markConversationRead(sender);
  }

  var state = "正在读取短信…";
  function marker(m) {
    return JSON.stringify([m.id, m.timestamp, m.received_at, m.type]);
  }
  async function archiveConversation(sender, restore = false, previous = "") {
    var id = modemId,
      latest = messages.find((m) => address(m) === sender);
    if (!latest && !restore) return;
    archiveVersion++;
    var result = await safe(
      setArchive(id, sender, restore ? "" : marker(latest), previous),
    );
    if (id !== modemId) return;
    archiveVersion++;
    if (!result?.entries) {
      ui.addNotification(
        null,
        E("p", {}, result?.error || "归档保存失败"),
        "error",
      );
      return;
    }
    archived = new Map(Object.entries(result.entries));
    actionSender = null;
    render();
  }

  async function deleteConversation(sender) {
    if (
      deleting ||
      sending ||
      !modemId ||
      !window.confirm("删除此会话的所有短信？蜂窝短信页面也会同步删除。")
    )
      return;
    var id = modemId;
    deleting = true;
    pending = false;
    try {
      var conversation = await smsService.getConversation(id, sender);
      var ids = Array.from(
        new Set(
          conversation.messages
            .flatMap(function (message) {
              return message.part_ids && message.part_ids.length
                ? message.part_ids
                : [message.id];
            })
            .filter(function (messageId) {
              return messageId != null;
            }),
        ),
      );
      if (ids.length) {
        var result = await smsService.deleteSms(id, null, ids);
        if (!result.success)
          throw new Error("部分短信可能未删除，列表将重新同步。");
      }
    } catch (err) {
      window.alert("删除失败：" + err.message);
    } finally {
      deleting = false;
      actionSender = null;
      refresh(modemId);
    }
  }

  function swipeConversation(sender, button) {
    var start;
    var swallowClick = false;
    var actions = E("div", { class: "cpe-sms-row-actions" }, [
      E(
        "button",
        {
          type: "button",
          title: "归档",
          "aria-label": "归档会话",
          click: function () {
            archiveConversation(sender);
          },
        },
        icon("archive"),
      ),
      E(
        "button",
        {
          type: "button",
          class: "cbi-button-remove",
          title: "删除",
          "aria-label": "删除会话",
          click: function () {
            deleteConversation(sender);
          },
        },
        icon("trash"),
      ),
    ]);
    var row = E("div", { class: "cpe-sms-row" }, [actions, button]);
    function show(open) {
      var previous = list.querySelector(".cpe-sms-row.is-open");
      if (previous && previous !== row) {
        previous.classList.remove("is-open");
        previous.firstElementChild.inert = true;
        previous.lastElementChild.setAttribute("aria-expanded", "false");
      }
      actionSender = open ? sender : null;
      row.classList.toggle("is-open", open);
      actions.inert = !open;
      button.setAttribute("aria-expanded", String(open));
    }
    var open = actionSender === sender;
    row.classList.toggle("is-open", open);
    actions.inert = !open;
    button.setAttribute("aria-expanded", String(open));
    function beginSwipe(point, id, time) {
      swallowClick = false;
      start = {
        id: id,
        x: point.clientX,
        y: point.clientY,
        time: time,
        open: actionSender === sender,
        width: actions.offsetWidth,
      };
    }
    function moveSwipe(point, event, touch) {
      var dx = point.clientX - start.x;
      var dy = point.clientY - start.y;
      if (!swallowClick) {
        if (Math.abs(dy) > 6 && Math.abs(dy) >= Math.abs(dx)) {
          start = null;
          return;
        }
        if (Math.abs(dx) <= 6) return;
        swallowClick = true;
        if (!touch) button.setPointerCapture(event.pointerId);
        row.classList.add("is-dragging");
      }
      if (touch && event.cancelable) event.preventDefault();
      start.reveal = Math.max(
        0,
        Math.min(start.width, (start.open ? start.width : 0) - dx),
      );
      row.style.setProperty("--sms-swipe-reveal", start.reveal + "px");
    }
    function finishSwipe(point, time, cancelled) {
      var swipe = start;
      start = null;
      if (swipe.reveal == null) return;
      row.classList.remove("is-dragging");
      row.style.removeProperty("--sms-swipe-reveal");
      var dx = point.clientX - swipe.x;
      var flick = time - swipe.time <= 250 && Math.abs(dx) >= 18;
      var reveal = (swipe.open ? swipe.width : 0) - dx;
      show(cancelled ? swipe.open : flick ? dx < 0 : reveal >= swipe.width / 2);
    }
    button.addEventListener("pointerdown", function (event) {
      if (
        event.pointerType !== "touch" &&
        event.isPrimary &&
        event.button === 0
      )
        beginSwipe(event, event.pointerId, event.timeStamp);
    });
    button.addEventListener("pointermove", function (event) {
      if (
        event.pointerType !== "touch" &&
        start &&
        event.pointerId === start.id
      )
        moveSwipe(event, event, false);
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach(
      function (type) {
        button.addEventListener(type, function (event) {
          if (
            event.pointerType !== "touch" &&
            start &&
            event.pointerId === start.id
          )
            finishSwipe(event, event.timeStamp, type !== "pointerup");
        });
      },
    );
    button.addEventListener(
      "touchstart",
      function (event) {
        if (event.touches.length !== 1) return;
        var touch = event.changedTouches[0];
        beginSwipe(touch, touch.identifier, event.timeStamp);
      },
      { passive: true },
    );
    function changedTouch(event) {
      return (
        start &&
        Array.from(event.changedTouches).find(function (touch) {
          return touch.identifier === start.id;
        })
      );
    }
    button.addEventListener(
      "touchmove",
      function (event) {
        var touch = changedTouch(event);
        if (touch) moveSwipe(touch, event, true);
      },
      { passive: false },
    );
    ["touchend", "touchcancel"].forEach(function (type) {
      button.addEventListener(type, function (event) {
        var touch = changedTouch(event);
        if (touch) finishSwipe(touch, event.timeStamp, type === "touchcancel");
      });
    });
    button.addEventListener("keydown", function (event) {
      if (!["ArrowLeft", "ArrowRight", "Escape"].includes(event.key)) return;
      event.preventDefault();
      show(event.key === "ArrowLeft");
      if (event.key === "ArrowLeft") actions.firstElementChild.focus();
    });
    button.addEventListener("click", function (event) {
      if (swallowClick && event.detail !== 0) {
        swallowClick = false;
        return;
      }
      if (actionSender === sender) show(false);
      else {
        openConversation(sender);
      }
    });
    return row;
  }

  function render() {
    if (!archived.size) showArchived = false;
    manage.hidden = !archived.size;
    manage.style.display = archived.size ? "" : "none";
    manage.setAttribute("aria-pressed", String(showArchived));
    manage.title = showArchived ? "返回快捷短信" : "已归档会话";
    manage.setAttribute("aria-label", manage.title);
    compose.disabled = !modemId;
    var label = visible ? "隐藏短信内容" : "显示短信内容";
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.title = label;
    eye.src = L.env.media + "/icons/" + (visible ? "eye.svg" : "eye-off.svg");
    eyeMask.style.maskImage = 'url("' + eye.src + '")';
    eyeMask.style.webkitMaskImage = eyeMask.style.maskImage;
    var latestBySender = new Map();
    var unreadBySender = new Map();
    var unreadTotal = 0;
    messages.forEach(function (message) {
      var contact = address(message);
      if (archived.has(contact) !== showArchived) return;
      if (contact && !latestBySender.has(contact))
        latestBySender.set(contact, message);
      if (
        message.type === "received" &&
        message.sender &&
        message.is_read === false
      ) {
        unreadBySender.set(contact, (unreadBySender.get(contact) || 0) + 1);
        unreadTotal++;
      }
    });
    unreadBadge.hidden = !!state;
    unreadBadge.textContent = showArchived
      ? "已归档 " + latestBySender.size
      : unreadTotal
        ? "未读 " + unreadTotal
        : "全部已读";
    var incoming = Array.from(latestBySender.values());
    expandButton.disabled = incoming.length <= previewLimit;
    if (expandButton.disabled) expanded = false;
    var expandLabel = expanded ? "收起短信会话" : "展开全部短信会话";
    expandButton.title = expandLabel;
    expandButton.setAttribute("aria-label", expandLabel);
    expandButton.setAttribute("aria-expanded", String(expanded));
    expandButton.replaceChildren(icon(expanded ? "chevronUp" : "chevronDown"));
    if (!incoming.length) {
      list.replaceChildren(
        E("p", { class: "cpe-muted cpe-sms-empty" }, state || "暂无短信会话"),
      );
      sizeConversationList();
      return;
    }
    list.replaceChildren(
      ...incoming.map(function (message) {
        var sender = address(message);
        var unread = unreadBySender.get(sender) || 0;
        var heading = contactNotes[sender]
          ? [
              E("strong", {}, contactNotes[sender]),
              E("small", { class: "cpe-muted" }, sender),
            ]
          : [E("strong", {}, sender)];
        if (unread)
          heading.push(
            E("span", { class: "cpe-sms-unread" }, "未读 " + unread),
          );
        var details = [
          E(
            "div",
            {
              class: "cpe-sms-row-heading",
              style:
                "display:flex;align-items:baseline;justify-content:flex-start;gap:.25rem",
            },
            heading,
          ),
        ];
        if (visible)
          details.push(
            E("span", { class: "cpe-muted" }, String(message.content || "")),
          );
        const content = [
          E(
            "span",
            { class: "cpe-conversation-icon", "aria-hidden": "true" },
            icon(showArchived ? "archive" : "sms"),
          ),
          E("div", { class: "cpe-conversation-details" }, details),
        ];
        if (showArchived)
          return E("div", { class: "cpe-sms-row" }, [
            E(
              "button",
              {
                type: "button",
                style: "padding-right:7rem",
                click: () => {
                  openConversation(sender);
                },
              },
              content,
            ),
            E(
              "div",
              {
                style:
                  "position:absolute;right:.75rem;top:50%;transform:translateY(-50%)",
              },
              [
                E(
                  "button",
                  {
                    type: "button",
                    class: "cbi-button",
                    "aria-label": "取消归档 " + sender,
                    click: () => archiveConversation(sender, true),
                  },
                  "取消归档",
                ),
              ],
            ),
          ]);
        return swipeConversation(
          sender,
          E("button", { type: "button" }, [
            ...content,
            E(
              "span",
              { class: "cpe-conversation-chevron", "aria-hidden": "true" },
              "›",
            ),
          ]),
        );
      }),
    );
    sizeConversationList();
  }

  safe(listContactNotes()).then(function (result) {
    if (result && result.contacts) contactNotes = result.contacts;
    render();
    if (activeSender) updateTitle();
  });
  render();
  function refresh(id) {
    if (id !== modemId) {
      modemId = id;
      pending = false;
      marking = new Set();
      messages = [];
      expanded = false;
      actionSender = null;
      archived = new Map();
      showArchived = false;
      archiveVersion++;
      state = id ? "正在读取短信…" : "未检测到可用模组";
      if (dialog.open) dialog.close();
      render();
    }
    if (
      !id ||
      deleting ||
      pending ||
      marking.size ||
      document.hidden ||
      !preview.isConnected
    )
      return;
    var version = archiveVersion;
    var request = Promise.all([
      safe(smsService.listSms(id)),
      safe(getArchives(id)),
    ]);
    pending = request;
    request.then(function ([result, remote]) {
      if (pending !== request || !preview.isConnected) return;
      pending = false;
      var next = previewMessages(result);
      var changed = false;
      if (
        remote?.entries &&
        version === archiveVersion &&
        Array.isArray(result?.conversations)
      ) {
        changed =
          JSON.stringify(Object.fromEntries(archived)) !==
          JSON.stringify(remote.entries);
        archived = new Map(Object.entries(remote.entries));
        var newest = new Map();
        for (var m of next)
          if (!newest.has(address(m))) newest.set(address(m), m);
        for (var [contact, old] of archived) {
          if (newest.has(contact) && marker(newest.get(contact)) !== old) {
            archived.delete(contact);
            changed = true;
            archiveConversation(contact, true, old);
          }
        }
        try {
          var legacy = JSON.parse(localStorage.getItem(archiveKey + id));
          if (Array.isArray(legacy)) {
            localStorage.removeItem(archiveKey + id);
            for (var sender of legacy)
              if (
                !remote.entries[sender] &&
                newest.has(sender) &&
                newest.get(sender).is_read !== false
              ) {
                messages = next;
                changed = true;
                archiveConversation(sender);
              }
          }
        } catch {}
      }
      var nextState =
        result && Array.isArray(result.conversations) ? "" : "暂时无法读取短信";
      if (
        !changed &&
        nextState === state &&
        JSON.stringify(next) === JSON.stringify(messages)
      )
        return;
      messages = next;
      state = nextState;
      render();
      if (dialog.open && activeSender) {
        renderThread(activeSender);
        markConversationRead(activeSender);
      }
    });
  }
  return { card: preview, dialog: dialog, refresh: refresh };
}
function icon(name) {
  var paths = {
    swap: ["M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"],
    signal: ["M4 18v3M9 13v8M14 8v13M19 3v18"],
    antenna: [
      "M12 9v13M8 22h8M8 3a7 7 0 0 0 0 10M16 3a7 7 0 0 1 0 10M4 1a11 11 0 0 0 0 14M20 1a11 11 0 0 1 0 14",
    ],
    traffic: ["M7 3v18m-4-4 4 4 4-4M17 21V3m-4 4 4-4 4 4"],
    link: [
      "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
      "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
    ],
    cpu: [
      "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    ],
    memory: [
      "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    ],
    clock: ["M12 6v6l4 2"],
    monitor: ["M3 4h18v13H3zM8 21h8m-4-4v4"],
    phone: ["M7 2h10v20H7zM11 18h2"],
    sms: ["M21 11.5a8.5 8.5 0 0 1-8.5 8.5H3l2.5-5A8.5 8.5 0 1 1 21 11.5Z"],
    network: [
      "M12 3v18M3 12h18M5.4 6c4 3.5 9.2 3.5 13.2 0M5.4 18c4-3.5 9.2-3.5 13.2 0",
    ],
    external: [
      "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
    ],
    check: ["M5 12l4 4L19 6"],
    close: ["M7 7l10 10", "M17 7 7 17"],
    edit: ["M16 3a2.12 2.12 0 0 1 3 3L8 17l-4 1 1-4Z", "m14 5 3 3"],
    send: ["M21 3 3 9l7.6 3.4L17 7l-5.4 6.4L15 21l6-18Z"],
    chevronUp: ["m6 15 6-6 6 6"],
    chevronDown: ["m6 9 6 6 6-6"],
    archive: ["M4 8v12h16V8M3 4h18v4H3zM10 12h4"],
    trash: ["M3 6h18M8 6V3h8v3M5 6l1 14h12l1-14M10 10v6m4-6v6"],
    pause: ["M6 4h4v16H6z", "M14 4h4v16h-4z"],
    play: ["M6 4l13 8-13 8V4z"],
  };
  var ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", name === "send" ? "currentColor" : "none");
  svg.setAttribute("stroke", name === "send" ? "none" : "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (name === "clock" || name === "network") {
    var circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "9");
    svg.appendChild(circle);
  }
  (paths[name] || paths.monitor).forEach(function (d) {
    var path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  });
  return E("span", { class: "cpe-glyph" }, svg);
}
function metric(label, value, note) {
  return E("div", { class: "cpe-metric" }, [
    E("span", { class: "cpe-muted" }, label),
    E("strong", {}, value),
    E("small", { class: "cpe-muted" }, note || ""),
  ]);
}
function card(title, children, cls) {
  return E(
    "section",
    { class: "cpe-card " + (cls || "") },
    [E("div", { class: "cpe-card-heading" }, [E("h3", {}, title)])].concat(
      children,
    ),
  );
}
function link(label, path) {
  return E(
    "a",
    { class: "cpe-shortcut", href: L.url.apply(L, path.split("/")) },
    label + " ↗",
  );
}
var interfaceDump = rpc.declare({
  object: "network.interface",
  method: "dump",
  expect: { interface: [] },
});

function durationText(sec) {
  if (sec == null) return "—";
  return (
    (sec >= 86400 ? Math.floor(sec / 86400) + " 天 " : "") +
    (sec >= 3600 ? Math.floor((sec % 86400) / 3600) + " 小时 " : "") +
    (sec >= 60 ? Math.floor((sec % 3600) / 60) + " 分钟" : sec + " 秒")
  );
}
function qualityStats(points) {
  let valid = points.filter((p) => p[1] >= 0),
    jitter = [],
    sum = 0;
  points.forEach(([t, v], i) => {
    if (v < 0) return;
    sum += v;
    if (i && points[i - 1][1] >= 0 && t - points[i - 1][0] <= 8)
      jitter.push(Math.abs(v - points[i - 1][1]));
  });
  return [
    points.at(-1)?.[1] >= 0 ? points.at(-1)[1] : null,
    valid.length ? sum / valid.length : null,
    jitter.length ? jitter.reduce((a, b) => a + b, 0) / jitter.length : null,
    points.length
      ? (100 * (points.length - valid.length)) / points.length
      : null,
  ];
}
function trendGraph(
  points,
  now,
  seconds,
  label,
  min = 0,
  gap = 8,
  markTimeouts = false,
) {
  let svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 720 215");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.style.width = "100%";
  if (markTimeouts) svg.style.overflow = "hidden";
  function path(d, cls) {
    let line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("class", cls);
    line.setAttribute("d", d);
    svg.appendChild(line);
  }
  let max = Math.max(min + 1, ...points.map((p) => p[1]));
  for (let y of markTimeouts
    ? [30, 75, 120, 165, 210]
    : [10, 60, 110, 160, 210])
    path("M0 " + y + "H720", "cpe-gridline");
  let d = "";
  let last = null;
  let segment = [];
  function flushSegment() {
    if (!segment.length) return;
    const [{ x, y }] = segment;
    d +=
      "M" +
      x +
      " " +
      y +
      (segment.length === 1 ? "h0.8" : curvePath(segment, "y"));
    segment = [];
  }
  for (let [t, v] of points) {
    let x = markTimeouts
      ? 720 * (1 - (now - t) / seconds)
      : 2 + 716 * (1 - (now - t) / seconds);
    if (v < 0 && markTimeouts) {
      flushSegment();
      path("M" + x + " 190v20", "cpe-line tx");
      last = null;
      continue;
    }
    let y = 210 - ((markTimeouts ? 180 : 200) * (v - min)) / (max - min);
    if (markTimeouts) {
      if (last !== null && (t - last > gap || t <= last)) {
        const previous = segment.at(-1);
        if (previous && t - last > gap && t - last <= 120) {
          path(
            "M" + previous.x + " " + previous.y + "L" + x + " " + y,
            "cpe-line rx",
          );
          svg.lastChild.setAttribute("stroke-dasharray", "3 5");
          svg.lastChild.setAttribute("opacity", "0.4");
        }
        flushSegment();
      }
      segment.push({ x, y });
    } else {
      d += (last != null && t - last <= gap ? "L" : "M") + x + " " + y + "h0.8";
    }
    last = t;
  }
  flushSegment();
  path(d, "cpe-line rx");
  if (markTimeouts) svg.lastChild.setAttribute("stroke-linecap", "round");
  return svg;
}
function createDetailDrawer(titleId) {
  var title = E("h3", { id: titleId });
  var body = E("div", { class: "cpe-cellular-body", "aria-live": "polite" });
  var dialog = E(
    "dialog",
    {
      class: "cpe-cellular-drawer cpe-interface-drawer",
      "aria-labelledby": titleId,
    },
    [
      E("header", {}, [
        title,
        E(
          "button",
          {
            type: "button",
            class: "cbi-button",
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
  dialog.addEventListener("click", function (event) {
    if (event.target !== dialog) return;
    var bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  });
  function section(label, rows) {
    return E("section", {}, [
      E("h4", {}, label),
      E(
        "dl",
        {},
        rows.flatMap(function (row) {
          return [E("dt", {}, row[0]), E("dd", {}, row[1] || "—")];
        }),
      ),
    ]);
  }
  return { dialog, title, body, section };
}

function createInterfaceDrawer() {
  var { dialog, title, body, section } = createDetailDrawer(
    "cpe-interface-title",
  );
  var request = 0;
  function addresses(entries) {
    return (entries || [])
      .map(function (entry) {
        return entry.address + "/" + entry.mask;
      })
      .join(", ");
  }
  function gateway(routes, target) {
    var route = (routes || []).find(function (entry) {
      return entry.target === target && Number(entry.mask) === 0;
    });
    return route ? route.nexthop || "直连" : "—";
  }
  return {
    dialog: dialog,
    open: function (name, up, devices) {
      var ticket = ++request;
      title.textContent = name;
      body.replaceChildren(E("p", { class: "cpe-muted" }, "正在读取接口详情…"));
      dialog.showModal();
      safe(interfaceDump()).then(function (interfaces) {
        if (ticket !== request || !dialog.open) return;
        var status = (interfaces || []).find(function (entry) {
          return entry.interface === name;
        });
        if (!status) {
          body.replaceChildren(
            E("p", { class: "cpe-muted" }, "暂时无法读取此接口详情。"),
          );
          return;
        }
        var deviceName = status.l3_device || status.device;
        var device = devices[deviceName] || {},
          stats = device.statistics || {};
        var overview = [
          ["状态", up ? "已连接" : "未连接"],
          ["协议", status.proto],
          ["底层设备", deviceName],
          ["MTU", device.mtu == null ? null : String(device.mtu)],
        ];
        if (Array.isArray(device["bridge-members"]))
          overview.push(["桥接端口", device["bridge-members"].join(", ")]);
        body.replaceChildren(
          section("接口概况", overview),
          section("地址与路由", [
            ["IPv4 地址", addresses(status["ipv4-address"])],
            ["IPv6 地址", addresses(status["ipv6-address"])],
            ["IPv4 默认网关", gateway(status.route, "0.0.0.0")],
            ["IPv6 默认网关", gateway(status.route, "::")],
            ["IPv6 委派前缀", addresses(status["ipv6-prefix"])],
            [
              "DNS 服务器",
              status["dns-server"]?.length
                ? status["dns-server"].map(function (address) {
                    return E("div", {}, address);
                  })
                : null,
            ],
          ]),
          section("设备累计流量", [
            ["接收", stats.rx_bytes == null ? null : bytes(stats.rx_bytes)],
            ["发送", stats.tx_bytes == null ? null : bytes(stats.tx_bytes)],
          ]),
          E(
            "a",
            { class: "cbi-button", href: L.url("admin", "network", "network") },
            "管理网络接口",
          ),
        );
      });
    },
  };
}

function fmtDur(sec) {
  var s = Number(sec);
  if (!Number.isFinite(s) || s < 0) return null;
  if (s < 60) return Math.floor(s) + " 秒";
  if (s < 3600) return Math.floor(s / 60) + " 分钟";
  return (
    Math.floor(s / 3600) + " 小时 " + Math.floor((s % 3600) / 60) + " 分钟"
  );
}
function fmtRate(kbps) {
  var k = Number(kbps);
  if (!Number.isFinite(k) || k <= 0) return "—";
  return (k / 1000).toFixed(0) + " Mbps";
}

function clientNoteKey(device) {
  return "shadcn.clientNote." + device.macaddr.toLowerCase();
}

function readClientNote(device) {
  try {
    return localStorage.getItem(clientNoteKey(device)) || "";
  } catch {
    return "";
  }
}

function renderClientName(node, device, note) {
  node.textContent = note || device.hostname || "未命名设备";
  node.title = node.textContent;
  if (note && device.hostname && note !== device.hostname)
    node.append(E("small", { class: "cpe-muted" }, device.hostname));
}

function clientNoteField(device, nameNode) {
  let note = readClientNote(device);
  const field = E("div", { class: "cpe-client-note" });
  const input = E("input", {
    type: "text",
    maxlength: 48,
    autocomplete: "off",
    placeholder: "输入备注，留空清除",
    "aria-label": "设备备注",
  });
  const error = E("small", { role: "alert", class: "cpe-muted" });
  const edit = E("button", {
    type: "button",
    class: "cpe-note-edit",
    "aria-label": "编辑设备备注",
    click: function () {
      input.value = note;
      field.replaceChildren(editor);
      input.focus();
      input.select();
    },
  });
  function display() {
    error.textContent = "";
    edit.replaceChildren(
      E("span", { class: note ? "" : "cpe-muted" }, note || "添加备注"),
      icon("edit"),
    );
    field.replaceChildren(edit);
  }
  function cancel() {
    display();
    edit.focus();
  }
  const editor = E("form", { class: "cpe-note-form" }, [
    input,
    E(
      "button",
      {
        type: "submit",
        class: "topbar-icon-btn",
        title: "保存备注",
        "aria-label": "保存备注",
      },
      icon("check"),
    ),
    E(
      "button",
      {
        type: "button",
        class: "topbar-icon-btn",
        title: "取消编辑",
        "aria-label": "取消编辑",
        click: cancel,
      },
      icon("close"),
    ),
    error,
  ]);
  editor.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });
  editor.addEventListener("submit", function (event) {
    event.preventDefault();
    const value = input.value.trim();
    const key = clientNoteKey(device);
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      error.textContent = "无法在当前浏览器保存备注";
      return;
    }
    note = value;
    renderClientName(nameNode, device, note);
    display();
    edit.focus();
  });
  display();
  return field;
}

function createClientDrawer(connectionDialog) {
  var { dialog, title, body, section } = createDetailDrawer("cpe-client-title");
  var request = 0;
  return {
    dialog: dialog,
    open: function (device, accessType, wifiItems, nameNode) {
      var ticket = ++request;
      var mac = device.macaddr.toLowerCase();
      var knownAddresses = device.addresses;
      var radio = (wifiItems || []).find(function (item) {
        return (item.clientMacs || []).includes(mac);
      });
      function addresses(ipv6) {
        var values = knownAddresses.filter(function (ip) {
          return ip.includes(":") === ipv6;
        });
        return values.length
          ? values.map(function (ip) {
              return E("div", {}, ip);
            })
          : "—";
      }
      title.textContent = device.hostname || "未命名设备";
      var ipv4 = E("div", {}, addresses(false)),
        ipv6 = E("div", {}, addresses(true));
      var count = E("span", {}, "正在读取…");
      var currentConnections = section("当前连接", [["来源连接数", count]]);
      body.replaceChildren(
        section("设备信息", [
          ["设备备注", clientNoteField(device, nameNode)],
          ["IPv4 地址", ipv4],
          ["IPv6 地址", ipv6],
          ["MAC 地址", device.macaddr],
          ["接入方式", accessType],
        ]),
        currentConnections,
        E(
          "button",
          {
            type: "button",
            class: "cbi-button",
            click: function () {
              dialog.close();
              connectionDialog.open(
                Object.assign({}, device, { addresses: knownAddresses }),
              );
            },
          },
          "查看连接详情",
        ),
      );
      dialog.showModal();
      safe(connections.deviceAddresses(mac, knownAddresses))
        .then(function (resolved) {
          if (ticket !== request || !dialog.open) return null;
          if (resolved) {
            knownAddresses = resolved;
            ipv4.replaceChildren(...[].concat(addresses(false)));
            ipv6.replaceChildren(...[].concat(addresses(true)));
          }
          return safe(connections.countDevice(knownAddresses));
        })
        .then(function (value) {
          if (ticket === request && dialog.open)
            count.textContent = value == null ? "暂时无法读取" : String(value);
        });
      if (radio)
        safe(iwinfoAssoc(radio.ifname)).then(function (result) {
          if (ticket !== request || !dialog.open) return;
          var station =
            ((result && result.results) || []).find(function (entry) {
              return String(entry.mac || "").toLowerCase() === mac;
            }) || {};
          currentConnections.before(
            section("无线详情", [
              ["SSID", radio.ssid],
              ["频段", radio.band],
              [
                "信号强度",
                station.signal == null ? null : station.signal + " dBm",
              ],
              [
                "下载 / 上传协商速率",
                fmtRate(station.tx?.rate) + " / " + fmtRate(station.rx?.rate),
              ],
              [
                "连接时长",
                station.connected_time == null
                  ? null
                  : fmtDur(station.connected_time),
              ],
            ]),
          );
        });
    },
  };
}

function createWirelessDrawer() {
  var title = E("h3", { id: "cpe-wireless-title" }, "无线网络"),
    body = E("div", { class: "cpe-cellular-body", "aria-live": "polite" });
  var request = 0;
  var dialog = E(
    "dialog",
    {
      class: "cpe-cellular-drawer cpe-interface-drawer",
      "aria-labelledby": "cpe-wireless-title",
    },
    [
      E("header", {}, [
        title,
        E(
          "button",
          {
            type: "button",
            class: "cbi-button",
            "aria-label": "关闭无线详情",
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
  dialog.addEventListener("click", function (event) {
    if (event.target !== dialog) return;
    var bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  });
  function section(label, rows) {
    return E("section", {}, [
      E("h4", {}, label),
      E(
        "dl",
        {},
        rows.flatMap(function (row) {
          return [E("dt", {}, row[0]), E("dd", {}, row[1] || "—")];
        }),
      ),
    ]);
  }
  return {
    dialog: dialog,
    open: function (item, clientList) {
      var ticket = ++request;
      title.textContent = item.ssid || item.ifname || "无线网络";
      body.replaceChildren(E("p", { class: "cpe-muted" }, "正在读取无线详情…"));
      dialog.showModal();
      Promise.all([
        safe(iwinfoInfo(item.ifname)),
        safe(iwinfoAssoc(item.ifname)),
      ]).then(function (res) {
        if (ticket !== request || !dialog.open) return;
        var info = res[0] || {},
          assoc = (res[1] && res[1].results) || [];
        var byMac = {};
        (Array.isArray(clientList) ? clientList : []).forEach(function (c) {
          if (c && c.macaddr) byMac[String(c.macaddr).toLowerCase()] = c;
        });
        var freqStr =
          info.channel != null
            ? "信道 " +
              info.channel +
              (info.frequency
                ? " (" + (info.frequency / 1000).toFixed(3) + " GHz)"
                : "")
            : null;
        var sigStr =
          info.signal != null
            ? info.signal +
              " / " +
              (info.noise != null ? info.noise : "—") +
              " dBm"
            : null;
        var clientRows = assoc.length
          ? assoc.map(function (st) {
              var mac = String(st.mac || "").toUpperCase(),
                cli = byMac[String(st.mac || "").toLowerCase()],
                name = (cli && (cli.hostname || cli.ipaddr)) || mac;
              var rx = st.rx && st.rx.rate ? fmtRate(st.rx.rate) : "—",
                tx = st.tx && st.tx.rate ? fmtRate(st.tx.rate) : "—";
              var duration =
                st.connected_time != null ? fmtDur(st.connected_time) : null;
              return [
                name,
                [
                  E("div", {}, "↓" + rx + " / ↑" + tx),
                  E(
                    "div",
                    {},
                    [st.signal != null ? st.signal + " dBm" : "—", duration]
                      .filter(Boolean)
                      .join(" · "),
                  ),
                ],
              ];
            })
          : [["状态", "暂无已连接设备"]];
        body.replaceChildren(
          section("无线概况", [
            ["SSID", info.ssid || item.ssid],
            [
              "频段与规格",
              item.band + (item.detail ? " · " + item.detail : ""),
            ],
            ["加密方式", item.security],
            ["底层接口", item.ifname],
            ["BSSID", info.bssid],
          ]),
          section("射频参数", [
            ["信道与频率", freqStr],
            ["发射功率", info.txpower != null ? info.txpower + " dBm" : null],
            ["国家码", info.country],
            ["信号 / 底噪", sigStr],
            ["链路速率", info.bitrate ? fmtRate(info.bitrate) : null],
          ]),
          section("已连接无线设备 (" + assoc.length + ")", clientRows),
          E(
            "a",
            {
              class: "cbi-button",
              href: L.url("admin", "network", "wireless"),
            },
            "管理无线网络",
          ),
        );
      });
    },
  };
}

function detail(label, value) {
  return E("div", { class: "cpe-detail" }, [
    E("span", { class: "cpe-muted" }, label),
    E("strong", {}, value || "—"),
  ]);
}
var cpeCssState = null;
function ensureCpeCss() {
  if (typeof document === "undefined" || !document.head)
    return Promise.resolve();
  var href =
    L.env.media +
    "/cpe.css?v=" +
    encodeURIComponent(
      ((document.body && document.body.dataset.assetVersion) || "2026111605") +
        "-hero-layout-1-cellular-drawer-1-sms-note-layout-5-local-hover-1-traffic-ranges-2-card-headings-4-summary-5-chart-grid-1-sms-font-1-compact-row-1-connections-font-2-stat-label-1-cellular-type-1-hero-type-2-cellular-detail-size-1-interface-drawer-2-nat-quota-2-summary-compact-2-heading-1-switch-sync-2-sms-swipe-3-list-focus-2-interface-mobile-1-client-detail-1-wide-drawers-5-cellular-labels-1",
    );
  var existing = document.querySelector('link[data-cpe-css="1"]');
  if (existing && existing.sheet && existing.getAttribute("href") === href)
    return Promise.resolve();
  if (cpeCssState && cpeCssState.href === href) return cpeCssState.promise;
  var linkEl =
    existing ||
    E("link", {
      rel: "stylesheet",
      href: href,
      "data-cpe-css": "1",
    });
  var promise = new Promise(function (resolve) {
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      resolve();
    }
    linkEl.addEventListener("load", finish, { once: true });
    linkEl.addEventListener("error", finish, { once: true });
    if (!existing) document.head.appendChild(linkEl);
    if (linkEl.sheet) finish();
  });
  cpeCssState = { href: href, promise: promise };
  return promise;
}
return view.extend({
  load: function () {
    return Promise.all([
      safe(uci.load("qmodem")),
      safe(board()),
      safe(uci.load("firewall")),
      safe(ensureCpeCss()),
      safe(fs.read("/proc/stat")),
      safe(fs.read("/proc/cpuinfo")),
    ]);
  },
  render: function (data) {
    var interfaceRoles = {};
    uci.sections("firewall", "zone").forEach(function (zone) {
      var role = zone.name === "wan" ? "wan" : zone.name === "lan" ? "lan" : "";
      L.toArray(zone.network).forEach(function (name) {
        if (role) interfaceRoles[name] = role;
      });
    });
    var self = this,
      modems = uci.sections("qmodem", "modem-device").filter(function (s) {
        return s.state !== "disabled" && s.at_port;
      });
    var selected = modems[0] && modems[0][".name"],
      history = [],
      previous = null,
      generation = 0,
      modemCache = null,
      chartHover = null,
      rtHistory = [],
      displayMax = 125000,
      rtModem = null,
      rtBusy = false;
    var previousCpu = parseCpuStat(data[4]),
      cpuPercent = null;

    function createLiveSpeed() {
      var rangeKey = "shadcn.cpe.trafficRange",
        rangeLabels = { "1m": "1 分钟", "3m": "3 分钟", "15m": "15 分钟" };
      var range = "1m",
        rangeTransition = null;
      try {
        var savedRange = localStorage.getItem(rangeKey);
        if (Object.hasOwn(rangeLabels, savedRange)) range = savedRange;
      } catch (_) {}
      function liveViewport(points, now, right) {
        return chartViewport(
          points,
          now,
          right,
          range === "1m" ? 59 : range === "3m" ? 179 : 899,
        );
      }

      var rxM = metric("↓ 下载", "—", "Mbps"),
        txM = metric("↑ 上传", "—", "Mbps"),
        ifM = metric("监测接口", "—", "最近 " + rangeLabels[range]);
      var rxVal = rxM.querySelector("strong"),
        txVal = txM.querySelector("strong"),
        ifaceVal = ifM.querySelector("strong");
      var ns = "http://www.w3.org/2000/svg",
        svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 720 215");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.style.overflow = "hidden";
      svg.setAttribute("role", "img");
      svg.setAttribute("tabindex", "0");
      svg.setAttribute(
        "aria-label",
        "蜂窝接口实时速率：下载为蓝色实线，上传为橙色虚线",
      );
      [30, 75, 120, 165, 210].forEach(function (y) {
        var l = document.createElementNS(ns, "path");
        l.setAttribute("d", "M0 " + y + "H720");
        l.setAttribute("class", "cpe-gridline");
        svg.appendChild(l);
      });
      var rxArea = document.createElementNS(ns, "path");
      rxArea.setAttribute("class", "cpe-chart-area");
      var txArea = document.createElementNS(ns, "path");
      txArea.setAttribute("class", "cpe-chart-area tx");
      var rxLine = document.createElementNS(ns, "path");
      rxLine.setAttribute("stroke-linecap", "round");
      rxLine.setAttribute("stroke-linejoin", "round");
      rxLine.setAttribute("class", "cpe-line rx");
      var txLine = document.createElementNS(ns, "path");
      txLine.setAttribute("stroke-linecap", "round");
      txLine.setAttribute("stroke-linejoin", "round");
      txLine.setAttribute("class", "cpe-line tx");
      var guide = document.createElementNS(ns, "path");
      guide.setAttribute("class", "cpe-chart-guide");
      guide.style.display = "none";
      var plot = document.createElementNS(ns, "g");
      plot.append(rxArea, txArea, rxLine, txLine);
      svg.append(plot, guide);
      var markers = ["rx", "tx"].map(function (key) {
        var dot = document.createElementNS(ns, "circle");
        dot.setAttribute("class", "cpe-chart-marker " + key);
        dot.setAttribute("r", "3");
        dot.style.display = "none";
        svg.appendChild(dot);
        return dot;
      });
      var chart = E("div", { class: "cpe-chart" });
      var tooltip = E("div", {
        class: "cpe-chart-tooltip",
        hidden: true,
        role: "status",
      });
      var yMaxEl = E("span", {}, "1.0"),
        yMidEl = E("span", {}, "0.5"),
        startTimeEl = E("span", {}, "等待采样"),
        capLabelEl = E("span", {}, "刻度上限 1.0 Mbps");

      function hideTooltip() {
        chartHover = null;
        tooltip.hidden = true;
        guide.style.display = "none";
        markers.forEach(function (dot) {
          dot.style.display = "none";
        });
      }
      function showSample(fraction) {
        var samples = rtPaused && pausedHistory ? pausedHistory : rtHistory;
        var viewport = liveViewport(
          samples,
          Date.now() / 1000,
          rtPaused ? pausedRightSec : null,
        );
        if (!viewport) return;
        var leftSec = viewport.left,
          targetSec =
            leftSec + Math.max(0, Math.min(1, fraction)) * viewport.span;
        var best = null,
          bestDist = Infinity;
        for (var i = 0; i < samples.length; i++) {
          var d = Math.abs(samples[i].time - targetSec);
          if (d < bestDist) {
            bestDist = d;
            best = samples[i];
          }
        }
        if (!best || bestDist > 3) {
          hideTooltip();
          return;
        }
        var x = Math.max(
          0,
          Math.min(720, ((best.time - leftSec) / viewport.span) * 720),
        );
        chartHover = fraction;
        guide.setAttribute("d", "M" + x.toFixed(1) + " 0V215");
        guide.style.display = "";
        markers.forEach(function (dot, i) {
          dot.setAttribute("cx", x.toFixed(1));
          dot.setAttribute(
            "cy",
            String(210 - (best[i ? "tx" : "rx"] / displayMax) * 180),
          );
          dot.style.display = "";
        });
        tooltip.replaceChildren(
          E(
            "strong",
            {},
            new Date(best.time * 1000).toLocaleTimeString("zh-CN", {
              hour12: false,
            }),
          ),
          E(
            "div",
            { class: "cpe-tooltip-rx" },
            "↓ 下载 " + ((best.rx * 8) / 1e6).toFixed(2) + " Mbps",
          ),
          E(
            "div",
            { class: "cpe-tooltip-tx" },
            "↑ 上传 " + ((best.tx * 8) / 1e6).toFixed(2) + " Mbps",
          ),
        );
        tooltip.hidden = false;
        var width = chart.getBoundingClientRect().width,
          plotRect = svg.getBoundingClientRect(),
          chartRect = chart.getBoundingClientRect();
        tooltip.style.left =
          Math.max(
            0,
            Math.min(
              width - tooltip.offsetWidth,
              plotRect.left -
                chartRect.left +
                (x / 720) * plotRect.width -
                tooltip.offsetWidth / 2,
            ),
          ) + "px";
      }
      function pointAt(event) {
        var rect = svg.getBoundingClientRect();
        if (rect.width) showSample((event.clientX - rect.left) / rect.width);
      }
      svg.addEventListener("pointermove", pointAt);
      svg.addEventListener("pointerdown", pointAt);
      svg.addEventListener("mousedown", (event) => event.preventDefault());
      svg.addEventListener("pointerleave", function (event) {
        if (svg.isConnected && event.pointerType !== "touch") hideTooltip();
      });
      svg.addEventListener("blur", function () {
        if (svg.isConnected) hideTooltip();
      });

      function chartAxis(ticks, label) {
        [30, 120, 210].forEach((y, i) => {
          ticks[i].setAttribute(
            "style",
            "position:absolute;top:" +
              (y / 215) * 100 +
              "%;transform:translateY(-50%)",
          );
        });
        return E(
          "div",
          {
            class: "cpe-chart-axis",
            style: "top:0",
            "aria-label": label,
          },
          ticks,
        );
      }
      chart.append(
        chartAxis([yMaxEl, yMidEl, E("span", {}, "0")], "流量刻度（Mbps）"),
        svg,
        tooltip,
      );
      var todayValEl = E("strong", {}, "—"),
        usedValEl = E("strong", {}, "—"),
        availValEl = E("strong", {}, "—"),
        thresholdSubEl = E("small", { class: "cpe-muted" }, "蜂窝接口统计");
      var quotaEl = E("div", { class: "cpe-traffic-quota" }, [
        E("div", { class: "cpe-quota-item" }, [
          E("span", { class: "cpe-muted" }, "今日用量"),
          todayValEl,
          E("small", { class: "cpe-muted" }, "蜂窝接口统计"),
        ]),
        E("div", { class: "cpe-quota-item" }, [
          E("span", { class: "cpe-muted" }, "已用流量"),
          usedValEl,
          E("small", { class: "cpe-muted" }, "当前计费周期"),
        ]),
        E("div", { class: "cpe-quota-item" }, [
          E("span", { class: "cpe-muted" }, "可用流量"),
          availValEl,
          thresholdSubEl,
        ]),
      ]);
      function setQuota(t) {
        if (!t || !t.config || !t.config.enabled || t.stale) {
          todayValEl.textContent = "—";
          usedValEl.textContent = "—";
          availValEl.textContent = "—";
          thresholdSubEl.textContent = "未启用统计";
          return;
        }
        var todayBytes = ((t.today || {}).rx || 0) + ((t.today || {}).tx || 0);
        var usedBytes =
          t.cycle_total != null
            ? t.cycle_total
            : (t.cycle_rx || 0) + (t.cycle_tx || 0);
        var thresholdBytes = t.config.threshold_bytes || 0;
        todayValEl.textContent = bytes(todayBytes);
        usedValEl.textContent = bytes(usedBytes);
        if (thresholdBytes > 0) {
          var remain = thresholdBytes - usedBytes;
          availValEl.textContent =
            remain >= 0 ? bytes(remain) : "已超额 " + bytes(-remain);
          thresholdSubEl.textContent = "阈值 " + bytes(thresholdBytes);
        } else {
          availValEl.textContent = "不限";
          thresholdSubEl.textContent = "未设置阈值";
        }
      }
      const chartModeKey = "shadcn.cpe.chartMode";
      function setQualityMode(value) {
        qualityMode = value;
        qualityHover = null;
        window.cancelAnimationFrame(qualityFrame);
        modeTitle.textContent = qualityMode ? "网络质量" : "实时流量";
        switchMode.title = qualityMode ? "切换到实时流量" : "切换到网络质量";
        switchMode.setAttribute("aria-label", switchMode.title);
        trafficPanel.style.visibility = qualityMode ? "hidden" : "";
        trafficPanel.inert = qualityMode;
        panel.style.visibility = qualityMode ? "" : "hidden";
        panel.inert = !qualityMode;
        updatePauseButton();
        hideTooltip();
        if (qualityData) drawQuality();
      }
      var modeTitle = E("span", {}, "实时流量");
      var switchMode = E(
        "button",
        {
          type: "button",
          class: "topbar-icon-btn",
          style:
            "width:24px;height:24px;align-self:center;margin-left:6px;padding:0",
          title: "切换到网络质量",
          "aria-label": "切换到网络质量",
          click: function () {
            setQualityMode(!qualityMode);
            try {
              localStorage.setItem(
                chartModeKey,
                qualityMode ? "quality" : "traffic",
              );
            } catch (_) {}
          },
        },
        icon("swap"),
      );
      var cardEl = card(
        [modeTitle, switchMode],
        [
          E("div", { class: "cpe-speeds" }, [rxM, txM, quotaEl, ifM]),
          chart,
          E("div", { class: "cpe-time-axis" }, [
            startTimeEl,
            E("span", {}, "现在"),
          ]),
          E("div", { class: "cpe-chart-caption" }, [
            E("span", {}, [
              E("span", { class: "cpe-rx-label" }, "↓ 下载"),
              " / ",
              E("span", { class: "cpe-tx-label" }, "↑ 上传"),
            ]),
            capLabelEl,
          ]),
        ],
        "cpe-traffic",
      );

      var rangeTabs = E("div", {
        class: "cpe-range-tabs",
        role: "group",
        "aria-label": "流量时间范围",
      });
      Object.entries(rangeLabels).forEach(function (entry) {
        var button = E(
          "button",
          {
            type: "button",
            "aria-pressed": String(range === entry[0]),
            click: function () {
              if (range !== entry[0])
                rangeTransition = {
                  from: displayMax,
                  start: null,
                  reveal: true,
                };
              if (qualityMode && range !== entry[0])
                qualityTransition = { reveal: true };
              range = entry[0];
              drawQuality();
              try {
                localStorage.setItem(rangeKey, range);
              } catch (_) {}
              Array.from(rangeTabs.children).forEach(function (b) {
                b.setAttribute("aria-pressed", String(b === button));
              });
              ifM.querySelector("small").textContent =
                "最近 " + rangeLabels[range];
              hideTooltip();
            },
          },
          entry[1],
        );
        rangeTabs.append(button);
      });

      var rtPaused = false,
        pausedRightSec = null,
        pausedHistory = null;
      var switchLabel = E("span", {}, "实时");
      var pauseBtn = E(
        "button",
        {
          type: "button",
          role: "switch",
          class: "cpe-live-switch",
          "aria-checked": "true",
          title: "暂停实时流量",
          "aria-label": "实时流量刷新开关",
        },
        [
          switchLabel,
          E("span", { class: "cpe-live-switch-track", "aria-hidden": "true" }, [
            E("span", { class: "cpe-live-switch-thumb" }),
          ]),
        ],
      );
      function updatePauseButton() {
        const name = qualityMode ? "网络质量" : "实时流量";
        const paused = qualityMode ? qualityPausedAt != null : rtPaused;
        pauseBtn.setAttribute("aria-checked", String(!paused));
        pauseBtn.setAttribute("aria-label", name + "刷新开关");
        pauseBtn.title = (paused ? "继续" : "暂停") + name;
        switchLabel.textContent = paused ? "暂停" : "实时";
      }
      pauseBtn.addEventListener("click", function () {
        if (qualityMode) {
          if (qualityPausedAt == null) {
            qualityPausedAt = performance.now();
            pausedQualityData = qualityData;
          } else {
            qualityPausedAt = null;
            pausedQualityData = null;
          }
          updatePauseButton();
          drawQuality();
          return;
        }
        rtPaused = !rtPaused;
        pauseBtn.setAttribute("aria-checked", rtPaused ? "false" : "true");
        switchLabel.textContent = rtPaused ? "暂停" : "实时";
        if (rtPaused) {
          pausedHistory = rtHistory.slice();
          pausedRightSec = rtHistory.length
            ? Math.min(
                Date.now() / 1000 - 2.0,
                rtHistory[rtHistory.length - 1].time,
              )
            : null;
          pauseBtn.title = "继续实时流量";
        } else {
          pausedRightSec = null;
          pausedHistory = null;
          pauseBtn.title = "暂停实时流量";
          restoreTrafficHistory().finally(sampleTraffic);
        }
      });
      cardEl
        .querySelector(".cpe-card-heading")
        .append(
          E("div", { class: "cpe-range-controls" }, [pauseBtn, rangeTabs]),
        );

      var qualityMode = false,
        qualityData = null;
      const [cardHeading, ...trafficContent] = Array.from(cardEl.children);
      const trafficPanel = E(
        "div",
        { style: "grid-area:1/1;min-width:0" },
        trafficContent,
      );
      var panel = E("div", {
        style: "grid-area:1/1;min-width:0;visibility:hidden",
        inert: "",
      });
      cardEl.replaceChildren(
        cardHeading,
        E("div", { style: "display:grid" }, [trafficPanel, panel]),
      );
      var qualityHover = null,
        qualityClock = null;
      var qualityFrame = 0;
      var qualityPlot, qualityPlotWrap, qualityChart;
      var qualityPausedAt = null;
      var pausedQualityData = null;
      var qualityScale = null;
      var qualityScaleTime = null;
      var qualityLastTarget = null;
      var qualityTransition = null;
      function drawQuality() {
        const displayedData =
          qualityPausedAt == null ? qualityData : pausedQualityData;
        var now = displayedData?.now,
          seconds = parseInt(range) * 60;
        var samples = displayedData?.samples || [];
        var latestTime = samples.at(-1)?.[0];
        var plotSpan = seconds;
        const frameTime = qualityPausedAt ?? performance.now();
        if (Number.isFinite(now) && latestTime != null) {
          const limit = samples.at(-2)?.[0] ?? latestTime;
          const previous = qualityClock;
          const current = previous
            ? Math.min(
                previous.limit,
                previous.time + (frameTime - previous.frameTime) / 1000,
              )
            : now - 6;
          // Carry the displayed position across redraws, including when it was waiting for a sample.
          const restart = !previous || latestTime - previous.limit > 15;
          qualityClock = {
            time: Math.min(
              limit,
              restart ? Math.min(now - 6, limit - 3) : current,
            ),
            frameTime,
            limit,
          };
        }
        if (!qualityMode) return;
        const clock = qualityClock;
        const rightAt = (time) =>
          clock
            ? Math.min(
                clock.limit,
                clock.time + (time - clock.frameTime) / 1000,
              )
            : now;
        const plotEnd = rightAt(frameTime);
        var plotStart = plotEnd - plotSpan;
        var points = samples.filter((point) => point[0] >= plotStart);
        var values = qualityStats(points);
        var stale = !points.length || now - points.at(-1)[0] > 8;
        if (stale) values[0] = null;
        var labels = ["当前延迟", "平均延迟", "抖动", "丢包率"];
        const graphPoints = samples.filter(([time]) => time >= plotStart - 8);
        const targetScale = Math.max(
          1,
          ...graphPoints.map(([, latency]) => latency),
        );
        const nextPlot = trendGraph(
          graphPoints,
          plotEnd,
          plotSpan,
          "延迟走势，竖线表示探测超时",
          0,
          8,
          true,
        );
        const plot = (qualityPlot ??= nextPlot);
        if (plot !== nextPlot) plot.replaceChildren(...nextPlot.childNodes);
        const guide = document.createElementNS(ns, "path");
        guide.setAttribute("class", "cpe-chart-guide");
        const dot = document.createElementNS(ns, "circle");
        dot.setAttribute("class", "cpe-chart-marker rx");
        dot.setAttribute("r", "3");
        plot.append(guide, dot);
        const tip = E("div", {
          class: "cpe-chart-tooltip",
          hidden: true,
          role: "status",
        });
        const plotWrap = (qualityPlotWrap ??= E(
          "div",
          { style: "position:relative" },
          [plot],
        ));
        if (plotWrap.lastChild !== plot) plotWrap.lastChild.remove();
        plotWrap.appendChild(tip);
        const ticks = [E("span"), E("span"), E("span")];
        const axis = chartAxis(ticks, "延迟刻度（ms）");
        if (!qualityChart)
          qualityChart = E("div", { class: "cpe-chart" }, [axis, plotWrap]);
        else qualityChart.firstChild.replaceWith(axis);
        function updateQualityTicks(scale) {
          const labels = [scale.toFixed(1), (scale / 2).toFixed(1), "0"];
          ticks.forEach((tick, i) => {
            if (tick.textContent !== labels[i]) tick.textContent = labels[i];
          });
        }
        updateQualityTicks(targetScale);
        let displayedSample = null;
        let markerScale = 1;
        function showQualitySample() {
          const right = rightAt(qualityPausedAt ?? performance.now());
          const target = right - plotSpan * (1 - qualityHover);
          let sample = null;
          let distance = 3;
          if (qualityHover != null) {
            for (const point of points) {
              const delta = Math.abs(point[0] - target);
              if (
                point[0] <= right &&
                point[0] >= right - plotSpan &&
                delta <= distance
              ) {
                sample = point;
                distance = delta;
              }
            }
          }
          const show = qualityHover != null && points.length > 0;
          guide.style.display = show ? "" : "none";
          dot.style.display = sample && sample[1] >= 0 ? "" : "none";
          tip.hidden = !show;
          if (!show) return;
          const x = 720 * (1 - (right - (sample?.[0] ?? target)) / plotSpan);
          guide.setAttribute("d", "M" + x + " 0V215");
          dot.setAttribute("cx", x);
          dot.setAttribute(
            "cy",
            210 - ((180 * (sample?.[1] ?? 0)) / targetScale) * markerScale,
          );
          if (!sample || displayedSample !== sample) {
            displayedSample = sample;
            tip.replaceChildren(
              E(
                "strong",
                {},
                timeFormat.format((sample?.[0] ?? target) * 1000),
              ),
              E(
                "div",
                { class: "cpe-tooltip-rx" },
                !sample
                  ? "未采样"
                  : sample[1] >= 0
                    ? "延迟 " + sample[1].toFixed(1) + " ms"
                    : sample[1] === -2
                      ? "主目标超时，备用正常"
                      : "探测超时",
              ),
            );
          }
          const width = plotWrap.clientWidth;
          tip.style.left =
            Math.max(
              0,
              Math.min(
                width - tip.offsetWidth,
                (x / 720) * width - tip.offsetWidth / 2,
              ),
            ) + "px";
        }
        function pointAt(event) {
          const bounds = plot.getBoundingClientRect();
          if (!bounds.width) return;
          qualityHover = Math.max(
            0,
            Math.min(1, (event.clientX - bounds.left) / bounds.width),
          );
          showQualitySample();
        }
        function clearHover() {
          qualityHover = null;
          showQualitySample();
        }
        plot.onpointermove = pointAt;
        plot.onpointerdown = pointAt;
        plot.onmousedown = (event) => event.preventDefault();
        plot.onpointerleave = (event) => {
          if (plot.isConnected && event.pointerType !== "touch") clearHover();
        };
        plot.onblur = clearHover;
        const layout = [
          E(
            "div",
            {
              class: "cpe-speeds",
              style: "grid-template-columns:repeat(auto-fit,minmax(100px,1fr))",
            },
            labels.map((l, i) =>
              metric(
                l,
                values[i] == null
                  ? i === 0 && !stale
                    ? "超时"
                    : "—"
                  : values[i].toFixed(1),
                i === 3 ? "%" : "ms",
              ),
            ),
          ),
          qualityChart,
          E("div", { class: "cpe-time-axis" }, [
            E(
              "span",
              {},
              samples.length ? timeFormat.format(plotStart * 1000) : "等待采样",
            ),
            E(
              "span",
              {},
              samples.length && latestTime >= plotEnd
                ? timeFormat.format(plotEnd * 1000)
                : rangeLabels[range],
            ),
          ]),
          E("div", { class: "cpe-chart-caption" }, [
            E(
              "span",
              {},
              points.length
                ? "223.5.5.5 · " +
                    points.length +
                    " 次探测 · 超时 " +
                    points.filter((p) => p[1] < 0).length +
                    " 次"
                : qualityData?.samples
                  ? "等待首次探测…"
                  : "暂无探测数据",
            ),
            E(
              "span",
              {},
              "峰值 " +
                Math.max(0, ...points.map((p) => p[1])).toFixed(1) +
                " ms",
            ),
          ]),
        ];
        if (!qualityChart.parentNode) panel.replaceChildren(...layout);
        else
          layout.forEach((node, i) => {
            if (node !== qualityChart) panel.children[i].replaceWith(node);
          });
        window.cancelAnimationFrame(qualityFrame);
        const lines = plot.querySelectorAll(".cpe-line");
        function positionQuality(time) {
          const right = rightAt(time);
          const x = (720 * (plotEnd - right)) / plotSpan;
          qualityScale ??= targetScale;
          if (
            qualityLastTarget != null &&
            targetScale < qualityLastTarget &&
            !qualityTransition
          )
            qualityTransition = { from: qualityScale, start: time };
          qualityLastTarget = targetScale;
          qualityScale = nextChartScale(
            qualityScale,
            targetScale,
            time - (qualityScaleTime ?? time),
          );
          qualityScaleTime = time;
          let revealScale = 1;
          if (qualityTransition) {
            qualityTransition.start ??= time;
            const elapsed = time - qualityTransition.start;
            if (qualityTransition.reveal) {
              revealScale =
                1 - Math.pow(1 - Math.min(1, Math.max(0, elapsed / 250)), 3);
              qualityScale = targetScale;
            } else {
              qualityScale = rangeChartScale(
                qualityTransition.from,
                targetScale,
                elapsed,
              );
            }
            if (elapsed >= 250) qualityTransition = null;
          }
          markerScale = (revealScale * targetScale) / qualityScale;
          for (const line of lines) {
            const scale = line.classList.contains("rx")
              ? (revealScale * targetScale) / qualityScale
              : 1;
            line.setAttribute(
              "transform",
              "matrix(1 0 0 " + scale + " " + x + " " + 210 * (1 - scale) + ")",
            );
          }
        }
        function scrollQuality(time) {
          if (!qualityMode || !plot.isConnected) return;
          positionQuality(time);
          if (qualityHover != null) showQualitySample();
          qualityFrame = window.requestAnimationFrame(scrollQuality);
        }
        if (
          qualityPausedAt == null &&
          qualityClock &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          positionQuality(frameTime);
          qualityFrame = window.requestAnimationFrame(scrollQuality);
        }
        showQualitySample();
      }
      cardEl.querySelector(".cpe-card-heading").style.flexWrap = "wrap";
      var lastMaxTxt = "",
        lastMidTxt = "",
        lastCapTxt = "",
        lastStartTxt = "",
        lastFrameTime = null,
        lastTargetMax = null;
      var geometryHistory = null,
        geometryGroups = "",
        pathOrigin = 0,
        pathSpan = 59,
        pathMax = 125000;
      var timeFormat = new Intl.DateTimeFormat("zh-CN", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      var lastStartSecond = null;
      function tickChart() {
        if (!root.isConnected) {
          stop();
          return;
        }
        var samples = rtPaused && pausedHistory ? pausedHistory : rtHistory;
        if (
          (!rtPaused || (rangeTransition && rangeTransition.reveal)) &&
          !document.hidden &&
          samples.length
        ) {
          var viewport = liveViewport(
            samples,
            Date.now() / 1000,
            rtPaused ? pausedRightSec : null,
          );
          var leftSec = viewport.left;
          var targetMax = 125000;
          for (var i = 0; i < samples.length; i++) {
            var p = samples[i];
            if (p.time >= leftSec - 2) {
              if (p.rx > targetMax) targetMax = p.rx;
              if (p.tx > targetMax) targetMax = p.tx;
            }
          }
          var frameTime = Date.now();
          // A higher ceiling would otherwise pull the updated curve down from
          // above the plot, especially after a background history refresh.
          if (
            lastTargetMax != null &&
            targetMax > lastTargetMax &&
            (!rangeTransition || !rangeTransition.reveal)
          )
            rangeTransition = { start: frameTime, reveal: true };

          // Peaks leaving the visible window should not keep the remaining curve flattened.
          if (
            lastTargetMax != null &&
            targetMax < lastTargetMax &&
            !rangeTransition
          )
            rangeTransition = { from: displayMax, start: frameTime };
          lastTargetMax = targetMax;
          displayMax =
            lastFrameTime == null
              ? targetMax
              : nextChartScale(
                  displayMax,
                  targetMax,
                  frameTime - lastFrameTime,
                );
          var revealScale = 1;
          if (rangeTransition && rangeTransition.reveal) {
            if (rangeTransition.start == null)
              rangeTransition.start = frameTime;
            var progress = Math.min(
              1,
              Math.max(0, (frameTime - rangeTransition.start) / 250),
            );
            revealScale = 1 - Math.pow(1 - progress, 3);
            displayMax = targetMax;
            if (progress === 1) rangeTransition = null;
          } else if (rangeTransition) {
            displayMax = rangeChartScale(
              rangeTransition.from,
              targetMax,
              frameTime - rangeTransition.start,
            );
            if (frameTime - rangeTransition.start >= 250)
              rangeTransition = null;
          }
          lastFrameTime = frameTime;

          var groupKey = viewport.curveSegments
            .map(function (g) {
              return g[0].time;
            })
            .join(",");
          if (geometryHistory !== samples || geometryGroups !== groupKey) {
            geometryHistory = samples;
            geometryGroups = groupKey;
            pathOrigin = leftSec;
            pathSpan = viewport.span;
            pathMax = displayMax;
            var segments = viewport.curveSegments.map(function (group) {
              return group.map(function (p) {
                return {
                  x: ((p.time - pathOrigin) / pathSpan) * 720,
                  rx: 210 - (p.rx / pathMax) * 180,
                  tx: 210 - (p.tx / pathMax) * 180,
                };
              });
            });
            var rxLines = [],
              txLines = [],
              fills = [],
              txFills = [];
            for (var s = 0; s < segments.length; s++) {
              var pts = segments[s];
              if (!pts.length) continue;
              var f = pts[0],
                l = pts[pts.length - 1];
              var rxP = curvePath(pts, "rx"),
                txP = curvePath(pts, "tx");
              rxLines.push("M" + f.x.toFixed(1) + " " + f.rx.toFixed(1) + rxP);
              txLines.push("M" + f.x.toFixed(1) + " " + f.tx.toFixed(1) + txP);
              if (pts.length > 1) {
                fills.push(
                  "M" +
                    f.x.toFixed(1) +
                    " 210L" +
                    f.x.toFixed(1) +
                    " " +
                    f.rx.toFixed(1) +
                    rxP +
                    "L" +
                    l.x.toFixed(1) +
                    " 210Z",
                );
                txFills.push(
                  "M" +
                    f.x.toFixed(1) +
                    " 210L" +
                    f.x.toFixed(1) +
                    " " +
                    f.tx.toFixed(1) +
                    txP +
                    "L" +
                    l.x.toFixed(1) +
                    " 210Z",
                );
              }
            }
            rxArea.setAttribute("d", fills.join(" "));
            txArea.setAttribute("d", txFills.join(" "));
            rxLine.setAttribute("d", rxLines.join(" "));
            txLine.setAttribute("d", txLines.join(" "));
          }
          var scaleX = pathSpan / viewport.span,
            scaleY = (pathMax / displayMax) * revealScale;
          plot.setAttribute(
            "transform",
            "translate(" +
              (((pathOrigin - leftSec) / viewport.span) * 720).toFixed(3) +
              " " +
              (210 * (1 - scaleY)).toFixed(3) +
              ") scale(" +
              scaleX.toFixed(6) +
              " " +
              scaleY.toFixed(6) +
              ")",
          );

          var maxMbps = ((displayMax * 8) / 1e6).toFixed(1),
            midMbps = ((displayMax * 4) / 1e6).toFixed(1),
            capTxt = "刻度上限 " + maxMbps + " Mbps",
            startSecond = Math.floor(leftSec),
            startTxt =
              startSecond === lastStartSecond
                ? lastStartTxt
                : timeFormat.format(new Date(startSecond * 1000));
          lastStartSecond = startSecond;
          if (maxMbps !== lastMaxTxt) {
            yMaxEl.textContent = maxMbps;
            lastMaxTxt = maxMbps;
          }
          if (midMbps !== lastMidTxt) {
            yMidEl.textContent = midMbps;
            lastMidTxt = midMbps;
          }
          if (capTxt !== lastCapTxt) {
            capLabelEl.textContent = capTxt;
            lastCapTxt = capTxt;
          }
          if (startTxt !== lastStartTxt) {
            startTimeEl.textContent = startTxt;
            lastStartTxt = startTxt;
          }
          if (chartHover != null) showSample(chartHover);
        }
        frame = window.requestAnimationFrame(tickChart);
      }

      function sampleTraffic() {
        if (!root.isConnected) {
          stop();
          return;
        }
        if (
          rtPaused ||
          rtBusy === generation + 1 ||
          document.hidden ||
          !root.isConnected ||
          !selected
        )
          return;
        var id = selected,
          ticket = generation;
        rtBusy = ticket + 1;
        safe(current(id))
          .then(function (cur) {
            if (
              !cur ||
              ticket !== generation ||
              id !== selected ||
              !root.isConnected ||
              !cur.config ||
              !cur.config.enabled ||
              cur.stale ||
              cur.rx_rate == null
            )
              return;
            var rx = Number(cur.rx_rate) || 0,
              tx = Number(cur.tx_rate) || 0;
            var now = Date.now() / 1000;
            rtHistory = mergeRealtimeHistory(
              rtHistory,
              [{ time: now, rx: rx, tx: tx }],
              now,
              905,
            );
            try {
              sessionStorage.setItem(
                "shadcn.cpe.rt." + id,
                JSON.stringify(rtHistory),
              );
            } catch (e) {}
            rxVal.textContent = ((rx * 8) / 1e6).toFixed(2);
            txVal.textContent = ((tx * 8) / 1e6).toFixed(2);
            publishMonitor({ rxRate: rx, txRate: tx });
          })
          .finally(function () {
            if (rtBusy === ticket + 1) rtBusy = false;
          });
      }

      var started = false,
        timer = null,
        frame = null,
        restoring = null;
      function restoreTrafficHistory() {
        if (restoring) return restoring;
        if (!selected || !root.isConnected || rtPaused)
          return Promise.resolve();
        var id = selected,
          ticket = generation;
        restoring = safe(trafficHistory(id))
          .then(function (snapshot) {
            if (
              ticket !== generation ||
              id !== selected ||
              !root.isConnected ||
              !snapshot ||
              snapshot.stale ||
              rtPaused
            )
              return;
            rtHistory = mergeRealtimeHistory(
              rtHistory,
              snapshot.live,
              Date.now() / 1000,
              905,
            );
          })
          .finally(function () {
            restoring = null;
          });
        return restoring;
      }
      function onVisibilityChange() {
        if (!root.isConnected) {
          stop();
          return;
        }
        if (!document.hidden && !rtPaused)
          restoreTrafficHistory().finally(sampleTraffic);
      }
      function stop() {
        started = false;
        window.clearInterval(timer);
        window.cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      try {
        if (localStorage.getItem(chartModeKey) === "quality")
          setQualityMode(true);
      } catch (_) {}
      return {
        card: cardEl,
        rxVal: rxVal,
        txVal: txVal,
        ifaceVal: ifaceVal,
        paused: function () {
          return rtPaused;
        },
        reset: function () {
          qualityHover = null;
          qualityData =
            pausedQualityData =
            qualityPausedAt =
            qualityClock =
              null;
          drawQuality();
          rangeTransition = null;
          rtPaused = false;
          pausedHistory = null;
          pausedRightSec = null;
          pauseBtn.setAttribute("aria-checked", "true");
          pauseBtn.title = "暂停实时流量";
          updatePauseButton();
          hideTooltip();
          [rxArea, txArea, rxLine, txLine].forEach(function (path) {
            path.setAttribute("d", "");
          });
          startTimeEl.textContent = "等待采样";
          lastStartTxt = "";
          lastFrameTime = null;
          lastTargetMax = null;
          lastStartSecond = null;
          geometryHistory = null;
        },
        setQuality(data) {
          qualityData = data;
          if (qualityPausedAt == null) drawQuality();
        },
        setQuota: setQuota,
        start: function () {
          if (started) return;
          started = true;
          // render() returns a detached root; do not sample or stop before mount.
          frame = window.requestAnimationFrame(function () {
            if (!root.isConnected) {
              started = false;
              return;
            }
            restoreTrafficHistory().finally(sampleTraffic);
            tickChart();
            timer = window.setInterval(sampleTraffic, 1000);
            document.addEventListener("visibilitychange", onVisibilityChange);
          });
        },
      };
    }
    var liveSpeed = createLiveSpeed();
    function readModem(id) {
      if (!id) return Promise.resolve([null, null, null]);
      if (
        !modemCache ||
        modemCache.id !== id ||
        Date.now() - modemCache.time > 10000
      )
        modemCache = {
          id: id,
          time: Date.now(),
          promise: Promise.all([
            safe(base(id)),
            safe(cell(id)),
            safe(sim(id)),
            safe(trafficHistory(id)),
          ]),
        };
      return modemCache.promise;
    }
    ensureCpeCss();
    var root = E("div", { class: "cpe-dashboard" }),
      live = E("div"),
      stamp = E("span", { class: "cpe-muted" }, "正在读取设备…");
    // Clear pointer-acquired button focus before any click handler opens a dialog.
    root.addEventListener(
      "click",
      function (event) {
        if (event.detail <= 0) return;
        const button = event.target.closest("button");
        if (button && document.activeElement === button) button.blur();
      },
      true,
    );
    var liveNodes = null;
    var select = E(
      "select",
      { "aria-label": "选择蜂窝模组" },
      modems.map(function (s) {
        return E(
          "option",
          { value: s[".name"] },
          s.alias && s.alias !== "-"
            ? s.alias
            : String(s.name || s[".name"]).toUpperCase(),
        );
      }),
    );
    var monitor = {};
    function publishMonitor(values) {
      Object.assign(monitor, values);
      if (root.isConnected)
        document.dispatchEvent(
          new CustomEvent("shadcn-dashboard-monitor", { detail: monitor }),
        );
    }

    select.addEventListener("change", function () {
      selected = select.value;
      cellularDrawer.reset(select.options[select.selectedIndex].textContent);
      liveSpeed.reset();
      history = [];
      chartHover = null;
      previous = null;
      generation++;
      publishMonitor({ rxRate: null, txRate: null, today: null });
      refresh();
    });
    var sms = smsPreview();
    var NAT_MODE_KEY = "shadcn-cpe-nat-mode";
    var natMode = "cn";
    try {
      if (localStorage.getItem(NAT_MODE_KEY) === "global") natMode = "global";
    } catch {}
    var natState = { loading: false, data: null };
    var natGeneration = 0;
    function formatNatTime(ts) {
      if (!ts) return "尚未检测";
      var diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
      if (diff < 60) return "刚刚";
      if (diff < 3600) return Math.floor(diff / 60) + " 分钟前";
      return Math.floor(diff / 3600) + " 小时前";
    }
    function buildNatCard() {
      var d = natState.data || {};
      var tone = natState.loading ? "muted" : d.tone || "muted";
      var label = natState.loading ? "检测中…" : d.label || "未检测";
      var tip = d.external_ip
        ? "公网映射: " +
          d.external_ip +
          ":" +
          (d.external_port || "") +
          (d.server ? " (" + d.server + ")" : "")
        : "";
      return E("div", { class: "cpe-metric cpe-nat-card" }, [
        E("div", { class: "cpe-nat-head" }, [
          E("span", { class: "cpe-muted cpe-stat-label" }, [
            E("span", { class: "cpe-stat-icon" }, icon("network")),
            "NAT 类型",
          ]),
        ]),
        E(
          "button",
          {
            type: "button",
            class: "cpe-nat-badge is-" + tone,
            disabled: natState.loading ? "" : null,
            title: (tip ? tip + " · " : "") + "点击重新检测",
            click: runNatDetect,
          },
          label,
        ),
        E("div", { class: "cpe-nat-foot" }, [
          E(
            "small",
            { class: "cpe-muted" },
            (d.external_ip || d.iface || "出口未知") +
              " · " +
              formatNatTime(d.checked_at),
          ),
          E(
            "button",
            {
              type: "button",
              class: "cpe-nat-mode-btn",
              title:
                natMode === "cn"
                  ? "当前：国内 STUN（点击切换国际）"
                  : "当前：国际 STUN（点击切换国内）",
              click: toggleNatMode,
            },
            natMode === "cn" ? "国内" : "国际",
          ),
        ]),
      ]);
    }
    function syncNatCard() {
      var old = root.querySelector(".cpe-nat-card");
      if (old) old.replaceWith(buildNatCard());
    }
    function loadNatStatus() {
      var targetMode = natMode;
      var ticket = natGeneration;
      safe(natStatus(targetMode)).then(function (res) {
        if (natMode !== targetMode || ticket !== natGeneration) return;
        if (res && res.type) natState.data = res;
        syncNatCard();
        if (
          !res ||
          !res.checked_at ||
          Date.now() / 1000 - res.checked_at > 600
        ) {
          runNatDetect();
        }
      });
    }
    function toggleNatMode() {
      natGeneration++;
      natMode = natMode === "cn" ? "global" : "cn";
      try {
        localStorage.setItem(NAT_MODE_KEY, natMode);
      } catch {}
      natState.data = null;
      natState.loading = false;
      syncNatCard();
      loadNatStatus();
    }
    function runNatDetect() {
      if (natState.loading) return;
      var targetMode = natMode;
      var ticket = ++natGeneration;
      natState.loading = true;
      syncNatCard();
      safe(natDetect(targetMode)).then(function (res) {
        if (natMode !== targetMode || ticket !== natGeneration) return;
        natState.loading = false;
        if (res && res.type) natState.data = res;
        syncNatCard();
      });
    }
    window.setTimeout(loadNatStatus, 0);
    var connectionDialog = connections.create();
    var cellularDrawer = cellular.create();
    var timeline = createDetailDrawer("cpe-events");
    var interfaceDrawer = createInterfaceDrawer();
    var clientDrawer = createClientDrawer(connectionDialog);
    var wirelessDrawer = createWirelessDrawer();
    var clientsCard = E("div"),
      interfacesCard = E("div");
    var lowerGrid = E("div", { class: "cpe-bottom-grid" }, [
      clientsCard,
      sms.card,
      interfacesCard,
    ]);
    var copyrightNode = E("div", { class: "cpe-footer-copyright" });
    copyrightNode.textContent =
      "Copyright © " +
      new Date().getFullYear() +
      " czyjian <czyjian@gmail.com>. All rights reserved.";
    root.append(
      live,
      lowerGrid,
      E("div", { class: "cpe-footer" }, [
        E("nav", { class: "cpe-shortcuts", "aria-label": "CPE 快捷入口" }, [
          link("拨号配置", "admin/modem/qmodem/network_config"),
          link("短信", "admin/modem/qmodem/sms"),
          link("流量统计", "admin/modem/qmodem/traffic"),
          link("AT 调试", "admin/modem/qmodem/debug"),
          link("高级配置", "admin/modem/qmodem/config_advanced"),
        ]),
        copyrightNode,
        updates.render(),
      ]),
      sms.dialog,
      connectionDialog.dialog,
      cellularDrawer.dialog,
      timeline.dialog,
      interfaceDrawer.dialog,
      clientDrawer.dialog,
      wirelessDrawer.dialog,
    );
    function paint(r, id, loaded) {
      if (loaded) {
        var currentCpu = parseCpuStat(r[8]);
        cpuPercent = cpuUsage(previousCpu, currentCpu);
        previousCpu = currentCpu;
      }
      var health = r[10];

      var countText = String(r[6] == null ? "" : r[6]).trim();
      var connectionCount = /^\d+$/.test(countText) ? Number(countText) : null;
      var neighborResult = r[7];
      var wifiItems = r[9];
      var modemData = r[4] || [null, null, null, null];
      var snapshot = modemData[3];
      if (
        snapshot &&
        snapshot.config &&
        snapshot.config.enabled &&
        !snapshot.stale
      )
        history = mergeHistory(history, snapshot.live, Date.now() / 1000);
      r = [
        r[0],
        r[1],
        r[2],
        r[3],
        modemData[0],
        modemData[1],
        modemData[2],
        r[5],
      ];
      var sys = r[0] || {},
        dev = r[1] || {},
        lease = (r[2] || {}).dhcp_leases || [],
        nets = r[3] || [],
        b = fields(r[4]),
        c = fields(r[5]),
        s = fields(r[6]),
        t = r[7];
      var connectedDevices = null;
      try {
        if (neighborResult && neighborResult.code === 0) {
          var lan = nets.find(function (n) {
            return n.getName().toLowerCase() === "lan";
          });
          var lanDevice = lan && lan.getL3Device();
          var lanName = lanDevice && lanDevice.getName();
          if (lanName) {
            var known = {},
              active = {},
              addressesByMac = {};
            lease.forEach(function (x) {
              if (x.macaddr) known[x.macaddr.toLowerCase()] = x;
            });
            JSON.parse(neighborResult.stdout || "[]").forEach(function (x) {
              if (x.dev !== lanName || !x.lladdr || !x.dst) return;
              var mac = x.lladdr.toLowerCase(),
                states = x.state || [];
              var reachable = states.some(function (state) {
                return ["REACHABLE", "DELAY", "PROBE", "PERMANENT"].includes(
                  state,
                );
              });
              if (!reachable && !states.includes("STALE")) return;
              var addresses =
                addressesByMac[mac] || (addressesByMac[mac] = new Set());
              addresses.add(x.dst);
              if (!reachable) return;
              var record = active[mac];
              if (!record)
                record = active[mac] = {
                  macaddr: x.lladdr.toUpperCase(),
                  hostname: (known[mac] || {}).hostname,
                  ipaddr: x.dst,
                };
              else if (x.dst.indexOf(":") === -1) record.ipaddr = x.dst;
            });
            connectedDevices = Object.keys(active).map(function (mac) {
              active[mac].addresses = Array.from(addressesByMac[mac]);
              return active[mac];
            });
          }
        }
      } catch (e) {
        connectedDevices = null;
      }
      var section = modems.find(function (m) {
          return m[".name"] === id;
        }),
        iface = section && section.network,
        counters = dev[iface] && dev[iface].statistics;
      var candidates = nets.filter(function (n) {
        return uci.get("network", n.getName(), "modem_config") === id;
      });
      if (!candidates.length)
        candidates = nets.filter(function (n) {
          var device = n.getL3Device();
          return device && device.getName() === iface;
        });
      var monitoredNetwork =
        candidates.find(function (n) {
          return n.getName() === id;
        }) ||
        candidates.find(function (n) {
          return uci.get("network", n.getName(), "proto") !== "dhcpv6";
        }) ||
        candidates[0];
      var interfaceName = monitoredNetwork ? monitoredNetwork.getName() : iface;
      var now = performance.now(),
        rx = null,
        tx = null;
      if (t && t.config && t.config.enabled && t.now && !t.stale) {
        rx = Number(t.rx_rate) || 0;
        tx = Number(t.tx_rate) || 0;
      } else if (counters && previous && now > previous.time) {
        var dt = (now - previous.time) / 1000;
        if (
          counters.rx_bytes >= previous.rx &&
          counters.tx_bytes >= previous.tx
        ) {
          rx = (counters.rx_bytes - previous.rx) / dt;
          tx = (counters.tx_bytes - previous.tx) / dt;
        }
      }
      if (counters)
        previous = {
          rx: counters.rx_bytes,
          tx: counters.tx_bytes,
          time: now,
        };
      if (rx != null) {
        history = mergeHistory(
          history,
          [
            {
              time:
                t && t.now && t.config && t.config.enabled && !t.stale
                  ? t.now
                  : Date.now() / 1000,
              rx: rx,
              tx: tx,
            },
          ],
          Date.now() / 1000,
        );
      }
      var connected = b.connect_status === "Yes",
        mode = c.network_mode || "等待网络信息",
        name = String(
          b.name || (section && section.name) || "未发现模组",
        ).toUpperCase();
      liveSpeed.setQuality(health);
      var probes =
        health?.samples?.filter((p) => health.now - p[0] <= 14) || [];
      var warning =
        probes.length >= 3 && probes.slice(-3).every((p) => p[1] === -1);
      var online = health?.uptime ?? monitoredNetwork?.getUptime?.();
      if (health?.addressed === false) connected = false;
      var retrying =
        !connected &&
        health?.retryAge != null &&
        health.retryAge >= 0 &&
        health.retryAge < 30;
      var hero = E("section", { class: "cpe-card cpe-hero" }, [
        E("div", { class: "cpe-identity" }, [
          E("div", { class: "cpe-identity-row" }, [
            E(
              "div",
              { class: "cpe-device-icon", "aria-hidden": "true" },
              icon("antenna"),
            ),
            E("div", { class: "cpe-device" }, [
              E("h3", {}, name),
              E(
                "span",
                { class: "cpe-muted" },
                (data[1] || {}).hostname +
                  " · " +
                  ((data[1] || {}).release || {}).distribution +
                  " · 连接、信号与流量，一目了然。",
              ),
            ]),
          ]),
        ]),
        E(
          "span",
          { class: "cpe-status " + (connected && !warning ? "is-online" : "") },
          connected
            ? warning
              ? "○ IPv4 探测异常"
              : "● 蜂窝已连接"
            : retrying
              ? "○ 刚触发重拨"
              : !loaded || !b.connect_status
                ? "○ 状态待确认"
                : "○ 蜂窝未连接",
        ),
        E("div", { class: "cpe-hero-meta" }, [
          detail("运营商", isp(s.ISP, c.MCC, c.MNC)),
          detail("网络模式", mode),
        ]),
        E("div", { class: "cpe-controls" }, [stamp, select]),
      ]);
      var nowSec = Date.now() / 1000;
      if (rtModem !== id) {
        rtModem = id;
        rtHistory = [];
        displayMax = 125000;
        try {
          var cached = JSON.parse(
            sessionStorage.getItem("shadcn.cpe.rt." + id) || "null",
          );
          if (Array.isArray(cached)) rtHistory = cached;
        } catch (e) {}
      }
      rtHistory = mergeRealtimeHistory(rtHistory, history, nowSec, 905);
      if (!liveSpeed.paused() && rx != null)
        liveSpeed.rxVal.textContent = ((rx * 8) / 1e6).toFixed(2);
      if (!liveSpeed.paused() && tx != null)
        liveSpeed.txVal.textContent = ((tx * 8) / 1e6).toFixed(2);
      liveSpeed.ifaceVal.textContent = interfaceName || "—";
      var speed = liveSpeed.card;
      var signals = card(
        "蜂窝网络",
        [
          E(
            "div",
            { class: "cpe-signal-grid" },
            ["RSRP", "RSRQ", "SINR"].map(function (k) {
              var n = parseFloat(c[k]),
                min = k === "RSRP" ? -140 : k === "RSRQ" ? -20 : -10,
                max = k === "RSRP" ? -65 : k === "RSRQ" ? -3 : 30;
              var pct = Number.isFinite(n)
                ? Math.max(0, Math.min(100, ((n - min) / (max - min)) * 100))
                : 0;
              return E("div", {}, [
                metric(
                  k,
                  Number.isFinite(n) ? String(n) : "—",
                  k === "RSRP" ? "dBm" : "dB",
                ),
                E("progress", {
                  max: 100,
                  value: pct,
                  "aria-label": k,
                  class: !Number.isFinite(n)
                    ? "is-unknown"
                    : n >= (k === "RSRP" ? -90 : k === "RSRQ" ? -10 : 20)
                      ? "is-good"
                      : n >= (k === "RSRP" ? -105 : k === "RSRQ" ? -15 : 5)
                        ? "is-fair"
                        : "is-weak",
                }),
              ]);
            }),
          ),
          ...carrierTable(r[5]),
          E("div", { class: "cpe-sensor-row" }, [
            detail("温度", b.temperature),
            detail("电压", b.voltage),
          ]),
        ],
        "cpe-signals",
      );
      if (loaded)
        cellularDrawer.update(
          r[6],
          r[5],
          name,
          b,
          modemCache?.time,
          trendGraph,
        );
      signals.querySelector(".cpe-card-heading").append(
        E(
          "button",
          {
            type: "button",
            class: "topbar-icon-btn",
            title: "查看蜂窝网络详情",
            "aria-label": "查看蜂窝网络详情",
            click: function () {
              cellularDrawer.open();
            },
          },
          "›",
        ),
      );
      var wifi = card(
        "无线网络",
        [
          E(
            "div",
            { class: "cpe-wireless-list" },
            Array.isArray(wifiItems) && wifiItems.length
              ? wifiItems.map(function (item) {
                  return E(
                    "div",
                    {
                      class: "cpe-wireless-network cpe-wireless-trigger",
                      role: "button",
                      tabindex: "0",
                      click: function () {
                        wirelessDrawer.open(item, connectedDevices);
                      },
                      keydown: function (event) {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          wirelessDrawer.open(item, connectedDevices);
                        }
                      },
                    },
                    [
                      E("span", { class: "cpe-wireless-band" }, item.band),
                      E("div", { class: "cpe-wireless-info" }, [
                        E("div", { class: "cpe-wireless-name" }, [
                          E("strong", {}, item.ssid),
                          E("span", { class: "cpe-muted" }, item.security),
                        ]),
                        E("small", { class: "cpe-muted" }, item.detail),
                      ]),
                      E("div", { class: "cpe-wireless-status" }, [
                        E(
                          "span",
                          { class: "cpe-muted cpe-wireless-count" },
                          item.clients == null ? "— 台" : item.clients + " 台",
                        ),
                        E(
                          "span",
                          {
                            class: "cpe-wireless-reading",
                            title:
                              "信号/噪声：" +
                              (item.signal == null ? "—" : item.signal) +
                              " / " +
                              (item.noise == null ? "—" : item.noise) +
                              " dBm",
                            "aria-label":
                              "信号/噪声：" +
                              (item.signal == null ? "—" : item.signal) +
                              " / " +
                              (item.noise == null ? "—" : item.noise) +
                              " dBm",
                          },
                          [
                            icon("signal"),
                            item.signal == null
                              ? "— dBm"
                              : item.signal + " dBm",
                          ],
                        ),
                      ]),
                    ],
                  );
                })
              : [
                  E(
                    "p",
                    { class: "cpe-muted" },
                    wifiItems == null
                      ? loaded
                        ? "暂时无法读取无线网络"
                        : "正在读取无线网络…"
                      : "无线网络未启用",
                  ),
                ],
          ),
        ],
        "cpe-wireless",
      );
      wifi.querySelector(".cpe-card-heading").appendChild(
        E(
          "a",
          {
            href: L.url("admin", "network", "wireless"),
            class: "cpe-manage",
            "aria-label": "管理无线网络",
          },
          icon("external"),
        ),
      );
      var signalColumn = E("div", { class: "cpe-signal-column" }, [
        signals,
        wifi,
      ]);
      var memory = sys.memory || {},
        memoryUsed = memory.total
          ? Math.max(0, memory.total - (memory.available ?? memory.free ?? 0))
          : null,
        mem = memoryUsed == null ? null : (100 * memoryUsed) / memory.total;
      if (loaded) {
        var today =
          t && t.config && t.config.enabled && !t.stale ? t.today : null;
        publishMonitor({
          connections: connectionCount,
          memoryUsed: memoryUsed,
          today: today
            ? { rx: bytes(today.rx || 0), tx: bytes(today.tx || 0) }
            : null,
          ...(!liveSpeed.paused() && rx != null ? { rxRate: rx } : {}),
          ...(!liveSpeed.paused() && tx != null ? { txRate: tx } : {}),
        });
      }
      var stats = E("div", { class: "cpe-summary" }, [
        metric(
          "CPU / 内存占用",
          (cpuPercent == null ? "—" : cpuPercent.toFixed(0) + "%") +
            " / " +
            (mem == null ? "—" : mem.toFixed(0) + "%"),
          cpuDescription(data[5], data[4]) +
            " / " +
            bytes(memory.total) +
            " 总内存",
        ),
        metric(
          "总连接数",
          connectionCount == null
            ? "—"
            : connectionCount.toLocaleString("zh-CN"),
          "连接跟踪表（TCP / UDP 等）",
        ),
        buildNatCard(),
        metric(
          "运行时间",
          sys.uptime != null
            ? Math.floor(sys.uptime / 86400) +
                " 天 " +
                Math.floor((sys.uptime % 86400) / 3600) +
                " 小时"
            : "—",
          "系统持续运行",
        ),
      ]);
      Array.from(stats.children).forEach(function (item, index) {
        if (index === 2) return;
        var label = item.querySelector(".cpe-muted");
        label.classList.add("cpe-stat-label");
        label.prepend(
          E(
            "span",
            { class: "cpe-stat-icon" },
            icon(["cpu", "link", "network", "clock"][index]),
          ),
        );
      });
      var uptimeCard = stats.children[3];
      uptimeCard.querySelector("small").replaceChildren(
        E(
          "button",
          {
            type: "button",
            class: "cpe-connections-trigger",
            click: async function (event) {
              timeline.title.textContent = "运行记录";
              timeline.body.replaceChildren(E("p", {}, "正在读取…"));
              timeline.dialog.showModal();
              var data = id ? await safe(getEvents(id)) : null;
              if (id !== selected || !timeline.dialog.open) return;
              var events = (data?.events || [])
                .reverse()
                .map((line) => line.split("|"));
              var labels = {
                "IPv4 up": "IPv4 接口已连接",
                "IPv4 down": "IPv4 接口已断开",
                "IPv6 up": "IPv6 接口已连接",
                "IPv6 down": "IPv6 接口已断开",
                retry: "双栈无可用地址，Watchdog 发起重拨",
                failed: "重拨命令失败",
              };
              var clock = (t) =>
                new Date(t).toLocaleString("zh-CN", { hour12: false });
              var rows = events.map(([when, key]) => [
                when,
                labels[key] || key,
              ]);
              if (sys.uptime != null)
                rows.push([
                  clock(Date.now() - sys.uptime * 1000),
                  "系统启动（估算）",
                ]);
              timeline.body.replaceChildren(
                timeline.section("运行概况 · 次数按现存日志统计", [
                  ["系统运行", durationText(sys.uptime)],
                  [
                    "今日 IPv4 / IPv6 断开",
                    data?.events
                      ? ["IPv4 down", "IPv6 down"]
                          .map(
                            (k) =>
                              events.filter(
                                ([when, key]) =>
                                  key === k && when.startsWith(data.today),
                              ).length,
                          )
                          .join(" / ")
                      : "—",
                  ],
                  [
                    "今日自动重拨",
                    data?.events
                      ? String(
                          events.filter(
                            ([when, key]) =>
                              key === "retry" && when.startsWith(data.today),
                          ).length,
                        )
                      : "—",
                  ],
                  ["蜂窝接口在线", connected ? durationText(online) : "—"],
                  [
                    "日志内重拨次数",
                    data?.events
                      ? String(events.filter((e) => e[1] === "retry").length)
                      : "—",
                  ],
                ]),
                timeline.section("最近事件 · 仅限现存系统日志", rows),
                E(
                  "p",
                  { class: "cpe-muted" },
                  !data?.events
                    ? "无法读取接口日志"
                    : events.length
                      ? ""
                      : "暂无接口变化或重拨记录",
                ),
              );
            },
          },
          "查看运行记录 →",
        ),
      );
      var connectionCard = stats.children[1];
      connectionCard.classList.add("cpe-connections-card");
      connectionCard.querySelector("small").replaceWith(
        E("small", {}, [
          E(
            "button",
            {
              type: "button",
              class: "cpe-connections-trigger",
              click: function () {
                connectionDialog.open();
              },
              "aria-label": "查看实时连接详情",
            },
            "查看连接详情 →",
          ),
        ]),
      );
      var clients = card("已连接设备", [
        E(
          "div",
          { class: "cpe-list" },
          connectedDevices && connectedDevices.length
            ? connectedDevices.map(function (x) {
                const nameNode = E("strong", { class: "cpe-client-name" });
                renderClientName(nameNode, x, readClientNote(x));
                var accessType = wireless.connectionType(x.macaddr, wifiItems);
                return E(
                  "button",
                  {
                    type: "button",
                    class: "cpe-client cpe-client-trigger",
                    click: function () {
                      clientDrawer.open(x, accessType, wifiItems, nameNode);
                    },
                  },
                  [
                    E(
                      "div",
                      { class: "cpe-client-icon", "aria-hidden": "true" },
                      icon(
                        /iphone|phone|android|手机/i.test(x.hostname || "")
                          ? "phone"
                          : "monitor",
                      ),
                    ),
                    E("div", {}, [
                      nameNode,
                      E("small", { class: "cpe-muted" }, x.ipaddr || "—"),
                      E(
                        "small",
                        { class: "cpe-muted cpe-client-mac" },
                        x.macaddr || "",
                      ),
                    ]),
                    E(
                      "span",
                      {
                        class:
                          "cpe-client-connected" +
                          (accessType === "无线"
                            ? " is-wireless"
                            : accessType === "未知"
                              ? " is-unknown"
                              : ""),
                      },
                      accessType,
                    ),
                  ],
                );
              })
            : [
                E(
                  "p",
                  { class: "cpe-muted" },
                  connectedDevices
                    ? "暂未检测到活跃的局域网设备。"
                    : "设备连接状态暂不可用，请检查读取权限。",
                ),
              ],
        ),
      ]);
      var interfaces = card("网络接口", [
        E(
          "div",
          { class: "cpe-list" },
          nets
            .filter(function (n) {
              return n.getName() !== "loopback";
            })
            .map(function (n) {
              var role = interfaceRoles[n.getName()] || "";
              return E(
                "button",
                {
                  type: "button",
                  class: "cpe-interface cpe-interface-trigger",
                  "aria-haspopup": "dialog",
                  click: function () {
                    interfaceDrawer.open(n.getName(), n.isUp(), dev);
                  },
                },
                [
                  E(
                    "span",
                    {
                      class: "cpe-interface-icon " + (role ? "is-" + role : ""),
                      title:
                        role === "wan"
                          ? "外网接口"
                          : role === "lan"
                            ? "内网接口"
                            : "其他接口",
                    },
                    icon("network"),
                  ),
                  E("span", { class: "cpe-interface-label" }, [
                    E("strong", {}, n.getName()),
                    E(
                      "small",
                      { class: "cpe-muted" },
                      n.getIPAddr() || n.getIP6Addr() || "无地址",
                    ),
                  ]),
                  E(
                    "span",
                    {
                      class:
                        "cpe-interface-status " + (n.isUp() ? "is-online" : ""),
                    },
                    n.isUp() ? "已连接" : "未连接",
                  ),
                ],
              );
            }),
        ),
      ]);
      clients
        .querySelector("h3")
        .appendChild(
          E(
            "span",
            { class: "cpe-count" },
            connectedDevices ? String(connectedDevices.length) : "—",
          ),
        );
      clients.querySelector(".cpe-card-heading").appendChild(
        E(
          "a",
          {
            href: L.url("admin", "network", "dhcp"),
            class: "cpe-manage",
            title: "管理已连接设备",
            "aria-label": "管理已连接设备",
          },
          icon("external"),
        ),
      );
      interfaces.querySelector(".cpe-card-heading").appendChild(
        E(
          "a",
          {
            href: L.url("admin", "network", "network"),
            class: "cpe-manage",
            title: "管理网络接口",
            "aria-label": "管理网络接口",
          },
          icon("external"),
        ),
      );
      live
        .querySelectorAll(":scope > .alert-message")
        .forEach(function (notice) {
          notice.remove();
        });
      liveNodes = replaceLiveCards(
        live,
        liveNodes,
        hero,
        stats,
        speed,
        signalColumn,
      );
      clientsCard.replaceWith(clients);
      interfacesCard.replaceWith(interfaces);
      clientsCard = clients;
      interfacesCard = interfaces;
      liveSpeed.setQuota(t);
      if (chartHover != null) showSample(chartHover);
      if (!modems.length)
        live.prepend(
          E(
            "div",
            { class: "alert-message warning" },
            "未检测到可用的模组，请检查模组配置。",
          ),
        );
      if (loaded && !r[4] && id)
        live.prepend(
          E(
            "div",
            { class: "alert-message warning" },
            "暂时无法读取蜂窝信息，请检查 QModem 服务和访问权限。",
          ),
        );
      if (root.isConnected) liveSpeed.start();
      if (loaded) {
        stamp.textContent =
          "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
        sms.refresh(id);
      }
    }
    function refresh() {
      var id = selected,
        ticket = generation;
      return Promise.all([
        safe(info()),
        safe(devices()),
        safe(leases(4)),
        safe(network.getNetworks()),
        readModem(id),
        id ? safe(current(id)) : null,
        safe(fs.read("/proc/sys/net/netfilter/nf_conntrack_count")),
        safe(fs.exec("/sbin/ip", ["-j", "neigh", "show"])),
        safe(fs.read("/proc/stat")),
        safe(wireless.load()),
        id && !document.hidden ? safe(getQuality(id)) : null,
      ]).then(function (r) {
        if (ticket !== generation || !root.isConnected) return;
        paint(r, id, true);
      });
    }
    paint(
      [null, null, null, null, [null, null, null, null], null, null, null],
      selected,
      false,
    );
    window.setTimeout(function () {
      refresh();
    }, 0);
    poll.add(refresh, 3);
    liveSpeed.start();
    return root;
  },
  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
