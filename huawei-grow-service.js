/* 华为云开发者成长中心 · 每日积分后台定时与自动化执行服务（运行于扩展 Service Worker） */

let activeHuaweiRunPromise = null;
let activeHuaweiSyncPromise = null;
let lastGrowTabResumeCheckAt = 0;
const ownedBackgroundTabIds = new Set();

async function markPendingResumeToday() {
  const { data, settings } = await loadHuaweiState();
  const today = huaweiGrowCore.todayYmd();
  if (huaweiGrowCore.summarizeDayStatus(data, settings, today).allDone) return;
  if (data.pendingResumeDate !== today) {
    data.pendingResumeDate = today;
    await saveHuaweiData(data);
  }
}

async function loadHuaweiState() {
  const keys = [huaweiGrowCore.HUAWEI_DATA_KEY, huaweiGrowCore.HUAWEI_SETTINGS_KEY];
  const stored = await chrome.storage.local.get(keys).catch(() => ({}));
  const settings = huaweiGrowCore.sanitizeSettings(stored[huaweiGrowCore.HUAWEI_SETTINGS_KEY]);
  const data = huaweiGrowCore.normalizeData(stored[huaweiGrowCore.HUAWEI_DATA_KEY]);
  // 若 Service Worker 重启后残留上次未结束的 running 标志，且当前无运行中 Promise，自动复位
  if (data.running && !activeHuaweiRunPromise) {
    data.running = false;
    data.runningProgress = "";
  }
  return { data, settings };
}

async function saveHuaweiData(data) {
  await chrome.storage.local.set({ [huaweiGrowCore.HUAWEI_DATA_KEY]: data }).catch(() => {});
}

async function saveHuaweiSettings(partial) {
  const { data, settings } = await loadHuaweiState();
  const merged = {
    ...settings,
    ...partial,
    tasks: {
      ...settings.tasks,
      ...(partial && typeof partial.tasks === "object" ? partial.tasks : {})
    }
  };
  const next = huaweiGrowCore.sanitizeSettings(merged);
  await chrome.storage.local.set({ [huaweiGrowCore.HUAWEI_SETTINGS_KEY]: next });
  await scheduleNextHuaweiAlarm(next);
  if (data.autoRetry || !next.enabled) await reconcileHuaweiCatchup();
  return next;
}

async function scheduleNextHuaweiAlarm(settings) {
  if (!chrome.alarms) return null;
  await chrome.alarms.clear(huaweiGrowCore.HUAWEI_ALARM_NAME).catch(() => {});
  if (!settings?.enabled) return null;
  // 在用户设定时间后附加 0–8 分钟自然随机偏移，弹窗直接显示实际排好的时间点
  const when = huaweiGrowCore.computeJitteredRunTimestamp(settings.runTime, new Date(), 8);
  await chrome.alarms.create(huaweiGrowCore.HUAWEI_ALARM_NAME, { when });
  return when;
}

// 漏跑和失败重试共用一个一次性闹钟。每次唤醒都以本地记录为准，不重新计算等待时长。
async function reconcileHuaweiCatchup() {
  if (!chrome.alarms) return;
  const { data, settings } = await loadHuaweiState();
  const name = huaweiGrowCore.HUAWEI_CATCHUP_ALARM_NAME;
  const existing = await chrome.alarms.get(name).catch(() => null);
  if (!needsHuaweiCatchup(data, settings, huaweiGrowCore.todayYmd())) {
    if (existing) await chrome.alarms.clear(name).catch(() => {});
    return;
  }
  const nextAt = data.autoRetry?.nextAt || 0;
  if (nextAt > Date.now()) {
    if (existing?.scheduledTime !== nextAt) await chrome.alarms.create(name, { when: nextAt }).catch(() => {});
  } else if (!existing) {
    // 开机错过定时或重试时点时，只补一次，先等约 24 秒让网络就绪。
    await chrome.alarms.create(name, { delayInMinutes: 0.4 }).catch(() => {});
  }
}

async function scheduleHuaweiFollowupAlarm(delayMinutes = 2.5) {
  if (!chrome.alarms) return;
  await chrome.alarms.clear(huaweiGrowCore.HUAWEI_FOLLOWUP_ALARM_NAME).catch(() => {});
  await chrome.alarms.create(huaweiGrowCore.HUAWEI_FOLLOWUP_ALARM_NAME, {
    delayInMinutes: delayMinutes
  }).catch(() => {});
}

async function getNextHuaweiAlarmTime() {
  if (!chrome.alarms) return null;
  const alarm = await chrome.alarms.get(huaweiGrowCore.HUAWEI_ALARM_NAME).catch(() => null);
  return alarm?.scheduledTime || null;
}

function sendHuaweiNotification(kind, title, message) {
  if (!chrome.notifications?.create) return Promise.resolve();
  const id = `${huaweiGrowCore.HUAWEI_NOTIFY_PREFIX}${kind}:${Date.now()}`;
  return chrome.notifications.create(id, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
    title,
    message,
    priority: 1
  }).catch(() => {});
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/* 分段休眠：每 4 秒触达一次轻量扩展 API 保持 MV3 Service Worker 活跃并回调进度 */
async function sleepWithKeepAlive(totalMs, onTick) {
  const start = Date.now();
  const stepMs = 4000;
  while (true) {
    const elapsed = Date.now() - start;
    const remaining = totalMs - elapsed;
    if (remaining <= 0) break;
    await sleep(Math.min(stepMs, remaining));
    // 轻量异步调用防止 Service Worker 超过 30 秒空闲被休眠
    await chrome.runtime.getPlatformInfo().catch(() => {});
    if (typeof onTick === "function") {
      await onTick(Math.min(Date.now() - start, totalMs), totalMs);
    }
  }
}

async function huaweiFetchJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { ...(options.headers || {}) };
    if (options.body && typeof options.body === "string" && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(url, {
      method: options.method || "GET",
      credentials: options.credentials || "include",
      cache: "no-cache",
      headers,
      body: options.body,
      signal: controller.signal
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: response.ok, status: response.status, json, text };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("请求华为云接口超时，请检查网络连接。");
    }
    throw new Error(error?.message || "请求华为云接口失败，请检查网络连接。");
  } finally {
    clearTimeout(timer);
  }
}

/* AI 云原生实践中心网关偶发 502，封装带指数退避的 JSON 请求 */
async function aiDevBpFetchJson(path, options = {}, token = "", retries = 2) {
  const url = `${huaweiGrowCore.AIDEVBP_BASE}${path}`;
  let lastResult = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const headers = { Accept: "application/json", ...(options.headers || {}) };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    try {
      const res = await huaweiFetchJson(url, { ...options, headers }, 18000);
      lastResult = res;
      if (![502, 503, 504].includes(res.status)) {
        return res;
      }
    } catch (error) {
      if (attempt >= retries) throw error;
    }
    if (attempt < retries) {
      await sleep(1500 * (attempt + 1));
    }
  }
  return lastResult;
}

const EMPTY_AIDEVBP_TOKEN = Object.freeze({
  accessToken: "",
  refreshToken: "",
  expiresAt: 0,
  updatedAt: 0
});

/* 对齐官方前端 _t()：使用 refresh_token 直接后台无感续签（零标签页、内置 502 重试） */
async function refreshAiDevBpToken(refreshToken) {
  if (!refreshToken) return { ok: false, status: 0 };
  const res = await aiDevBpFetchJson(
    "/api/v1/auth/refresh",
    {
      method: "POST",
      body: JSON.stringify({ refresh_token: refreshToken })
    },
    "",
    2
  ).catch(() => null);
  const accessToken = res?.json?.data?.access_token || "";
  const nextRefreshToken = res?.json?.data?.refresh_token || refreshToken;
  if (res?.ok && accessToken) {
    return {
      ok: true,
      accessToken,
      refreshToken: nextRefreshToken,
      expiresAt: huaweiGrowCore.resolveAiDevBpExpiresAt(accessToken)
    };
  }
  return { ok: false, status: res?.status || 0 };
}

/* 在不打扰用户的前提下打开静默后台标签页，执行回调后必定安全关闭 */
async function withBackgroundTab(url, runner, { loadTimeoutMs = 25000 } = {}) {
  const tab = await chrome.tabs.create({ url, active: false });
  const tabId = tab?.id;
  if (tabId === undefined) {
    throw new Error("无法创建后台辅助标签页。");
  }
  ownedBackgroundTabIds.add(tabId);

  let tabRemoved = false;
  let redirectLoginDetected = false;

  const onRemoved = removedId => {
    if (removedId === tabId) tabRemoved = true;
  };
  const onUpdated = (updatedId, changeInfo, updatedTab) => {
    if (updatedId !== tabId) return;
    const currentUrl = changeInfo.url || updatedTab?.url || "";
    if (/^https:\/\/auth\.huaweicloud\.com\//i.test(currentUrl)) {
      redirectLoginDetected = true;
    }
  };

  chrome.tabs.onRemoved.addListener(onRemoved);
  chrome.tabs.onUpdated.addListener(onUpdated);

  const waitUntilLoaded = () =>
    new Promise(resolve => {
      const started = Date.now();
      const poll = async () => {
        if (tabRemoved || redirectLoginDetected) {
          resolve({ loaded: false, removed: tabRemoved, redirectedToLogin: redirectLoginDetected });
          return;
        }
        const info = await chrome.tabs.get(tabId).catch(() => null);
        if (!info) {
          tabRemoved = true;
          resolve({ loaded: false, removed: true, redirectedToLogin: false });
          return;
        }
        if (/^https:\/\/auth\.huaweicloud\.com\//i.test(info.url || "")) {
          redirectLoginDetected = true;
          resolve({ loaded: false, removed: false, redirectedToLogin: true });
          return;
        }
        if (info.status === "complete") {
          resolve({ loaded: true, removed: false, redirectedToLogin: false, url: info.url || "" });
          return;
        }
        if (Date.now() - started >= loadTimeoutMs) {
          resolve({ loaded: false, timeout: true, removed: false, redirectedToLogin: false, url: info.url || "" });
          return;
        }
        setTimeout(poll, 400);
      };
      void poll();
    });

  try {
    const loadState = await waitUntilLoaded();
    return await runner({
      tabId,
      loadState,
      isRemoved: () => tabRemoved,
      isRedirectedToLogin: () => redirectLoginDetected
    });
  } finally {
    ownedBackgroundTabIds.delete(tabId);
    chrome.tabs.onRemoved.removeListener(onRemoved);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    if (!tabRemoved) {
      await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

/* 带重试向后台标签页桥接脚本发消息（兼容 document_idle 刚加载完成的短暂窗口） */
async function sendBridgeMessage(tabId, message, { retries = 6, retryDelayMs = 600 } = {}) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, message);
      if (res && typeof res === "object") return res;
    } catch {
      if (i >= retries) break;
    }
    await sleep(retryDelayMs);
  }
  return null;
}

/* 构造在指定同站页面上下文中执行 fetch 的代理函数（完整携带 SameSite=Lax / HttpOnly Cookie 与合法 Origin） */
function createTabBridgeFetcher(tabId) {
  return async function bridgeFetchJson(url, options = {}, timeoutMs = 15000) {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: "quiet-play:huawei-bridge-fetch",
      url,
      method: options.method || "GET",
      body: typeof options.body === "string" ? options.body : undefined,
      contentType: typeof options.contentType === "string" ? options.contentType : undefined,
      bearerToken: typeof options.bearerToken === "string" ? options.bearerToken : undefined,
      timeoutMs
    }).catch(() => null);
    if (!res || typeof res !== "object") {
      throw new Error("页面桥接通信中断，请重试。");
    }
    if (res.status === 0 && res.error) {
      throw new Error(res.error);
    }
    return {
      ok: Boolean(res.ok),
      status: Number(res.status) || 0,
      json: res.json ?? null,
      text: typeof res.text === "string" ? res.text : ""
    };
  };
}

