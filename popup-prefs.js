/* 弹窗分页导航与各功能内联配置（阅读偏好 / 搞鸡 / 纪念币定时 / 本站状态） */

const popupTabKey = "quiet-play:popup-tab";
const readerSettingsKey = "quiet-play:reader-settings";

/* ---------- 分页导航 ---------- */
function switchTab(name) {
  const tabs = document.querySelectorAll(".nav-item[data-tab]");
  if (![...tabs].some(tab => tab.dataset.tab === name)) name = "home";
  for (const tab of tabs) {
    tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
    tab.tabIndex = tab.dataset.tab === name ? 0 : -1;
  }
  for (const pane of document.querySelectorAll(".pane[data-pane]")) {
    pane.hidden = pane.dataset.pane !== name;
  }
  const selected = document.querySelector(".nav-item[aria-selected='true']");
  document.querySelector("#detail-bar").hidden = name === "home";
  document.querySelector("#detail-site").hidden = !["video", "address", "purify"].includes(name);
  document.querySelector("#checkin-project-count").hidden = name !== "checkin";
  document.querySelector("#detail-title").textContent = selected.querySelector(".nav-label").textContent;
  document.querySelector(".panes").scrollTop = 0;
  if (document.activeElement.closest("[hidden]")) selected.focus();
  try { localStorage.setItem(popupTabKey, name); } catch { /* 忽略 */ }
  document.dispatchEvent(new CustomEvent("quiet-play:tab-change", { detail: name }));
}

function currentTab() {
  return document.querySelector(".nav-item[aria-selected='true']")?.dataset.tab || "home";
}

/* 打开弹窗时先关闭过渡，等分页恢复与开关读取完成后再开启，避免从概览「滑」到上次分页 */
function endBooting() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.documentElement.classList.remove("is-booting");
  }));
}

function setupTabs() {
  document.documentElement.classList.add("is-booting");
  setTimeout(endBooting, 600);
  const tabs = [...document.querySelectorAll(".nav-item[data-tab]")];
  tabs.forEach((tab, index) => {
    const label = tab.querySelector(".nav-label")?.textContent || "";
    tab.id = "tab-" + tab.dataset.tab;
    document.getElementById(tab.getAttribute("aria-controls")).setAttribute("aria-labelledby", tab.id);
    tab.title = `${label}（快捷键 ${index + 1}）`;
    tab.setAttribute("aria-keyshortcuts", String(index + 1));
    tab.addEventListener("click", () => switchTab(tab.dataset.tab));
    tab.addEventListener("keydown", event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      let next;
      if (event.key === "Home") next = tabs[0];
      else if (event.key === "End") next = tabs.at(-1);
      else next = tabs[(tabs.indexOf(tab) + (event.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length];
      switchTab(next.dataset.tab);
      next.focus();
    });
  });
  for (const link of document.querySelectorAll("[data-goto]")) {
    link.addEventListener("click", () => switchTab(link.dataset.goto));
  }

  /* 数字键 1–9 直接切换分页（输入框内不拦截） */
  document.addEventListener("keydown", event => {
    if (document.querySelector("dialog[open]") || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (event.target.closest?.("input:not([type='checkbox'], [type='radio'], [type='range']), textarea, select, [contenteditable]")) return;
    const index = Number(event.key) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= tabs.length) return;
    event.preventDefault();
    switchTab(tabs[index].dataset.tab);
    tabs[index].focus();
  });

  let saved = "home";
  try { saved = localStorage.getItem(popupTabKey) || "home"; } catch { /* 忽略 */ }
  if (saved === "huawei") saved = "checkin";
  if (saved === "tools") saved = "servers";
  switchTab(saved);
  setupShortcuts();
}

/* 保持原有按钮实例，重新排列时保留动态状态与事件。 */
function setupShortcuts() {
  const key = "quiet-play:popup-shortcuts";
  const grid = document.querySelector(".tiles");
  const extra = document.querySelector(".quick-bar-stack");
  const editor = document.querySelector("#shortcut-editor");
  const options = document.querySelector("#shortcut-options");
  const save = document.querySelector("#save-shortcuts");
  const count = document.querySelector("#shortcut-count");
  const limit = 6;
  const tools = new Map();
  for (const el of [...grid.children, ...extra.children]) {
    const id = el.dataset.action || el.dataset.tool;
    const label = el.querySelector(".tile-name, b").firstChild.textContent.trim();
    if (el.dataset.action) el.title = el.querySelector(".tile-hint").textContent;
    tools.set(id, el);
    const option = document.createElement("button");
    option.type = "button";
    option.dataset.tool = id;
    option.append(el.querySelector(".tile-icon").cloneNode(true), label);
    option.addEventListener("click", () => {
      if (draft.includes(id)) draft = draft.filter(item => item !== id);
      else if (draft.length < limit) draft.push(id);
      else {
        count.textContent = "先取消一项再添加";
        return;
      }
      update();
    });
    options.append(option);
  }
  const ids = [...tools.keys()];
  const defaults = ids.slice(0, limit);
  let order = defaults;
  let draft = [];
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    const saved = Array.isArray(stored) ? stored.map(id => id === "image-search" ? "latency" : id) : [];
    if (Array.isArray(saved) && saved.length === limit && new Set(saved).size === limit && saved.every(id => tools.has(id))) {
      order = saved;
      if (stored.includes("image-search")) localStorage.setItem(key, JSON.stringify(saved));
    }
  } catch { /* 使用默认顺序 */ }

  function arrange() {
    grid.append(...order.map(id => tools.get(id)));
    extra.append(...ids.filter(id => !order.includes(id)).map(id => tools.get(id)));
  }
  function update() {
    for (const option of options.children) {
      const index = draft.indexOf(option.dataset.tool);
      option.setAttribute("aria-pressed", String(index >= 0));
      option.dataset.position = index < 0 ? "" : String(index + 1);
    }
    save.disabled = draft.length !== limit;
    count.textContent = "已选 " + draft.length + " / " + limit;
  }
  document.querySelector("#edit-shortcuts").addEventListener("click", () => {
    draft = [...order];
    update();
    editor.showModal();
  });
  document.querySelector("#reset-shortcuts").addEventListener("click", () => {
    draft = [...defaults];
    update();
  });
  document.querySelector("#cancel-shortcuts").addEventListener("click", () => editor.close());
  save.addEventListener("click", () => {
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      count.textContent = "保存失败，请重试";
      return;
    }
    order = draft;
    arrange();
    editor.close();
  });
  arrange();
}

