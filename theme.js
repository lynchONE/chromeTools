/* 全局外观模式（跟随系统 / 浅色 / 深色）无闪烁初始化与跨页面同步 */
(() => {
  const STORAGE_KEY = "quiet-play:appearance";
  const VALID = ["auto", "light", "dark"];
  const LABELS = { auto: "自动", light: "浅色", dark: "深色" };
  const TITLES = {
    auto: "当前外观：跟随系统（点击切换为浅色）",
    light: "当前外观：浅色模式（点击切换为深色）",
    dark: "当前外观：深色模式（点击切换为跟随系统）"
  };
  const ICONS = {
    auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4M7 21h10"/></svg>',
    light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77"/></svg>',
    dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 14.4A8.5 8.5 0 1 1 9.6 3.8a6.8 6.8 0 0 0 10.6 10.6Z"/></svg>'
  };

  let current = "auto";
  const buttons = new Set();

  function normalize(mode) {
    return VALID.includes(mode) ? mode : "auto";
  }

  function renderButtons() {
    for (const btn of buttons) {
      const compact = btn.dataset.appearanceCompact === "true";
      const label = btn.classList.contains("sidebar-appearance") ? ["跟随系统", "浅色模式", "深色模式"][VALID.indexOf(current)] : LABELS[current];
      btn.innerHTML = compact
        ? ICONS[current]
        : `${ICONS[current]}<span>${label}</span>`;
      btn.title = TITLES[current];
      btn.setAttribute("aria-label", TITLES[current]);
    }
  }

  function apply(mode) {
    current = normalize(mode);
    document.documentElement.dataset.appearance = current;
    try {
      localStorage.setItem(STORAGE_KEY, current);
    } catch { /* 忽略 */ }
    renderButtons();
  }

  // 立即从 localStorage 读取避免首次渲染闪烁
  try {
    apply(localStorage.getItem(STORAGE_KEY) || "auto");
  } catch {
    apply("auto");
  }

  async function setMode(mode) {
    const next = normalize(mode);
    apply(next);
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ [STORAGE_KEY]: next }).catch(() => {});
    }
  }

  function cycleMode() {
    const idx = (VALID.indexOf(current) + 1) % VALID.length;
    return setMode(VALID[idx]);
  }

  function bindAll() {
    for (const btn of document.querySelectorAll("[data-appearance-toggle]")) {
      if (buttons.has(btn)) continue;
      buttons.add(btn);
      btn.addEventListener("click", () => { void cycleMode(); });
    }
    renderButtons();
  }

  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    chrome.storage.local.get(STORAGE_KEY).then(res => {
      if (res && typeof res[STORAGE_KEY] === "string") {
        apply(res[STORAGE_KEY]);
      }
    }).catch(() => {});

    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes[STORAGE_KEY]) {
        apply(changes[STORAGE_KEY].newValue);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindAll, { once: true });
  } else {
    bindAll();
  }

  window.quietTheme = {
    getMode: () => current,
    setMode,
    cycleMode,
    bindAll
  };
})();