/* 获取同站页面执行上下文：优先零开销复用已打开标签页，否则静默开启不聚焦后台临时标签页并确保用完关闭 */
async function withSiteBridgeContext({ matchPattern, fallbackUrl, allowCreateTab = true }, runner) {
  if (chrome.tabs?.query) {
    const existingTabs = await chrome.tabs.query({ url: matchPattern }).catch(() => []);
    for (const tab of existingTabs) {
      if (tab?.id === undefined || tab.discarded || ownedBackgroundTabIds.has(tab.id)) continue;
      const pong = await sendBridgeMessage(
        tab.id,
        { type: "quiet-play:huawei-bridge-ping" },
        { retries: 1, retryDelayMs: 250 }
      );
      if (pong?.ok) {
        return runner(createTabBridgeFetcher(tab.id), { reusedTab: true, tabId: tab.id });
      }
    }
  }

  if (!allowCreateTab) {
    return { skippedNoContext: true };
  }

  return withBackgroundTab(
    fallbackUrl,
    async ({ tabId, loadState, isRemoved, isRedirectedToLogin }) => {
      if (isRedirectedToLogin() || loadState.redirectedToLogin) {
        return { redirectedToLogin: true };
      }
      if (isRemoved()) {
        throw new Error("后台辅助标签页被提前关闭，请重试。");
      }
      const pong = await sendBridgeMessage(
        tabId,
        { type: "quiet-play:huawei-bridge-ping" },
        { retries: 8, retryDelayMs: 450 }
      );
      if (isRedirectedToLogin()) {
        return { redirectedToLogin: true };
      }
      if (!pong?.ok) {
        throw new Error("未能连接页面同站桥接脚本，请重试或刷新目标网页。");
      }
      return runner(createTabBridgeFetcher(tabId), { reusedTab: false, tabId });
    },
    { loadTimeoutMs: 25000 }
  );
}

/* ---------- 1. 同步成长中心登录态、总积分与 5 项每日任务状态 ---------- */
async function fetchGrowSnapshot(fetchJson, prevData, settings, today, now) {
  const infoRes = await fetchJson(
    `${huaweiGrowCore.GROW_API_BASE}/v1/hdgrowservice/user/info`,
    { method: "GET" }
  );

  if (infoRes.status === 401 || infoRes.json?.code === 401) {
    const nextData = huaweiGrowCore.normalizeData({
      ...prevData,
      loggedIn: false,
      lastSyncAt: now,
      lastSyncDate: today,
      lastError: ""
    }, today);
    await saveHuaweiData(nextData);
    return { ok: true, loggedIn: false, data: nextData, settings };
  }

  if (!infoRes.ok || !infoRes.json || infoRes.json.code !== 0) {
    throw new Error(infoRes.json?.message || `读取成长中心用户信息失败（HTTP ${infoRes.status}）`);
  }

  const userData = infoRes.json.data || {};
  const [tasksRes, npRes] = await Promise.all([
    fetchJson(`${huaweiGrowCore.GROW_API_BASE}/v1/hdgrowservice/user/tasks`, {
      method: "POST",
      body: JSON.stringify({
        category_id: null,
        biz_type: "opc",
        show: true,
        page_no: 1,
        page_size: 100
      })
    }),
    fetchJson(`${huaweiGrowCore.GROW_API_BASE}/v1/hdgrowservice/user/natural-person/local`, {
      method: "GET"
    }).catch(() => null)
  ]);

  if (tasksRes.status === 401 || tasksRes.json?.code === 401) {
    const nextData = huaweiGrowCore.normalizeData({
      ...prevData,
      loggedIn: false,
      lastSyncAt: now,
      lastSyncDate: today,
      lastError: ""
    }, today);
    await saveHuaweiData(nextData);
    return { ok: true, loggedIn: false, data: nextData, settings };
  }

  if (!tasksRes.ok || !tasksRes.json || tasksRes.json.code !== 0) {
    throw new Error(tasksRes.json?.message || `读取成长中心任务列表失败（HTTP ${tasksRes.status}）`);
  }

  const records = Array.isArray(tasksRes.json.data?.records)
    ? tasksRes.json.data.records
    : (Array.isArray(tasksRes.json.data) ? tasksRes.json.data : []);
  const mergedTasks = huaweiGrowCore.mergeGrowTasks(prevData.tasks, records, now, today);
  const npData = npRes?.ok && npRes.json?.code === 0 ? (npRes.json.data || {}) : null;

  const nextData = huaweiGrowCore.normalizeData({
    ...prevData,
    loggedIn: true,
    account: {
      displayName: huaweiGrowCore.maskAccountName(userData.iam_name || userData.domain_name || ""),
      totalPoints: Number(userData.total_points) || 0,
      isFirstNaturalPerson: npData ? Boolean(npData.is_first) : (userData.is_first_natural_person === 1),
      selectionRequired: Boolean(npData?.selection_required),
      multiAccount: Boolean(npData?.multi_account)
    },
    tasks: mergedTasks,
    lastSyncAt: now,
    lastSyncDate: today,
    lastError: ""
  }, today);

  await saveHuaweiData(nextData);
  return { ok: true, loggedIn: true, data: nextData, settings };
}

async function syncGrowStatus({ silent = false, allowBackgroundTab = true, fetchJson = null } = {}) {
  if (activeHuaweiSyncPromise && !fetchJson) return activeHuaweiSyncPromise;

  const runSync = (async () => {
    const { data: prevData, settings } = await loadHuaweiState();
    const today = huaweiGrowCore.todayYmd();
    const now = Date.now();

    try {
      if (typeof fetchJson === "function") {
        return await fetchGrowSnapshot(fetchJson, prevData, settings, today, now);
      }

      const bridged = await withSiteBridgeContext(
        {
          matchPattern: "https://grow.developer.huaweicloud.com/*",
          fallbackUrl: huaweiGrowCore.GROW_HOME_URL,
          allowCreateTab: allowBackgroundTab
        },
        async siteFetch => fetchGrowSnapshot(siteFetch, prevData, settings, today, now)
      );

      if (bridged?.skippedNoContext) {
        return { ok: true, skipped: true, loggedIn: prevData.loggedIn, data: prevData, settings };
      }
      if (bridged?.redirectedToLogin) {
        const nextData = huaweiGrowCore.normalizeData({
          ...prevData,
          loggedIn: false,
          lastSyncAt: now,
          lastSyncDate: today,
          lastError: ""
        }, today);
        await saveHuaweiData(nextData);
        return { ok: true, loggedIn: false, data: nextData, settings };
      }
      return bridged;
    } catch (error) {
      const msg = error?.message || "同步华为云成长中心状态失败，请稍后重试。";
      if (!silent) {
        const nextData = { ...prevData, lastError: msg };
        await saveHuaweiData(nextData);
        return { ok: false, error: msg, data: nextData, settings };
      }
      return { ok: false, error: msg, data: prevData, settings };
    } finally {
      if (!fetchJson) activeHuaweiSyncPromise = null;
    }
  })();

  if (!fetchJson) activeHuaweiSyncPromise = runSync;
  return runSync;
}

/* ---------- 2. 单项任务执行器 ---------- */

/* 任务 1：每日签到（成长中心同站上下文 POST /user/sign-in） */
async function executeDailySignIn(fetchJson = null) {
  const invoke = async siteFetch => {
    const res = await siteFetch(`${huaweiGrowCore.GROW_API_BASE}/v1/hdgrowservice/user/sign-in`, {
      method: "POST"
    });
    if (res.status === 401 || res.json?.code === 401) {
      return {
        tag: "daily_login",
        status: "need_login",
        detail: "华为云登录状态已失效，请重新登录。",
        actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
        actionLabel: "去登录"
      };
    }
    if (!res.ok || !res.json) {
      return {
        tag: "daily_login",
        status: "error",
        detail: `签到接口响应异常（HTTP ${res.status}）`,
        actionUrl: huaweiGrowCore.GROW_HOME_URL,
        actionLabel: "打开成长中心"
      };
    }
    if (res.json.code !== 0) {
      const mapped = huaweiGrowCore.translateSignInError(res.json.code, res.json.message);
      return { tag: "daily_login", ...mapped };
    }
    const payload = res.json.data || {};
    const pts = Number(payload.points) || 10;
    return {
      tag: "daily_login",
      status: "done",
      points: pts,
      totalPoints: Number.isFinite(Number(payload.total_points)) ? Number(payload.total_points) : null,
      detail: payload.signed ? "今日已签到" : `签到成功，+${pts} 积分`
    };
  };

  if (typeof fetchJson === "function") {
    return invoke(fetchJson);
  }
  const bridged = await withSiteBridgeContext(
    {
      matchPattern: "https://grow.developer.huaweicloud.com/*",
      fallbackUrl: huaweiGrowCore.GROW_HOME_URL,
      allowCreateTab: true
    },
    invoke
  );
  if (bridged?.redirectedToLogin) {
    return {
      tag: "daily_login",
      status: "need_login",
      detail: "华为云登录状态已失效，请重新登录。",
      actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
      actionLabel: "去登录"
    };
  }
  return bridged;
}