/* ---------- 概览：本站开关直切代理 ---------- */
function syncQuickToggles() {
  for (const proxy of document.querySelectorAll("input[data-proxy-for]")) {
    const target = document.getElementById(proxy.dataset.proxyFor);
    if (!target) continue;
    proxy.disabled = target.disabled;
    proxy.checked = target.checked;
  }
}

function setupStatusChips() {
  for (const proxy of document.querySelectorAll("input[data-proxy-for]")) {
    const target = document.getElementById(proxy.dataset.proxyFor);
    if (!target) continue;
    proxy.addEventListener("change", () => {
      if (target.disabled) {
        proxy.checked = target.checked;
        return;
      }
      target.checked = proxy.checked;
      target.dispatchEvent(new Event("change", { bubbles: true }));
    });
    target.addEventListener("change", syncQuickToggles);
    new MutationObserver(syncQuickToggles).observe(target, { attributes: true, attributeFilter: ["disabled"] });
  }
  syncQuickToggles();
}

/* ---------- 阅读偏好 ---------- */
function readerDefaults(mode) {
  return { theme: "paper", width: mode === "novel" ? 800 : 1000, size: 22, line: 1.9, speed: 30, auto: true, layout: "strip", rtl: false, toc: true };
}

async function setupReaderPrefs() {
  const root = document.querySelector("#reader-prefs");
  if (!root) return;
  const statusEl = document.querySelector("#reader-prefs-status");
  const modeButtons = document.querySelectorAll("[data-pref-mode]");
  let mode = "novel";
  let all = {};

  try {
    const stored = await chrome.storage.local.get(readerSettingsKey);
    all = stored[readerSettingsKey] && typeof stored[readerSettingsKey] === "object" ? stored[readerSettingsKey] : {};
  } catch {
    all = {};
  }

  const units = { width: "px", size: "px", speed: " px/s" };
  const current = () => ({ ...readerDefaults(mode), ...(all[mode] || {}) });

  function render() {
    const prefs = current();
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.prefMode === mode));
    for (const el of root.querySelectorAll("[data-only]")) el.hidden = el.dataset.only !== mode;
    for (const group of root.querySelectorAll(".pill-group[data-pref]")) {
      const value = String(prefs[group.dataset.pref]);
      for (const button of group.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.value === value));
    }
    for (const input of root.querySelectorAll("input[data-pref]")) {
      const key = input.dataset.pref;
      if (input.type === "checkbox") {
        input.checked = Boolean(prefs[key]);
      } else {
        input.value = prefs[key];
        const out = root.querySelector(`[data-out="${key}"]`);
        if (out) out.textContent = prefs[key] + (units[key] || "");
      }
    }
  }

  let statusTimer;
  function flash(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "form-hint" + (kind ? " is-" + kind : "");
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusEl.textContent = "修改后在下次开启连读时生效";
      statusEl.className = "form-hint";
    }, 1800);
  }

  let saveQueue = Promise.resolve();
  function save(patch) {
    all = { ...all, [mode]: { ...current(), ...patch } };
    render();
    const savedMode = mode;
    const snapshot = all[savedMode];
    saveQueue = saveQueue.then(async () => {
      try {
        const latest = await chrome.storage.local.get(readerSettingsKey);
        await chrome.storage.local.set({ [readerSettingsKey]: { ...(latest[readerSettingsKey] || {}), [savedMode]: snapshot } });
        if (mode === savedMode) flash("已保存", "ok");
      } catch {
        flash("保存失败，请重试", "error");
      }
    });
  }

  for (const button of modeButtons) {
    button.addEventListener("click", () => { mode = button.dataset.prefMode; render(); });
  }
  for (const group of root.querySelectorAll(".pill-group[data-pref]")) {
    group.addEventListener("click", event => {
      const button = event.target.closest("button[data-value]");
      if (!button) return;
      const key = group.dataset.pref;
      save({ [key]: key === "line" ? Number(button.dataset.value) : button.dataset.value });
    });
  }
  for (const input of root.querySelectorAll("input[data-pref]")) {
    const key = input.dataset.pref;
    if (input.type === "checkbox") {
      input.addEventListener("change", () => save({ [key]: input.checked }));
    } else {
      input.addEventListener("input", () => {
        const out = root.querySelector(`[data-out="${key}"]`);
        if (out) out.textContent = input.value + (units[key] || "");
      });
      input.addEventListener("change", () => save({ [key]: Number(input.value) }));
    }
  }
  document.querySelector("#reader-prefs-reset").addEventListener("click", () => {
    const keep = current();
    save({ ...readerDefaults(mode), toc: keep.toc, auto: keep.auto });
    flash("已恢复默认排版", "ok");
  });

  render();
}

