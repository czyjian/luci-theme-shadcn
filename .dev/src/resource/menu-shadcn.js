"use strict";
"require baseclass";
"require ui";

/**
 * Shadcn sidebar + menu: empty #sidebar in header.ut, chrome built here.
 * Menu depth: top + one submenu level in the sidebar; deeper levels render
 * as #tabmenu tabs.
 */

/** LuCI menu node `name` → icon basename under /luci-static/shadcn/icons/.
    First-level nodes only — sub-level names such as firewall
    (admin/network/firewall) or opkg (admin/system/opkg) never hit this map
    and were removed as dead entries. */
const ICON_MAP = {
  cpe: "layout-dashboard",
  modem: "radio-tower",
  status: "activity",
  system: "settings",
  network: "network",
  services: "layers",
  nas: "hard-drive",
  control: "sliders-horizontal",
  vpn: "shield",
  docker: "container",
  statistics: "chart-bar",
  nlbw: "gauge",
  /** Covers VoIP/PBX apps — no official OpenWrt package registers a
      verified menu.d node under this name, best-effort key */
  asterisk: "phone",
  /** luci-base `admin/logout` leaf */
  logout: "log-out",
  default: "layout-dashboard",
};

// Group only entries returned by LuCI. Its menu/ACL tree is authoritative.
const NAV_GROUP = {
  cpe: 0,
  modem: 0,
  status: 0,
  network: 1,
  vpn: 1,
  system: 2,
};

function menuGroup(section) {
  return NAV_GROUP[section.name] ?? 2;
}

/** sessionStorage key replayed pre-paint by the inline script in header.ut */
const CACHE_KEY = "shadcn.sidebar.cache";

/** localStorage key for the palette's most-recently-used page paths */
const RECENTS_KEY = "shadcn.palette.recents";