/* 任务 2：每日浏览一个鸿蒙案例（打开真实案例详情后台页 + 立即首拍心跳 + 4.5s 轮询 + 同步服务端轮换 session_id） */
async function executeHarmonyCaseView(recentIds, onProgress) {
  onProgress?.("正在连接鸿蒙实践中心…");
  const prep = await withSiteBridgeContext(
    {
      matchPattern: "https://harmonybp.developer.huaweicloud.com/*",
      fallbackUrl: `${huaweiGrowCore.HARMONY_BASE}/#practice-tasks`,
      allowCreateTab: true
    },
    async siteFetch => {
      onProgress?.("正在检查鸿蒙实践中心任务状态…");
      const taskRes = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/case-view-daily`, {
        method: "GET"
      });
      if (taskRes.status === 401 || taskRes.json?.logged_in === false) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_daily_case_view",
            status: "need_login",
            detail: "鸿蒙实践中心未检测到华为云登录态，请重新登录。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          }
        };
      }
      if (!taskRes.ok || !taskRes.json) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_daily_case_view",
            status: "error",
            detail: `读取鸿蒙任务状态失败（HTTP ${taskRes.status}）`
          }
        };
      }

      const taskInfo = taskRes.json.task || {};
      if (taskInfo.completed_at || (taskInfo.today_status && taskInfo.today_status !== "todo")) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_daily_case_view",
            status: "pending_sync",
            points: 10,
            detail: "鸿蒙站确认已完成，等待成长中心同步到账"
          }
        };
      }

      const casesRes = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/cases?page=1&pageSize=30`, {
        method: "GET"
      });
      const caseList = Array.isArray(casesRes.json?.cases) ? casesRes.json.cases : [];
      const { item: picked, nextRecentIds } = huaweiGrowCore.pickNextCase(caseList, recentIds);
      if (!picked?.id) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_daily_case_view",
            status: "error",
            detail: "未获取到可用的鸿蒙实践案例列表，请稍后重试。"
          }
        };
      }

      return {
        doneEarly: false,
        picked,
        nextRecentIds,
        needSeconds: Number(taskInfo.need_seconds) || 30
      };
    }
  );

  if (prep?.redirectedToLogin) {
    return {
      tag: "hm_daily_case_view",
      status: "need_login",
      detail: "鸿蒙实践中心跳转登录页，请先登录华为云账号。",
      actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
      actionLabel: "去登录"
    };
  }
  if (prep?.doneEarly) {
    return prep.result;
  }

  const { picked, nextRecentIds, needSeconds: defaultNeedSeconds } = prep;
  const caseDetailUrl = `${huaweiGrowCore.HARMONY_BASE}/cases/${encodeURIComponent(picked.id)}`;
  onProgress?.(`正在后台打开《${picked.title || "鸿蒙案例"}》详情页…`);

  // 在真实的案例详情页后台上下文中执行建会话与心跳，确保 Referer 与文档加载完全匹配官方前端
  const detailRun = await withBackgroundTab(
    caseDetailUrl,
    async ({ tabId, loadState, isRemoved, isRedirectedToLogin }) => {
      if (isRedirectedToLogin() || loadState.redirectedToLogin) {
        return {
          tag: "hm_daily_case_view",
          status: "need_login",
          detail: "鸿蒙案例详情页跳转登录页，请先登录华为云账号。",
          actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
          actionLabel: "去登录"
        };
      }
      if (isRemoved()) {
        return {
          tag: "hm_daily_case_view",
          status: "error",
          detail: "鸿蒙案例后台辅助页被提前关闭。"
        };
      }

      const pong = await sendBridgeMessage(
        tabId,
        { type: "quiet-play:huawei-bridge-ping" },
        { retries: 8, retryDelayMs: 450 }
      );
      if (!pong?.ok) {
        return {
          tag: "hm_daily_case_view",
          status: "error",
          detail: "未能连接鸿蒙案例详情页脚本，请重试。",
          actionUrl: caseDetailUrl,
          actionLabel: "打开案例"
        };
      }

      const siteFetch = createTabBridgeFetcher(tabId);
      // 同步预热详情文档接口，模拟真实渲染阅读停顿后再建立浏览会话
      await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/cases/${encodeURIComponent(picked.id)}/document`, {
        method: "GET"
      }).catch(() => null);
      await sleep(huaweiGrowCore.randomInt(650, 1850));

      const createSession = async () => {
        const sRes = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/case-view-daily/sessions`, {
          method: "POST",
          body: JSON.stringify({ case_id: picked.id })
        });
        return sRes;
      };

      const sessionRes = await createSession();
      if (sessionRes.status === 401) {
        return {
          tag: "hm_daily_case_view",
          status: "need_login",
          detail: "鸿蒙实践中心会话已过期，请重新登录。",
          actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
          actionLabel: "去登录"
        };
      }

      let sessionId = sessionRes.json?.session_id || "";
      let needSeconds = Number(sessionRes.json?.need_seconds) || defaultNeedSeconds || 30;
      if (!sessionRes.ok || !sessionId) {
        return {
          tag: "hm_daily_case_view",
          status: "error",
          nextRecentIds,
          detail: sessionRes.json?.message || `创建鸿蒙浏览会话失败（HTTP ${sessionRes.status}）`,
          actionUrl: caseDetailUrl,
          actionLabel: "打开案例"
        };
      }

      onProgress?.(`正在后台浏览《${picked.title || "鸿蒙案例"}》（0/${needSeconds} 秒）…`);
      const maxBeats = Math.max(15, Math.ceil(needSeconds / 4) + 8);
      let rebuildCount = 0;
      let lastAccSec = 0;
      let lastStatus = 0;
      let lastErrMsg = "";

      // beat = 0 立即发送首次心跳，后续以 4.6–6.8 秒自然随机间隔心跳（远低于 15s max_gap_ms，打破等距节奏）
      for (let beat = 0; beat <= maxBeats; beat++) {
        if (beat > 0) {
          await sleep(huaweiGrowCore.randomInt(4600, 6800));
          await chrome.runtime.getPlatformInfo().catch(() => {});
        }
        if (isRemoved() || isRedirectedToLogin()) {
          return {
            tag: "hm_daily_case_view",
            status: isRedirectedToLogin() ? "need_login" : "error",
            detail: isRedirectedToLogin() ? "鸿蒙实践中心会话已过期，请重新登录。" : "鸿蒙案例后台辅助页被提前关闭。"
          };
        }

        const hbRes = await siteFetch(
          `${huaweiGrowCore.HARMONY_BASE}/api/growth/sessions/${encodeURIComponent(sessionId)}/heartbeat`,
          {
            method: "POST",
            body: JSON.stringify({ session_id: sessionId })
          }
        );
        lastStatus = hbRes.status;

        if (hbRes.status === 401) {
          return {
            tag: "hm_daily_case_view",
            status: "need_login",
            detail: "鸿蒙实践中心登录状态已失效，请重新登录。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          };
        }

        // 404 / 409 代表会话失效或被其他标签页抢占：自动重建一次会话继续计时
        if ((hbRes.status === 404 || hbRes.status === 409) && rebuildCount < 1) {
          rebuildCount += 1;
          const retrySession = await createSession().catch(() => null);
          if (retrySession?.ok && retrySession.json?.session_id) {
            sessionId = retrySession.json.session_id;
            continue;
          }
        }

        if (!hbRes.ok || !hbRes.json) {
          lastErrMsg = hbRes.json?.message || `HTTP ${hbRes.status}`;
          continue;
        }

        const hb = hbRes.json;
        // 对齐官方前端：服务端若轮换下发新 session_id，立即同步替换
        if (!hb.completed && typeof hb.session_id === "string" && hb.session_id && hb.session_id !== sessionId) {
          sessionId = hb.session_id;
        }
        if (typeof hb.need_ms === "number" && hb.need_ms > 0) {
          needSeconds = Math.ceil(hb.need_ms / 1000);
        }
        if (typeof hb.accumulated_ms === "number") {
          lastAccSec = Math.min(needSeconds, Math.round(hb.accumulated_ms / 1000));
        }
        onProgress?.(`正在后台浏览《${picked.title || "鸿蒙案例"}》（${lastAccSec}/${needSeconds} 秒）…`);

        if (hb.completed || hb.already_awarded_today) {
          // 达标后再自然多停留 3–8 秒，避免满 30 秒当毫秒立刻关闭页面
          if (!hb.already_awarded_today) {
            const extraMs = huaweiGrowCore.randomInt(3200, 8400);
            onProgress?.(`《${picked.title || "鸿蒙案例"}》已达标，自然收尾中…`);
            await sleep(extraMs);
          }
          return {
            tag: "hm_daily_case_view",
            status: "pending_sync",
            points: Number(hb.points) || 10,
            nextRecentIds,
            detail: hb.already_awarded_today
              ? "鸿蒙站今日已发分，等待成长中心同步"
              : `已浏览《${picked.title || "鸿蒙案例"}》满 ${needSeconds} 秒，预计 5 分钟内到账`
          };
        }
      }

      // 超时前再复查一次鸿蒙任务状态，避免最后一拍已落库但响应未及时标记
      const recheck = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/case-view-daily`, {
        method: "GET"
      }).catch(() => null);
      const recheckTask = recheck?.json?.task;
      if (recheckTask?.completed_at || (recheckTask?.today_status && recheckTask.today_status !== "todo")) {
        return {
          tag: "hm_daily_case_view",
          status: "pending_sync",
          points: 10,
          nextRecentIds,
          detail: `已浏览《${picked.title || "鸿蒙案例"}》并确认完成，预计 5 分钟内到账`
        };
      }

      const diag = lastErrMsg ? `（${lastErrMsg}）` : `（仅累计 ${lastAccSec}/${needSeconds} 秒，HTTP ${lastStatus || "无响应"}）`;
      return {
        tag: "hm_daily_case_view",
        status: "error",
        nextRecentIds,
        detail: `鸿蒙案例浏览未确认完成${diag}，可重试或打开案例页停留 30 秒`,
        actionUrl: caseDetailUrl,
        actionLabel: "打开案例"
      };
    },
    { loadTimeoutMs: 25000 }
  );

  return detailRun;
}

/* ---------- 任务 2.5：Star 一个鸿蒙案例代码仓（复用 AtomGit/GitCode 浏览器会话自动 Star 未点过仓 + 鸿蒙实践中心核验） ---------- */
function collectGitCodeAccountAliases(session) {
  const aliases = new Set();
  const push = val => {
    if (typeof val === "string" && val.trim()) aliases.add(val.trim().toLowerCase());
  };
  push(session?.username);
  const info = session?.userInfo;
  if (info && typeof info === "object") {
    push(info.username);
    push(info.atomgit_username);
    push(info.login);
    push(info.user_name);
  }
  return aliases;
}

/* 获取 AtomGit / GitCode 已登录同站上下文（优先复用用户已开页，否则依次静默探测 gitcode.com 与 atomgit.com） */
async function withGitCodeBridgeContext(primaryOrg, onProgress, runner) {
  const safeOrg = encodeURIComponent(primaryOrg || huaweiGrowCore.DEFAULT_HARMONY_STAR_ORG);
  let lastTransientDetail = "";

  // 1) 优先零开销复用已打开且处于登录态的 gitcode.com / atomgit.com 标签页
  if (chrome.tabs?.query) {
    const patterns = [
      `${huaweiGrowCore.GITCODE_BASE}/*`,
      "https://www.gitcode.com/*",
      `${huaweiGrowCore.ATOMGIT_BASE}/*`,
      "https://www.atomgit.com/*"
    ];
    const seenIds = new Set();
    for (const pattern of patterns) {
      const existingTabs = await chrome.tabs.query({ url: pattern }).catch(() => []);
      for (const tab of existingTabs) {
        if (tab?.id === undefined || tab.discarded || seenIds.has(tab.id) || ownedBackgroundTabIds.has(tab.id)) continue;
        seenIds.add(tab.id);
        const probe = await sendBridgeMessage(
          tab.id,
          { type: "quiet-play:huawei-bridge-gitcode-probe" },
          { retries: 1, retryDelayMs: 300 }
        );
        if (probe?.status === "ok" && probe.apiBase) {
          return runner(createTabBridgeFetcher(tab.id), probe, { tabId: tab.id, reusedTab: true });
        }
        if (probe?.status === "transient" && probe.detail) {
          lastTransientDetail = probe.detail;
        }
      }
    }
  }

  // 2) 未复用成功时，依次静默打开 gitcode.com 与 atomgit.com 后台页探测登录态并在完成后关闭
  const fallbackTargets = [
    { label: "GitCode", url: `${huaweiGrowCore.GITCODE_BASE}/${safeOrg}` },
    { label: "AtomGit", url: `${huaweiGrowCore.ATOMGIT_BASE}/${safeOrg}` }
  ];

  for (const target of fallbackTargets) {
    onProgress?.(`正在检测 ${target.label} 登录状态…`);
    const outcome = await withBackgroundTab(
      target.url,
      async ({ tabId, isRemoved }) => {
        if (isRemoved()) {
          return { outcome: "error", detail: `${target.label} 后台辅助页被提前关闭。` };
        }
        const pong = await sendBridgeMessage(
          tabId,
          { type: "quiet-play:huawei-bridge-ping" },
          { retries: 8, retryDelayMs: 450 }
        );
        if (!pong?.ok) {
          return { outcome: "transient", detail: `未能连接 ${target.label} 页面桥接脚本。` };
        }
        const probe = await sendBridgeMessage(
          tabId,
          { type: "quiet-play:huawei-bridge-gitcode-probe" },
          { retries: 2, retryDelayMs: 600 }
        );
        if (probe?.status === "ok" && probe.apiBase) {
          const result = await runner(createTabBridgeFetcher(tabId), probe, { tabId, reusedTab: false });
          return { outcome: "ran", result };
        }
        if (probe?.status === "transient") {
          return { outcome: "transient", detail: probe.detail || `${target.label} 接口暂时繁忙，请稍后重试。` };
        }
        return { outcome: "need_login", detail: probe?.detail || `未检测到 ${target.label} 登录状态。` };
      },
      { loadTimeoutMs: 25000 }
    );

    if (outcome?.outcome === "ran") {
      return outcome.result;
    }
    if (outcome?.outcome === "transient") {
      lastTransientDetail = outcome.detail || lastTransientDetail;
      break;
    }
    if (outcome?.outcome === "error") {
      return { gitcodeError: true, detail: outcome.detail };
    }
  }

  if (lastTransientDetail) {
    return { gitcodeError: true, detail: lastTransientDetail };
  }
  return { gitcodeNeedLogin: true };
}

/* 触发鸿蒙实践中心 gitcode-star 核验检查（POST /api/growth/tasks/gitcode-star/submit） */
async function triggerHarmonyStarVerifyCheck(siteFetch) {
  const res = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/gitcode-star/submit`, {
    method: "POST",
    body: JSON.stringify({ case_id: null, payload: { action: "check" } })
  });
  return res;
}

async function executeHarmonyStarCaseRepo(starredPaths, onProgress) {
  onProgress?.("正在检查鸿蒙案例仓 Star 任务状态与账号绑定…");
  const harmonyTaskUrl = `${huaweiGrowCore.HARMONY_BASE}/#practice-tasks`;

  // 阶段 A：检查鸿蒙实践中心登录态、绑定状态与今日是否已完成（已绑定时顺手乐观触发一次核验）
  const prep = await withSiteBridgeContext(
    {
      matchPattern: "https://harmonybp.developer.huaweicloud.com/*",
      fallbackUrl: harmonyTaskUrl,
      allowCreateTab: true
    },
    async siteFetch => {
      const [taskRes, bindRes] = await Promise.all([
        siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/gitcode-star`, { method: "GET" }),
        siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/bindings`, { method: "GET" }).catch(() => null)
      ]);

      if (taskRes.status === 401 || taskRes.json?.logged_in === false) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_star_case_repo",
            status: "need_login",
            detail: "鸿蒙实践中心未检测到华为云登录态，请重新登录。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          }
        };
      }
      if (!taskRes.ok || !taskRes.json) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_star_case_repo",
            status: "error",
            detail: `读取鸿蒙 Star 任务状态失败（HTTP ${taskRes.status}）`,
            actionUrl: harmonyTaskUrl,
            actionLabel: "打开页面"
          }
        };
      }

      const taskInfo = taskRes.json.task || {};
      if (taskInfo.completed_at || (taskInfo.today_status && taskInfo.today_status !== "todo")) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_star_case_repo",
            status: "pending_sync",
            points: Number(taskInfo.points_hint) || 30,
            detail: "鸿蒙站确认今日 Star 任务已完成，等待成长中心同步到账"
          }
        };
      }

      const bindings = Array.isArray(bindRes?.json?.bindings) ? bindRes.json.bindings : [];
      const gitBinding = bindings.find(b => b && b.provider === "gitcode") || null;
      const isBound = Boolean(taskInfo.git_bound || gitBinding?.login);
      if (!isBound) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_star_case_repo",
            status: "need_bind",
            detail: "请先在鸿蒙实践中心绑定 AtomGit（GitCode）账号后再执行。",
            actionUrl: harmonyTaskUrl,
            actionLabel: "去绑定"
          }
        };
      }

      // 若用户今天早些时候已手动 Star 过仓库但尚未触发核验，先轻量核验一次，避免多点 Star
      const preCheck = await triggerHarmonyStarVerifyCheck(siteFetch).catch(() => null);
      if (preCheck?.ok && (preCheck.json?.completed === true || preCheck.json?.already_awarded === true)) {
        return {
          doneEarly: true,
          result: {
            tag: "hm_star_case_repo",
            status: "pending_sync",
            points: Number(taskInfo.points_hint) || 30,
            detail: "鸿蒙站核验已达标，预计 5 分钟内到账"
          }
        };
      }

      const orgs = Array.isArray(taskInfo.orgs)
        ? taskInfo.orgs.map(x => String(x || "").trim()).filter(Boolean)
        : [];
      const repos = Array.isArray(taskInfo.repos)
        ? taskInfo.repos.map(x => String(x || "").trim()).filter(Boolean)
        : [];

      // 若任务响应未下发组织或仓库白名单，兜底拉取鸿蒙案例列表补充 publicRepo
      let fallbackCaseRepos = [];
      if (!orgs.length && !repos.length) {
        const casesRes = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/cases?page=1&pageSize=30`, {
          method: "GET"
        }).catch(() => null);
        const caseList = Array.isArray(casesRes?.json?.cases) ? casesRes.json.cases : [];
        fallbackCaseRepos = caseList.map(c => c?.publicRepo).filter(Boolean);
      }

      return {
        doneEarly: false,
        boundLogin: String(gitBinding?.login || "").trim(),
        orgs: orgs.length ? orgs : (repos.length ? [] : [huaweiGrowCore.DEFAULT_HARMONY_STAR_ORG]),
        repos,
        fallbackCaseRepos,
        points: Number(taskInfo.points_hint) || 30
      };
    }
  );

  if (prep?.redirectedToLogin) {
    return {
      tag: "hm_star_case_repo",
      status: "need_login",
      detail: "鸿蒙实践中心跳转登录页，请先登录华为云账号。",
      actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
      actionLabel: "去登录"
    };
  }
  if (prep?.doneEarly) {
    return prep.result;
  }

  const { boundLogin, orgs, repos, fallbackCaseRepos, points } = prep;
  const primaryOrg = orgs[0] || huaweiGrowCore.DEFAULT_HARMONY_STAR_ORG;

  // 阶段 B：复用浏览器 AtomGit / GitCode 会话，核对账号一致性、筛选未 Star 仓并点 Star
  const starOutcome = await withGitCodeBridgeContext(
    primaryOrg,
    onProgress,
    async (gitFetch, session, ctx) => {
      let activeAccessToken = session.accessToken || "";
      const apiBase = session.apiBase || huaweiGrowCore.GITCODE_WEB_API_BASE;
      const aliases = collectGitCodeAccountAliases(session);

      if (boundLogin && aliases.size > 0 && !aliases.has(boundLogin.toLowerCase())) {
        return {
          status: "need_gitcode_login",
          detail: `当前浏览器登录的 GitCode 账号（${session.username || [...aliases][0]}）与鸿蒙绑定账号（${boundLogin}）不一致，请切换账号或检查绑定。`,
          actionUrl: harmonyTaskUrl,
          actionLabel: "检查绑定"
        };
      }

      onProgress?.("正在获取鸿蒙案例代码仓列表…");
      const rawCandidates = [];

      // 拉取目标组织下的全部项目（支持分页，最多 5 页覆盖 500 个仓库）
      for (const org of orgs) {
        for (let page = 1; page <= 5; page++) {
          const listRes = await gitFetch(
            `${apiBase}/api/v2/groups/${encodeURIComponent(org)}/projects?page=${page}&per_page=100`,
            { method: "GET", bearerToken: activeAccessToken }
          ).catch(() => null);
          if (!listRes?.ok || !listRes.json) break;
          const items = Array.isArray(listRes.json)
            ? listRes.json
            : (Array.isArray(listRes.json.content)
                ? listRes.json.content
                : (Array.isArray(listRes.json.data) ? listRes.json.data : []));
          if (!items.length) break;
          rawCandidates.push(...items);
          const pageCount = Number(listRes.json.page_count);
          if ((Number.isFinite(pageCount) && page >= pageCount) || items.length < 100) {
            break;
          }
        }
      }

      for (const r of repos) rawCandidates.push(r);
      for (const r of fallbackCaseRepos) rawCandidates.push(r);

      const { candidates, knownStarred } = huaweiGrowCore.pickNextUnstarredRepos(rawCandidates, starredPaths);
      const starredSet = new Set(knownStarred);

      if (!candidates.length) {
        return {
          status: "error",
          nextStarredRepos: [...starredSet].slice(-200),
          detail: rawCandidates.length
            ? "目标鸿蒙案例代码仓均已 Star，暂无新的未 Star 仓库可用。"
            : "未能获取到可用的鸿蒙案例代码仓列表，请稍后重试。",
          actionUrl: `${huaweiGrowCore.GITCODE_BASE}/${encodeURIComponent(primaryOrg)}`,
          actionLabel: "查看仓库"
        };
      }

      // 从候选中随机确定起始偏移，避免所有用户按同一顺序点 Star
      const offset = huaweiGrowCore.randomInt(0, candidates.length - 1);
      const ordered = [...candidates.slice(offset), ...candidates.slice(0, offset)];
      const maxProbeCount = Math.min(ordered.length, 15);

      let starredRepo = null;
      let starAttempts = 0;

      for (let i = 0; i < maxProbeCount && starAttempts < 3; i++) {
        const cand = ordered[i];
        const parts = cand.pathWithNamespace.split("/");
        const encodedPath = `${encodeURIComponent(parts[0])}%2F${encodeURIComponent(parts[1])}`;
        onProgress?.(`正在检查《${cand.name}》Star 状态…`);

        const detailRes = await gitFetch(`${apiBase}/api/v2/projects/${encodedPath}`, {
          method: "GET",
          bearerToken: activeAccessToken
        }).catch(() => null);

        if (detailRes?.status === 401) {
          const reprobe = await sendBridgeMessage(
            ctx.tabId,
            { type: "quiet-play:huawei-bridge-gitcode-probe" },
            { retries: 1, retryDelayMs: 300 }
          );
          if (reprobe?.status === "ok" && reprobe.accessToken) {
            activeAccessToken = reprobe.accessToken;
            i -= 1;
            continue;
          }
          return {
            status: "need_gitcode_login",
            nextStarredRepos: [...starredSet].slice(-200),
            detail: "AtomGit（GitCode）登录会话已失效，请重新登录后重试。",
            actionUrl: huaweiGrowCore.GITCODE_LOGIN_URL,
            actionLabel: "去登录"
          };
        }

        const proj = detailRes?.ok && detailRes.json && typeof detailRes.json === "object"
          ? (detailRes.json.data && typeof detailRes.json.data === "object" ? detailRes.json.data : detailRes.json)
          : null;

        if (proj?.starred === true) {
          starredSet.add(cand.key);
          continue;
        }

        const projectId = proj?.id ?? cand.id;
        if (!projectId) continue;

        const repoTitle = (typeof proj?.name === "string" && proj.name.trim()) ? proj.name.trim() : cand.name;
        onProgress?.(`正在为鸿蒙案例仓《${repoTitle}》点 Star…`);
        await sleep(huaweiGrowCore.randomInt(900, 2100));

        starAttempts += 1;
        let starRes = await gitFetch(`${apiBase}/api/v2/projects/${encodeURIComponent(String(projectId))}/star`, {
          method: "POST",
          bearerToken: activeAccessToken
        });

        // 中途偶发 401 时自动刷新会话并重试一次
        if (starRes.status === 401) {
          const reprobe = await sendBridgeMessage(
            ctx.tabId,
            { type: "quiet-play:huawei-bridge-gitcode-probe" },
            { retries: 1, retryDelayMs: 300 }
          );
          if (reprobe?.status === "ok" && reprobe.accessToken) {
            activeAccessToken = reprobe.accessToken;
            starRes = await gitFetch(`${apiBase}/api/v2/projects/${encodeURIComponent(String(projectId))}/star`, {
              method: "POST",
              bearerToken: activeAccessToken
            });
          }
        }

        if (starRes.status === 401 || starRes.status === 403) {
          return {
            status: "need_gitcode_login",
            nextStarredRepos: [...starredSet].slice(-200),
            detail: "AtomGit（GitCode）登录会话已失效或无操作权限，请重新登录后重试。",
            actionUrl: huaweiGrowCore.GITCODE_LOGIN_URL,
            actionLabel: "去登录"
          };
        }

        const errText = String(starRes.json?.error_message || starRes.json?.message || starRes.text || "");
        if (!starRes.ok) {
          if (starRes.status === 409 || /already|已收藏|已点赞|已\s*star/i.test(errText)) {
            starredSet.add(cand.key);
            continue;
          }
          return {
            status: "error",
            nextStarredRepos: [...starredSet].slice(-200),
            detail: errText ? `为《${repoTitle}》点 Star 失败：${errText}` : `为《${repoTitle}》点 Star 失败（HTTP ${starRes.status}）`,
            actionUrl: cand.webUrl,
            actionLabel: "打开仓库"
          };
        }

        starredSet.add(cand.key);
        starredRepo = { ...cand, id: projectId, name: repoTitle };
        break;
      }

      if (!starredRepo) {
        return {
          status: "error",
          nextStarredRepos: [...starredSet].slice(-200),
          detail: "所检查的鸿蒙案例代码仓均已 Star，暂无新的未 Star 仓库可用。",
          actionUrl: `${huaweiGrowCore.GITCODE_BASE}/${encodeURIComponent(primaryOrg)}`,
          actionLabel: "查看仓库"
        };
      }

      return {
        status: "starred",
        repo: starredRepo,
        nextStarredRepos: [...starredSet].slice(-200)
      };
    }
  );

  if (starOutcome?.gitcodeNeedLogin) {
    return {
      tag: "hm_star_case_repo",
      status: "need_gitcode_login",
      detail: "当前浏览器未登录 AtomGit（GitCode），请登录后再自动 Star。",
      actionUrl: huaweiGrowCore.GITCODE_LOGIN_URL,
      actionLabel: "去登录"
    };
  }
  if (starOutcome?.gitcodeError) {
    return {
      tag: "hm_star_case_repo",
      status: "error",
      detail: starOutcome.detail || "连接 AtomGit（GitCode）失败，请稍后重试。",
      actionUrl: `${huaweiGrowCore.GITCODE_BASE}/${encodeURIComponent(primaryOrg)}`,
      actionLabel: "打开仓库"
    };
  }
  if (starOutcome?.status !== "starred") {
    return {
      tag: "hm_star_case_repo",
      status: starOutcome?.status || "error",
      nextStarredRepos: starOutcome?.nextStarredRepos,
      detail: starOutcome?.detail || "执行鸿蒙案例仓 Star 失败，请重试。",
      actionUrl: starOutcome?.actionUrl || harmonyTaskUrl,
      actionLabel: starOutcome?.actionLabel || "去处理"
    };
  }

  const { repo: starredRepo, nextStarredRepos } = starOutcome;
  onProgress?.(`已 Star《${starredRepo.name}》，正在等待鸿蒙实践中心核验…`);
  await sleep(huaweiGrowCore.randomInt(2000, 3400));

  // 阶段 C：回到鸿蒙实践中心触发核验发分（允许因第三方索引延迟重试最多 2 次）
  const verifyOutcome = await withSiteBridgeContext(
    {
      matchPattern: "https://harmonybp.developer.huaweicloud.com/*",
      fallbackUrl: harmonyTaskUrl,
      allowCreateTab: true
    },
    async siteFetch => {
      let lastErrCode = "";
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
          onProgress?.(`正在再次核验《${starredRepo.name}》Star 积分（第 ${attempt + 1} 次）…`);
          await sleep(huaweiGrowCore.randomInt(3200, 4800));
          await chrome.runtime.getPlatformInfo().catch(() => {});
        }
        const checkRes = await triggerHarmonyStarVerifyCheck(siteFetch).catch(() => null);
        if (checkRes?.status === 401) {
          return {
            tag: "hm_star_case_repo",
            status: "need_login",
            nextStarredRepos,
            detail: "鸿蒙实践中心登录状态已失效，请重新登录后刷新核验。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          };
        }
        if (checkRes?.ok && (checkRes.json?.completed === true || checkRes.json?.already_awarded === true)) {
          return {
            tag: "hm_star_case_repo",
            status: "pending_sync",
            points,
            nextStarredRepos,
            detail: `已 Star《${starredRepo.name}》并完成核验，预计 5 分钟内到账`
          };
        }
        const errCode = String(checkRes?.json?.message || checkRes?.json?.error || "").trim();
        if (errCode) {
          lastErrCode = errCode;
          if (errCode === "not_bound" || errCode === "gitcode_user_not_found") {
            const mapped = huaweiGrowCore.translateHarmonyStarError(errCode);
            return { tag: "hm_star_case_repo", ...mapped, nextStarredRepos };
          }
        }
      }

      // 循环结束后再复查一次鸿蒙任务状态，避免已异步落库
      const recheck = await siteFetch(`${huaweiGrowCore.HARMONY_BASE}/api/growth/tasks/gitcode-star`, {
        method: "GET"
      }).catch(() => null);
      const recheckTask = recheck?.json?.task;
      if (recheckTask?.completed_at || (recheckTask?.today_status && recheckTask.today_status !== "todo")) {
        return {
          tag: "hm_star_case_repo",
          status: "pending_sync",
          points,
          nextStarredRepos,
          detail: `已 Star《${starredRepo.name}》并确认完成，预计 5 分钟内到账`
        };
      }

      // Star 已成功落库，但第三方核验可能短暂延迟：保持 pending_sync 并在 2.5 分钟回查闹钟中再补一次核验，避免同日重复 Star
      const extraHint = lastErrCode ? `（${huaweiGrowCore.translateHarmonyStarError(lastErrCode).detail}）` : "";
      return {
        tag: "hm_star_case_repo",
        status: "pending_sync",
        points,
        nextStarredRepos,
        detail: `已 Star《${starredRepo.name}》，等待鸿蒙站稍后自动核验${extraHint}`
      };
    }
  );

  if (verifyOutcome?.redirectedToLogin) {
    return {
      tag: "hm_star_case_repo",
      status: "need_login",
      nextStarredRepos,
      detail: `已 Star《${starredRepo.name}》，但华为云登录态失效，重新登录后将自动核验。`,
      actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
      actionLabel: "去登录"
    };
  }
  return verifyOutcome;
}

/* 优先零开销复用已打开的 AI 云原生标签页并实测验活，否则静默开启后台页清理死令牌并耐心等待 refresh / eui-session 完成 */
async function acquireAiDevBpTokenViaTab(onProgress, { rejectedTokens = [] } = {}) {
  const rejectedSet = new Set(
    (Array.isArray(rejectedTokens) ? rejectedTokens : []).filter(t => typeof t === "string" && t)
  );
  const rejectedList = [...rejectedSet];

  onProgress?.("正在校验 AI 云原生站会话…");

  // 1) 优先复用用户已打开的 aidevbp 标签页（在桥接内完成验活 / refresh / 清旧换新，零新建标签页）
  if (chrome.tabs?.query) {
    const existingTabs = await chrome.tabs.query({ url: `${huaweiGrowCore.AIDEVBP_BASE}/*` }).catch(() => []);
    for (const tab of existingTabs) {
      if (tab?.id === undefined || tab.discarded) continue;
      const probe = await sendBridgeMessage(
        tab.id,
        {
          type: "quiet-play:huawei-bridge-aidevbp-probe",
          allowRetryClick: false,
          rejectedTokens: rejectedList
        },
        { retries: 1, retryDelayMs: 250 }
      );
      if (probe?.status === "ok" && probe.accessToken && !rejectedSet.has(probe.accessToken)) {
        return {
          ok: true,
          accessToken: probe.accessToken,
          refreshToken: probe.refreshToken || "",
          expiresAt: huaweiGrowCore.resolveAiDevBpExpiresAt(probe.accessToken),
          initialCompletion: probe.completion || null
        };
      }
    }
  }

  // 2) 未打开或旧页未能恢复时，开启不聚焦后台页，给予充分等待时间（38 秒）克服后台定时器节流与网关偶发 502
  onProgress?.("正在无感重建 AI 云原生站会话…");
  return withBackgroundTab(
    `${huaweiGrowCore.AIDEVBP_BASE}/#tasks`,
    async ({ tabId, loadState, isRemoved, isRedirectedToLogin }) => {
      if (isRedirectedToLogin() || loadState.redirectedToLogin) {
        return { ok: false, needLogin: true, error: "AI 云原生实践中心跳转登录页，请先登录华为云。" };
      }
      if (isRemoved()) {
        return { ok: false, error: "辅助标签页被提前关闭，请重试。" };
      }

      const started = Date.now();
      const deadline = started + 38000;
      let lastDetail = "";
      let sawEui401 = false;
      let everHadEuiIdentity = false;

      while (Date.now() < deadline) {
        if (isRedirectedToLogin()) {
          return { ok: false, needLogin: true, error: "AI 云原生实践中心跳转登录页，请先登录华为云。" };
        }
        if (isRemoved()) {
          return { ok: false, error: "辅助标签页被提前关闭，请重试。" };
        }

        const res = await sendBridgeMessage(
          tabId,
          {
            type: "quiet-play:huawei-bridge-aidevbp-probe",
            allowRetryClick: true,
            rejectedTokens: rejectedList
          },
          { retries: 1, retryDelayMs: 400 }
        );
        if (res?.status === "ok" && res.accessToken && !rejectedSet.has(res.accessToken)) {
          return {
            ok: true,
            accessToken: res.accessToken,
            refreshToken: res.refreshToken || "",
            expiresAt: huaweiGrowCore.resolveAiDevBpExpiresAt(res.accessToken),
            initialCompletion: res.completion || null
          };
        }
        if (res?.sawEui401) {
          sawEui401 = true;
        }
        if (res?.hasEuiIdentity) {
          everHadEuiIdentity = true;
        }
        // 官方 eco-login.js 确认为未登录时会主动移除 practicehub.eui_identity，结合 401 可提前结束无效空等
        if (sawEui401 && everHadEuiIdentity && res?.hasEuiIdentity === false) {
          return {
            ok: false,
            needLogin: true,
            error: "AI 云原生实践中心未检测到有效华为云登录态，请重新登录华为云账号。"
          };
        }
        if (res?.detail && res.detail !== lastDetail) {
          lastDetail = res.detail;
          onProgress?.(res.detail);
        }

        await sleep(1500);
        await chrome.runtime.getPlatformInfo().catch(() => {});
      }

      if (sawEui401) {
        return {
          ok: false,
          needLogin: true,
          error: "AI 云原生站未通过华为云登录校验（会话已失效），请重新登录华为云账号。"
        };
      }

      return {
        ok: false,
        needLogin: false,
        error: "AI 云原生站同步会话超时（网关繁忙或后台页被节流），请重试或先打开一次该页面。"
      };
    },
    { loadTimeoutMs: 28000 }
  );
}

/* 任务 3：体验 AI 云原生实践案例（缓存有效/可 refresh 续签时纯后台 0 标签页直调；过期时清理旧令牌并重建验活，绝不唤起本地码道 IDE） */
async function executeAiNativePractice(cachedToken, recentIds, onProgress) {
  const rejectedTokens = [];
  let activeToken = null;
  let tokenDirty = false;
  let initialCompletion = null;

  const markRejected = tok => {
    if (typeof tok === "string" && tok && !rejectedTokens.includes(tok)) {
      rejectedTokens.push(tok);
    }
  };

  // 1) 优先使用未过期缓存 JWT 纯后台直连（0 标签页，预留 3 分钟余量覆盖阅读等待）
  if (cachedToken?.accessToken) {
    const expiredByJwt = huaweiGrowCore.isJwtExpired(cachedToken.accessToken, 180000);
    const expiredByMeta = Boolean(cachedToken.expiresAt && cachedToken.expiresAt <= Date.now() + 3 * 60 * 1000);
    if (!expiredByJwt && !expiredByMeta) {
      onProgress?.("正在检查 AI 云原生任务状态…");
      const probeComp = await aiDevBpFetchJson("/api/v1/growth/points/completion", { method: "GET" }, cachedToken.accessToken, 2).catch(() => null);
      if (probeComp?.ok) {
        activeToken = {
          accessToken: cachedToken.accessToken,
          refreshToken: cachedToken.refreshToken || "",
          expiresAt: huaweiGrowCore.resolveAiDevBpExpiresAt(cachedToken.accessToken),
          updatedAt: cachedToken.updatedAt || Date.now()
        };
        initialCompletion = probeComp.json;
      } else if (probeComp?.status === 401) {
        markRejected(cachedToken.accessToken);
        tokenDirty = true;
      }
    } else {
      markRejected(cachedToken.accessToken);
      tokenDirty = true;
    }
  }

  // 2) 若缓存 access_token 过期或 401，优先尝试官方 POST /api/v1/auth/refresh 零标签页自动续签
  if (!activeToken && cachedToken?.refreshToken) {
    onProgress?.("AI 云原生会话已过期，正在后台自动续签…");
    const refreshed = await refreshAiDevBpToken(cachedToken.refreshToken);
    if (refreshed.ok) {
      const verifyComp = await aiDevBpFetchJson("/api/v1/growth/points/completion", { method: "GET" }, refreshed.accessToken, 2).catch(() => null);
      if (verifyComp?.ok) {
        activeToken = {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          expiresAt: refreshed.expiresAt,
          updatedAt: Date.now()
        };
        tokenDirty = true;
        initialCompletion = verifyComp.json;
      } else if (verifyComp?.status === 401) {
        markRejected(refreshed.accessToken);
        tokenDirty = true;
      }
    } else if (refreshed.status === 401 || refreshed.status === 400) {
      tokenDirty = true;
    }
  }

  // 3) 首次或续签也失效：优先复用已打开的 aidevbp 页，否则打开后台页清理死令牌并经由 refresh/eui-session 重建验活
  if (!activeToken) {
    const acquired = await acquireAiDevBpTokenViaTab(onProgress, { rejectedTokens });
    if (!acquired.ok) {
      return {
        tag: "ai_native_daily_case",
        status: acquired.needLogin ? "need_login" : "error",
        updatedToken: (tokenDirty || cachedToken?.accessToken) ? { ...EMPTY_AIDEVBP_TOKEN } : null,
        detail: acquired.error,
        actionUrl: acquired.needLogin ? huaweiGrowCore.GROW_LOGIN_URL : `${huaweiGrowCore.AIDEVBP_BASE}/#tasks`,
        actionLabel: acquired.needLogin ? "去登录" : "打开页面"
      };
    }
    activeToken = {
      accessToken: acquired.accessToken,
      refreshToken: acquired.refreshToken,
      expiresAt: acquired.expiresAt,
      updatedAt: Date.now()
    };
    tokenDirty = true;
    initialCompletion = acquired.initialCompletion || null;
  }

  // 带自动 401 续签与单次重建兜底的请求封装（防止 36–54 秒阅读中途 JWT 恰好到期）
  let tabReacquiredOnce = false;
  const callApi = async (path, opts = {}) => {
    let res = await aiDevBpFetchJson(path, opts, activeToken.accessToken, 2);
    if (res?.status !== 401) return res;

    markRejected(activeToken.accessToken);
    if (activeToken.refreshToken) {
      const refreshed = await refreshAiDevBpToken(activeToken.refreshToken);
      if (refreshed.ok) {
        activeToken = {
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          expiresAt: refreshed.expiresAt,
          updatedAt: Date.now()
        };
        tokenDirty = true;
        res = await aiDevBpFetchJson(path, opts, activeToken.accessToken, 2);
        if (res?.status !== 401) return res;
        markRejected(activeToken.accessToken);
      }
    }

    if (!tabReacquiredOnce) {
      tabReacquiredOnce = true;
      const reacquired = await acquireAiDevBpTokenViaTab(onProgress, { rejectedTokens });
      if (reacquired.ok) {
        activeToken = {
          accessToken: reacquired.accessToken,
          refreshToken: reacquired.refreshToken,
          expiresAt: reacquired.expiresAt,
          updatedAt: Date.now()
        };
        tokenDirty = true;
        res = await aiDevBpFetchJson(path, opts, activeToken.accessToken, 2);
      }
    }
    return res;
  };

  const getPersistedToken = () => (tokenDirty ? activeToken : null);

  const compRes = initialCompletion
    ? { ok: true, status: 200, json: initialCompletion }
    : await callApi("/api/v1/growth/points/completion", { method: "GET" });
  if (!compRes?.ok) {
    return {
      tag: "ai_native_daily_case",
      status: compRes?.status === 401 ? "need_login" : "error",
      // 401 时绝不把失效令牌续命写回本地缓存，直接清空避免下次继续陷入死循环
      updatedToken: compRes?.status === 401 ? { ...EMPTY_AIDEVBP_TOKEN } : getPersistedToken(),
      detail: `查询 AI 云原生任务状态失败（HTTP ${compRes?.status || "网络异常"}）`,
      actionUrl: compRes?.status === 401 ? huaweiGrowCore.GROW_LOGIN_URL : `${huaweiGrowCore.AIDEVBP_BASE}/#tasks`,
      actionLabel: compRes?.status === 401 ? "去登录" : "打开页面"
    };
  }

  if (compRes.json?.data?.daily_practice?.completed === true) {
    return {
      tag: "ai_native_daily_case",
      status: "pending_sync",
      points: 30,
      updatedToken: getPersistedToken(),
      detail: "AI 云原生站确认已完成，等待成长中心同步到账"
    };
  }

  onProgress?.("正在挑选可实操的 AI 云原生案例…");
  const listRes = await callApi("/api/v1/practices?page_size=50", { method: "GET" });
  const items = Array.isArray(listRes?.json?.data?.items)
    ? listRes.json.data.items
    : (Array.isArray(listRes?.json?.data) ? listRes.json.data : []);

  const { item: picked, nextRecentIds } = huaweiGrowCore.pickNextCase(
    items,
    recentIds,
    it => Boolean(it?.start_button_enabled || it?.devspace_button_enabled)
  );
  if (!picked?.id) {
    return {
      tag: "ai_native_daily_case",
      status: "error",
      updatedToken: getPersistedToken(),
      detail: "未获取到可实操的 AI 云原生实践案例，请稍后重试。"
    };
  }

  // 还原真人“先进入案例页自然浏览 36–54 秒，再点击开始实践”的时间线，避免卡 30 秒固定值
  const enteredAt = Date.now();
  await callApi(`/api/v1/practices/${encodeURIComponent(picked.id)}`, { method: "GET" }).catch(() => null);

  const targetWaitMs = huaweiGrowCore.randomInt(36200, 54800);
  const targetSec = Math.round(targetWaitMs / 1000);
  onProgress?.(`正在后台阅读《${picked.title || "AI 云原生案例"}》（0/${targetSec} 秒）…`);
  await sleepWithKeepAlive(targetWaitMs, elapsed => {
    const sec = Math.min(targetSec, Math.round(elapsed / 1000));
    onProgress?.(`正在后台阅读《${picked.title || "AI 云原生案例"}》（${sec}/${targetSec} 秒）…`);
  });

  await sleep(huaweiGrowCore.randomInt(420, 1380));
  await callApi(`/api/v1/practices/${encodeURIComponent(picked.id)}/start`, { method: "POST" }).catch(() => null);
  await sleep(huaweiGrowCore.randomInt(220, 760));

  const interactionId = typeof crypto?.randomUUID === "function"
    ? crypto.randomUUID()
    : `hw-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;

  // 使用真实经过毫秒数与随机目标的较大值（确保单测加速 sleep 时仍携带逼真随机毫秒值）
  const actualDwellMs = Math.max(Date.now() - enteredAt, targetWaitMs + huaweiGrowCore.randomInt(80, 950));
  const reportRes = await callApi("/api/v1/analytics/practice-starts", {
    method: "POST",
    body: JSON.stringify({
      interaction_id: interactionId,
      practice_id: picked.id,
      dwell_ms: actualDwellMs
    })
  });

  if (!reportRes?.ok) {
    return {
      tag: "ai_native_daily_case",
      status: reportRes?.status === 401 ? "need_login" : "error",
      updatedToken: reportRes?.status === 401 ? { ...EMPTY_AIDEVBP_TOKEN } : getPersistedToken(),
      nextRecentIds,
      detail: reportRes?.json?.message || `上报 AI 云原生实践记录失败（HTTP ${reportRes?.status || "异常"}）`,
      actionUrl: reportRes?.status === 401
        ? huaweiGrowCore.GROW_LOGIN_URL
        : `${huaweiGrowCore.AIDEVBP_BASE}/practices/${encodeURIComponent(picked.id)}`,
      actionLabel: reportRes?.status === 401 ? "去登录" : "打开案例"
    };
  }

  // 立即复查一次站点完成态
  const verifyRes = await callApi("/api/v1/growth/points/completion", { method: "GET" }).catch(() => null);
  const confirmedOnSite = verifyRes?.json?.data?.daily_practice?.completed === true;

  return {
    tag: "ai_native_daily_case",
    status: "pending_sync",
    points: 30,
    updatedToken: getPersistedToken(),
    nextRecentIds,
    detail: confirmedOnSite
      ? `已完成《${picked.title || "AI 云原生实践"}》（浏览 ${Math.round(actualDwellMs / 1000)} 秒），预计 5 分钟内到账`
      : `已上报《${picked.title || "AI 云原生实践"}》${Math.round(actualDwellMs / 1000)} 秒体验，预计 5 分钟内到账`
  };
}

/* 任务 4：体验 AI DevSpace（仅静默访问免费非持久化体验版，遇到协议/实名绝不擅自勾选） */
async function executeAiDevSpaceTry(onProgress) {
  onProgress?.("正在准备打开免费体验版 AI DevSpace…");
  // 非阻塞补充来源点击埋点，还原从 AI Agent 实践中心进入的正常链路
  await huaweiFetchJson(`${huaweiGrowCore.AGENT_BASE}/api/track/aishell_click`, {
    method: "POST",
    body: "{}"
  }, 8000).catch(() => null);

  return withBackgroundTab(
    huaweiGrowCore.DEVSPACE_TRIAL_URL,
    async ({ tabId, loadState, isRemoved, isRedirectedToLogin }) => {
      if (isRedirectedToLogin() || loadState.redirectedToLogin) {
        return {
          tag: "ai_devspace_try",
          status: "need_login",
          detail: "AI DevSpace 要求重新登录华为云账号。",
          actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
          actionLabel: "去登录"
        };
      }
      if (isRemoved()) {
        return {
          tag: "ai_devspace_try",
          status: "error",
          detail: "AI DevSpace 后台辅助页被提前关闭。"
        };
      }

      onProgress?.("正在监测 AI DevSpace 免费体验版状态…");
      const startedAt = Date.now();
      const timeoutMs = 68000;
      const stayAfterReadyMs = huaweiGrowCore.randomInt(14200, 26500);
      const stayTargetSec = Math.round(stayAfterReadyMs / 1000);
      let readyObservedAt = 0;

      while (Date.now() - startedAt < timeoutMs) {
        if (isRedirectedToLogin()) {
          return {
            tag: "ai_devspace_try",
            status: "need_login",
            detail: "AI DevSpace 跳转登录页，请先登录华为云账号。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          };
        }
        if (isRemoved()) {
          return {
            tag: "ai_devspace_try",
            status: "error",
            detail: "AI DevSpace 后台辅助页被提前关闭。"
          };
        }

        const probe = await sendBridgeMessage(
          tabId,
          { type: "quiet-play:huawei-bridge-devspace-probe" },
          { retries: 1, retryDelayMs: 400 }
        );

        if (probe?.status === "need_consent") {
          return {
            tag: "ai_devspace_try",
            status: "need_consent",
            detail: probe.detail || "首次进入需手动勾选并签署开发者空间服务协议（仅需一次）",
            actionUrl: huaweiGrowCore.DEVSPACE_TRIAL_URL,
            actionLabel: "去签署"
          };
        }
        if (probe?.status === "need_realname") {
          return {
            tag: "ai_devspace_try",
            status: "need_realname",
            detail: probe.detail || "体验 AI DevSpace 前需先完成华为云实名认证",
            actionUrl: huaweiGrowCore.DEVSPACE_TRIAL_URL,
            actionLabel: "去实名"
          };
        }
        if (probe?.status === "need_login") {
          return {
            tag: "ai_devspace_try",
            status: "need_login",
            detail: "AI DevSpace 未检测到华为云登录状态，请重新登录。",
            actionUrl: huaweiGrowCore.GROW_LOGIN_URL,
            actionLabel: "去登录"
          };
        }

        if (probe?.status === "ready") {
          if (!readyObservedAt) {
            readyObservedAt = Date.now();
          }
          const stayed = Date.now() - readyObservedAt;
          if (stayed >= stayAfterReadyMs) {
            return {
              tag: "ai_devspace_try",
              status: "pending_sync",
              points: 30,
              detail: "已进入免费体验版 AI DevSpace，预计 5 分钟内到账"
            };
          }
          const sec = Math.min(stayTargetSec, Math.round(stayed / 1000));
          onProgress?.(`AI DevSpace 体验工作台已就绪（保持 ${sec}/${stayTargetSec} 秒）…`);
        } else {
          const waited = Math.round((Date.now() - startedAt) / 1000);
          onProgress?.(`正在加载免费体验版 AI DevSpace（${waited} 秒）…`);
        }

        await sleep(huaweiGrowCore.randomInt(2000, 3100));
        await chrome.runtime.getPlatformInfo().catch(() => {});
      }

      return {
        tag: "ai_devspace_try",
        status: "error",
        detail: "AI DevSpace 免费体验版加载超时，请稍后重试或点击手动进入。",
        actionUrl: huaweiGrowCore.DEVSPACE_TRIAL_URL,
        actionLabel: "打开体验"
      };
    },
    { loadTimeoutMs: 25000 }
  );
}

/* ---------- 3. 全量 / 单项任务编排执行 ---------- */
async function runHuaweiDailyTasks({ reason = "manual", onlyTaskTags = null } = {}) {
  if (activeHuaweiRunPromise) {
    return activeHuaweiRunPromise;
  }

  activeHuaweiRunPromise = (async () => {
    const { data: initialData, settings } = await loadHuaweiState();
    const today = huaweiGrowCore.todayYmd();
    const automatic = reason !== "manual";
    const retry = initialData.autoRetry;
    const initialSummary = huaweiGrowCore.summarizeDayStatus(initialData, settings, today);
    const alreadyDone = !onlyTaskTags?.length && initialSummary.allDone;
    // 每日闹钟、补跑和页面触发都可能碰到同一轮失败，发请求前统一检查。
    const blocked = automatic && (!settings.enabled || !initialSummary.enabledCount ||
      (retry && (!initialSummary.autoRetry?.nextAt || Date.now() < retry.nextAt)));
    if (alreadyDone || blocked) {
      if (alreadyDone && (initialData.running || initialData.pendingResumeDate || retry)) {
        initialData.running = false;
        initialData.runningProgress = "";
        initialData.pendingResumeDate = "";
        initialData.autoRetry = null;
        await saveHuaweiData(initialData);
      }
      await reconcileHuaweiCatchup();
      return {
        ok: true, skipped: true, loggedIn: initialData.loggedIn, results: [],
        data: initialData, settings, projects: huaweiGrowCore.CHECKIN_PROJECTS,
        nextAlarmTime: await getNextHuaweiAlarmTime()
      };
    }
    let workingData = huaweiGrowCore.normalizeData({
      ...initialData,
      running: true,
      runningProgress: "正在检查华为云登录状态与今日任务…",
      lastError: ""
    }, today);
    await saveHuaweiData(workingData);

    const retrySignInOnly = automatic && Boolean(retry?.signInOnly);
    let targetTags = [];
    function finishRun({ recordAttempt = true } = {}) {
      workingData.running = false;
      workingData.runningProgress = "";
      if (recordAttempt) {
        workingData.lastRunAt = Date.now();
        workingData.lastRunDate = today;
      }
    }

    async function saveRunResult({ retryable = false, signInOnly = false } = {}) {
      if (automatic) {
        workingData.autoRetry = retryable
          ? huaweiGrowCore.nextAutoRetry(retry, signInOnly, workingData.lastRunAt, today)
          : null;
      } else if (retry && !retryable && (!onlyTaskTags?.length || !workingData.loggedIn ||
        (retry.signInOnly && onlyTaskTags.includes("daily_login")) ||
        huaweiGrowCore.summarizeDayStatus(workingData, settings, today).allDone)) {
        // 手动失败不消耗自动重试次数，手动解决问题后取消待执行的重试。
        workingData.autoRetry = null;
      }
      await saveHuaweiData(workingData);
      if (automatic || retry) await reconcileHuaweiCatchup();
    }

    const progressByTag = new Map();
    let progressSaveChain = Promise.resolve();

    function queueStatePersist(mutator) {
      progressSaveChain = progressSaveChain.then(async () => {
        mutator(workingData);
        const activeTexts = [...progressByTag.values()].filter(Boolean);
        workingData.runningProgress = activeTexts.length
          ? activeTexts.join(" · ")
          : workingData.runningProgress;
        await saveHuaweiData(workingData);
      }).catch(() => {});
      return progressSaveChain;
    }

    try {
      // 1) 在同一个成长中心同站上下文中一次性完成：检查登录态 + 拉取任务 + 快速每日签到（避免重复开辅助页）
      let syncRes = null;
      let earlySignInResult = null;
      const allowedSet = Array.isArray(onlyTaskTags) && onlyTaskTags.length
        ? new Set(onlyTaskTags.filter(t => huaweiGrowCore.TASK_DEF_BY_TAG[t]))
        : null;

      const phase1 = await withSiteBridgeContext(
        {
          matchPattern: "https://grow.developer.huaweicloud.com/*",
          fallbackUrl: huaweiGrowCore.GROW_HOME_URL,
          allowCreateTab: true
        },
        async growFetch => {
          syncRes = await syncGrowStatus({ silent: true, fetchJson: growFetch });
          if (!syncRes.ok || !syncRes.loggedIn) return { donePhase1: true };

          const currentTasks = syncRes.data?.tasks || {};
          targetTags = huaweiGrowCore.DAILY_TASK_TAGS.filter(tag => {
            if (allowedSet) return allowedSet.has(tag);
            if (!settings.tasks[tag]) return false;
            if (retrySignInOnly && tag !== "daily_login") return false;
            const t = currentTasks[tag];
            return !t?.isFinish && t?.runStatus !== "done" && t?.runStatus !== "pending_sync";
          });

          if (targetTags.includes("daily_login")) {
            earlySignInResult = await executeDailySignIn(growFetch).catch(err => ({
              tag: "daily_login",
              status: "error",
              detail: err?.message || "签到请求异常"
            }));
          }
          return { donePhase1: true };
        }
      );

      if (phase1?.redirectedToLogin) {
        syncRes = { ok: true, loggedIn: false, data: { ...workingData, loggedIn: false } };
      }
      if (!syncRes?.ok) {
        throw new Error(syncRes?.error || "连接华为云成长中心失败，请检查网络。");
      }
      workingData = huaweiGrowCore.normalizeData({
        ...syncRes.data,
        running: true,
        runningProgress: "已连接成长中心，正在分析待办任务…"
      }, today);

      if (!syncRes.loggedIn) {
        finishRun();
        workingData.pendingResumeDate = today;
        workingData.lastSummary = "华为云账号未登录，请先登录后自动续跑。";

        const shouldNotifyLogin = automatic &&
          settings.notifyOnActionNeeded &&
          workingData.notifiedLoginDate !== today;
        if (shouldNotifyLogin) {
          workingData.notifiedLoginDate = today;
          await sendHuaweiNotification(
            "login",
            "自动签到 · 点击扫码登录华为云",
            "今日华为云积分任务待完成，点击前往扫码登录，登录成功后将自动跑完今日全部任务。"
          );
        }

        await saveRunResult();
        return {
          ok: true,
          loggedIn: false,
          results: [],
          data: workingData,
          settings,
          projects: huaweiGrowCore.CHECKIN_PROJECTS,
          nextAlarmTime: await getNextHuaweiAlarmTime()
        };
      }

      // 已确认处于登录态，清除当日待登录续跑标记
      workingData.pendingResumeDate = "";

      if (!targetTags.length) {
        finishRun();
        const summary = huaweiGrowCore.summarizeDayStatus(workingData, settings, today);
        workingData.lastSummary = summary.hint;
        await saveRunResult();
        return {
          ok: true,
          loggedIn: true,
          results: [],
          data: workingData,
          settings,
          projects: huaweiGrowCore.CHECKIN_PROJECTS,
          nextAlarmTime: await getNextHuaweiAlarmTime()
        };
      }

      const results = [];
      const applyTaskResult = async result => {
        results.push(result);
        progressByTag.delete(result.tag);
        await queueStatePersist(d => {
          const prev = d.tasks[result.tag];
          if (!prev) return;
          prev.runStatus = result.status;
          prev.runDetail = result.detail || "";
          prev.runAt = Date.now();
          prev.runDate = today;
          prev.actionUrl = result.actionUrl || "";
          prev.actionLabel = result.actionLabel || "";
          if (result.status === "done") {
            prev.isFinish = true;
            prev.completedTimes = Math.max(prev.completedTimes || 0, prev.taskLimit || 1);
          }
          if (Number.isFinite(result.totalPoints)) {
            d.account.totalPoints = result.totalPoints;
          }
          if (result.updatedToken) {
            d.aidevbpToken = result.updatedToken;
          }
          if (result.tag === "hm_daily_case_view" && Array.isArray(result.nextRecentIds)) {
            d.recentCaseIds.harmony = result.nextRecentIds;
          }
          if (result.tag === "hm_star_case_repo" && Array.isArray(result.nextStarredRepos)) {
            d.recentCaseIds.gitcodeStarred = result.nextStarredRepos;
          }
          if (result.tag === "ai_native_daily_case" && Array.isArray(result.nextRecentIds)) {
            d.recentCaseIds.aidevbp = result.nextRecentIds;
          }
        });
      };

      const markTaskRunning = async (tag, detail) => {
        progressByTag.set(tag, detail);
        await queueStatePersist(d => {
          if (!d.tasks[tag]) return;
          d.tasks[tag].runStatus = "running";
          d.tasks[tag].runDetail = detail;
          d.tasks[tag].runDate = today;
          d.tasks[tag].actionUrl = "";
          d.tasks[tag].actionLabel = "";
        });
      };

      // 3) 将刚刚完成的每日签到结果即时落盘
      if (earlySignInResult) {
        await applyTaskResult(earlySignInResult);
      }

      // 4) 错峰并行执行其余子站耗时任务（每项加入自然随机错峰延迟，避免同毫秒并发暴露脚本痕迹）
      const parallelTags = targetTags.filter(tag => tag !== "daily_login");
      const parallelJobs = parallelTags.map(async (tag, idx) => {
        if (parallelTags.length > 1) {
          const staggerMin = idx === 0 ? 500 : idx * 2400;
          const staggerMax = idx === 0 ? 1800 : idx * 2400 + 3200;
          await sleep(huaweiGrowCore.randomInt(staggerMin, staggerMax));
        }
        if (tag === "hm_daily_case_view") {
          await markTaskRunning(tag, "正在启动鸿蒙案例浏览…");
          const r = await executeHarmonyCaseView(workingData.recentCaseIds.harmony, text => {
            void markTaskRunning(tag, text);
          }).catch(err => ({
            tag,
            status: "error",
            detail: err?.message || "鸿蒙案例浏览执行异常"
          }));
          await applyTaskResult(r);
          return;
        }
        if (tag === "hm_star_case_repo") {
          await markTaskRunning(tag, "正在启动鸿蒙案例仓 Star 任务…");
          const r = await executeHarmonyStarCaseRepo(workingData.recentCaseIds.gitcodeStarred, text => {
            void markTaskRunning(tag, text);
          }).catch(err => ({
            tag,
            status: "error",
            detail: err?.message || "鸿蒙案例仓 Star 执行异常"
          }));
          await applyTaskResult(r);
          return;
        }
        if (tag === "ai_native_daily_case") {
          await markTaskRunning(tag, "正在启动 AI 云原生实践…");
          const r = await executeAiNativePractice(workingData.aidevbpToken, workingData.recentCaseIds.aidevbp, text => {
            void markTaskRunning(tag, text);
          }).catch(err => ({
            tag,
            status: "error",
            detail: err?.message || "AI 云原生实践执行异常"
          }));
          await applyTaskResult(r);
          return;
        }
        if (tag === "ai_devspace_try") {
          await markTaskRunning(tag, "正在打开免费体验版 AI DevSpace…");
          const r = await executeAiDevSpaceTry(text => {
            void markTaskRunning(tag, text);
          }).catch(err => ({
            tag,
            status: "error",
            detail: err?.message || "AI DevSpace 执行异常"
          }));
          await applyTaskResult(r);
        }
      });

      await Promise.all(parallelJobs);
      await progressSaveChain;

      // 5) 结束后立即回查一次成长中心状态并安排 2.5 分钟异步到账回查
      const afterSync = await syncGrowStatus({ silent: true });
      if (afterSync?.ok && afterSync.data) {
        workingData = huaweiGrowCore.normalizeData({
          ...afterSync.data,
          aidevbpToken: workingData.aidevbpToken,
          recentCaseIds: workingData.recentCaseIds
        }, today);
      }

      const hasPendingSync = huaweiGrowCore.DAILY_TASK_TAGS.some(
        tag => workingData.tasks[tag]?.runStatus === "pending_sync" && !workingData.tasks[tag]?.isFinish
      );

      const summaryInfo = huaweiGrowCore.buildRunSummary(results, workingData, settings, today);
      finishRun();
      workingData.lastSummary = summaryInfo.message;
      workingData.followupRemaining = hasPendingSync ? 2 : 0;

      // 记录当日最新历史摘要（按日期去重覆盖）
      const nextHistory = workingData.history.filter(item => item?.date !== today);
      nextHistory.push({
        date: today,
        completedCount: summaryInfo.summary.effectiveDoneCount,
        totalEnabled: summaryInfo.summary.enabledCount,
        earnedPoints: summaryInfo.summary.earnedPoints + summaryInfo.summary.pendingPoints,
        summary: summaryInfo.message,
        at: workingData.lastRunAt
      });
      workingData.history = nextHistory.slice(-14);

      const signInFailed = earlySignInResult?.status === "error" && workingData.loggedIn === true &&
        workingData.tasks.daily_login.runStatus === "error";
      await saveRunResult({ retryable: signInFailed, signInOnly: true });

      if (hasPendingSync) {
        await scheduleHuaweiFollowupAlarm(2.5);
      }

      // 6) 按偏好发送桌面通知（定时/补跑完成后通知，或有需处理项提醒）
      const hasActionNeeded = results.some(r => huaweiGrowCore.isActionNeededStatus(r.status));
      if (automatic) {
        if (hasActionNeeded && settings.notifyOnActionNeeded) {
          await sendHuaweiNotification(summaryInfo.notifyKind, summaryInfo.title, summaryInfo.message);
        } else if (!hasActionNeeded && settings.notifyOnComplete && results.length > 0 &&
          !(retry && signInFailed)) {
          await sendHuaweiNotification(summaryInfo.notifyKind, summaryInfo.title, summaryInfo.message);
        }
      }

      return {
        ok: true,
        loggedIn: true,
        results,
        summary: summaryInfo,
        data: workingData,
        settings,
        projects: huaweiGrowCore.CHECKIN_PROJECTS,
        nextAlarmTime: await getNextHuaweiAlarmTime()
      };
    } catch (error) {
      const errorMsg = error?.message || "执行华为云每日任务失败，请稍后重试。";
      workingData.lastError = errorMsg;
      finishRun({ recordAttempt: automatic });
      // 只有启动阶段的连接失败才补跑整轮，避免重复执行已有副作用的子任务。
      await saveRunResult({ retryable: !targetTags.length, signInOnly: retrySignInOnly });
      return {
        ok: false,
        error: errorMsg,
        data: workingData,
        settings,
        nextAlarmTime: await getNextHuaweiAlarmTime()
      };
    }
  })().finally(() => { activeHuaweiRunPromise = null; });

  return activeHuaweiRunPromise;
}

/* ---------- 4. 每日定时调度、错过定时开机补跑、登录后自动续跑与通知点击 ---------- */

function needsHuaweiCatchup(data, settings, today) {
  if (!settings.enabled || !huaweiGrowCore.passedScheduledTime(settings.runTime)) return false;
  const summary = huaweiGrowCore.summarizeDayStatus(data, settings, today);
  if (!summary.enabledCount || summary.allDone) return false;
  if (data.autoRetry) return Boolean(summary.autoRetry?.nextAt);
  return Boolean(data.lastSyncAt || data.lastRunAt) && data.lastRunDate < today;
}

async function initHuaweiGrowScheduler() {
  // 清理旧版本可能残留的保活闹钟及已下线的每周 Issue 队列存储
  if (chrome.alarms?.clear) {
    await chrome.alarms.clear(huaweiGrowCore.HUAWEI_LEGACY_KEEPALIVE_ALARM).catch(() => {});
  }
  if (chrome.storage?.local?.remove) {
    await chrome.storage.local.remove("quiet-play:huawei-weekly-issues").catch(() => {});
  }
  if (chrome.storage?.session?.remove) {
    await chrome.storage.session.remove("quiet-play:huawei-issue-token").catch(() => {});
  }

  const { data, settings } = await loadHuaweiState();
  if (!settings.enabled) return;

  // 1) 维护每日定时闹钟
  const existing = await getNextHuaweiAlarmTime();
  if (!existing) {
    await scheduleNextHuaweiAlarm(settings);
  }

  // 首次安装时仅在已打开成长中心页面时静默同步，不主动弹出后台页打扰用户
  if (!data.lastSyncAt && !data.lastRunAt) {
    void syncGrowStatus({ silent: true, allowBackgroundTab: false });
    return;
  }

  // 2) 恢复错过定时的补跑或当天尚未到期的重试。
  await reconcileHuaweiCatchup();
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm?.name === huaweiGrowCore.HUAWEI_ALARM_NAME) {
      loadHuaweiState().then(async ({ settings }) => {
        if (settings.enabled) {
          await runHuaweiDailyTasks({ reason: "daily-alarm" });
          await scheduleNextHuaweiAlarm((await loadHuaweiState()).settings);
        }
      }).catch(() => {});
      return;
    }

    if (alarm?.name === huaweiGrowCore.HUAWEI_CATCHUP_ALARM_NAME) {
      loadHuaweiState().then(async ({ data, settings }) => {
        const today = huaweiGrowCore.todayYmd();
        if (needsHuaweiCatchup(data, settings, today)) {
          await runHuaweiDailyTasks({ reason: "catchup" });
        }
      }).catch(() => {});
      return;
    }

    if (alarm?.name === huaweiGrowCore.HUAWEI_FOLLOWUP_ALARM_NAME) {
      loadHuaweiState().then(async ({ data, settings }) => {
        if (!settings.enabled || !data.followupRemaining || activeHuaweiRunPromise) return;
        // 若鸿蒙 Star 任务已点 Star 但处于等待核验同步状态，回查前先在鸿蒙实践中心补发一次核验
        const starTask = data.tasks?.hm_star_case_repo;
        if (starTask?.runStatus === "pending_sync" && !starTask?.isFinish) {
          await withSiteBridgeContext(
            {
              matchPattern: "https://harmonybp.developer.huaweicloud.com/*",
              fallbackUrl: `${huaweiGrowCore.HARMONY_BASE}/#practice-tasks`,
              allowCreateTab: true
            },
            async siteFetch => {
              await triggerHarmonyStarVerifyCheck(siteFetch).catch(() => null);
            }
          ).catch(() => {});
        }
        const res = await syncGrowStatus({ silent: true });
        if (!res?.ok || !res.data) return;
        const stillPending = huaweiGrowCore.DAILY_TASK_TAGS.some(
          tag => res.data.tasks[tag]?.runStatus === "pending_sync" && !res.data.tasks[tag]?.isFinish
        );
        const remaining = Math.max(0, (data.followupRemaining || 1) - 1);
        res.data.followupRemaining = stillPending ? remaining : 0;
        await saveHuaweiData(res.data);
        if (stillPending && remaining > 0) {
          await scheduleHuaweiFollowupAlarm(3);
        }
      }).catch(() => {});
    }
  });
}