/* ---------- 搞鸡：只在打开分类时读取本机榜单，不触发测速 ---------- */
function setupServerTools() {
  const { keys, defaults, rank } = latencyCore;
  const lines = document.querySelector("#server-lines");
  const plan = document.querySelector("#server-plan");
  const status = document.querySelector("#server-run");
  const ranking = document.querySelector("#server-ranking");

  function renderRun(run) {
    status.textContent = run?.running && run.total ? run.message + " · " + run.done + "/" + run.total + " 台"
      : run?.message || "尚未测试";
    status.classList.toggle("is-error", !!run?.error);
  }

  async function refresh() {
    if (currentTab() !== "servers") return;
    try {
      const data = await chrome.storage.local.get([keys.config, keys.history, keys.run]);
      const cfg = data[keys.config] || defaults;
      lines.textContent = cfg.probes.length <= 3 ? cfg.probes.join("、") : cfg.probes.length + " 条线路";
      plan.textContent = cfg.enabled ? "北京时间 " + cfg.times.join(" / ") : "未开启";
      renderRun(data[keys.run]);
      const top = rank(data[keys.history] || [], cfg).filter(row => row.score !== null).slice(0, 3);
      ranking.replaceChildren();
      if (!top.length) {
        const tip = document.createElement("p");
        tip.textContent = "暂无上榜机器。打开「独角鲸云延迟榜」，填写关键词后即可测试。";
        ranking.append(tip);
      }
      for (const [index, row] of top.entries()) {
        const item = document.createElement("div");
        item.className = "server-row";
        const name = document.createElement("strong");
        name.textContent = (index + 1) + ". " + row.name;
        name.title = row.name + " · " + row.region + " · " + row.seller;
        const ms = document.createElement("span");
        ms.textContent = row.ms.toFixed(1) + " ms";
        const score = document.createElement("b");
        score.textContent = row.score.toFixed(1) + " 分";
        item.append(name, ms, score, latencyCore.purchaseLink(row));
        ranking.append(item);
      }
    } catch {
      ranking.textContent = "读取测速记录失败，请重新打开弹窗。";
    }
  }

  document.addEventListener("quiet-play:tab-change", refresh);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || currentTab() !== "servers") return;
    if (changes[keys.config] || changes[keys.history]) void refresh();
    else if (changes[keys.run]) renderRun(changes[keys.run].newValue);
  });
  void refresh();
}

