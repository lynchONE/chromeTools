const siteCheckinService = (() => {
  const { projects, settingsKey, resultKey, sanitizeSettings, clock, isDue } = siteCheckin;
  const alarmName = "quiet-play:site-checkin";
  const dayMs = 24 * 60 * 60 * 1000;
  const runs = new Map();
  const reads = new Map();
  let scheduleUpdate = Promise.resolve();

  async function getState(id) {
    const stored = await chrome.storage.local.get([settingsKey(id), resultKey(id)]);
    return {
      settings: sanitizeSettings(stored[settingsKey(id)]),
      result: stored[resultKey(id)] || null
    };
  }

  function waitForPage(tabId) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("站点加载超时，请稍后重试。")), 12000);
      function finish(error, tab) {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        if (error) reject(error);
        else resolve(tab);
      }
      function onUpdated(id, change, tab) {
        if (id === tabId && change.status === "complete") finish(null, tab);
      }
      function onRemoved(id) {
        if (id === tabId) finish(new Error("签到页面已关闭。"));
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.onRemoved.addListener(onRemoved);
      chrome.tabs.get(tabId).then(tab => {
        if (tab.status === "complete") finish(null, tab);
      }, error => finish(error));
    });
  }

  async function checkIn(project, statusOnly = false) {
    let tab;
    try {
      tab = await chrome.tabs.create({ url: project.url, active: false });
      const loaded = await waitForPage(tab.id);
      if (!loaded.url?.startsWith(new URL(project.url).origin + "/")) {
        return { status: "login", message: "请打开原站登录后重试。" };
      }
      const result = await chrome.tabs.sendMessage(tab.id, {
        type: "quiet-play:site-checkin-execute", projectId: project.id, statusOnly
      }, { frameId: 0 });
      return result || { status: "error", message: "站点未返回签到结果。" };
    } catch {
      return { status: "error", message: "无法连接签到页面，请打开原站确认后重试。" };
    } finally {
      if (tab?.id !== undefined) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  async function saveResult(id, outcome, autoDay, autoTime) {
    const at = Date.now();
    await chrome.storage.local.set({
      [resultKey(id)]: { ...outcome, at, day: clock(at).day, autoDay, autoTime }
    });
  }

  function refreshNodeSeek(project) {
    const { id } = project;
    if (runs.has(id)) return runs.get(id);
    if (reads.has(id)) return reads.get(id);
    const operation = (async () => {
      const { result } = await getState(id);
      if (siteCheckin.isDoneToday(result)) return;
      const outcome = await checkIn(project, true);
      await saveResult(id, outcome, result?.autoDay ?? null, result?.autoTime ?? null);
    })().finally(() => reads.delete(id));
    reads.set(id, operation);
    return operation;
  }

  function run(project, automatic = false) {
    const { id } = project;
    if (runs.has(id)) return runs.get(id);
    const operation = (async () => {
      await reads.get(id)?.catch(() => {});
      const { settings, result } = await getState(id);
      const now = clock();
      if (automatic && !isDue(settings, result, now)) return;
      const outcome = await checkIn(project);
      await saveResult(id, outcome,
        automatic ? now.day : result?.autoDay ?? null,
        automatic ? settings.time : result?.autoTime ?? null);
    })().finally(() => runs.delete(id));
    runs.set(id, operation);
    return operation;
  }

  async function reconcileSchedule() {
    const states = await Promise.all(projects.map(project => getState(project.id)));
    const at = Date.now();
    const now = clock(at);
    let next = Infinity;
    for (const [index, project] of projects.entries()) {
      const { settings, result } = states[index];
      if (!settings.enabled) continue;
      if (isDue(settings, result, now)) {
        void run(project, true).catch(error => console.error("自动签到执行失败", error));
      }
      const today = Date.parse(`${now.day}T${settings.time}:00+08:00`);
      next = Math.min(next, today > at ? today : today + dayMs);
    }
    if (!Number.isFinite(next)) {
      await chrome.alarms.clear(alarmName);
      return;
    }
    const alarm = await chrome.alarms.get(alarmName);
    if (alarm?.scheduledTime !== next || alarm.periodInMinutes !== undefined) {
      await chrome.alarms.create(alarmName, { when: next });
    }
  }

  function updateSchedule(operation) {
    scheduleUpdate = scheduleUpdate.catch(() => {}).then(operation).then(reconcileSchedule);
    return scheduleUpdate;
  }

  function refreshSchedule() {
    void updateSchedule().catch(error => console.error("自动签到排期失败", error));
  }

  function handleMessage(message, sender, respond) {
    if (sender.url !== chrome.runtime.getURL("popup.html")) {
      respond({ ok: false, error: "无权访问签到服务。" });
      return false;
    }
    const project = projects.find(item => item.id === message.projectId);
    if (!project) {
      respond({ ok: false, error: "签到项目不存在。" });
      return false;
    }
    (async () => {
      switch (message.type) {
        case "quiet-play:site-checkin-save":
          await updateSchedule(() => chrome.storage.local.set({
            [settingsKey(project.id)]: sanitizeSettings(message.settings)
          }));
          break;
        case "quiet-play:site-checkin-run":
          await run(project);
          break;
        case "quiet-play:site-checkin-refresh":
          if (project.id !== "nodeseek") return { ok: false, error: "该项目不支持读取签到页状态。" };
          await refreshNodeSeek(project);
          break;
        case "quiet-play:site-checkin-get":
          break;
        default:
          return { ok: false, error: "无效的签到操作。" };
      }
      return { ok: true, ...await getState(project.id) };
    })().then(respond, () => respond({ ok: false, error: "签到服务暂不可用，请重试。" }));
    return true;
  }

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === alarmName) refreshSchedule();
  });
  chrome.runtime.onStartup.addListener(refreshSchedule);
  refreshSchedule();

  return { handleMessage };
})();
