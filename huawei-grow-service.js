/* 华为云开发者成长中心 · 每日签到服务（运行于扩展 Service Worker） */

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

async function loadHuaweiState({ migrate = false } = {}) {
  const keys = [huaweiGrowCore.HUAWEI_DATA_KEY, huaweiGrowCore.HUAWEI_SETTINGS_KEY];
  const stored = await chrome.storage.local.get(keys).catch(() => ({}));
  const settings = huaweiGrowCore.sanitizeSettings(stored[huaweiGrowCore.HUAWEI_SETTINGS_KEY]);
  const data = huaweiGrowCore.normalizeData(stored[huaweiGrowCore.HUAWEI_DATA_KEY]);
  // 若 Service Worker 重启后残留上次未结束的 running 标志，且当前无运行中 Promise，自动复位
  if (data.running && !activeHuaweiRunPromise) {
    data.running = false;
    data.runningProgress = "";
  }
  if (migrate) {
    // 即使已关闭自动签到，也要移除旧任务设置、子站会话和回查进度。
    const oldData = stored[huaweiGrowCore.HUAWEI_DATA_KEY];
    const updates = {};
    if (stored[huaweiGrowCore.HUAWEI_SETTINGS_KEY]?.tasks) {
      updates[huaweiGrowCore.HUAWEI_SETTINGS_KEY] = settings;
    }
    if (oldData && (oldData.aidevbpToken || oldData.recentCaseIds || oldData.followupRemaining != null ||
      Object.keys(oldData.tasks || {}).some(tag => tag !== "daily_login"))) {
      data.lastSummary = "";
      updates[huaweiGrowCore.HUAWEI_DATA_KEY] = data;
    }
    if (Object.keys(updates).length) await chrome.storage.local.set(updates);
  }
  return { data, settings };
}

async function saveHuaweiData(data) {
  await chrome.storage.local.set({ [huaweiGrowCore.HUAWEI_DATA_KEY]: data }).catch(() => {});
}

async function saveHuaweiSettings(partial) {
  const { data, settings } = await loadHuaweiState();
  const next = huaweiGrowCore.sanitizeSettings({ ...settings, ...partial });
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
async function withGrowBridge(allowCreateTab, runner) {
  if (chrome.tabs?.query) {
    const existingTabs = await chrome.tabs.query({ url: huaweiGrowCore.GROW_HOME_URL + "*" }).catch(() => []);
    for (const tab of existingTabs) {
      if (tab?.id === undefined || tab.discarded || ownedBackgroundTabIds.has(tab.id)) continue;
      const pong = await sendBridgeMessage(
        tab.id,
        { type: "quiet-play:huawei-bridge-ping" },
        { retries: 1, retryDelayMs: 250 }
      );
      if (pong?.ok) {
        return runner(createTabBridgeFetcher(tab.id));
      }
    }
  }

  if (!allowCreateTab) {
    return { skippedNoContext: true };
  }

  return withBackgroundTab(
    huaweiGrowCore.GROW_HOME_URL,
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
      return runner(createTabBridgeFetcher(tabId));
    },
    { loadTimeoutMs: 25000 }
  );
}