/* ---------- 纪念币定时设置 ---------- */
function formatCoinTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function describeCoinSchedule(settings, nextAlarmTime, data) {
  const parts = [];
  if (!settings.enabled) parts.push("已关闭自动检查");
  else if (nextAlarmTime) parts.push("下次检查 " + formatCoinTime(nextAlarmTime));
  else parts.push(`每日 ${settings.checkTime} 自动检查`);
  if (data?.lastCheckedAt) parts.push("上次 " + formatCoinTime(data.lastCheckedAt));
  return parts.join(" · ");
}

async function setupCoinSettings(onRefreshed) {
  const root = document.querySelector("#coin-settings");
  if (!root) return;
  const nextEl = document.querySelector("#coin-next-time");
  const statusEl = document.querySelector("#coin-status");
  const checkBtn = document.querySelector("#coin-check-now");
  const fields = root.querySelectorAll("[data-coin]");
  let lastData = null;

  function apply(settings, nextAlarmTime, data) {
    if (data) lastData = data;
    for (const field of fields) {
      const key = field.dataset.coin;
      if (field.type === "checkbox") field.checked = Boolean(settings[key]);
      else field.value = settings[key] || "09:30";
      field.disabled = false;
    }
    root.querySelector('[data-coin="checkTime"]').disabled = !settings.enabled;
    nextEl.textContent = describeCoinSchedule(settings, nextAlarmTime, lastData);
    if (lastData?.lastError) statusEl.textContent = /Failed to fetch|NetworkError/i.test(lastData.lastError)
      ? "无法连接央行网站，请检查网络后点「立即检查」。"
      : "上次检查失败：" + lastData.lastError;
  }

  const state = await chrome.runtime.sendMessage({ type: "quiet-play:coins-get-state" }).catch(() => null);
  if (!state?.ok) {
    nextEl.textContent = "读取纪念币设置失败，请重新打开弹窗。";
    return;
  }
  apply(state.settings || {}, state.nextAlarmTime, state.data);

  async function save(patch) {
    for (const field of fields) field.disabled = true;
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:coins-save-settings", settings: patch }).catch(() => null);
    if (res?.ok) {
      apply(res.settings, res.nextAlarmTime);
      statusEl.textContent = "定时设置已保存。";
    } else {
      statusEl.textContent = res?.error || "保存纪念币定时设置失败，请重试。";
      const again = await chrome.runtime.sendMessage({ type: "quiet-play:coins-get-state" }).catch(() => null);
      if (again?.ok) apply(again.settings, again.nextAlarmTime, again.data);
    }
  }

  for (const field of fields) {
    field.addEventListener("change", () => {
      const key = field.dataset.coin;
      if (key === "checkTime" && !/^\d{2}:\d{2}$/.test(field.value)) return;
      void save({ [key]: field.type === "checkbox" ? field.checked : field.value });
    });
  }

  checkBtn.addEventListener("click", async () => {
    checkBtn.disabled = true;
    checkBtn.textContent = "检查中…";
    statusEl.textContent = "正在访问中国人民银行官网…";
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:coins-check-now", force: true }).catch(() => null);
    checkBtn.disabled = false;
    checkBtn.textContent = "立即检查";
    if (res?.ok) {
      statusEl.textContent = res.newCount ? `检查完成，发现 ${res.newCount} 条新公告。` : "检查完成，暂无新公告。";
      apply(res.settings, res.nextAlarmTime, res.data);
      onRefreshed?.();
    } else {
      statusEl.textContent = res?.error || "检查失败，请稍后重试。";
    }
  });
}
