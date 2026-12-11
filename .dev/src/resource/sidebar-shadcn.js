"use strict";
"require baseclass";
"require rpc";

const THEME_KEY = "shadcn.theme";
const SIDEBAR_KEY = "shadcn.sidebar";

const callSystemInfo = rpc.declare({ object: "system", method: "info" });
const callNetworkDevices = rpc.declare({
  object: "network.device",
  method: "status",
});
const callFileRead = rpc.declare({
  object: "file",
  method: "read",
  params: ["path"],
});

return baseclass.extend({
  __init__() {
    const sidebar = document.getElementById("sidebar");
    if (sidebar?.getAttribute("data-shadcn-built") === "1") {
      this._start();
      return;
    }

    document.addEventListener("shadcn-sidebar-ready", () => this._start(), {
      once: true,
    });
  },

  _start() {
    if (this._started) return;
    const sidebar = document.getElementById("sidebar");
    if (sidebar?.getAttribute("data-shadcn-built") !== "1") return;
    this._started = true;

    this.initTheme();
    this.initSidebar();
    this.initMobileDrawer();
    this.initThemeToggle();
    this.initSidebarStats();
  },

  /* ── Theme ── */

  initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "device";
    this.applyTheme(saved);
  },

  applyTheme(theme) {
    const isDark =
      theme === "dark" ||
      (theme === "device" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-darkmode", isDark);
    localStorage.setItem(THEME_KEY, theme);
    this._updateThemeIcon(isDark);
  },

  _updateThemeIcon(isDark) {
    const btn = document.getElementById("theme-toggle-btn");
    if (!btn) return;
    const img = btn.querySelector("img");
    if (!img) return;
    const media =
      document.documentElement.getAttribute("data-shadcn-media") ||
      "/luci-static/shadcn";
    const base = String(media).replace(/\/$/, "");
    img.src = base + (isDark ? "/icons/moon.svg" : "/icons/sun.svg");
  },

  initThemeToggle() {
    const btn = document.getElementById("theme-toggle-btn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const isDark =
        document.documentElement.getAttribute("data-darkmode") === "true";
      this.applyTheme(isDark ? "light" : "dark");
    });
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", () => {
        if ((localStorage.getItem(THEME_KEY) || "device") === "device") {
          this.applyTheme("device");
        }
      });
  },

  /* ── Sidebar collapse (desktop icon rail) ── */

  initSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;

    const bp = getComputedStyle(document.documentElement)
      .getPropertyValue("--breakpoint-md")
      .trim();
    this._mobileQuery = window.matchMedia(`(width < ${bp})`);
    this._mobileQuery.addEventListener("change", (e) => {
      if (!e.matches) this._hideCollapsedPopover();
    });

    const savedSidebar = localStorage.getItem(SIDEBAR_KEY);
    const collapsed =
      savedSidebar === null
        ? document.documentElement.getAttribute("data-os") === "win"
        : savedSidebar === "true";
    sidebar.setAttribute("data-collapsed", collapsed);

    const toggleBtn = document.getElementById("sidebar-toggle-btn");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        if (this._mobileQuery.matches) {
          this.closeDrawer();
        } else {
          this.toggleCollapse();
        }
      });
    }
    const brandLink = sidebar.querySelector(".sidebar-brand");
    if (brandLink) {
      brandLink.addEventListener("click", (e) => {
        if (
          !this._mobileQuery.matches &&
          document.documentElement.getAttribute("data-sidebar-collapsed") ===
            "true"
        ) {
          e.preventDefault();
          this.toggleCollapse();
        } else if (e.target && e.target.closest(".sidebar-logo-wrap")) {
          e.preventDefault();
        }
      });
    }

    this._initAccordion();
    this._initCollapsedPopover();
  },

  toggleCollapse() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    const next = sidebar.getAttribute("data-collapsed") !== "true";
    sidebar.setAttribute("data-collapsed", next);
    document.documentElement.setAttribute(
      "data-sidebar-collapsed",
      next ? "true" : "false",
    );
    document.documentElement.setAttribute("data-sidebar-anim", "");
    localStorage.setItem(SIDEBAR_KEY, next);

    this._hideCollapsedPopover();

    if (next) {
      document
        .querySelectorAll(".sidebar-accordion-item[data-open='true']")
        .forEach((item) => {
          this._closeAccordionItem(item);
        });
    }
  },

  /* ── Collapsed hover popover ── */

  _initCollapsedPopover() {
    document.addEventListener("mouseover", (e) => {
      const sidebar = document.getElementById("sidebar");
      if (sidebar?.getAttribute("data-collapsed") !== "true") return;

      if (e.target.closest("#sidebar-collapsed-popover")) {
        clearTimeout(this._popoverTimer);
        return;
      }

      const item = e.target.closest(".sidebar-accordion-item");
      if (item) {
        clearTimeout(this._popoverTimer);
        this._showCollapsedPopover(item);
      }
    });

    document.addEventListener("mouseout", (e) => {
      const sidebar = document.getElementById("sidebar");
      if (sidebar?.getAttribute("data-collapsed") !== "true") return;

      const isFromRelevant =
        e.target.closest(".sidebar-accordion-item") ||
        e.target.closest("#sidebar-collapsed-popover");
      if (!isFromRelevant) return;

      const to = e.relatedTarget;
      const isToRelevant =
        to &&
        (to.closest(".sidebar-accordion-item") ||
          to.closest("#sidebar-collapsed-popover"));

      if (!isToRelevant) {
        this._popoverTimer = setTimeout(
          () => this._hideCollapsedPopover(),
          100,
        );
      }
    });
  },

  _showCollapsedPopover(item) {
    const section = item.getAttribute("data-section") || "";
    const existing = document.getElementById("sidebar-collapsed-popover");
    if (existing && existing.getAttribute("data-section") === section) return;

    this._hideCollapsedPopover();

    const links = item.querySelectorAll(".sidebar-sub-link");
    if (!links.length) return;

    const label = item.querySelector(".sidebar-label");
    const title = label ? label.textContent.trim() : "";

    const popover = document.createElement("div");
    popover.id = "sidebar-collapsed-popover";
    popover.className = "sidebar-collapsed-popover";
    popover.setAttribute("data-section", section);

    if (title) {
      const h = document.createElement("div");
      h.className = "sidebar-collapsed-popover-title";
      h.textContent = title;
      popover.appendChild(h);
    }

    const ul = document.createElement("ul");
    ul.className = "sidebar-collapsed-popover-list";

    links.forEach((link) => {
      const isActive = link
        .closest(".sidebar-sub-item")
        ?.classList.contains("active");
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = link.href;
      a.className =
        "sidebar-collapsed-popover-link" + (isActive ? " active" : "");
      a.textContent = link.textContent;
      li.appendChild(a);
      ul.appendChild(li);
    });

    popover.appendChild(ul);
    document.body.appendChild(popover);

    const sidebar = document.getElementById("sidebar");
    const sidebarRect = sidebar.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();

    popover.style.left = sidebarRect.right + 4 + "px";

    const top = Math.min(
      itemRect.top,
      window.innerHeight - popover.offsetHeight - 8,
    );
    popover.style.top = Math.max(8, top) + "px";
  },

  _hideCollapsedPopover() {
    clearTimeout(this._popoverTimer);
    const el = document.getElementById("sidebar-collapsed-popover");
    if (el) el.remove();
  },

  /* ── Accordion ── */

  _initAccordion() {
    document.addEventListener("click", (e) => {
      const trigger = e.target.closest(".sidebar-nav-parent");
      if (!trigger) return;

      const sidebar = document.getElementById("sidebar");
      if (sidebar?.getAttribute("data-collapsed") === "true") return;

      const item = trigger.closest(".sidebar-accordion-item");
      if (!item) {
        if (trigger.matches("a.no-sub"))
          sidebar
            .querySelectorAll(".sidebar-accordion-item")
            .forEach((other) => this._closeAccordionItem(other));
        return;
      }

      const isOpen = item.getAttribute("data-open") === "true";

      document
        .querySelectorAll(".sidebar-accordion-item[data-open='true']")
        .forEach((other) => {
          if (other !== item) this._closeAccordionItem(other);
        });

      if (isOpen) {
        this._closeAccordionItem(item);
      } else {
        this._openAccordionItem(item);
      }
    });
  },

  _openAccordionItem(item) {
    item.setAttribute("data-open", "true");
  },

  _closeAccordionItem(item) {
    item.setAttribute("data-open", "false");
  },

  /* ── Mobile drawer ── */

  initMobileDrawer() {
    const hamburger = document.getElementById("sidebar-hamburger");
    const overlay = document.getElementById("sidebar-overlay");

    if (hamburger) {
      hamburger.addEventListener("click", () => this.openDrawer());
    }
    if (overlay) {
      overlay.addEventListener("click", () => this.closeDrawer());
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeDrawer();
    });
  },

  openDrawer() {
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("sidebar-overlay");
    if (!sidebar) return;
    sidebar.setAttribute("data-drawer-open", "true");
    overlay?.classList.add("active");
    document.body.style.overflow = "hidden";
  },

  closeDrawer() {
    const sidebar = document.getElementById("sidebar");
    const overlay = document.getElementById("sidebar-overlay");
    if (!sidebar) return;
    sidebar.setAttribute("data-drawer-open", "false");
    overlay?.classList.remove("active");
    document.body.style.overflow = "";
  },

  /* ── Sidebar live stats widget ── */

  initSidebarStats() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;

    const style = document.createElement("style");
    style.id = "shadcn-sidebar-stats-style";
    style.textContent =
      ".sidebar-stats{margin:8px 10px 4px;border:1px solid var(--border);border-radius:10px;background:var(--muted);font-variant-numeric:tabular-nums}" +
      ".sidebar-stats-full{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px;padding:10px 12px}" +
      ".sidebar-stats-item{min-width:0;display:flex;flex-direction:column;gap:2px}" +
      ".sidebar-stats-label{font-size:11px;line-height:1.2;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".sidebar-stats-val{font-size:13px;line-height:1.3;font-weight:600;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".sidebar-stats-mini{display:none;flex-direction:column;text-align:center}" +
      ".sidebar-stats-mini-row{display:flex;flex-direction:column;align-items:center;gap:1px;padding:7px 2px}" +
      ".sidebar-stats-mini-row+.sidebar-stats-mini-row{border-top:1px solid var(--border)}" +
      ".sidebar-stats-mini-arrow{font-size:12px;line-height:1;color:var(--muted-foreground)}" +
      ".sidebar-stats-mini-num{font-size:13px;line-height:1.25;font-weight:600;color:var(--foreground)}" +
      ".sidebar-stats-mini-unit{font-size:11px;line-height:1.15;color:var(--foreground)}" +
      ".sidebar-stats-mini-tot{font-size:10px;line-height:1.2;color:var(--muted-foreground)}" +
      '#sidebar[data-collapsed="true"] .sidebar-stats{margin:6px 6px 4px;border:0;background:transparent}' +
      '#sidebar[data-collapsed="true"] .sidebar-stats-full{display:none}' +
      '#sidebar[data-collapsed="true"] .sidebar-stats-mini{display:flex}';

    const oldBox = document.getElementById("sidebar-stats");
    if (oldBox) oldBox.remove();

    const box = document.createElement("div");
    box.id = "sidebar-stats";
    box.className = "sidebar-stats";
    const full = document.createElement("div");
    full.className = "sidebar-stats-full";
    const items = [
      ["conns", "连接"],
      ["mem", "内存使用"],
      ["rx", "下载"],
      ["tx", "上传"],
      ["rxs", "下载速度"],
      ["txs", "上传速度"],
    ];
    const cells = {};
    const labels = {};
    items.forEach(([key, label]) => {
      const wrap = document.createElement("div");
      wrap.className = "sidebar-stats-item";
      const lbl = document.createElement("span");
      lbl.className = "sidebar-stats-label";
      lbl.textContent = label;
      const val = document.createElement("span");
      val.className = "sidebar-stats-val";
      val.textContent = "—";
      wrap.append(lbl, val);
      full.appendChild(wrap);
      cells[key] = val;
      labels[key] = lbl;
    });

    const mini = document.createElement("div");
    mini.className = "sidebar-stats-mini";
    const mCells = {};
    [
      ["rx", "↓"],
      ["tx", "↑"],
    ].forEach(([k, arrow]) => {
      const row = document.createElement("div");
      row.className = "sidebar-stats-mini-row";
      const ar = document.createElement("span");
      ar.className = "sidebar-stats-mini-arrow";
      ar.textContent = arrow;
      const num = document.createElement("span");
      num.className = "sidebar-stats-mini-num";
      num.textContent = "—";
      const unit = document.createElement("span");
      unit.className = "sidebar-stats-mini-unit";
      unit.textContent = "kB/s";
      const tot = document.createElement("span");
      tot.className = "sidebar-stats-mini-tot";
      tot.textContent = "—";
      row.append(ar, num, unit, tot);
      mini.appendChild(row);
      mCells[k] = { num, unit, tot };
    });

    box.append(style, full, mini);

    const footer = document.getElementById("sidebar-footer");
    if (footer && footer.parentNode === sidebar) {
      sidebar.insertBefore(box, footer);
    } else {
      sidebar.appendChild(box);
    }

    const STATS_KEY = "shadcn.sidebar.stats.v1";
    const readSaved = () => {
      try {
        return JSON.parse(sessionStorage.getItem(STATS_KEY) || "null");
      } catch (_) {
        return null;
      }
    };
    const writeSaved = (obj) => {
      try {
        sessionStorage.setItem(STATS_KEY, JSON.stringify(obj));
      } catch (_) {}
    };

    const applyRate = (rxR, txR) => {
      if (rxR && rxR !== "—") {
        cells.rxs.textContent = rxR;
        const [rxN, rxU] = rxR.split(" ");
        mCells.rx.num.textContent = rxN;
        if (rxU) mCells.rx.unit.textContent = rxU;
      }
      if (txR && txR !== "—") {
        cells.txs.textContent = txR;
        const [txN, txU] = txR.split(" ");
        mCells.tx.num.textContent = txN;
        if (txU) mCells.tx.unit.textContent = txU;
      }
    };

    const fmtBytes = (b) => {
      const base = 1000;
      const units = ["B", "kB", "MB", "GB", "TB"];
      let n = Number(b) || 0,
        i = 0;
      while (n >= base && i < units.length - 1) {
        n /= base;
        i++;
      }
      return n.toFixed(i ? 1 : 0) + " " + units[i];
    };

    const fmtRate = (bps) => fmtBytes(bps) + "/s";
    const fmtMemory = (used) =>
      used == null ? "—" : (used / 1e6).toFixed(1) + " MB";

    const onDashboard = () => document.querySelector(".cpe-dashboard") !== null;
    const dashboardMonitor = (event) => {
      if (!box.isConnected) return;
      const { connections, memoryUsed, today, rxRate, txRate } = event.detail;
      cells.conns.textContent =
        connections == null ? "—" : connections.toLocaleString("zh-CN");
      cells.mem.textContent = fmtMemory(memoryUsed);
      labels.rx.textContent = "今日下载";
      labels.tx.textContent = "今日上传";
      cells.rx.textContent = mCells.rx.tot.textContent = today?.rx ?? "—";
      cells.tx.textContent = mCells.tx.tot.textContent = today?.tx ?? "—";
      [
        ["rx", rxRate],
        ["tx", txRate],
      ].forEach(([key, rate]) => {
        if (rate == null) {
          mCells[key].num.textContent = cells[key + "s"].textContent = "—";
          mCells[key].unit.textContent = "";
        }
      });
      applyRate(
        rxRate == null ? null : fmtRate(rxRate),
        txRate == null ? null : fmtRate(txRate),
      );
    };
    document.addEventListener("shadcn-dashboard-monitor", dashboardMonitor);

    let prev = null,
      busy = false;
    const saved = readSaved();
    if (saved) {
      if (saved.conns) cells.conns.textContent = saved.conns;
      if (saved.mem) cells.mem.textContent = saved.mem;
      if (saved.rxTxt) {
        cells.rx.textContent = saved.rxTxt;
        mCells.rx.tot.textContent = saved.rxTxt;
      }
      if (saved.txTxt) {
        cells.tx.textContent = saved.txTxt;
        mCells.tx.tot.textContent = saved.txTxt;
      }
      applyRate(saved.rxR, saved.txR);
      if (saved.t && Date.now() - saved.t < 15000) {
        prev = { name: saved.name, rx: saved.rx, tx: saved.tx, t: saved.t };
      }
    }

    const poll = () => {
      if (onDashboard()) {
        prev = null;
        return;
      }
      if (busy || document.hidden || !box.isConnected) {
        return;
      }
      busy = true;
      Promise.all([
        callSystemInfo().catch(() => null),
        callNetworkDevices().catch(() => null),
        callFileRead("/proc/sys/net/netfilter/nf_conntrack_count").catch(
          () => null,
        ),
      ])
        .then(([sys, devs, conns]) => {
          if (onDashboard() || !box.isConnected) return;
          labels.rx.textContent = "下载";
          labels.tx.textContent = "上传";
          if (conns && conns.data != null) {
            const c = String(conns.data).trim();
            if (/^\d+$/.test(c)) cells.conns.textContent = c;
          }
          if (sys && sys.memory && sys.memory.total) {
            const avail =
              sys.memory.available != null
                ? sys.memory.available
                : sys.memory.free || 0;
            cells.mem.textContent = fmtMemory(
              Math.max(0, sys.memory.total - avail),
            );
          }
          if (devs && typeof devs === "object") {
            const list = Object.keys(devs).map((k) => ({
              name: k,
              dev: devs[k],
            }));
            const pick =
              list.find((x) => x.name === "wwan0" && x.dev && x.dev.up) ||
              list.find(
                (x) =>
                  x.dev &&
                  x.dev.up &&
                  !/^(lo|br-lan|lan)$/.test(x.name) &&
                  (x.dev.statistics || x.dev.stats) &&
                  ((x.dev.statistics || x.dev.stats).rx_bytes > 0 ||
                    (x.dev.statistics || x.dev.stats).tx_bytes > 0),
              );
            const st =
              pick && pick.dev && (pick.dev.statistics || pick.dev.stats);
            if (st) {
              const now = Date.now();
              const rxTxt = fmtBytes(st.rx_bytes);
              const txTxt = fmtBytes(st.tx_bytes);
              cells.rx.textContent = rxTxt;
              cells.tx.textContent = txTxt;
              mCells.rx.tot.textContent = rxTxt;
              mCells.tx.tot.textContent = txTxt;
              if (prev && prev.name === pick.name && now > prev.t) {
                const dt = (now - prev.t) / 1000;
                if (dt >= 0.25) {
                  applyRate(
                    fmtRate(Math.max(0, st.rx_bytes - prev.rx) / dt),
                    fmtRate(Math.max(0, st.tx_bytes - prev.tx) / dt),
                  );
                }
              }
              prev = {
                name: pick.name,
                rx: st.rx_bytes,
                tx: st.tx_bytes,
                t: now,
              };
            }
          }
          writeSaved({
            conns: cells.conns.textContent,
            mem: cells.mem.textContent,
            rxTxt: cells.rx.textContent,
            txTxt: cells.tx.textContent,
            rxR: cells.rxs.textContent,
            txR: cells.txs.textContent,
            name: prev && prev.name,
            rx: prev && prev.rx,
            tx: prev && prev.tx,
            t: prev && prev.t,
          });
        })
        .finally(() => {
          busy = false;
        });
    };

    const delay =
      prev && Date.now() - prev.t < 1000
        ? Math.max(0, 1000 - (Date.now() - prev.t))
        : 0;
    if (delay > 0) {
      setTimeout(() => {
        poll();
        this._statsTimer = setInterval(poll, 1000);
      }, delay);
    } else {
      poll();
      this._statsTimer = setInterval(poll, 1000);
    }
  },
});
