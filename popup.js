const checkbox = document.querySelector("#enabled");
const adsCheckbox = document.querySelector("#ads-enabled");
const forumPreviewCheckbox = document.querySelector("#forum-preview-enabled");
const forumPreviewDesc = document.querySelector("#forum-preview-desc");
const forumPikpakCheckbox = document.querySelector("#forum-pikpak-enabled");
const forumPikpakDesc = document.querySelector("#forum-pikpak-desc");
const siteLabel = document.querySelector("#site");
const siteDot = document.querySelector("#site-dot");
const status = document.querySelector("#status");
const bookshelfListEl = document.querySelector("#bookshelf-list");
const bookshelfCountEl = document.querySelector("#bookshelf-count");
const bookmarkCurrentBtn = document.querySelector("#bookmark-current");
const bookshelfStorageKey = "quiet-play:bookshelf";
const recentListEl = document.querySelector("#recent-list");
const navShelfCountEl = document.querySelector("#nav-shelf-count");
const toolStatusEl = document.querySelector("#tool-status");
const toolStatusText = toolStatusEl.querySelector(".toast-text");
const toolStatusAction = toolStatusEl.querySelector(".toast-action");
let toolStatusTimer;
let toolStatusDuration = 4000;
let toolStatusOnAction = null;

function hideToolStatus() {
  clearTimeout(toolStatusTimer);
  toolStatusEl.hidden = true;
  toolStatusOnAction = null;
}

function armToolStatusTimer() {
  clearTimeout(toolStatusTimer);
  if (toolStatusEl.matches(":hover, :focus-within")) return;
  toolStatusTimer = setTimeout(hideToolStatus, toolStatusDuration);
}

/*
 * 底部浮层提示，几秒后自动消失；鼠标悬停时暂停计时，点击空白处关闭。
 * options.action = { label, run } 时显示操作按钮（撤销、刷新网页等）。
 */
function showToolStatus(text, options = {}) {
  toolStatusText.textContent = text;
  toolStatusEl.classList.toggle("is-error", options.tone === "error");
  toolStatusOnAction = options.action?.run || null;
  toolStatusAction.hidden = !options.action;
  toolStatusAction.textContent = options.action?.label || "";
  toolStatusDuration = options.duration || (options.action ? 6000 : 4000);
  toolStatusEl.hidden = false;
  armToolStatusTimer();
}

toolStatusEl.addEventListener("focusin", () => clearTimeout(toolStatusTimer));
toolStatusEl.addEventListener("focusout", () => queueMicrotask(() => {
  if (!toolStatusEl.hidden) armToolStatusTimer();
}));
toolStatusEl.addEventListener("mouseenter", () => clearTimeout(toolStatusTimer));
toolStatusEl.addEventListener("mouseleave", () => { if (!toolStatusEl.hidden) armToolStatusTimer(); });
toolStatusEl.addEventListener("click", event => {
  if (event.target === toolStatusAction) return;
  hideToolStatus();
});
toolStatusAction.addEventListener("click", async () => {
  const run = toolStatusOnAction;
  hideToolStatus();
  await run?.();
});