/* ---------- 1. 同步成长中心登录态、总积分与今日签到状态 ---------- */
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

      const bridged = await withGrowBridge(
        allowBackgroundTab,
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

/* ---------- 2. 每日签到 ---------- */
async function executeDailySignIn(siteFetch, expectedPoints) {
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
  const pts = Number(payload.points) || expectedPoints;
  let totalPoints = payload.total_points;
  if (totalPoints == null) {
    // 签到响应未附带余额时复用当前页查询，避免再开一个后台标签页。
    const info = await siteFetch(`${huaweiGrowCore.GROW_API_BASE}/v1/hdgrowservice/user/info`).catch(() => null);
    if (info?.ok && info.json?.code === 0) totalPoints = info.json.data?.total_points;
  }
  return {
    tag: "daily_login",
    status: "done",
    points: pts,
    totalPoints: totalPoints != null && Number.isFinite(Number(totalPoints)) ? Number(totalPoints) : null,
    detail: payload.signed ? "今日已签到" : `签到成功，+${pts} 积分`
  };
}

/* 登录检查和签到共用同一个成长中心页面。已签到或未登录时不提交请求。 */
async function runHuaweiDailyTasks({ reason = "manual", onlyTaskTags = null } = {}) {
  if (onlyTaskTags?.length && !onlyTaskTags.includes("daily_login")) {
    return { ok: true, skipped: true, results: [] };
  }
  if (activeHuaweiRunPromise) return activeHuaweiRunPromise;

  activeHuaweiRunPromise = (async () => {
    let { data, settings } = await loadHuaweiState();
    const today = huaweiGrowCore.todayYmd();
    const automatic = reason !== "manual";
    const retry = data.autoRetry;
    const alreadyDone = huaweiGrowCore.summarizeDayStatus(data, settings, today).allDone;
    const blocked = automatic && (!settings.enabled || (retry && (!retry.nextAt || Date.now() < retry.nextAt)));
    if (alreadyDone || blocked) {
      if (alreadyDone && (data.running || data.pendingResumeDate || retry)) {
        data.running = false;
        data.runningProgress = "";
        data.pendingResumeDate = "";
        data.autoRetry = null;
        await saveHuaweiData(data);
      }
      await reconcileHuaweiCatchup();
      return {
        ok: true, skipped: true, loggedIn: data.loggedIn, results: [],
        data, settings, projects: huaweiGrowCore.CHECKIN_PROJECTS,
        nextAlarmTime: await getNextHuaweiAlarmTime()
      };
    }

    data.running = true;
    data.runningProgress = "正在检查华为云登录状态与今日签到记录…";
    data.lastError = "";
    await saveHuaweiData(data);

    let result = null;
    try {
      const sync = await withGrowBridge(true, async growFetch => {
        const snapshot = await fetchGrowSnapshot(growFetch, data, settings, today, Date.now());
        data = snapshot.data;
        if (!snapshot.loggedIn || data.tasks.daily_login.isFinish) return;
        data.runningProgress = "正在签到…";
        await saveHuaweiData(data);
        result = await executeDailySignIn(growFetch, data.tasks.daily_login.points).catch(error => ({
          tag: "daily_login", status: "error", detail: error?.message || "签到请求异常"
        }));
      });
      if (sync?.redirectedToLogin) data.loggedIn = false;
    } catch (error) {
      data.lastError = error?.message || "连接华为云成长中心失败，请稍后重试。";
    }

    data.running = false;
    data.runningProgress = "";
    if (automatic || !data.lastError) {
      data.lastRunAt = Date.now();
      data.lastRunDate = today;
    }

    if (result) {
      const task = data.tasks.daily_login;
      task.runStatus = result.status;
      task.runDetail = result.detail;
      task.runAt = data.lastRunAt;
      task.runDate = today;
      task.actionUrl = result.actionUrl || "";
      task.actionLabel = result.actionLabel || "";
      if (result.status === "done") {
        task.isFinish = true;
        task.completedTimes = task.taskLimit;
        task.points = result.points;
        if (Number.isFinite(result.totalPoints)) data.account.totalPoints = result.totalPoints;
      } else if (result.status === "need_login") {
        data.loggedIn = false;
      }
    }

    // 手动失败不消耗自动重试次数，已签到或需要用户处理时取消重试。
    const retryable = Boolean(data.lastError) || result?.status === "error";
    if (!retryable) data.autoRetry = null;
    else if (automatic) data.autoRetry = huaweiGrowCore.nextAutoRetry(retry, data.lastRunAt, today);

    let summaryInfo;
    let notify = false;
    if (!data.lastError) {
      data.pendingResumeDate = data.loggedIn ? "" : today;
      summaryInfo = huaweiGrowCore.buildRunSummary(data, settings, today);
      data.lastSummary = summaryInfo.message;
      if (!data.loggedIn) {
        notify = automatic && settings.notifyOnActionNeeded && data.notifiedLoginDate !== today;
        if (notify) data.notifiedLoginDate = today;
      } else if (result) {
        notify = automatic && (huaweiGrowCore.isActionNeededStatus(result.status)
          ? settings.notifyOnActionNeeded
          : settings.notifyOnComplete && !(retry && retryable));
      }

      if (result) {
        const history = data.history.filter(item => item?.date !== today);
        history.push({
          date: today,
          completedCount: summaryInfo.summary.confirmedCount,
          totalEnabled: summaryInfo.summary.enabledCount,
          earnedPoints: summaryInfo.summary.earnedPoints,
          summary: summaryInfo.message,
          at: data.lastRunAt
        });
        data.history = history.slice(-14);
      }
    }

    await saveHuaweiData(data);
    if (automatic || retry) await reconcileHuaweiCatchup();
    if (notify) await sendHuaweiNotification(summaryInfo.notifyKind, summaryInfo.title, summaryInfo.message);
    return {
      ok: !data.lastError,
      error: data.lastError,
      loggedIn: data.loggedIn,
      results: result ? [result] : [],
      summary: summaryInfo,
      data,
      settings,
      projects: huaweiGrowCore.CHECKIN_PROJECTS,
      nextAlarmTime: await getNextHuaweiAlarmTime()
    };
  })().finally(() => { activeHuaweiRunPromise = null; });

  return activeHuaweiRunPromise;
}

/* ---------- 3. 每日定时调度、错过定时开机补跑、登录后自动续跑与通知点击 ---------- */

function needsHuaweiCatchup(data, settings, today) {
  if (!settings.enabled || !huaweiGrowCore.passedScheduledTime(settings.runTime)) return false;
  const summary = huaweiGrowCore.summarizeDayStatus(data, settings, today);
  if (summary.allDone) return false;
  if (data.autoRetry) return Boolean(summary.autoRetry?.nextAt);
  return Boolean(data.lastSyncAt || data.lastRunAt) && data.lastRunDate < today;
}

async function initHuaweiGrowScheduler() {
  // 清理旧版保活、子站积分回查闹钟及每周 Issue 队列存储
  if (chrome.alarms?.clear) {
    await chrome.alarms.clear(huaweiGrowCore.HUAWEI_LEGACY_FOLLOWUP_ALARM).catch(() => {});
    await chrome.alarms.clear(huaweiGrowCore.HUAWEI_LEGACY_KEEPALIVE_ALARM).catch(() => {});
  }
  if (chrome.storage?.local?.remove) {
    await chrome.storage.local.remove("quiet-play:huawei-weekly-issues").catch(() => {});
  }
  if (chrome.storage?.session?.remove) {
    await chrome.storage.session.remove("quiet-play:huawei-issue-token").catch(() => {});
  }

  const { data, settings } = await loadHuaweiState({ migrate: true });
  if (!settings.enabled) {
    await scheduleNextHuaweiAlarm(settings);
    await reconcileHuaweiCatchup();
    return;
  }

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
    const url = kind === "login" ? huaweiGrowCore.GROW_LOGIN_URL : huaweiGrowCore.GROW_HOME_URL;
    void chrome.tabs.create({ url }).catch(() => {});
  });
}

/* 登录后返回成长中心时检查是否需要补签。 */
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

/* ---------- 4. 扩展消息处理 ---------- */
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
      .catch(() => respond({ ok: false, error: "读取华为云签到状态失败。" }));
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
      .catch(() => respond({ ok: false, error: "华为云签到失败，请重试。" }));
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
    const isLoginTarget = message.target === "login" || message.url === huaweiGrowCore.GROW_LOGIN_URL;
    if (isLoginTarget) void markPendingResumeToday();
    const target = isLoginTarget ? huaweiGrowCore.GROW_LOGIN_URL : huaweiGrowCore.GROW_HOME_URL;
    chrome.tabs.create({ url: target })
      .then(() => respond({ ok: true }))
      .catch(() => respond({ ok: false, error: "打开签到页面失败。" }));
    return true;
  }

  return false;
}

// Service Worker 每次唤醒时校验调度器
void initHuaweiGrowScheduler();