if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener(notifyId => {
    const idStr = String(notifyId || "");
    if (!idStr.startsWith(huaweiGrowCore.HUAWEI_NOTIFY_PREFIX)) return;
    chrome.notifications.clear(notifyId).catch(() => {});
    const kind = idStr.slice(huaweiGrowCore.HUAWEI_NOTIFY_PREFIX.length).split(":")[0];
    if (kind === "login") {
      void markPendingResumeToday();
    }
    const url = kind === "login"
      ? huaweiGrowCore.GROW_LOGIN_URL
      : kind === "consent"
        ? huaweiGrowCore.DEVSPACE_TRIAL_URL
        : kind === "harmony"
          ? `${huaweiGrowCore.HARMONY_BASE}/#practice-tasks`
          : kind === "gitcode"
            ? huaweiGrowCore.GITCODE_LOGIN_URL
            : huaweiGrowCore.GROW_HOME_URL;
    void chrome.tabs.create({ url }).catch(() => {});
  });
}

/* 当用户在浏览器中扫码登录华为云并回到成长中心时，自动感知登录恢复并立即接管跑完今日待办签到 */
async function handleGrowHomeTabLoaded(url, tabId) {
  if (activeHuaweiRunPromise || activeHuaweiSyncPromise) return null;
  if (!/^https:\/\/grow\.developer\.huaweicloud\.com\//i.test(String(url || ""))) return null;
  const now = Date.now();
  if (now - lastGrowTabResumeCheckAt < 5000) return null;

  const { data, settings } = await loadHuaweiState();
  const today = huaweiGrowCore.todayYmd();
  if (!settings.enabled || data.autoRetry) return null;
  const hasPendingResume = data.pendingResumeDate === today;
  if (huaweiGrowCore.summarizeDayStatus(data, settings, today).allDone) return null;
  const wasLoggedOut = data.loggedIn !== true;
  const hasUnfinishedAfterSchedule = settings.enabled &&
    huaweiGrowCore.passedScheduledTime(settings.runTime);

  if (!hasPendingResume && !wasLoggedOut && !hasUnfinishedAfterSchedule) return null;

  lastGrowTabResumeCheckAt = now;
  // 优先直接复用刚刚加载完的成长中心标签页核实登录态（零额外标签页、极速响应）
  let syncRes = null;
  if (tabId !== undefined) {
    const pong = await sendBridgeMessage(
      tabId,
      { type: "quiet-play:huawei-bridge-ping" },
      { retries: 4, retryDelayMs: 350 }
    );
    if (pong?.ok) {
      syncRes = await syncGrowStatus({ silent: true, fetchJson: createTabBridgeFetcher(tabId) });
    }
  }
  if (!syncRes) {
    syncRes = await syncGrowStatus({ silent: true });
  }
  if (!syncRes?.ok || !syncRes.loggedIn) return null;

  const freshSummary = huaweiGrowCore.summarizeDayStatus(syncRes.data, settings, today);
  const shouldResume = settings.autoResumeAfterLogin &&
    !freshSummary.allDone &&
    freshSummary.enabledCount > 0 &&
    (hasPendingResume || (settings.enabled && huaweiGrowCore.passedScheduledTime(settings.runTime)));

  if (shouldResume) {
    syncRes.data.pendingResumeDate = "";
    await saveHuaweiData(syncRes.data);
    return runHuaweiDailyTasks({ reason: "login-resume" });
  }
  return null;
}

if (chrome.tabs?.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo?.status !== "complete") return;
    const url = tab?.url || changeInfo?.url || "";
    if (/^https:\/\/grow\.developer\.huaweicloud\.com\//i.test(url)) {
      void handleGrowHomeTabLoaded(url, tabId);
    }
  });
}