/* 相对时间：刚刚 / 5 分钟前 / 3 小时前 / 2 天前 / 11-20 */
function relativeTime(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60e3) return "刚刚";
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  if (diff < 7 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, "0")}`;
}

/* 当前网页标签，供「刷新网页」操作使用 */
let activeTabId;
const reloadAction = {
  label: "刷新网页",
  run: async () => {
    if (activeTabId === undefined) return;
    await chrome.tabs.reload(activeTabId).catch(() => {});
    window.close();
  }
};

/* 同一功能可能在概览和分类页各有一个按钮，统一按 data-action 绑定 */
function actionButtons(action) {
  return [...document.querySelectorAll(`[data-action="${action}"]`)];
}

function bindAction(action, handler) {
  const buttons = actionButtons(action);
  for (const button of buttons) {
    button.disabled = false;
    button.onclick = async () => {
      buttons.forEach(b => { b.disabled = true; });
      try {
        await handler();
      } finally {
        buttons.forEach(b => { b.disabled = false; });
      }
    };
  }
}

async function openMiniPlayer(tabId) {
  const requestId = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const candidates = new Map();
  function collect(message, sender) {
    if (message?.type === "quiet-play:mini-player-candidate" && message.requestId === requestId &&
        sender.tab?.id === tabId && Number.isInteger(sender.frameId)) {
      candidates.set(sender.frameId, message);
    }
  }
  chrome.runtime.onMessage.addListener(collect);
  try {
    await chrome.tabs.sendMessage(tabId, { type: "quiet-play:mini-player-probe", requestId });
    // Frame replies arrive independently. Allow visible out-of-process frames to report as well.
    await new Promise(resolve => setTimeout(resolve, 150));
  } finally {
    chrome.runtime.onMessage.removeListener(collect);
  }
  const ranked = [...candidates].sort(([leftId, left], [rightId, right]) =>
    compareMiniPlayers(left, right) || leftId - rightId
  );
  for (const [frameId] of ranked) {
    const result = await chrome.tabs.sendMessage(tabId, { type: "quiet-play:mini-player", requestId }, { frameId })
      .catch(() => null);
    if (result?.ok) return result;
  }
  return null;
}

function normBookId(rawUrl) {
  const parsed = safeParseUrl(rawUrl || "");
  if (!parsed) return "";
  return (parsed.origin + parsed.pathname).replace(/\/(?:index\.[a-z0-9]+)?$/i, "");
}

function isSameBook(entry, pageBook) {
  if (!entry || !pageBook) return false;
  const eId = normBookId(entry.id || entry.bookUrl);
  const pId = normBookId(pageBook.id || pageBook.bookUrl);
  const eChap = normBookId(entry.chapterUrl);
  const pChap = normBookId(pageBook.chapterUrl);
  if (eId && pId && eId === pId) return true;
  if (eId && pChap && pChap.startsWith(eId + "/")) return true;
  if (pId && eChap && eChap.startsWith(pId + "/")) return true;
  if (entry.site && entry.site === pageBook.site && entry.title && entry.title === pageBook.title &&
      !["未命名作品", "当前章节"].includes(pageBook.title)) {
    return true;
  }
  return false;
}

async function setupBookshelf(tab) {
  let currentTabBook = null;
  if (tab?.id !== undefined) {
    const infoRes = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:page-book-info" }).catch(() => null);
    if (infoRes?.book) {
      currentTabBook = infoRes.book;
    }
  }

  const stored = await chrome.storage.local.get(bookshelfStorageKey).catch(() => ({}));
  let shelf = Array.isArray(stored[bookshelfStorageKey]) ? stored[bookshelfStorageKey] : [];

  function buildItem(entry, removable) {
    const item = document.createElement("div");
    item.className = "bookshelf-item";
    item.setAttribute("role", "listitem");

    const mainBtn = document.createElement("button");
    mainBtn.type = "button";
    mainBtn.className = "bookshelf-item-main";
    mainBtn.title = `继续阅读《${entry.title || "未命名"}》 · ${entry.chapterTitle || ""}`;

    const top = document.createElement("div");
    top.className = "bookshelf-item-top";
    const titleSpan = document.createElement("span");
    titleSpan.className = "bookshelf-item-title";
    titleSpan.textContent = entry.title || "未命名作品";
    const tagSpan = document.createElement("span");
    tagSpan.className = "bookshelf-item-tag";
    tagSpan.textContent = entry.mode === "comic" ? "漫画" : "小说";
    top.append(titleSpan, tagSpan);

    const sub = document.createElement("div");
    sub.className = "bookshelf-item-sub";
    const totalStr = entry.totalChapters > 1 ? ` · 共${entry.totalChapters}章` : "";
    sub.textContent = `读至：${entry.chapterTitle || "第 1 章"}${totalStr} · ${entry.site || ""}`;

    if (removable) {
      mainBtn.append(top, sub);
    } else {
      const cover = document.createElement("span");
      cover.className = "book-cover";
      cover.setAttribute("aria-hidden", "true");
      const copy = document.createElement("span");
      copy.className = "recent-copy";
      const resume = document.createElement("span");
      resume.className = "resume-book";
      resume.textContent = "继续阅读 →";
      sub.textContent = [entry.chapterTitle || "第 1 章", relativeTime(entry.updatedAt)].filter(Boolean).join(" · ");
      copy.append(top, sub);
      mainBtn.append(cover, copy, resume);
    }
    mainBtn.onclick = async () => {
      if (!entry.chapterUrl) {
        showToolStatus("这本书没有记录章节地址，无法直接续读。", { tone: "error" });
        return;
      }
      const res = await chrome.runtime.sendMessage({ type: "quiet-play:open-book", book: entry }).catch(() => null);
      if (!res?.ok) {
        showToolStatus("打开书籍失败，请重试。", { tone: "error" });
        return;
      }
      window.close();
    };
    item.append(mainBtn);


    if (removable) {
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "bookshelf-remove-btn";
      rmBtn.title = `从书架移除《${entry.title || "未命名"}》`;
      rmBtn.textContent = "移除";
      rmBtn.onclick = async event => {
        event.stopPropagation();
        const idx = shelf.indexOf(entry);
        if (idx < 0) return;
        shelf.splice(idx, 1);
        renderShelf();
        await chrome.storage.local.set({ [bookshelfStorageKey]: shelf }).catch(() => {});
        showToolStatus(`已移除《${entry.title || "未命名作品"}》`, {
          action: {
            label: "撤销",
            run: async () => {
              // 以最新存储为准，避免覆盖连读页期间写入的进度
              const latest = await chrome.storage.local.get(bookshelfStorageKey).catch(() => ({}));
              const list = Array.isArray(latest[bookshelfStorageKey]) ? latest[bookshelfStorageKey] : shelf;
              if (!list.some(other => isSameBook(other, entry))) list.splice(Math.min(idx, list.length), 0, entry);
              shelf = list;
              renderShelf();
              await chrome.storage.local.set({ [bookshelfStorageKey]: shelf }).catch(() => {});
            }
          }
        });
      };
      item.append(rmBtn);
    }
    return item;
  }

  function renderRecent(sorted) {
    if (!recentListEl) return;
    recentListEl.replaceChildren();
    if (!sorted.length) {
      const empty = document.createElement("div");
      empty.className = "bookshelf-empty";
      empty.textContent = "暂无阅读记录，收藏小说或漫画后即可在这里续读。";
      recentListEl.append(empty);
      return;
    }
    for (const entry of sorted.slice(0, 1)) recentListEl.append(buildItem(entry, false));
  }

  function renderShelf() {
    bookshelfCountEl.textContent = `${shelf.length} 本`;
    if (navShelfCountEl) {
      navShelfCountEl.hidden = !shelf.length;
      navShelfCountEl.textContent = String(shelf.length);
    }
    if (currentTabBook) {
      const collected = shelf.some(entry => isSameBook(entry, currentTabBook));
      bookmarkCurrentBtn.disabled = false;
      bookmarkCurrentBtn.textContent = collected ? "★ 已收藏当前书" : "☆ 收藏当前页";
      bookmarkCurrentBtn.setAttribute("aria-pressed", String(collected));
    } else {
      bookmarkCurrentBtn.disabled = true;
      bookmarkCurrentBtn.textContent = "☆ 收藏当前页";
      bookmarkCurrentBtn.setAttribute("aria-pressed", "false");
    }

    const sorted = [...shelf].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    renderRecent(sorted);
    bookshelfListEl.replaceChildren();
    if (!shelf.length) {
      const empty = document.createElement("div");
      empty.className = "bookshelf-empty";
      empty.textContent = "书架暂无藏书，可在连读顶栏或点右上角「收藏当前页」添加。";
      bookshelfListEl.append(empty);
      return;
    }
    for (const entry of sorted) bookshelfListEl.append(buildItem(entry, true));
  }

  renderShelf();

  bookmarkCurrentBtn.onclick = async () => {
    if (tab?.id === undefined) return;
    bookmarkCurrentBtn.disabled = true;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:bookmark-current" }).catch(() => null);
      if (res?.ok && Array.isArray(res.bookshelf)) {
        shelf = res.bookshelf;
        if (res.book) currentTabBook = res.book;
        renderShelf();
      }
    } finally {
      bookmarkCurrentBtn.disabled = !currentTabBook;
    }
  };
}

/* 纪念币状态同时显示在概览磁贴、纪念币分页与侧栏圆点 */
function renderCoinStatus({ badge, tone, hint }) {
  for (const el of document.querySelectorAll("[data-coin-badge]")) {
    el.classList.remove("is-alert", "is-warm");
    el.hidden = !badge;
    el.textContent = badge || "";
    if (tone) el.classList.add(tone);
  }
  for (const el of document.querySelectorAll("[data-coin-hint]")) {
    el.title = badge ? `${badge} · ${hint}` : hint;
    const tile = el.closest(".tile");
    if (tile) tile.title = el.title;
    if (badge && tile) {
      const status = document.createElement("b");
      status.className = "hint-status" + (tone ? " " + tone : "");
      status.textContent = badge;
      el.replaceChildren(status, " · " + hint);
    } else {
      el.textContent = hint;
    }
  }
  const dot = document.querySelector("#nav-coin-dot");
  if (dot) {
    dot.hidden = !badge;
    dot.className = "nav-dot" + (tone === "is-warm" ? " is-warm" : tone === "is-alert" ? "" : " is-ok");
    dot.title = badge || "";
  }
}

async function setupCoinCalendarEntry() {
  bindAction("coin-calendar", async () => {
    try {
      await chrome.runtime.sendMessage({ type: "quiet-play:coins-open-calendar" });
      window.close();
    } catch {
      showToolStatus("纪念币日历打开失败，请重试。", { tone: "error" });
    }
  });

  const stateRes = await chrome.runtime.sendMessage({ type: "quiet-play:coins-get-state" }).catch(() => null);
  if (!stateRes?.ok) return;

  const items = stateRes.data?.items || [];
  const unread = stateRes.data?.unreadIds || [];
  const settings = stateRes.settings || {};
  const today = coinParser.todayYmd();

  const activeReserve = items.find(i =>
    i.reserveStart && today >= i.reserveStart && today <= (i.reserveEnd || i.reserveStart)
  );
  const soonReserve = items
    .filter(i => i.reserveStart && coinParser.diffDaysYmd(today, i.reserveStart) > 0 && coinParser.diffDaysYmd(today, i.reserveStart) <= 14)
    .sort((a, b) => a.reserveStart.localeCompare(b.reserveStart))[0];
  const activeExchange = items.find(i =>
    i.category !== "surplus" && i.exchangeStart && today >= i.exchangeStart && today <= (i.exchangeEnd || i.exchangeStart)
  );
  const soonIssue = items
    .filter(i => i.category !== "plan" && i.issueDate && coinParser.diffDaysYmd(today, i.issueDate) >= 0 && coinParser.diffDaysYmd(today, i.issueDate) <= 10)
    .sort((a, b) => a.issueDate.localeCompare(b.issueDate))[0];

  if (activeReserve) {
    const isNewYear = activeReserve.id === coinParser.newYear2027.id;
    const refresh = () => renderCoinStatus({
      badge: coinParser.reservationBadge(activeReserve),
      hint: isNewYear ? "2027年贺岁币 22:00 · 纪念钞 22:30 · 12 月 23 日截止"
        : `${activeReserve.shortName} · ${activeReserve.reserveStart.slice(5)} 至 ${(activeReserve.reserveEnd || activeReserve.reserveStart).slice(5)}`
    });
    refresh();
    if (isNewYear) {
      for (const at of [coinParser.newYear2027.coinAt, coinParser.newYear2027.noteAt]) {
        if (at > Date.now()) setTimeout(refresh, at - Date.now() + 50);
      }
    }
  } else if (unread.length > 0) {
    renderCoinStatus({ badge: `${unread.length} 条新公告`, tone: "is-alert", hint: "检测到央行新纪念币发行公告 · 点击查看日历" });
  } else if (soonReserve) {
    const days = coinParser.diffDaysYmd(today, soonReserve.reserveStart);
    renderCoinStatus({
      badge: days === 1 ? "明日预约" : `${days} 天后预约`,
      tone: "is-warm",
      hint: `${soonReserve.shortName} · 预约 ${soonReserve.reserveStart.slice(5)}`
    });
  } else if (activeExchange) {
    renderCoinStatus({
      badge: "兑换中",
      hint: `${activeExchange.shortName} · 兑换截至 ${(activeExchange.exchangeEnd || activeExchange.exchangeStart).slice(5)}`
    });
  } else if (soonIssue) {
    const days = coinParser.diffDaysYmd(today, soonIssue.issueDate);
    renderCoinStatus({
      badge: days === 0 ? "今日发行" : `${days} 天后发行`,
      tone: "is-warm",
      hint: `${soonIssue.shortName} · 发行日 ${soonIssue.issueDate.slice(5)}`
    });
  } else {
    const sched = settings.enabled ? `每日 ${settings.checkTime || "09:30"} 自动检查` : "定时检查已关闭";
    renderCoinStatus({ hint: items.length ? `${sched} · 已收录 ${items.length} 条公告` : `${sched} · 查看发行与预约日历` });
  }
}

function setupCoinQuota(tab) {
  const card = document.querySelector("#coin-quota");
  const note = document.querySelector("#coin-quota-time");
  const rows = document.querySelector("#coin-quota-rows");
  const refresh = document.querySelector("#coin-quota-refresh");
  async function scan() {
    refresh.disabled = true;
    try {
      const result = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:coin-inventory" }, { frameId: 0 });
      rows.replaceChildren();
      if (!result?.rows?.length) {
        note.textContent = result?.allocationOnly ? "页面显示的是分配总额度，尚未识别到实时余量。" :
          "未识别到余量。请在银行页面打开额度查询或网点列表。";
        return;
      }
      note.textContent = [result.product, result.level, result.time ? "截至 " + result.time : "以页面显示为准", "仅当前页"].filter(Boolean).join(" · ");
      for (const item of result.rows) {
        const row = document.createElement("div");
        const count = document.createElement("b");
        count.textContent = item.available ? item.available.toLocaleString("zh-CN") : "已约满";
        if (!item.available) count.className = "empty";
        row.append(item.name, count);
        rows.append(row);
      }
    } catch {
      rows.replaceChildren();
      note.textContent = "无法读取余量，请以银行页面为准。已进入预约请勿刷新。";
    } finally {
      refresh.disabled = false;
    }
  }
  card.hidden = false;
  refresh.addEventListener("click", scan);
  void scan();
}

function setupCoinReservation(tab) {
  document.querySelector("#coin-open-reservation").addEventListener("click", async () => {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("coin-calendar.html#reservation") });
      window.close();
    } catch {
      showToolStatus("预约填表页打开失败，请重试。", { tone: "error" });
    }
  });
  const bank = coinReservation.bankForUrl(tab?.url);
  if (bank || coinReservation.isQuotaPage(tab?.url)) setupCoinQuota(tab);
  if (!bank) return;
  const fill = document.querySelector("#coin-fill-current");
  const watchCurrent = document.querySelector("#coin-watch-current");
  const hint = document.querySelector("#coin-fill-status");
  const labels = { name: "姓名", idCard: "身份证号", phone: "手机号" };
  fill.hidden = false;
  hint.hidden = false;
  fill.title = "将本机资料填入" + bank + "当前预约页";

  function describe(result) {
    if (!result?.present) return "预约页未连接。已进入预约请手动继续，切勿刷新。";
    const missing = Object.keys(labels).filter(key => !result.present.includes(key));
    if (missing.length === 3) return "本页已启用，等待可识别的表单。若表单已显示，请手动补齐。";
    const summary = result.written.length ? "已自动填入" + result.written.map(key => labels[key]).join("、") : "保留原有内容";
    return summary + (missing.length ? "，请检查" + missing.map(key => labels[key]).join("、") + "。" : "，请核对三项后手动提交。");
  }

  const checkEntry = kind => chrome.tabs.sendMessage(tab.id,
    { type: "quiet-play:coin-entry", kind, bank }, { frameId: 0 });
  let displayedUntil;
  async function readStatus() {
    const record = await coinReservation.read();
    watchCurrent.hidden = true;
    if (!record?.selected) return "尚未保存资料，请先点「预约填表」。";
    const grant = coinReservation.activeTab(record, tab.id, bank);
    if (!grant) {
      const prefs = record.presets[bank] || record.preferences;
      const who = coinReservation.summary(record.profiles[record.selected]);
      displayedUntil = record.until;
      if (prefs?.bank === bank && prefs.autoStart && prefs.issue === coinParser.newYear2027.id &&
          coinReservation.isEntryPage(tab.url)) {
        displayedUntil = record.until;
        watchCurrent.textContent = "本页启用 " + (!prefs.kind ? "币钞通用" : prefs.kind === "币" ? "22:00 约币" : "22:30 约钞") +
          (prefs.autoSms ? " · 请求一次短信" : "");
        watchCurrent.hidden = false;
        return "本页未启用。默认 " + who + "。可在银行页右侧切换预约人。";
      }
      return "本页未启用。默认 " + who + "。可在银行页右侧选择其他人。";
    }
    const result = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:coin-fill-status" }, { frameId: 0 });
    const plan = grant.plan;
    const entry = plan && !plan.locked && await checkEntry(plan.kind);
    const watch = plan && [!plan.kind ? "币钞通用" : plan.kind === "币" ? "22:00 约币" : "22:30 约钞",
      plan.locked ? "已停刷" : plan.paused ? "已暂停" : plan.manual ? "仅刷新" : Date.now() > plan.endAt ? "定时已结束" :
        entry === "waiting" ? "已识别入口，等待按钮开放" : entry ? "已识别入口，到点检查" : "未识别入口，请手动查看",
      plan.sms ? "短信最多一次" : ""].filter(Boolean).join(" · ");
    return [coinReservation.summary(record.profiles[grant.profileId]), watch, describe(result), result?.optionStatus].filter(Boolean).join(" ");
  }
  let started = false;
  const disconnected = "无法连接预约页。若仍在等待页可重新打开，已进入预约请勿刷新。";
  readStatus().catch(() => disconnected).then(text => {
    if (!started) hint.textContent = text;
  });
  async function activate(timed) {
    started = true;
    fill.disabled = watchCurrent.disabled = true;
    try {
      const record = await coinReservation.read();
      if (!record?.selected) {
        hint.textContent = "请先在「预约填表」中保存本人资料。";
        return;
      }
      const existing = coinReservation.activeTab(record, tab.id, bank);
      const prefs = record.presets[bank] || record.preferences;
      if (!existing && record.until !== displayedUntil) {
        hint.textContent = "预约人已变更，请重新打开弹窗核对。";
        return;
      }
      if (timed && (existing || !prefs?.autoStart || prefs.bank !== bank ||
          !await checkEntry(prefs.kind))) {
        hint.textContent = "设置已变更或未识别到所选品种入口，未启动定时预约。请核对页面。";
        return;
      }
      const preferences = existing?.preferences || (timed ? prefs : { ...prefs, autoStart: false, autoSms: false });
      if (!existing) await coinReservation.save(record.profiles[record.selected], bank, tab.id, preferences);
      watchCurrent.hidden = true;
      await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:coin-fill-start" }, { frameId: 0 });
      hint.textContent = await readStatus();
    } catch {
      hint.textContent = disconnected;
    } finally {
      fill.disabled = watchCurrent.disabled = false;
    }
  }
  fill.addEventListener("click", () => activate(false));
  watchCurrent.addEventListener("click", () => activate(true));
}

async function showSite() {
  setupTabs();
  setupStatusChips();
  void setupReaderPrefs();
  setupServerTools();
  void setupCoinSettings(() => setupCoinCalendarEntry());
  void setupHuaweiGrowPanel();
  void setupUpdatePanel();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id;
  setupCoinReservation(tab);
  void setupBookshelf(tab);
  void setupCoinCalendarEntry();

  bindAction("markdown", async () => {
    try {
      if (tab?.id !== undefined && chrome.storage.session) {
        const extracted = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:extract-markdown" }).catch(() => null);
        if (extracted?.markdown) {
          await chrome.storage.session.set({
            "quiet-play:md-payload": {
              markdown: extracted.markdown,
              sourceTitle: extracted.title,
              sourceTabId: tab.id
            }
          }).catch(() => {});
        }
      }
      await chrome.tabs.create({ url: chrome.runtime.getURL("markdown.html") });
      window.close();
    } catch {
      showToolStatus("Markdown 阅读器打开失败，请重试。", { tone: "error" });
    }
  });

  bindAction("latency", async () => {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("latency.html") });
      window.close();
    } catch {
      showToolStatus("独角鲸云延迟榜打开失败，请重试。", { tone: "error" });
    }
  });
  let site = siteFromUrl(tab?.url);
  if (!site && tab?.id !== undefined) {
    site = await chrome.tabs.sendMessage(tab.id, topSiteMessage, { frameId: 0 }).catch(() => null);
  }
  void setupAddressPanel(tab, site);
  setupTokenPanel(tab);
  if (!site) {
    siteLabel.textContent = "当前页面不支持网站级设置";
    siteLabel.title = "书架、地址簿、自动签到、Markdown 阅读器与纪念币日历仍可使用";
    siteDot?.classList.remove("is-active");
    document.querySelector(".scope-tag").hidden = true;
    document.querySelector("#detail-site").textContent = "当前页不支持本站设置";
    status.textContent = "请先打开要设置的网站，再点扩展图标。";
    // 不可用时不要显示「已开启」，避免误以为本页已生效
    for (const input of [checkbox, adsCheckbox, forumPreviewCheckbox, forumPikpakCheckbox, document.querySelector("#subtitles-enabled")]) {
      if (!input) continue;
      input.checked = false;
      input.disabled = true;
      input.dispatchEvent(new Event("change"));
    }
    for (const toggle of document.querySelectorAll(".quick-toggle")) {
      toggle.title = "当前页面不是普通网页，本站开关不可用";
    }
    for (const action of ["novel", "comic", "mini-player"]) {
      for (const button of actionButtons(action)) button.title = "请在普通网页中使用";
    }
    return;
  }

  siteLabel.textContent = site;
  siteLabel.title = site + " · 本站开关按域名保存";
  const detailSite = document.querySelector("#detail-site");
  detailSite.textContent = site;
  detailSite.title = siteLabel.title;
  siteDot?.classList.add("is-active");
  for (const [action, message] of [
    ["novel", { type: "quiet-play:reader", mode: "novel" }],
    ["comic", { type: "quiet-play:reader", mode: "comic" }],
    ["mini-player", null]
  ]) {
    bindAction(action, async () => {
      try {
        const result = message
          ? await chrome.tabs.sendMessage(tab.id, message, { frameId: 0 })
          : await openMiniPlayer(tab.id);
        if (!result?.ok) throw new Error("功能暂不可用");
        window.close();
      } catch {
        showToolStatus(action === "mini-player"
          ? "未找到可用视频。请先播放视频；更新扩展后请刷新网页。"
          : "请刷新当前网页后再开启连读。", { tone: "error", action: reloadAction });
      }
    });
  }
  const { key, isDefault } = siteSetting(site);
  const fpKey = typeof forumPreviewCore !== "undefined" ? forumPreviewCore.SETTINGS_KEY : "";
  const pkKey = typeof pikpakCore !== "undefined" ? pikpakCore.SETTINGS_KEY : "";
  const settingKeys = [...playbackSettingKeys(site), fpKey, pkKey].filter(Boolean);
  const [settings, guardAvailable, fpStatus, pkStatus] = await Promise.all([
    chrome.storage.local.get(settingKeys),
    chrome.tabs.sendMessage(tab.id, "quiet-play:guard-available", { frameId: 0 }).catch(() => null),
    fpKey ? chrome.tabs.sendMessage(tab.id, { type: "quiet-play:forum-preview-status" }, { frameId: 0 }).catch(() => null) : null,
    pkKey ? chrome.tabs.sendMessage(tab.id, { type: "quiet-play:forum-pikpak-status" }, { frameId: 0 }).catch(() => null) : null
  ]);
  checkbox.disabled = guardAvailable === false;
  checkbox.checked = !checkbox.disabled && (settings[key] ?? isDefault);
  if (checkbox.disabled) {
    const message = "当前浏览器不支持网页主环境中的弹窗拦截。";
    checkbox.closest("label").title = message;
    document.querySelector('[data-proxy-for="enabled"]').closest("label").title = message;
  }
  adsCheckbox.checked = adsEnabledForSite(site, settings);
  adsCheckbox.disabled = false;
  if (forumPreviewCheckbox && typeof forumPreviewCore !== "undefined") {
    const fpSettings = forumPreviewCore.normalizeSettings(settings[fpKey]);
    forumPreviewCheckbox.checked = forumPreviewCore.isSiteEnabled(fpSettings, site);
    forumPreviewCheckbox.disabled = false;
    if (forumPreviewDesc && fpStatus?.isForumList) {
      const modeName = { off: "原版列表", list: "列表缩略图", grid: "卡片网格" }[fpStatus.mode] || "列表缩略图";
      const pageLabel = fpStatus.pageType === "search" ? "搜索结果" : "帖子";
      forumPreviewDesc.textContent = `当前页已识别 ${fpStatus.totalRows} 条${pageLabel}（${modeName}），支持页内切换`;
    }
    forumPreviewCheckbox.addEventListener("change", async () => {
      const enabled = forumPreviewCheckbox.checked;
      forumPreviewCheckbox.disabled = true;
      try {
        const latestStore = await chrome.storage.local.get(fpKey);
        const updated = forumPreviewCore.setSiteEnabled(latestStore[fpKey], site, enabled);
        await chrome.storage.local.set({ [fpKey]: updated });
        status.textContent = "";
        showToolStatus(enabled ? "已为当前网站开启论坛列表预览图。" : "已为当前网站关闭论坛列表预览图。");
      } catch {
        forumPreviewCheckbox.checked = !enabled;
        showToolStatus("论坛预览设置保存失败，请重试。", { tone: "error" });
      } finally {
        forumPreviewCheckbox.disabled = false;
      }
    });
  }
  if (forumPikpakCheckbox && typeof pikpakCore !== "undefined") {
    const pkSettings = pikpakCore.normalizeSettings(settings[pkKey]);
    forumPikpakCheckbox.checked = pikpakCore.isSiteEnabled(pkSettings, site);
    forumPikpakCheckbox.disabled = false;
    if (forumPikpakDesc && pkStatus?.isThreadPage) {
      const parts = [];
      if (pkStatus.linkCount > 0) parts.push(`${pkStatus.linkCount} 条磁力/ed2k`);
      if (pkStatus.torrentCount > 0) parts.push(`${pkStatus.torrentCount} 个种子附件`);
      forumPikpakDesc.textContent = parts.length
        ? `当前帖已识别 ${parts.join("、")}，支持原位一键直存 PikPak`
        : "当前为论坛帖子页，暂未检测到磁力、ed2k 或 .torrent 附件";
    }
    forumPikpakCheckbox.addEventListener("change", async () => {
      const enabled = forumPikpakCheckbox.checked;
      forumPikpakCheckbox.disabled = true;
      try {
        const latestStore = await chrome.storage.local.get(pkKey);
        const updated = pikpakCore.setSiteEnabled(latestStore[pkKey], site, enabled);
        await chrome.storage.local.set({ [pkKey]: updated });
        status.textContent = "";
        showToolStatus(enabled ? "已为当前网站开启论坛资源转存 PikPak。" : "已为当前网站关闭论坛资源转存 PikPak。");
      } catch {
        forumPikpakCheckbox.checked = !enabled;
        showToolStatus("PikPak 转存设置保存失败，请重试。", { tone: "error" });
      } finally {
        forumPikpakCheckbox.disabled = false;
      }
    });
  }
  setupSubtitleControls(tab.id, site, settings);

  checkbox.addEventListener("change", async () => {
    const enabled = checkbox.checked;
    checkbox.disabled = true;
    try {
      await chrome.storage.local.set({ [key]: enabled });
      status.textContent = "";
      if (document.querySelector("#pane-purify")?.hidden) {
        showToolStatus(enabled ? "已为当前网站开启拦截新标签页。" : "已为当前网站关闭拦截新标签页。");
      }
    } catch {
      checkbox.checked = !enabled;
      status.textContent = "设置保存失败，请重试。";
      if (document.querySelector("#pane-purify")?.hidden) {
        showToolStatus("设置保存失败，请重试。", { tone: "error" });
      }
    } finally {
      checkbox.disabled = false;
    }
  });

  adsCheckbox.addEventListener("change", async () => {
    const enabled = adsCheckbox.checked;
    adsCheckbox.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({
        type: setAdsMessage,
        site,
        enabled
      });
      if (!result?.ok) {
        throw new Error("广告规则更新失败");
      }
      // 请求拦截规则需刷新网页才能完整生效，直接在提示条给出「刷新网页」
      status.textContent = "";
      let message = enabled ? "已开启去广告，刷新网页后完整生效。" : "已关闭去广告，刷新网页后恢复广告加载。";
      if (!enabled && result.scope === "initiator") {
        message = "已关闭本站去广告。跨域 iframe 中的广告仍可能被拦截。";
      }
      showToolStatus(message, { action: reloadAction });
    } catch {
      adsCheckbox.checked = !enabled;
      const errMsg = "广告设置更新失败，请重新加载扩展后再试。";
      status.textContent = errMsg;
      showToolStatus(errMsg, { tone: "error" });
    } finally {
      adsCheckbox.disabled = false;
    }
  });
}

showSite().catch(() => {
  status.textContent = "读取设置失败，请重新打开扩展。";
  showToolStatus(status.textContent, { tone: "error" });
}).finally(endBooting);
