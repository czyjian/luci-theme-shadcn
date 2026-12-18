"use strict";
"require rpc";
"require ui";
var localStatus = rpc.declare({
  object: "shadcn.update",
  method: "inventory",
  expect: {},
});
var remoteStatus = rpc.declare({
  object: "shadcn.update",
  method: "check",
  params: ["mirror"],
  expect: {},
});
var startThemeUpdate = rpc.declare({
  object: "shadcn.update",
  method: "start",
  expect: {},
});
var themeUpdateStatus = rpc.declare({
  object: "shadcn.update",
  method: "status",
  expect: {},
});
var startQModemUpdate = rpc.declare({
  object: "shadcn.update",
  method: "qmodem_start",
  expect: {},
});
var qmodemUpdateStatus = rpc.declare({
  object: "shadcn.update",
  method: "qmodem_status",
  expect: {},
});
function showThemeUpdate() {
  return showSoftwareUpdate("theme");
}
function showQModemUpdate() {
  return showSoftwareUpdate("qmodem");
}
function showSoftwareUpdate(component) {
  var startUpdate =
    component === "qmodem" ? startQModemUpdate : startThemeUpdate;
  var updateStatus =
    component === "qmodem" ? qmodemUpdateStatus : themeUpdateStatus;
  var title = E(
    "p",
    { style: "text-align:center", role: "status", "aria-live": "polite" },
    "正在下载...",
  );
  var fill = E("div", { style: "width:0%" });
  var progress = E(
    "div",
    {
      class: "cbi-progressbar",
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": "0",
    },
    fill,
  );
  var percentage = E(
    "div",
    { style: "text-align:center;margin-bottom:8px" },
    "0%",
  );
  var progressGroup = E("div", {}, [percentage, progress]);
  var close = E(
    "button",
    {
      type: "button",
      class: "cbi-button",
      disabled: true,
      click: ui.hideModal,
    },
    "关闭",
  );
  ui.showModal(
    component === "qmodem" ? "更新 QModem" : "更新 luci-theme-shadcn",
    [title, progressGroup, E("div", { class: "right" }, close)],
  );
  var failures = 0;
  function poll() {
    updateStatus()
      .then(function (data) {
        failures = 0;
        var percent = Math.max(0, Math.min(100, Number(data.percent) || 0));
        fill.style.width = percent + "%";
        percentage.textContent = percent + "%";
        progress.setAttribute("aria-valuenow", String(percent));
        if (data.phase === "complete") {
          title.textContent = "更新完成";
          progressGroup.remove();
          close.disabled = false;
          close.onclick = function () {
            window.location.reload();
          };
          return;
        }
        if (data.phase === "failed") {
          title.textContent = data.message || "更新失败，请重试";
          progressGroup.remove();
          close.disabled = false;
          return;
        }
        title.textContent =
          data.phase === "installing" ? "正在安装..." : "正在下载...";
        window.setTimeout(poll, 700);
      })
      .catch(function () {
        if (++failures < 15) {
          window.setTimeout(poll, 1000);
          return;
        }
        title.textContent = "暂时无法读取更新进度，请刷新页面后检查版本";
        progressGroup.remove();
        close.disabled = false;
      });
  }
  startUpdate()
    .then(function (result) {
      if (result && result.busy) {
        title.textContent = "有其他更新任务正在进行，请稍后重试";
        progressGroup.remove();
        close.disabled = false;
        return;
      }
      poll();
    })
    .catch(function () {
      title.textContent = "无法启动更新，请刷新页面后重试";
      progressGroup.remove();
      close.disabled = false;
    });
}
var mirrorPreference = "shadcn.update.mirror";
function mirrorEnabled() {
  try {
    return window.localStorage.getItem(mirrorPreference) !== "off";
  } catch (e) {
    return true;
  }
}
function saveMirrorPreference(enabled) {
  try {
    window.localStorage.setItem(mirrorPreference, enabled ? "on" : "off");
  } catch (e) {
    // The preference still works in this dialog when storage is unavailable.
  }
}
function sourceState(remote) {
  if (remote && remote.state === "not_installed") return "未安装";
  if (!remote) return "正在检查…";
  if (remote.state === "unpublished") return "暂无版本更新";
  if (remote.state === "ahead") return "有更新";
  if (remote.state === "identical" || remote.state === "behind")
    return "暂无版本更新";
  if (remote.state === "unrecorded") return "未记录源码版本，无法比较";
  if (remote.state === "diverged") return "版本分支不同";
  return "检查失败";
}
return L.Class.extend({
  sourceState: sourceState,
  render: function () {
    var button = E(
      "button",
      { type: "button", class: "cbi-button cbi-button-action" },
      "检查更新",
    );
    button.addEventListener("click", function () {
      button.disabled = true;
      var body = E("div", { class: "shadcn-update-cards" });
      var rows = {};
      var useMirror = mirrorEnabled();
      var mirrorToggle = E(
        "button",
        {
          type: "button",
          role: "switch",
          class: "cpe-live-switch shadcn-update-mirror",
          "aria-checked": String(useMirror),
          title: "直连 GitHub 查询失败时使用镜像；安装仍使用 GitHub",
        },
        [
          E("span", {}, "镜像加速"),
          E("span", { class: "cpe-live-switch-track", "aria-hidden": "true" }, [
            E("span", { class: "cpe-live-switch-thumb" }),
          ]),
        ],
      );
      [
        ["qmodem", "QModem"],
        ["theme", "luci-theme-shadcn"],
      ].forEach(function (item) {
        var version = E("span", { class: "shadcn-update-version" }, "—"),
          state = E(
            "span",
            { class: "shadcn-update-state", "aria-live": "polite" },
            "正在检查…",
          ),
          action = E("div", { class: "shadcn-update-action" });
        rows[item[0]] = { version: version, state: state, action: action };
        body.appendChild(
          E("article", { class: "shadcn-update-component" }, [
            E("div", { class: "shadcn-update-identity" }, [
              E(
                "span",
                { class: "shadcn-update-icon", "aria-hidden": "true" },
                item[0] === "qmodem" ? "Q" : "S",
              ),
              E("div", {}, [
                E("h5", {}, item[1]),
                E("p", {}, [E("span", {}, "当前版本 "), version]),
              ]),
            ]),
            E("div", { class: "shadcn-update-footer" }, [state, action]),
          ]),
        );
      });
      var logBox = E("pre", { class: "shadcn-update-log", hidden: true });
      var logBtn = E(
        "button",
        {
          type: "button",
          class: "shadcn-update-log-btn",
          "aria-expanded": "false",
          click: function () {
            var show = logBox.hidden;
            logBox.hidden = !show;
            logBtn.setAttribute("aria-expanded", show ? "true" : "false");
          },
        },
        "日志",
      );
      var modal = ui.showModal(
        "检查更新",
        [
          mirrorToggle,
          body,
          logBox,
          logBtn,
          E(
            "div",
            { class: "right" },
            E(
              "button",
              { type: "button", class: "cbi-button", click: closeCheck },
              "关闭",
            ),
          ),
        ],
        "shadcn-update-modal",
      );
      var closing = false;
      var overlay = modal && modal.parentElement;
      var dismissal = overlay ? new AbortController() : null;
      function closeCheck() {
        if (closing) return;
        closing = true;
        if (dismissal) dismissal.abort();
        if (
          !modal ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          ui.hideModal();
          return;
        }
        modal.classList.add("shadcn-update-closing");
        window.setTimeout(function () {
          if (modal.contains(body)) ui.hideModal();
        }, 100);
      }
      if (overlay) {
        overlay.addEventListener(
          "click",
          function (event) {
            if (event.target === overlay && modal.contains(body)) closeCheck();
          },
          { signal: dismissal.signal },
        );
        overlay.addEventListener(
          "keydown",
          function (event) {
            if (event.key !== "Escape" || !modal.contains(body)) return;
            event.preventDefault();
            event.stopPropagation();
            closeCheck();
          },
          { capture: true, signal: dismissal.signal },
        );
      }
      function paint(data, remote) {
        (data.components || []).forEach(function (component) {
          var row = rows[component.name];
          if (!row) return;
          row.version.textContent = component.version || "未安装";
          if (remote) {
            var result = ((data.remote || {}).components || []).find(
              function (item) {
                return item.name === component.name;
              },
            );
            row.state.textContent =
              data.remote && data.remote.busy
                ? "请稍后重试"
                : sourceState(result || { state: "failed" }) +
                  (result &&
                  result.source === "mirror" &&
                  result.state !== "failed"
                    ? "（镜像查询）"
                    : "");
            if (result && result.state === "ahead") {
              row.action.textContent = "";
              row.action.appendChild(
                E(
                  "button",
                  {
                    type: "button",
                    class: "cbi-button cbi-button-action",
                    title: "从 GitHub 官方地址下载和校验安装包",
                    click: function () {
                      if (closing) return;
                      if (dismissal) dismissal.abort();
                      if (component.name === "theme") showThemeUpdate();
                      else showQModemUpdate();
                    },
                  },
                  "更新",
                ),
              );
            }
          }
        });
        if (remote) {
          var logs = ((data.remote || {}).components || []).map(function (c) {
            return "[" + c.name + "]\n" + (c.log || "无日志");
          });
          if (data.remote && data.remote.checked_at) {
            logs.push(
              "检查时间: " +
                new Date(data.remote.checked_at * 1000).toLocaleTimeString(
                  "zh-CN",
                  { hour12: false },
                ),
            );
          }
          logBox.textContent = logs.join("\n\n");
        }
      }
      // Serialize requests so flipping the switch during a check cannot race RPC's lock.
      // Guard rendering with a generation counter to ignore a superseded result.
      var generation = 0;
      var queue = localStatus().then(
        function (data) {
          paint(data, false);
        },
        function () {},
      );
      function check() {
        var request = ++generation;
        var mode = useMirror ? "on" : "off";
        logBox.textContent =
          "正在检查…（镜像加速：" + (useMirror ? "开" : "关") + "）";
        Object.keys(rows).forEach(function (key) {
          rows[key].state.textContent = "正在检查…";
          rows[key].action.textContent = "";
        });
        queue = queue
          .then(function () {
            if (request !== generation || !body.isConnected) return;
            return remoteStatus(mode)
              .then(function (data) {
                if (request !== generation || !body.isConnected) return;
                if (!data || !Array.isArray(data.components))
                  throw new Error("Missing update response");
                paint(data, true);
              })
              .catch(function (err) {
                if (request !== generation || !body.isConnected) return;
                logBox.textContent =
                  "检查请求失败: " + ((err && err.message) || String(err));
                Object.keys(rows).forEach(function (key) {
                  rows[key].state.textContent = "检查失败";
                });
              });
          })
          .finally(function () {
            if (request === generation) button.disabled = false;
          });
      }
      mirrorToggle.addEventListener("click", function () {
        useMirror = !useMirror;
        mirrorToggle.setAttribute("aria-checked", String(useMirror));
        saveMirrorPreference(useMirror);
        check();
      });
      check();
    });
    return E("div", { class: "cpe-update-actions" }, button);
  },
});