if (chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    void initHuaweiGrowScheduler();
  });
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void initHuaweiGrowScheduler();
  });
}

/* ---------- 5. 扩展消息处理 ---------- */
function handleHuaweiGrowMessage(message, respond) {
  if (!message || typeof message.type !== "string" || !message.type.startsWith("quiet-play:huawei-")) {
    return false;
  }

  if (message.type === "quiet-play:huawei-get-state") {
    Promise.all([loadHuaweiState(), getNextHuaweiAlarmTime()])
      .then(([{ data, settings }, nextAlarmTime]) => {
        respond({
          ok: true,
          data,
          settings,
          projects: huaweiGrowCore.CHECKIN_PROJECTS,
          nextAlarmTime,
          running: Boolean(activeHuaweiRunPromise)
        });
      })
      .catch(() => respond({ ok: false, error: "读取自动签到任务数据失败。" }));
    return true;
  }

  if (message.type === "quiet-play:huawei-sync") {
    syncGrowStatus({
      silent: false,
      allowBackgroundTab: message.allowBackgroundTab !== false
    })
      .then(async res => {
        respond({
          ...res,
          projects: huaweiGrowCore.CHECKIN_PROJECTS,
          nextAlarmTime: await getNextHuaweiAlarmTime(),
          running: Boolean(activeHuaweiRunPromise)
        });
      })
      .catch(() => respond({ ok: false, error: "同步自动签到状态失败，请稍后重试。" }));
    return true;
  }

  if (message.type === "quiet-play:huawei-run-now") {
    const onlyTaskTags = Array.isArray(message.onlyTaskTags) ? message.onlyTaskTags : null;
    runHuaweiDailyTasks({ reason: "manual", onlyTaskTags })
      .then(res => respond(res))
      .catch(() => respond({ ok: false, error: "执行每日自动签到任务失败，请重试。" }));
    return true;
  }

  if (message.type === "quiet-play:huawei-save-settings") {
    saveHuaweiSettings(message.settings || {})
      .then(async settings => {
        const { data } = await loadHuaweiState();
        respond({
          ok: true,
          settings,
          data,
          projects: huaweiGrowCore.CHECKIN_PROJECTS,
          nextAlarmTime: await getNextHuaweiAlarmTime()
        });
      })
      .catch(() => respond({ ok: false, error: "保存自动签到设置失败，请重试。" }));
    return true;
  }

  if (message.type === "quiet-play:huawei-open-page") {
    const isLoginTarget = message.target === "login" ||
      (typeof message.url === "string" && /^https:\/\/auth\.huaweicloud\.com\//i.test(message.url));
    if (isLoginTarget) {
      void markPendingResumeToday();
    }
    const target = message.target === "login"
      ? huaweiGrowCore.GROW_LOGIN_URL
      : message.target === "devspace"
        ? huaweiGrowCore.DEVSPACE_TRIAL_URL
        : (typeof message.url === "string" && /^https:\/\/(?:[a-z0-9.-]*\.)?(?:huaweicloud\.com|gitcode\.com|atomgit\.com)\//i.test(message.url)
            ? message.url
            : huaweiGrowCore.GROW_HOME_URL);
    chrome.tabs.create({ url: target })
      .then(() => respond({ ok: true }))
      .catch(() => respond({ ok: false, error: "打开签到页面失败。" }));
    return true;
  }

  return false;
}

// Service Worker 每次唤醒时校验调度器
void initHuaweiGrowScheduler();
