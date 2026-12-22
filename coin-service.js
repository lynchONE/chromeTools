/* 中国纪念币每日定时检查、缓存、角标与桌面通知服务（运行于扩展 Service Worker） */
const COIN_DATA_KEY = "quiet-play:coins:data";
const COIN_SETTINGS_KEY = "quiet-play:coins:settings";
const COIN_ALARM_NAME = "quiet-play:coin-daily-check";
const COIN_NOTIFY_PREFIX = "quiet-play:coin-notify:";

const DEFAULT_COIN_SETTINGS = {
  enabled: true,
  checkTime: "09:30",
  notifyNew: true,
  notifyReserveSoon: true,
  showBadge: true,
  province: "",
  defaultFilter: "all"
};

let activeCoinCheckPromise = null;

function sanitizeCoinSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const timeStr = typeof s.checkTime === "string" && /^\d{2}:\d{2}$/.test(s.checkTime)
    ? s.checkTime
    : DEFAULT_COIN_SETTINGS.checkTime;
  const [hh, mm] = timeStr.split(":").map(Number);
  const validTime = hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59
    ? `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
    : DEFAULT_COIN_SETTINGS.checkTime;
  const province = typeof s.province === "string" && coinParser.PBC_PROVINCES.includes(s.province)
    ? s.province
    : "";
  const defaultFilter = ["all", "ordinary", "precious"].includes(s.defaultFilter)
    ? s.defaultFilter
    : "all";
  return {
    enabled: typeof s.enabled === "boolean" ? s.enabled : DEFAULT_COIN_SETTINGS.enabled,
    checkTime: validTime,
    notifyNew: typeof s.notifyNew === "boolean" ? s.notifyNew : DEFAULT_COIN_SETTINGS.notifyNew,
    notifyReserveSoon: typeof s.notifyReserveSoon === "boolean" ? s.notifyReserveSoon : DEFAULT_COIN_SETTINGS.notifyReserveSoon,
    showBadge: typeof s.showBadge === "boolean" ? s.showBadge : DEFAULT_COIN_SETTINGS.showBadge,
    province,
    defaultFilter
  };
}

function defaultCoinData() {
  return {
    items: [],
    parsedUrls: {},
    lastCheckedAt: 0,
    lastCheckDate: "",
    lastError: "",
    unreadIds: [],
    notifiedKeys: []
  };
}

async function loadCoinState() {
  const stored = await chrome.storage.local.get([COIN_DATA_KEY, COIN_SETTINGS_KEY]).catch(() => ({}));
  const settings = sanitizeCoinSettings(stored[COIN_SETTINGS_KEY]);
  const rawData = stored[COIN_DATA_KEY];
  const data = rawData && typeof rawData === "object"
    ? {
        ...defaultCoinData(),
        ...rawData,
        items: Array.isArray(rawData.items) ? rawData.items.map(coinParser.withBankSchedule) : [],
        parsedUrls: rawData.parsedUrls && typeof rawData.parsedUrls === "object" ? rawData.parsedUrls : {},
        unreadIds: Array.isArray(rawData.unreadIds) ? rawData.unreadIds : [],
        notifiedKeys: Array.isArray(rawData.notifiedKeys) ? rawData.notifiedKeys.slice(-200) : []
      }
    : defaultCoinData();
  return { data, settings };
}

async function saveCoinData(data) {
  await chrome.storage.local.set({ [COIN_DATA_KEY]: data });
}

async function saveCoinSettings(partial) {
  const { settings } = await loadCoinState();
  const next = sanitizeCoinSettings({ ...settings, ...partial });
  await chrome.storage.local.set({ [COIN_SETTINGS_KEY]: next });
  await scheduleNextCoinAlarm(next);
  const { data } = await loadCoinState();
  await updateCoinBadge(data, next);
  return next;
}

function computeNextCheckTimestamp(checkTime, now) {
  const current = now instanceof Date ? now : new Date();
  const [hh, mm] = String(checkTime || "09:30").split(":").map(Number);
  const target = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate(),
    Number.isFinite(hh) ? hh : 9,
    Number.isFinite(mm) ? mm : 30,
    0,
    0
  );
  // 若今天的设定时间已过（含 30 秒缓冲避免重复连发），排到明天同一时间
  if (target.getTime() <= current.getTime() + 30000) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

async function scheduleNextCoinAlarm(settings) {
  if (!chrome.alarms) return null;
  await chrome.alarms.clear(COIN_ALARM_NAME).catch(() => {});
  if (!settings?.enabled) return null;
  const when = computeNextCheckTimestamp(settings.checkTime);
  await chrome.alarms.create(COIN_ALARM_NAME, { when });
  return when;
}

async function getNextCoinAlarmTime() {
  if (!chrome.alarms) return null;
  const alarm = await chrome.alarms.get(COIN_ALARM_NAME).catch(() => null);
  return alarm?.scheduledTime || null;
}

async function fetchWithTimeout(url, asBuffer, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      cache: "no-cache",
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`央行页面响应异常（HTTP ${response.status}）`);
    }
    return asBuffer ? await response.arrayBuffer() : await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(list, limit, workerFn) {
  const results = new Array(list.length);
  let cursor = 0;
  async function runner() {
    while (cursor < list.length) {
      const idx = cursor++;
      results[idx] = await workerFn(list[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, list.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function chooseRicherCoinItem(existing, candidate) {
  if (!existing) return candidate;
  const rank = item => {
    let score = 0;
    if (item.parseStatus === "full") score += 100;
    if (item.reserveStart) score += 40;
    if (item.exchangeStart) score += 20;
    score += Object.keys(item.bankMap || {}).length;
    score += (item.attachments?.length || 0) * 2;
    if (item.category === "both") score += 5;
    return score;
  };
  const primary = rank(candidate) >= rank(existing) ? candidate : existing;
  const secondary = primary === candidate ? existing : candidate;
  const mergedCategory = (primary.category !== secondary.category &&
    ["ordinary", "precious", "both"].includes(primary.category) &&
    ["ordinary", "precious", "both"].includes(secondary.category))
    ? "both"
    : primary.category;
  return {
    ...secondary,
    ...primary,
    category: mergedCategory,
    attachments: primary.attachments?.length ? primary.attachments : secondary.attachments,
    bankMap: Object.keys(primary.bankMap || {}).length ? primary.bankMap : secondary.bankMap,
    allBanks: primary.allBanks?.length ? primary.allBanks : secondary.allBanks
  };
}

function sortCoinItems(items) {
  return [...items].sort((a, b) => {
    const da = a.reserveStart || a.issueDate || a.publishDate || "";
    const db = b.reserveStart || b.issueDate || b.publishDate || "";
    if (da !== db) return db.localeCompare(da);
    return (b.publishDate || "").localeCompare(a.publishDate || "");
  });
}

async function updateCoinBadge(data, settings) {
  if (!chrome.action?.setBadgeText) return;
  if (!settings?.showBadge) {
    await chrome.action.setBadgeText({ text: "" }).catch(() => {});
    return;
  }
  const today = coinParser.todayYmd();
  const items = data?.items || [];
  const hasActiveReserve = items.some(item =>
    item.reserveStart && today >= item.reserveStart && today <= (item.reserveEnd || item.reserveStart)
  );
  const hasTomorrowReserve = items.some(item =>
    item.reserveStart && coinParser.diffDaysYmd(today, item.reserveStart) === 1
  );
  const unreadCount = (data?.unreadIds || []).length;

  if (hasActiveReserve) {
    await chrome.action.setBadgeBackgroundColor({ color: "#2563eb" }).catch(() => {});
    await chrome.action.setBadgeText({ text: "约" }).catch(() => {});
  } else if (unreadCount > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: "#dc2626" }).catch(() => {});
    await chrome.action.setBadgeText({ text: unreadCount > 9 ? "9+" : String(unreadCount) }).catch(() => {});
  } else if (hasTomorrowReserve) {
    await chrome.action.setBadgeBackgroundColor({ color: "#d97706" }).catch(() => {});
    await chrome.action.setBadgeText({ text: "明" }).catch(() => {});
  } else {
    await chrome.action.setBadgeText({ text: "" }).catch(() => {});
  }
}

function sendCoinNotification(notifyId, title, message) {
  if (!chrome.notifications?.create) return Promise.resolve();
  return chrome.notifications.create(notifyId, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title,
    message,
    priority: 2
  }).catch(() => {});
}

async function checkCoins({ force = false, reason = "scheduled" } = {}) {
  if (activeCoinCheckPromise) {
    return activeCoinCheckPromise;
  }
  activeCoinCheckPromise = (async () => {
    const { data: prevData, settings } = await loadCoinState();
    const today = coinParser.todayYmd();
    const prevIds = new Set(prevData.items.map(i => i.id));
    const wasEmpty = prevData.items.length === 0;
    const parsedCache = force ? {} : { ...prevData.parsedUrls };

    try {
      // 1. 拉取普通纪念币第 1 页与第 2 页，以及贵金属纪念币第 1 页
      const [ordHtml1, precHtml1] = await Promise.all([
        fetchWithTimeout(coinParser.PBC_CHANNELS.ordinary.url, false),
        fetchWithTimeout(coinParser.PBC_CHANNELS.precious.url, false).catch(() => "")
      ]);

      const ordPage1 = coinParser.parseListPage(ordHtml1, "ordinary", coinParser.PBC_CHANNELS.ordinary.url);
      let ordPage2Entries = [];
      if (ordPage1.nextPageUrl) {
        const ordHtml2 = await fetchWithTimeout(ordPage1.nextPageUrl, false).catch(() => "");
        if (ordHtml2) {
          ordPage2Entries = coinParser.parseListPage(ordHtml2, "ordinary", ordPage1.nextPageUrl).entries;
        }
      }
      const precPage1 = precHtml1
        ? coinParser.parseListPage(precHtml1, "precious", coinParser.PBC_CHANNELS.precious.url)
        : { entries: [] };

      // 合并并按 URL 去重，过滤掉每日预约/兑换进度统计公告
      const entryByUrl = new Map();
      for (const entry of [...ordPage1.entries, ...ordPage2Entries, ...precPage1.entries]) {
        if (!entry.url || entry.isProgressReport) continue;
        if (!entryByUrl.has(entry.url)) {
          entryByUrl.set(entry.url, entry);
        }
      }

      const candidateEntries = [...entryByUrl.values()];
      if (!candidateEntries.length) {
        throw new Error("未从央行官网读取到纪念币公告列表，请稍后重试。");
      }

      // 2. 增量抓取详情页与《发行工作安排》附件（限流 3 路并发）
      const fetchedItems = await mapWithConcurrency(candidateEntries, 3, async entry => {
        const cached = parsedCache[entry.url];
        if (cached && cached.parseStatus !== "pending-attachment" && cached.parseStatus !== "attachment-fallback") {
          return cached;
        }
        try {
          const detailHtml = await fetchWithTimeout(entry.url, false);
          let item = coinParser.parseAnnouncementHtml(detailHtml, entry);
          if (item.workArrangementUrl) {
            try {
              const attachBuf = await fetchWithTimeout(item.workArrangementUrl, true, 20000);
              const text = await coinDocExtract.extractAttachmentText(attachBuf, item.workArrangementUrl);
              const fallbackYear = Number((item.issueDate || item.publishDate || "").slice(0, 4)) || new Date().getFullYear();
              const workInfo = text ? coinParser.parseWorkArrangement(text, fallbackYear) : null;
              item = coinParser.mergeWorkArrangement(item, workInfo, Boolean(text));
            } catch {
              item = coinParser.mergeWorkArrangement(item, null, false);
            }
          }
          parsedCache[entry.url] = item;
          return item;
        } catch {
          return cached || null;
        }
      });

      // 3. 按公告 ID 合并去重（普通与贵金属双栏目同公告自动合一）
      const byId = new Map();
      for (const item of fetchedItems) {
        if (!item?.id) continue;
        byId.set(item.id, chooseRicherCoinItem(byId.get(item.id), item));
      }

      const items = sortCoinItems([...byId.values()].map(coinParser.withBankSchedule));
      if (!items.length) {
        throw new Error("公告解析结果为空，请检查网络连接后重试。");
      }

      // 只保留当前有效链接对应的缓存，控制本地存储体积
      const nextParsedUrls = {};
      for (const entry of candidateEntries) {
        if (parsedCache[entry.url]) {
          nextParsedUrls[entry.url] = parsedCache[entry.url];
        }
      }

      // 4. 检测新增公告与临近预约提醒
      const newItems = wasEmpty ? [] : items.filter(item => !prevIds.has(item.id));
      const unreadSet = new Set(prevData.unreadIds || []);
      for (const item of newItems) {
        unreadSet.add(item.id);
      }
      const notifiedSet = new Set(prevData.notifiedKeys || []);

      if (settings.notifyNew && newItems.length > 0) {
        const first = newItems[0];
        const key = `new:${first.id}`;
        if (!notifiedSet.has(key)) {
          notifiedSet.add(key);
          const scheduleHint = first.reserveStart
            ? `预约期：${first.reserveStart} 至 ${first.reserveEnd || first.reserveStart}`
            : (first.issueDate ? `发行日：${first.issueDate}` : "点击查看央行公告详情");
          const title = newItems.length > 1
            ? `发现 ${newItems.length} 条新纪念币发行公告`
            : "发现新纪念币发行公告";
          await sendCoinNotification(
            `${COIN_NOTIFY_PREFIX}coin:${first.id}`,
            title,
            `${first.name} · ${scheduleHint}`
          );
        }
      }

      if (settings.notifyReserveSoon) {
        for (const item of items) {
          if (!item.reserveStart) continue;
          const days = coinParser.diffDaysYmd(today, item.reserveStart);
          if (days === 1 || days === 0) {
            const kind = days === 0 ? "today" : "tomorrow";
            const key = `reserve-${kind}:${item.id}:${today}`;
            if (notifiedSet.has(key)) continue;
            notifiedSet.add(key);
            const bankHint = settings.province && item.bankMap?.[settings.province]?.length
              ? `（${settings.province}：${item.bankMap[settings.province].join("、")}）`
              : "";
            const title = days === 0 ? "今日开启纪念币预约" : "明日开启纪念币预约";
            await sendCoinNotification(
              `${COIN_NOTIFY_PREFIX}coin:${item.id}`,
              title,
              `${item.name}（${item.reserveStart} 至 ${item.reserveEnd || item.reserveStart}）${bankHint}${item.reserveTimeNote ? " · " + item.reserveTimeNote : ""}`
            );
          }
        }
      }

      const nextData = {
        items,
        parsedUrls: nextParsedUrls,
        lastCheckedAt: Date.now(),
        lastCheckDate: today,
        lastError: "",
        unreadIds: [...unreadSet],
        notifiedKeys: [...notifiedSet].slice(-200)
      };

      await saveCoinData(nextData);
      await updateCoinBadge(nextData, settings);
      return {
        ok: true,
        reason,
        newCount: newItems.length,
        data: nextData,
        settings,
        nextAlarmTime: await getNextCoinAlarmTime()
      };
    } catch (error) {
      const errorMsg = error?.name === "AbortError"
        ? "请求中国人民银行官网超时，请稍后再试。"
        : (error?.message || "检查纪念币发行信息失败，请检查网络连接。");
      const nextData = {
        ...prevData,
        lastError: errorMsg
      };
      await saveCoinData(nextData).catch(() => {});
      return {
        ok: false,
        error: errorMsg,
        data: nextData,
        settings,
        nextAlarmTime: await getNextCoinAlarmTime()
      };
    } finally {
      activeCoinCheckPromise = null;
    }
  })();

  return activeCoinCheckPromise;
}

async function openCoinCalendarTab(coinId) {
  const baseUrl = chrome.runtime.getURL("coin-calendar.html");
  const targetUrl = coinId ? `${baseUrl}#coin=${encodeURIComponent(coinId)}` : baseUrl;
  const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` }).catch(() => []);
  if (existingTabs.length > 0 && existingTabs[0].id !== undefined) {
    const tab = existingTabs[0];
    await chrome.tabs.update(tab.id, { url: targetUrl, active: true }).catch(() => {});
    if (tab.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  } else {
    await chrome.tabs.create({ url: targetUrl });
  }
  const { data, settings } = await loadCoinState();
  if (data.unreadIds.length) {
    data.unreadIds = [];
    await saveCoinData(data).catch(() => {});
    await updateCoinBadge(data, settings);
  }
}

async function initCoinScheduler() {
  const { data, settings } = await loadCoinState();
  await updateCoinBadge(data, settings);

  if (settings.enabled) {
    const existing = await getNextCoinAlarmTime();
    if (!existing) {
      await scheduleNextCoinAlarm(settings);
    }
    // 首次安装无数据，或今天已超过设定检查时间但今日尚未检查时，自动补检一次
    const today = coinParser.todayYmd();
    const now = new Date();
    const [hh, mm] = settings.checkTime.split(":").map(Number);
    const passedTodayCheckTime = now.getHours() > hh || (now.getHours() === hh && now.getMinutes() >= mm);
    if (!data.lastCheckedAt || (data.lastCheckDate < today && passedTodayCheckTime)) {
      void checkCoins({ reason: data.lastCheckedAt ? "catchup" : "initial" });
    }
  }
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm?.name !== COIN_ALARM_NAME) return;
    loadCoinState().then(async ({ settings }) => {
      if (settings.enabled) {
        await checkCoins({ reason: "daily-alarm" });
        await scheduleNextCoinAlarm(settings);
      }
    }).catch(() => {});
  });
}

if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener(notifyId => {
    if (!String(notifyId || "").startsWith(COIN_NOTIFY_PREFIX)) return;
    chrome.notifications.clear(notifyId).catch(() => {});
    const suffix = notifyId.slice(COIN_NOTIFY_PREFIX.length);
    const coinId = suffix.startsWith("coin:") ? suffix.slice(5) : "";
    void openCoinCalendarTab(coinId);
  });
}

if (chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    void initCoinScheduler();
  });
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void initCoinScheduler();
  });
}

function handleCoinMessage(message, respond) {
  if (!message || typeof message.type !== "string" || !message.type.startsWith("quiet-play:coins-")) {
    return false;
  }

  if (message.type === "quiet-play:coins-get-state") {
    Promise.all([loadCoinState(), getNextCoinAlarmTime()])
      .then(([{ data, settings }, nextAlarmTime]) => {
        respond({
          ok: true,
          data,
          settings,
          nextAlarmTime,
          checking: Boolean(activeCoinCheckPromise)
        });
      })
      .catch(() => respond({ ok: false, error: "读取纪念币数据失败" }));
    return true;
  }

  if (message.type === "quiet-play:coins-check-now") {
    checkCoins({ force: Boolean(message.force), reason: "manual" })
      .then(result => respond(result))
      .catch(() => respond({ ok: false, error: "检查纪念币发行信息失败，请重试。" }));
    return true;
  }

  if (message.type === "quiet-play:coins-save-settings") {
    saveCoinSettings(message.settings || {})
      .then(async settings => {
        respond({
          ok: true,
          settings,
          nextAlarmTime: await getNextCoinAlarmTime()
        });
      })
      .catch(() => respond({ ok: false, error: "保存纪念币定时设置失败，请重试。" }));
    return true;
  }

  if (message.type === "quiet-play:coins-mark-read") {
    loadCoinState()
      .then(async ({ data, settings }) => {
        if (data.unreadIds.length) {
          data.unreadIds = [];
          await saveCoinData(data);
          await updateCoinBadge(data, settings);
        }
        respond({ ok: true });
      })
      .catch(() => respond({ ok: false }));
    return true;
  }

  if (message.type === "quiet-play:coins-open-calendar") {
    openCoinCalendarTab(message.coinId || "")
      .then(() => respond({ ok: true }))
      .catch(() => respond({ ok: false }));
    return true;
  }

  return false;
}

// Service Worker 每次启动时校验定时任务与角标状态
void initCoinScheduler();