return baseclass.extend({
  __init__() {
    // Branding and sidebar controls need no menu RPC. Start them while the
    // authoritative tree loads; the sidebar's nav handlers are delegated.
    this.renderSidebarChrome();
    this.initUciIndicator();
    this.initCustomSelects();
    document.dispatchEvent(new Event("shadcn-sidebar-ready"));
    // Package upgrades must discard LuCI's cached menu titles and view paths.
    try {
      const revision = document.body.dataset.assetVersion;
      if (sessionStorage.getItem("shadcn.menu.revision") !== revision) {
        ui.menu.flushCache();
        sessionStorage.setItem("shadcn.menu.revision", revision);
      }
    } catch (e) {
      if (typeof ui.menu.flushCache === "function") ui.menu.flushCache();
    }
    ui.menu.load().then((tree) => {
      this.render(tree);
      this.cacheSidebar();
      window.addEventListener("pagehide", () => this.cacheSidebar());
    });
  },

  initCustomSelects() {
    if (
      window.__shadcnSelectInit ||
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined" ||
      typeof document.createElement !== "function"
    )
      return;
    window.__shadcnSelectInit = true;
    if (!document.getElementById("shadcn-select-styles") && document.head) {
      const style = document.createElement("style");
      style.id = "shadcn-select-styles";
      style.textContent =
        "select.shadcn-select-enhanced{display:none!important}" +
        ".shadcn-select{position:relative;display:inline-flex;max-width:100%;vertical-align:middle}" +
        ".shadcn-select-trigger{display:inline-flex;align-items:center;justify-content:space-between;gap:.5rem;min-width:13.125rem;max-width:100%;padding:.375rem .75rem;border:1px solid var(--input);border-radius:.5rem;background:var(--background);color:var(--foreground);font:400 .875rem/1.25rem inherit;text-align:left;cursor:pointer;box-shadow:none}" +
        "@media(min-width:768px){.shadcn-select-trigger{max-width:25rem}}" +
        ".shadcn-select-trigger:hover{background:var(--muted)}" +
        ".shadcn-select-trigger:focus{outline:none}" +
        ".shadcn-select-trigger:focus-visible,.shadcn-select[data-open='true'] .shadcn-select-trigger{border-color:var(--primary);box-shadow:0 0 0 2px var(--ring)}" +
        ".shadcn-select-trigger:disabled{cursor:not-allowed;opacity:.4}" +
        ".shadcn-select-label{min-width:0;flex:1 1 0%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".shadcn-select-chevron{width:1rem;height:1rem;flex-shrink:0;color:var(--muted-foreground);transition:transform .15s}" +
        ".shadcn-select[data-open='true'] .shadcn-select-chevron{transform:rotate(180deg)}" +
        ".cpe-hero .shadcn-select-trigger,.cpe-connection-filters .shadcn-select-trigger,table .shadcn-select-trigger{min-width:0}" +
        ".shadcn-select-menu{position:fixed;z-index:9999;margin:0;padding:.25rem;max-height:min(18rem,45dvh);list-style:none;overflow-y:auto;border:1px solid var(--border);border-radius:.5rem;background:var(--panel-bg);color:var(--foreground);box-shadow:0 10px 15px -3px rgb(0 0 0/.12)}" +
        ".shadcn-select-option{display:flex;align-items:center;width:100%;min-height:2.25rem;padding:.375rem .75rem;border-radius:.375rem;color:var(--muted-foreground);font-size:.875rem;font-weight:500;cursor:pointer}" +
        ".shadcn-select-option:hover,.shadcn-select-option.is-active:not([aria-selected='true']){background:var(--muted);color:var(--foreground)}" +
        ".shadcn-select-option[aria-selected='true']{background:var(--primary-a15);color:var(--primary)}" +
        ".shadcn-select-option[aria-disabled='true']{pointer-events:none;opacity:.4}" +
        ".shadcn-select-group{padding:.5rem .75rem .25rem;color:var(--muted-foreground);font-size:.75rem;font-weight:600}";
      document.head.appendChild(style);
    }

    let activeClose = null;
    const enhanceMap = new WeakMap();

    const shouldEnhance = (el) => {
      if (!el || el.tagName !== "SELECT") return false;
      if (el.dataset.shadcnEnhanced === "1" || el.dataset.nativeSelect === "1")
        return false;
      if (el.multiple || (el.size && el.size > 1)) return false;
      if (el.closest(".cbi-dropdown")) return false;
      return true;
    };

    const enhanceSelect = (select) => {
      const existing = enhanceMap.get(select);
      if (existing) {
        if (
          select.isConnected &&
          select.nextElementSibling !== existing.wrapper
        ) {
          select.after(existing.wrapper);
        }
        existing.sync();
        return;
      }
      if (!shouldEnhance(select)) return;
      select.dataset.shadcnEnhanced = "1";
      select.classList.add("shadcn-select-enhanced");

      const wrapper = document.createElement("span");
      wrapper.className = "shadcn-select";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "shadcn-select-trigger";
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");

      const labelEl = document.createElement("span");
      labelEl.className = "shadcn-select-label";

      const chevron = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "svg",
      );
      chevron.setAttribute("viewBox", "0 0 24 24");
      chevron.setAttribute("fill", "none");
      chevron.setAttribute("stroke", "currentColor");
      chevron.setAttribute("stroke-width", "2");
      chevron.setAttribute("stroke-linecap", "round");
      chevron.setAttribute("stroke-linejoin", "round");
      chevron.setAttribute("aria-hidden", "true");
      chevron.setAttribute("class", "shadcn-select-chevron");
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path",
      );
      path.setAttribute("d", "m6 9 6 6 6-6");
      chevron.appendChild(path);

      trigger.appendChild(labelEl);
      trigger.appendChild(chevron);
      wrapper.appendChild(trigger);
      select.after(wrapper);

      const sync = () => {
        if (!select.isConnected) {
          wrapper.remove();
          return;
        }
        const opt =
          select.selectedIndex >= 0
            ? select.options[select.selectedIndex]
            : null;
        labelEl.textContent = opt ? opt.textContent : "";
        trigger.disabled = !!select.disabled;
        const isHidden =
          select.hidden ||
          select.style.display === "none" ||
          select.classList.contains("hidden");
        wrapper.hidden = isHidden;
        wrapper.style.display = isHidden ? "none" : "";
        if (select.style.width) wrapper.style.width = select.style.width;
        if (select.style.width) trigger.style.width = "100%";
        else {
          wrapper.style.width = "";
          trigger.style.width = "";
        }
      };

      const P = HTMLSelectElement.prototype;
      for (const k of ["value", "selectedIndex"]) {
        const d = Object.getOwnPropertyDescriptor(P, k);
        if (d)
          Object.defineProperty(select, k, {
            configurable: 1,
            get: () => d.get.call(select),
            set: (v) => {
              d.set.call(select, v);
              sync();
            },
          });
      }

      let menu = null;
      let activeIndex = -1;
      let optionButtons = [];

      const closeMenu = (restoreFocus) => {
        if (!menu) return;
        menu.remove();
        menu = null;
        optionButtons = [];
        activeIndex = -1;
        wrapper.removeAttribute("data-open");
        trigger.setAttribute("aria-expanded", "false");
        document.removeEventListener("pointerdown", onDocPointer, true);
        window.removeEventListener("resize", onViewportChange);
        window.removeEventListener("scroll", onScroll, true);
        if (activeClose === closeMenu) activeClose = null;
        if (restoreFocus) trigger.focus({ preventScroll: true });
      };

      const onDocPointer = (e) => {
        if (wrapper.contains(e.target) || (menu && menu.contains(e.target)))
          return;
        closeMenu(false);
      };

      const onViewportChange = () => closeMenu(false);
      const onScroll = (e) => {
        if (menu && menu.contains(e.target)) return;
        closeMenu(false);
      };

      const setActive = (idx) => {
        if (!optionButtons.length) return;
        const next = Math.max(0, Math.min(optionButtons.length - 1, idx));
        optionButtons.forEach((b, i) =>
          b.classList.toggle("is-active", i === next),
        );
        activeIndex = next;
        optionButtons[next].scrollIntoView({ block: "nearest" });
      };

      const openMenu = () => {
        if (trigger.disabled) return;
        if (menu) {
          closeMenu(false);
          return;
        }
        if (activeClose) activeClose(false);

        menu = document.createElement("ul");
        menu.className = "shadcn-select-menu";
        menu.setAttribute("role", "listbox");
        optionButtons = [];

        const appendOption = (opt) => {
          const li = document.createElement("li");
          li.className = "shadcn-select-option";
          li.setAttribute("role", "option");
          const isSel = opt.selected;
          li.setAttribute("aria-selected", isSel ? "true" : "false");
          if (opt.disabled) li.setAttribute("aria-disabled", "true");
          li.textContent = opt.textContent;
          if (!opt.disabled) {
            const idx = optionButtons.length;
            optionButtons.push(li);
            if (isSel) activeIndex = idx;
            li.addEventListener("click", (e) => {
              e.stopPropagation();
              if (select.value !== opt.value) {
                select.value = opt.value;
                select.dispatchEvent(new Event("input", { bubbles: true }));
                select.dispatchEvent(new Event("change", { bubbles: true }));
              } else {
                sync();
              }
              closeMenu(true);
            });
          }
          menu.appendChild(li);
        };

        Array.from(select.children).forEach((child) => {
          if (child.tagName === "OPTGROUP") {
            const grp = document.createElement("li");
            grp.className = "shadcn-select-group";
            grp.setAttribute("role", "presentation");
            grp.textContent = child.label || "";
            menu.appendChild(grp);
            Array.from(child.children).forEach((opt) => {
              if (opt.tagName === "OPTION") appendOption(opt);
            });
          } else if (child.tagName === "OPTION") {
            appendOption(child);
          }
        });

        const host = select.closest("dialog[open]") || document.body;
        host.appendChild(menu);

        const rect = trigger.getBoundingClientRect();
        const vh = window.innerHeight || document.documentElement.clientHeight;
        const vw = window.innerWidth || document.documentElement.clientWidth;
        const spaceBelow = vh - rect.bottom - 8;
        const spaceAbove = rect.top - 8;
        const menuRect = menu.getBoundingClientRect();
        const openUp =
          spaceBelow < Math.min(menuRect.height, 220) &&
          spaceAbove > spaceBelow;

        menu.style.minWidth = `${Math.max(rect.width, 120)}px`;
        menu.style.maxWidth = `${Math.max(200, vw - 16)}px`;
        menu.style.left = `${Math.max(8, Math.min(rect.left, vw - Math.max(rect.width, menuRect.width) - 8))}px`;
        if (openUp) {
          menu.style.bottom = `${vh - rect.top + 4}px`;
          menu.style.top = "auto";
        } else {
          menu.style.top = `${rect.bottom + 4}px`;
          menu.style.bottom = "auto";
        }

        wrapper.setAttribute("data-open", "true");
        trigger.setAttribute("aria-expanded", "true");
        activeClose = closeMenu;

        if (activeIndex >= 0 && optionButtons[activeIndex]) {
          optionButtons[activeIndex].scrollIntoView({ block: "nearest" });
        }

        document.addEventListener("pointerdown", onDocPointer, true);
        window.addEventListener("resize", onViewportChange);
        window.addEventListener("scroll", onScroll, true);
      };

      trigger.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openMenu();
      });

      trigger.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (menu) {
            e.preventDefault();
            closeMenu(true);
          }
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          if (!menu) openMenu();
          setActive(activeIndex + 1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          if (!menu) openMenu();
          setActive(activeIndex - 1);
        } else if (e.key === "Enter" || e.key === " ") {
          if (menu && activeIndex >= 0 && optionButtons[activeIndex]) {
            e.preventDefault();
            optionButtons[activeIndex].click();
          }
        }
      });

      select.addEventListener("change", sync);

      const selectObserver = new MutationObserver(sync);
      selectObserver.observe(select, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["disabled", "hidden", "style", "class"],
      });

      enhanceMap.set(select, { wrapper, sync, closeMenu, selectObserver });
      sync();
    };

    const scan = (root) => {
      if (!root || !root.querySelectorAll) return;
      if (root.tagName === "SELECT") enhanceSelect(root);
      root.querySelectorAll("select").forEach(enhanceSelect);
    };

    if (document.body) {
      scan(document.body);
      const bodyObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 1) scan(n);
          });
          m.removedNodes.forEach((n) => {
            if (n.nodeType !== 1) return;
            const list =
              n.tagName === "SELECT"
                ? [n]
                : n.querySelectorAll
                  ? Array.from(n.querySelectorAll("select"))
                  : [];
            list.forEach((s) => {
              const info = enhanceMap.get(s);
              if (info && !s.isConnected) {
                info.closeMenu(false);
                info.wrapper.remove();
              }
            });
          });
        }
      });
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    }
  },

  /**
   * Snapshot the rendered sidebar so header.ut can replay it in the first
   * frame of the next navigation (pagehide keeps accordion/scroll current).
   */
  cacheSidebar() {
    // Set by header.ut's delegated logout-click listener.
    if (window.shadcnSuppressSidebarCache) return;
    const sidebar = document.getElementById("sidebar");
    const nav = document.getElementById("sidebar-nav");
    if (!sidebar || !nav) return;
    try {
      sessionStorage.setItem(
        CACHE_KEY,
        JSON.stringify({
          v: 3,
          stamp: document.body.dataset.navStamp,
          html: sidebar.innerHTML,
          scroll: nav.scrollTop || 0,
        }),
      );
    } catch (e) {
      /* storage full/disabled — next page just builds normally */
    }
  },

  _mediaBase() {
    const fromHtml = document.documentElement.getAttribute("data-shadcn-media");
    const side = document.getElementById("sidebar");
    const fromSide = side && side.getAttribute("data-media");
    const raw = fromHtml || fromSide || "/luci-static/shadcn";
    return String(raw).replace(/\/$/, "");
  },

  _sectionIcon(sectionName, size) {
    const key = String(sectionName || "").toLowerCase();
    const icon = ICON_MAP[key] || ICON_MAP.default;
    return this._iconFile(icon, size);
  },

  /** luci-base menu `admin/logout` — render in sidebar footer, not main nav */
  _isLogoutMenuItem(section) {
    const n = String(
      section && section.name != null ? section.name : "",
    ).toLowerCase();
    return n === "logout" || n.endsWith("/logout");
  },

  _iconFile(name, size) {
    const media = this._mediaBase();
    return E("img", {
      src: `${media}/icons/${name}.svg`,
      width: String(size),
      height: String(size),
      alt: "",
      loading: "lazy",
      class: "shadcn-icon",
    });
  },

  /**
   * LuCI root often has one child (admin / 管理权). Sidebar lists that child’s
   * children rather than the single root node itself.
   */
  _resolveMenuBranch(tree) {
    const dp = L.env.dispatchpath || [];
    const rp = L.env.requestpath || [];
    const top = ui.menu.getChildren(tree);
    let branchName = (rp.length && rp[0]) || (dp.length && dp[0]) || "admin";
    let branch = null;

    for (let i = 0; i < top.length; i++) {
      if (top[i].name === branchName) {
        branch = top[i];
        break;
      }
    }

    if (!branch && top.length === 1) {
      branch = top[0];
      branchName = branch.name;
    }

    if (!branch) branch = tree;

    return { branch, branchUrl: branch.name || branchName };
  },

  /**
   * Populates the empty server-rendered #sidebar shell with its chrome.
   */
  renderSidebarChrome() {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar) return;
    if (sidebar.getAttribute("data-shadcn-built") === "1") {
      // Restored from cache — chrome exists; just sync a possibly stale hostname.
      const brand = sidebar.querySelector(".sidebar-brand-text");
      const host = sidebar.getAttribute("data-hostname");
      if (brand && host && brand.textContent !== host) brand.textContent = host;
      return;
    }
    sidebar.setAttribute("data-shadcn-built", "1");

    const media = this._mediaBase();
    const host = sidebar.getAttribute("data-hostname") || "Shadcn";

    while (sidebar.firstChild) sidebar.removeChild(sidebar.firstChild);

    sidebar.appendChild(
      E("div", { class: "sidebar-header" }, [
        E(
          "a",
          {
            class: "sidebar-brand",
            href: "/",
            click: (e) => {
              if (
                document.documentElement.getAttribute(
                  "data-sidebar-collapsed",
                ) === "true"
              ) {
                e.preventDefault();
                const btn = document.getElementById("sidebar-toggle-btn");
                if (btn) btn.click();
              }
            },
          },
          [
            E("span", { class: "sidebar-logo-wrap" }, [
              E("img", {
                class: "sidebar-logo",
                src: `${media}/images/logo.svg`,
                alt: "Shadcn",
                width: "24",
                height: "24",
              }),
              E(
                "span",
                { class: "sidebar-logo-expand", "aria-hidden": "true" },
                [
                  (() => {
                    const svg = document.createElementNS(
                      "http://www.w3.org/2000/svg",
                      "svg",
                    );
                    svg.setAttribute("width", "15");
                    svg.setAttribute("height", "15");
                    svg.setAttribute("viewBox", "0 0 24 24");
                    svg.setAttribute("fill", "none");
                    svg.setAttribute("stroke", "#ffffff");
                    svg.setAttribute("stroke-width", "2");
                    svg.setAttribute("stroke-linecap", "round");
                    svg.setAttribute("stroke-linejoin", "round");
                    svg.innerHTML =
                      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="m14 9 3 3-3 3"/>';
                    return svg;
                  })(),
                ],
              ),
            ]),
            E("span", { class: "sidebar-brand-text" }, [host]),
          ],
        ),
        E(
          "button",
          {
            id: "sidebar-toggle-btn",
            class: "sidebar-toggle",
            type: "button",
            "aria-label": _("Navigation"),
          },
          [
            E("span", { class: "icon-collapse" }, [
              this._iconFile("panel-left-close", 16),
            ]),
            E("span", { class: "icon-expand" }, [
              this._iconFile("panel-left-open", 16),
            ]),
          ],
        ),
      ]),
    );

    sidebar.appendChild(E("nav", { class: "sidebar-nav", id: "sidebar-nav" }));

    sidebar.appendChild(
      E("div", { class: "sidebar-footer", id: "sidebar-footer", hidden: "" }),
    );
  },

  render(tree) {
    const { branch, branchUrl } = this._resolveMenuBranch(tree);
    this.tree = tree;
    this.branch = branch;
    this.branchUrl = branchUrl;

    this.renderSidebarNav(branch, branchUrl);
    this.renderBreadcrumb(branch, branchUrl);
    this.initPalette(branch, branchUrl);
    this.renderTabs(tree);
  },

  renderTabs(tree) {
    const dp = L.env.dispatchpath || [];
    const tab = document.getElementById("tabmenu");
    if (tab) {
      tab.innerHTML = "";
      tab.style.display = "none";
    }

    let node = tree;
    let url = "";
    if (dp.length >= 3) {
      for (var i = 0; i < 3 && node; i++) {
        const key = dp[i];
        if (!node.children || !node.children[key]) break;
        node = node.children[key];
        url = url + (url ? "/" : "") + key;
      }
      if (node) this.renderTabMenu(node, url);
    }
  },

  // Re-marks the sidebar, crumb and tabs from L.env after a same-document
  // navigation (router-shadcn.js). The sidebar keeps its DOM; only the
  // active highlight moves — the same longest-link-prefix rule header.ut's
  // pre-paint replay applies to the cached markup.
  syncRoute() {
    if (!this.tree) return;

    const sidebar = document.getElementById("sidebar");
    if (sidebar) {
      sidebar
        .querySelectorAll(".active")
        .forEach((el) => el.classList.remove("active"));

      const path = new URL(
        L.url(...(L.env.dispatchpath || []).slice(0, 3)),
        location.href,
      ).pathname;
      let best = null;
      let bestLen = -1;
      sidebar
        .querySelectorAll(
          "a.sidebar-sub-link, a.sidebar-nav-parent, a.sidebar-logout",
        )
        .forEach((a) => {
          const p = a.pathname;
          if ((path === p || path.startsWith(p + "/")) && p.length > bestLen) {
            best = a;
            bestLen = p.length;
          }
        });

      if (best) {
        const sub = best.closest(".sidebar-sub-item");
        if (sub) {
          sub.classList.add("active");
          const acc = best.closest(".sidebar-accordion-item");
          if (acc) {
            acc.classList.add("active");
            if (sidebar.getAttribute("data-collapsed") !== "true") {
              sidebar
                .querySelectorAll(".sidebar-accordion-item")
                .forEach((item) =>
                  item.setAttribute(
                    "data-open",
                    item === acc ? "true" : "false",
                  ),
                );
            }
          }
        } else if (best.classList.contains("sidebar-logout")) {
          best.classList.add("active");
        } else {
          best.closest(".sidebar-nav-item")?.classList.add("active");
          sidebar
            .querySelectorAll(".sidebar-accordion-item")
            .forEach((item) => item.setAttribute("data-open", "false"));
        }
      }
    }

    this.renderBreadcrumb(this.branch, this.branchUrl);
    this.renderTabs(this.tree);
  },

  closeSurfaces() {
    this.closePalette();
    window.ShadcnSidebar?.closeDrawer?.();
    window.ShadcnSidebar?._hideCollapsedPopover?.();
  },

  /**
   * Two levels under the active branch (e.g. admin): 状态 → 概览…
   * Capped at l <= 2; anything deeper renders in #tabmenu.
   */
  renderSidebarNav(branch, branchUrl) {
    const nav = document.getElementById("sidebar-nav");
    const foot = document.getElementById("sidebar-footer");
    if (!nav) return;

    const children = ui.menu.getChildren(branch);
    const dp = L.env.dispatchpath || [];

    // If header.ut replayed the cached sidebar, this rebuild is a silent
    // refresh — keep the user's accordion/scroll state instead of resetting
    // to the default (active section open, scrolled to top).
    const restored =
      document
        .getElementById("sidebar")
        ?.getAttribute("data-shadcn-restored") === "1";
    const openSections = restored
      ? Array.from(
          nav.querySelectorAll('.sidebar-accordion-item[data-open="true"]'),
          (el) => el.getAttribute("data-section"),
        )
      : null;
    const savedScrollTop = restored ? nav.scrollTop : 0;
    const activeLeaf = children.some(
      (section) =>
        section.name === dp[1] && ui.menu.getChildren(section).length === 0,
    );

    nav.innerHTML = "";
    if (foot) {
      foot.innerHTML = "";
      foot.hidden = true;
    }

    const order = ["cpe", "modem", "status", "network", "vpn", "system"];
    const rank = (section) => {
      const index = order.indexOf(section.name);
      return index < 0 ? order.length : index;
    };
    const ordered = children
      .slice()
      .sort((a, b) => menuGroup(a) - menuGroup(b) || rank(a) - rank(b));
    let group = -1;
    const labels = ["5G CPE", _("Network"), _("System")];
    ordered.forEach((section) => {
      if (this._isLogoutMenuItem(section) && foot) {
        const isActive = dp[1] == section.name;
        const iconEl = this._sectionIcon(section.name, 18);
        foot.appendChild(
          E(
            "a",
            {
              class: "sidebar-logout" + (isActive ? " active" : ""),
              href: L.url(branchUrl, section.name),
              "aria-label": _(section.title),
              onclick: () => {
                if (window.ShadcnSidebar && window.ShadcnSidebar.closeDrawer) {
                  window.ShadcnSidebar.closeDrawer();
                }
              },
            },
            [
              E("span", { class: "sidebar-icon", "aria-hidden": "true" }, [
                iconEl,
              ]),
              E("span", { class: "sidebar-label" }, [_(section.title)]),
            ],
          ),
        );
        foot.hidden = false;
        return;
      }

      if (group !== menuGroup(section)) {
        group = menuGroup(section);
        nav.appendChild(
          E("div", { class: "sidebar-section-label" }, labels[group]),
        );
      }
      const subs = ui.menu.getChildren(section);
      const isActive = dp[1] == section.name;
      const iconEl = this._sectionIcon(section.name, 18);

      if (subs.length === 0) {
        nav.appendChild(
          E(
            "div",
            { class: "sidebar-nav-item" + (isActive ? " active" : "") },
            [
              E(
                "a",
                {
                  class: "sidebar-nav-parent no-sub",
                  href: L.url(branchUrl, section.name),
                  onclick: () => {
                    if (
                      window.ShadcnSidebar &&
                      window.ShadcnSidebar.closeDrawer
                    ) {
                      window.ShadcnSidebar.closeDrawer();
                    }
                  },
                },
                [
                  E("span", { class: "sidebar-icon", "aria-hidden": "true" }, [
                    iconEl,
                  ]),
                  E("span", { class: "sidebar-label" }, [_(section.title)]),
                ],
              ),
            ],
          ),
        );
        return;
      }

      const item = E(
        "div",
        {
          class: "sidebar-accordion-item" + (isActive ? " active" : ""),
          "data-open": isActive ? "true" : "false",
          "data-section": section.name,
        },
        [
          E("button", { class: "sidebar-nav-parent", type: "button" }, [
            E("span", { class: "sidebar-icon", "aria-hidden": "true" }, [
              iconEl,
            ]),
            E("span", { class: "sidebar-label" }, [_(section.title)]),
            E("span", { class: "sidebar-chevron", "aria-hidden": "true" }, [
              this._iconFile("chevron-down", 18),
            ]),
          ]),
          E("div", { class: "sidebar-accordion-sub" }, [
            E(
              "ul",
              { class: "sidebar-sub-list" },
              subs.map((page) => {
                const isPageActive = isActive && dp[2] == page.name;
                return E(
                  "li",
                  {
                    class: "sidebar-sub-item" + (isPageActive ? " active" : ""),
                  },
                  [
                    E(
                      "a",
                      {
                        class: "sidebar-sub-link",
                        href: L.url(branchUrl, section.name, page.name),
                        onclick: () => {
                          if (
                            window.ShadcnSidebar &&
                            window.ShadcnSidebar.closeDrawer
                          ) {
                            window.ShadcnSidebar.closeDrawer();
                          }
                        },
                      },
                      [_(page.title)],
                    ),
                  ],
                );
              }),
            ),
          ]),
        ],
      );

      nav.appendChild(item);
    });

    if (restored) {
      nav.querySelectorAll(".sidebar-accordion-item").forEach((item) => {
        item.setAttribute(
          "data-open",
          !activeLeaf &&
            openSections.includes(item.getAttribute("data-section"))
            ? "true"
            : "false",
        );
      });
      nav.scrollTop = savedScrollTop;
    }
  },

  /**
   * Command palette (⌘K), replaces the C1 topbar route search. One panel
   * serves navigation (the same two-level model the sidebar renders) and
   * the ">" command scope — theme modes plus logout; the modes are the
   * only UI able to return to 'device' once the header toggle has written
   * an explicit mode.
   * DOM is built lazily on first open; page load binds one trigger click
   * and one keydown listener.
   * Translation caveat: the dispatcher load_catalog()s the whole
   * /usr/lib/lua/luci/i18n dir into one flat table, so a msgid resolves
   * only if some *installed* package defines it. The theme ships no
   * catalog, so every string here is an existing msgid: luci-base ones
   * are guaranteed, and 'Type to filter…' comes from
   * luci-app-package-manager, a dependency of the default luci
   * collection. Light/Dark are the sole holdouts — no LuCI pot defines
   * them, so they stay English until someone gives the theme a po.
   */
  initPalette(branch, branchUrl) {
    const trigger = document.getElementById("cmdk-trigger");
    if (!trigger || this.palIndex) return;

    this.palIndex = [];
    this.palAliases = {};
    ui.menu.getChildren(branch).forEach((section) => {
      const subs = ui.menu.getChildren(section);
      if (subs.length === 0) {
        this.palIndex.push({
          title: _(section.title),
          group: null,
          icon: section.name,
          path: `${branchUrl}/${section.name}`,
          href: L.url(branchUrl, section.name),
          isLogout: this._isLogoutMenuItem(section),
        });
        return;
      }
      subs.forEach((page) => {
        const title = _(page.title);
        const group = _(section.title);
        const path = `${branchUrl}/${section.name}/${page.name}`;
        // The raw node: getChildren() hands out alias nodes carrying their
        // target's children, which would hide an alias parent's tabs.
        const node = section.children?.[page.name] ?? {};
        const tabs = ui.menu.getChildren(node);
        const type = node.action?.type;
        const target =
          type === "alias"
            ? node.action.path.replace(`${path}/`, "")
            : type === "firstchild" &&
              tabs.find((tab) => !tab.firstchild_ineligible)?.name;

        // A parent that only redirects to one of its tabs is that tab: its
        // row gives way to the tabs, and its path (stored by older recents)
        // resolves to where it redirects.
        if (tabs.some((tab) => tab.name === target))
          this.palAliases[path] = `${path}/${target}`;
        else
          this.palIndex.push({
            title,
            group,
            icon: section.name,
            path,
            href: L.url(branchUrl, section.name, page.name),
            isLogout: false,
          });

        tabs.forEach((tab) =>
          this.palIndex.push({
            title: _(tab.title),
            parent: title,
            group,
            icon: section.name,
            path: `${path}/${tab.name}`,
            href: L.url(branchUrl, section.name, page.name, tab.name),
            isLogout: false,
          }),
        );
      });
    });

    // luci-base carries no mode msgids, so the labels borrow
    // luci-app-aurora-config's already-translated "Light Mode"/"Dark Mode" —
    // matching its msgids verbatim is what makes the palette follow the UI
    // language wherever the config app is installed, and they fall back to
    // English where it isn't.
    this.palModes = [
      { mode: "light", title: _("Light Mode"), iconFile: "sun" },
      { mode: "dark", title: _("Dark Mode"), iconFile: "moon" },
      { mode: "device", title: _("Automatic"), iconFile: "monitor" },
    ];

    const isMac = /Mac|iP(ad|hone|od)/.test(navigator.platform);
    trigger.setAttribute("aria-keyshortcuts", isMac ? "Meta+K" : "Control+K");
    trigger.addEventListener("click", () => this.openPalette());

    document.addEventListener("keydown", (e) => {
      // An IME swallows these keys while composing; keyCode 229 covers
      // engines that don't set isComposing on the trailing keydown.
      if (e.isComposing || e.keyCode === 229) return;
      // Only the advertised shortcut — ⌘K on Mac, Ctrl+K elsewhere — so
      // macOS Ctrl+K (kill-to-end-of-line in text fields) keeps working.
      if (
        (isMac ? e.metaKey : e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key || "").toLowerCase() === "k"
      ) {
        e.preventDefault();
        if (this.palOverlay && !this.palOverlay.hidden) this.closePalette();
        else this.openPalette();
      } else if (
        e.key === "Escape" &&
        this.palOverlay &&
        !this.palOverlay.hidden
      ) {
        this.closePalette();
      }
    });
  },

  openPalette() {
    if (!this.palOverlay) this._buildPalette();
    // Remember what had focus so closing returns the caret where the user
    // left it — ⌘K can fire from anywhere, not just the trigger.
    const from = document.activeElement;
    this.palReturn =
      from && from !== document.body && !this.palOverlay.contains(from)
        ? from
        : null;
    this.palOverlay.hidden = false;
    this._renderPalette();
    this.palInput.focus();
    this.palInput.select();
  },

  closePalette() {
    if (!this.palOverlay || this.palOverlay.hidden) return;
    this.palOverlay.hidden = true;
    this.palInput.value = "";
    // Hand focus back so a ⌘K → esc round-trip doesn't strand the caret.
    const back = this.palReturn || document.getElementById("cmdk-trigger");
    this.palReturn = null;
    if (back && back.isConnected) back.focus();
  },

  _buildPalette() {
    this.palInput = E("input", {
      class: "cmdk-input",
      type: "text",
      placeholder: _("Type to filter…"),
      // A placeholder is not an accessible name — it is dropped once the
      // field has text. Same msgid as the placeholder, so no new string.
      "aria-label": _("Type to filter…"),
      // Combobox pattern: focus stays in this field the whole time, so the
      // row that ↑/↓ and Enter act on is named by aria-activedescendant
      // rather than by moving focus onto it.
      role: "combobox",
      "aria-expanded": "true",
      "aria-controls": "cmdk-list",
      "aria-autocomplete": "list",
      autocomplete: "off",
      spellcheck: "false",
      enterkeyhint: "go",
    });
    this.palInput.addEventListener("input", () => this._renderPalette());
    this.palInput.addEventListener("keydown", (e) => {
      // Mid-composition these keys belong to the IME: Enter commits the
      // buffer and arrows move inside the candidate list.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        this._palMove(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.palList.querySelector(".is-selected")?.click();
      }
    });

    const clear = E("button", {
      class: "cmdk-clear",
      type: "button",
      "aria-label": _("Clear"),
    });
    clear.addEventListener("click", () => {
      this.palInput.value = "";
      this._renderPalette();
      this.palInput.focus();
    });

    const cancel = E("button", { class: "cmdk-cancel", type: "button" }, [
      _("Cancel"),
    ]);
    cancel.addEventListener("click", () => this.closePalette());

    this.palList = E("div", {
      id: "cmdk-list",
      class: "cmdk-list",
      role: "listbox",
      "aria-label": _("Navigation"),
    });
    // mousemove, not mouseover: scrollIntoView() slides rows under a
    // stationary pointer, which fires mouseover and would snap the
    // selection back to whatever the mouse happens to rest on.
    this.palList.addEventListener("mousemove", (e) => {
      const row = e.target?.closest?.(".cmdk-row");
      if (row && !row.classList.contains("is-selected")) this._palSelect(row);
    });

    // All four labels are luci-base msgids, so they are always localized.
    const footer = E("div", { class: "cmdk-footer" }, [
      E("span", { class: "cmdk-hint" }, [
        E("kbd", {}, ["↑"]),
        E("kbd", {}, ["↓"]),
        _("Select"),
      ]),
      E("span", { class: "cmdk-hint" }, [E("kbd", {}, ["↵"]), _("OK")]),
      E("span", { class: "cmdk-hint" }, [E("kbd", {}, [">"]), _("Command")]),
      E("span", { class: "cmdk-hint cmdk-hint-close" }, [
        E("kbd", {}, ["esc"]),
        _("Close"),
      ]),
    ]);

    const panel = E(
      "div",
      {
        class: "cmdk-panel",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": _("Navigation"),
      },
      [
        E("div", { class: "cmdk-inputrow" }, [this.palInput, clear, cancel]),
        this.palList,
        footer,
      ],
    );

    // aria-modal states the intent but does not stop Tab from walking into
    // the obscured page. Rows sit outside the tab order (tabindex -1), so
    // the cycle is just the input row's controls — Clear stays away while
    // the field is empty and Cancel is <md-only, hence offsetParent.
    panel.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      const ring = [this.palInput, clear, cancel].filter(
        (el) => el.offsetParent !== null,
      );
      if (!ring.length) return;
      e.preventDefault();
      const at = ring.indexOf(document.activeElement);
      ring[(at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length].focus();
    });

    this.palOverlay = E("div", { id: "cmdk-overlay", hidden: "" }, [panel]);
    this.palOverlay.addEventListener("pointerdown", (e) => {
      if (e.target === this.palOverlay) this.closePalette();
    });
    document.body.appendChild(this.palOverlay);
  },

  /**
   * localStorage can be unavailable (privacy modes) or hold anything after
   * a downgrade — both read as "no history". No size cap: dedupe bounds the
   * list by the pages actually visited, i.e. the menu's own scale.
   */
  _palReadRecents() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENTS_KEY));
      if (!Array.isArray(list)) return [];
      return [
        ...new Set(
          list
            .filter((path) => typeof path === "string")
            .map((path) => this.palAliases?.[path] ?? path),
        ),
      ];
    } catch (e) {
      return [];
    }
  },

  _palRecordRecent(path) {
    try {
      localStorage.setItem(
        RECENTS_KEY,
        JSON.stringify([
          path,
          ...this._palReadRecents().filter((kept) => kept !== path),
        ]),
      );
    } catch (e) {
      // History is decorative; a sealed or full store just means none.
    }
  },

  /**
   * Pure LRU browse order: every visited page floats above the untouched
   * ones, so long use converges on a fully most-recently-used list while
   * unvisited pages keep menu order below (the sort is spec-stable). Paths
   * that vanished from the menu drop out. Logout is a command, not a
   * destination: it stays out of the browse list entirely and rides ">"
   * instead (see _renderPalette) — but a typed query still reaches it.
   */
  _palBrowsePages() {
    const recents = this._palReadRecents().filter((path) =>
      this.palIndex.some((page) => page.path === path && !page.isLogout),
    );
    const rank = (page) => {
      const at = recents.indexOf(page.path);
      return at < 0 ? 0 : recents.length - at;
    };
    return this.palIndex
      .filter((page) => !page.isLogout)
      .sort((a, b) => rank(b) - rank(a));
  },

  _renderPalette() {
    const trimmed = this.palInput.value.trimStart();
    const cmdOnly = trimmed.startsWith(">");
    const q = (cmdOnly ? trimmed.slice(1) : trimmed).trim().toLowerCase();
    const themeNow = localStorage.getItem("shadcn.theme") || "device";

    let rows;
    if (q) {
      const hits = [];
      // ">" scopes to command rows — the theme modes plus logout.
      const pool = cmdOnly
        ? this.palIndex.filter((page) => page.isLogout)
        : this.palIndex;
      pool.forEach((page) => {
        const m = this._palScore(
          q,
          page.title,
          page.path,
          page.group,
          page.parent,
        );
        if (m)
          hits.push({
            score: m.score,
            node: this._palPageRow(
              page,
              m.ranges,
              m.groupRanges,
              m.parentRanges,
            ),
          });
      });
      this.palModes.forEach((cmd) => {
        const m = this._palScore(q, cmd.title, `theme ${cmd.mode}`);
        if (m)
          hits.push({
            score: m.score,
            node: this._palModeRow(cmd, themeNow, m.ranges),
          });
      });
      hits.sort((a, b) => b.score - a.score);
      rows = hits.map((h) => h.node);
    } else {
      rows = [];
      if (!cmdOnly) {
        // Everything above Design is navigation — a "Navigation" heading
        // restated the obvious and was dropped with the per-row breadcrumb.
        this._palBrowsePages().forEach((page) =>
          rows.push(this._palPageRow(page, null)),
        );
      }
      // role=presentation: a listbox owns options, and this heading is
      // decoration — it just fences the theme commands off the page rows.
      rows.push(
        E("div", { class: "cmdk-group", role: "presentation" }, [_("Design")]),
      );
      this.palModes.forEach((cmd) =>
        rows.push(this._palModeRow(cmd, themeNow, null)),
      );
      // Logout rides ">" only, last after the modes — a command, not a
      // destination (mirrors luci-theme-aurora's palette).
      if (cmdOnly) {
        const logout = this.palIndex.find((page) => page.isLogout);
        if (logout) rows.push(this._palPageRow(logout, null));
      }
    }

    if (!rows.length)
      rows = [
        E("div", { class: "cmdk-empty", role: "presentation" }, [
          _("No entries available"),
        ]),
      ];

    this.palList.replaceChildren(...rows);
    this.palList.scrollTop = 0;
    // aria-activedescendant points at an id, and the list is rebuilt on
    // every keystroke, so hand out ids fresh alongside the rows.
    const built = this.palList.querySelectorAll(".cmdk-row");
    built.forEach((row, i) => (row.id = `cmdk-row-${i}`));
    if (built.length) this._palSelect(built[0]);
    else this.palInput.removeAttribute("aria-activedescendant");
  },

  _palPageRow(page, ranges, groupRanges, parentRanges) {
    // Title leads, the section label is demoted to small type on the right
    // edge — same row anatomy as luci-theme-aurora's palette, so the two
    // themes stay legible side by side. The dispatch path is matchable but
    // no longer rendered: it earned its keep as orientation, not as a
    // per-row caption. tabindex -1: rows are reached with ↑/↓, which keeps
    // the panel's tab cycle short enough to contain (see _buildPalette).
    // option/aria-selected is how that selection reaches assistive tech.
    const row = E(
      "a",
      {
        class: "cmdk-row",
        href: page.href,
        role: "option",
        "aria-selected": "false",
        tabindex: "-1",
      },
      [
        this._sectionIcon(page.icon, 15),
        E(
          "span",
          { class: "cmdk-title" },
          // A tab named after its parent is the page the parent opens.
          page.parent && page.parent !== page.title
            ? [
                E(
                  "span",
                  { class: "cmdk-parent" },
                  this._palMark(page.parent, parentRanges),
                ),
                E(
                  "span",
                  { class: "cmdk-label" },
                  this._palMark(page.title, ranges),
                ),
              ]
            : this._palMark(page.title, ranges),
        ),
        page.group
          ? E(
              "span",
              { class: "cmdk-group-name" },
              this._palMark(page.group, groupRanges),
            )
          : "",
      ],
    );
    if (page.isLogout)
      row.addEventListener("click", () => {
        // Same contract as header.ut's delegated a.sidebar-logout listener:
        // logging out drops the cached sidebar and suppresses re-caching.
        window.shadcnSuppressSidebarCache = true;
        try {
          sessionStorage.removeItem("shadcn.sidebar.cache");
        } catch (e) {}
      });
    else
      // Remember the pick, then let the click navigate (router or full
      // load) untouched.
      row.addEventListener("click", () => this._palRecordRecent(page.path));
    return row;
  },

  _palModeRow(cmd, themeNow, ranges) {
    const active = themeNow === cmd.mode;
    const row = E(
      "button",
      {
        class: "cmdk-row cmdk-cmd",
        type: "button",
        role: "option",
        "aria-selected": "false",
        tabindex: "-1",
        "data-mode": cmd.mode,
      },
      [
        this._iconFile(cmd.iconFile, 15),
        E("span", { class: "cmdk-title" }, this._palMark(cmd.title, ranges)),
        active ? E("span", { class: "cmdk-check", "aria-hidden": "true" }) : "",
      ],
    );
    row.addEventListener("click", () => {
      window.ShadcnSidebar?.applyTheme?.(cmd.mode);
      // Palette stays open: the ✓ moves and the skin flips live. The list
      // is rebuilt, so re-select this command — the selection must not
      // snap back to the first row after an Enter.
      this._renderPalette();
      // A mouse click focuses the button, which the rebuild above then
      // discards, stranding focus on <body> outside the panel's tab cycle.
      // Focus belongs in the field anyway — that is where Enter is read.
      this.palInput.focus();
      const again = this.palList.querySelector(
        `.cmdk-row[data-mode="${cmd.mode}"]`,
      );
      if (again) this._palSelect(again);
    });
    return row;
  },

  /**
   * Subsequence scorer: every query char must appear in order; consecutive
   * runs and word/segment starts weigh extra. Title hits rank first, then a
   * tab's parent — scored alone so its tabs tie and keep menu order, or
   * paired with the title when the query splits on a space — then the
   * section label, then the language-neutral path, where each query word
   * (split on spaces or "/") lands inside one segment, in path order, so a
   * lone word can't scatter across segments. Title, parent and label hits
   * highlight the field they matched; a path hit ranks without highlighting.
   */
  _palScore(q, title, path, group, parent) {
    const t = this._palSub(q, title.toLowerCase());
    if (t) return { score: t.score + 10, ranges: t.ranges, groupRanges: null };
    if (parent) {
      const low = parent.toLowerCase();
      const pt = this._palSub(q, low);
      if (pt)
        return {
          score: pt.score + 7,
          ranges: null,
          groupRanges: null,
          parentRanges: pt.ranges,
        };
      const words = q.split(/\s+/);
      for (let i = 1; i < words.length; i++) {
        const head = this._palSub(words.slice(0, i).join(" "), low);
        const tail =
          head && this._palSub(words.slice(i).join(" "), title.toLowerCase());
        if (tail)
          return {
            score: head.score + tail.score + 7,
            ranges: tail.ranges,
            groupRanges: null,
            parentRanges: head.ranges,
          };
      }
    }
    // On a localized instance the section label is the only group name the
    // user ever sees: querying the translated 'Network' must reach its rows.
    const g = group ? this._palSub(q, group.toLowerCase()) : null;
    if (g) return { score: g.score + 5, ranges: null, groupRanges: g.ranges };
    const p = this._palPath(q, String(path || "").toLowerCase());
    return p ? { score: p.score, ranges: null, groupRanges: null } : null;
  },

  _palPath(q, low) {
    const words = q.split(/[\s/]+/).filter(Boolean);
    const segments = low.split("/");
    let at = 0;
    let score = 0;
    for (const word of words) {
      let hit = null;
      for (; at < segments.length; at++) {
        hit = this._palSub(word, segments[at]);
        if (hit) break;
      }
      if (!hit) return null;
      score += hit.score;
    }
    return words.length ? { score } : null;
  },

  _palSub(q, low) {
    let ti = 0;
    let score = 0;
    let run = 0;
    const ranges = [];
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi];
      if (c === " ") {
        run = 0;
        continue;
      }
      const at = low.indexOf(c, ti);
      if (at < 0) return null;
      run = at === ti && qi > 0 ? run + 1 : 1;
      score +=
        run + (at === 0 || low[at - 1] === " " || low[at - 1] === "/" ? 3 : 0);
      if (ranges.length && ranges[ranges.length - 1][1] === at)
        ranges[ranges.length - 1][1] = at + 1;
      else ranges.push([at, at + 1]);
      ti = at + 1;
    }
    return { score: score - low.length * 0.02, ranges };
  },

  _palMark(title, ranges) {
    // Case folding can change string length ("İ" → "i̇"), skewing offsets
    // into the original — skip highlighting rather than mis-slice.
    if (!ranges || title.toLowerCase().length !== title.length) return [title];
    const out = [];
    let last = 0;
    ranges.forEach(([a, b]) => {
      if (a > last) out.push(title.slice(last, a));
      out.push(E("mark", {}, [title.slice(a, b)]));
      last = b;
    });
    if (last < title.length) out.push(title.slice(last));
    return out;
  },

  _palSelect(row) {
    const prev = this.palList.querySelector(".is-selected");
    if (prev) {
      prev.classList.remove("is-selected");
      prev.setAttribute("aria-selected", "false");
    }
    row.classList.add("is-selected");
    row.setAttribute("aria-selected", "true");
    this.palInput.setAttribute("aria-activedescendant", row.id);
  },

  _palMove(delta) {
    const rows = [...this.palList.querySelectorAll(".cmdk-row")];
    if (!rows.length) return;
    const current = rows.findIndex((r) => r.classList.contains("is-selected"));
    const next = rows[(current + delta + rows.length) % rows.length];
    this._palSelect(next);
    next.scrollIntoView({ block: "nearest" });
  },

  renderBreadcrumb(branch, branchUrl) {
    const crumb = document.getElementById("topbar-breadcrumb");
    if (!crumb) return;

    crumb.innerHTML = "";

    const dp = L.env.dispatchpath || [];
    const activeSection = dp[1] || "";
    const activePage = dp[2] || "";

    const ch = branch.children || {};
    const sectionNode = ch[activeSection];
    const pageNode =
      sectionNode && sectionNode.children
        ? sectionNode.children[activePage]
        : null;

    if (sectionNode) {
      crumb.appendChild(
        E("span", { class: "breadcrumb-item" }, [_(sectionNode.title)]),
      );
    }
    if (pageNode) {
      crumb.appendChild(
        E("span", { class: "breadcrumb-sep" }, [
          this._iconFile("chevron-right", 14),
        ]),
      );
      crumb.appendChild(
        E("span", { class: "breadcrumb-item active" }, [_(pageNode.title)]),
      );
    }
  },

  /** Recursive tab rows for menu levels below the sidebar’s two. */
  renderTabMenu(tree, url, level) {
    const container = document.getElementById("tabmenu");
    if (!container) return;

    const l = (level || 0) + 1;
    const ul = E("ul", { class: "tabs" });
    const children = ui.menu.getChildren(tree);
    let activeNode = null;

    if (children.length === 0) return;

    const dp = L.env.dispatchpath || [];

    children.forEach((child) => {
      const isActive = dp[l + 2] == child.name;
      const activeClass = isActive ? " active" : "";
      const className = "tabmenu-item-%s %s".format(child.name, activeClass);

      ul.appendChild(
        E("li", { class: className }, [
          E("a", { href: L.url(url, child.name) }, [_(child.title)]),
        ]),
      );

      if (isActive) activeNode = child;
    });

    container.appendChild(ul);
    container.style.display = "";

    if (activeNode)
      this.renderTabMenu(activeNode, url + "/" + activeNode.name, l);

    return ul;
  },

  initUciIndicator() {
    const original = ui.changes && ui.changes.setIndicator;
    if (!original) return;
    ui.changes.setIndicator = function (n) {
      original.call(this, n);
      document
        .querySelectorAll('[data-indicator="uci-changes"]')
        .forEach((el) => {
          el.setAttribute("data-count", n || 0);
        });
    };
  },
});
