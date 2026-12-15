/* 扩展版本检查、定时检测与 Native Messaging 一键热更新后台服务（运行于扩展 Service Worker） */

let activeUpdateCheckPromise = null;
let activeUpdateApplyPromise = null;
const UPDATE_CHECK_PERIOD_MINUTES = 15;
const UPDATE_AUTO_COOLDOWN_MS = 60 * 1000;

function getCurrentExtensionVersion() {
  try {
    return extensionUpdateCore.normalizeVersion(chrome.runtime?.getManifest?.()?.version || "") || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

async function detectPlatformOs() {
  try {
    const info = await chrome.runtime.getPlatformInfo();
    return info?.os || "win";
  } catch {
    return "win";
  }
}

async function loadUpdateState() {
  const keys = [extensionUpdateCore.UPDATE_DATA_KEY, extensionUpdateCore.UPDATE_SETTINGS_KEY];
  const stored = await chrome.storage.local.get(keys).catch(() => ({}));
  const settings = extensionUpdateCore.sanitizeSettings(stored[extensionUpdateCore.UPDATE_SETTINGS_KEY]);
  const data = extensionUpdateCore.normalizeUpdateData(stored[extensionUpdateCore.UPDATE_DATA_KEY]);
  // Service Worker 重启后复位残留的临时运行态标志
  if (data.checking && !activeUpdateCheckPromise) data.checking = false;
  if (data.updating && !activeUpdateApplyPromise) {
    data.updating = false;
    data.updateProgress = "";
  }
  return { data, settings };
}

async function saveUpdateData(data) {
  await chrome.storage.local.set({ [extensionUpdateCore.UPDATE_DATA_KEY]: data }).catch(() => {});
}

async function saveUpdateSettings(partial) {
  const { settings } = await loadUpdateState();
  const next = extensionUpdateCore.sanitizeSettings({ ...settings, ...(partial || {}) });
  await chrome.storage.local.set({ [extensionUpdateCore.UPDATE_SETTINGS_KEY]: next });
  await initExtensionUpdateScheduler({ checkNow: !settings.autoCheck && next.autoCheck });
  return next;
}

function checkForUpdatesIfDue({ data, settings }) {
  if (!settings.autoCheck || activeUpdateApplyPromise || activeUpdateCheckPromise) return;
  const age = Date.now() - data.lastCheckedAt;
  if (data.lastCheckedAt && age >= 0 && age < UPDATE_AUTO_COOLDOWN_MS) return;
  // 仅查版本，避免每次打开弹窗都启动本地助手。结果通过 storage.onChanged 刷新。
  void checkForExtensionUpdate({ silent: true, includeHelperPing: false }).catch(() => {});
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-cache",
      headers,
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("连接 GitHub 超时，请检查网络或代理设置。");
    }
    throw new Error("无法连接 GitHub 检查更新，请检查网络或代理设置。");
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBranchManifest() {
  // 优先读取公开的版本文件，不消耗 Release API 配额。仅在原始文件不可用时改用同一分支的内容接口。
  const sources = [
    [`${extensionUpdateCore.GITHUB_MANIFEST_RAW_URL}?t=${Date.now()}`, "application/json"],
    [extensionUpdateCore.GITHUB_MANIFEST_API, "application/vnd.github.raw+json"]
  ];
  let result;
  for (const [url, Accept] of sources) {
    result = await fetchJsonWithTimeout(url, { Accept }, 6000)
      .catch(error => ({ ok: false, status: 0, error: error.message }));
    if (result.ok && extensionUpdateCore.parseBranchManifestInfo(result.json)) break;
  }
  return result;
}

function sendNativeUpdaterMessage(payload) {
  if (!chrome.runtime?.sendNativeMessage) {
    return Promise.reject(new Error("当前浏览器不支持 Native Messaging 热更新能力。"));
  }
  return new Promise((resolve, reject) => {
    try {
      const ret = chrome.runtime.sendNativeMessage(
        extensionUpdateCore.NATIVE_HOST_NAME,
        payload,
        response => {
          const lastErr = chrome.runtime?.lastError;
          if (lastErr) {
            reject(new Error(lastErr.message || "连接本地更新助手失败"));
            return;
          }
          resolve(response);
        }
      );
      if (ret && typeof ret.then === "function") {
        ret.then(resolve, reject);
      }
    } catch (error) {
      reject(error);
    }
  });
}

async function pingNativeUpdater({ persist = true } = {}) {
  const now = Date.now();
  let helperState;
  let timer;
  try {
    const res = await Promise.race([
      sendNativeUpdaterMessage({ action: "ping" }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("本地助手响应超时，请重新检测。")), 8000);
      })
    ]);
    if (res && res.ok) {
      const outdated = extensionUpdateCore.compareVersions(res.hostVersion, "1.1.0") < 0;
      helperState = {
        status: outdated ? "outdated" : "ready",
        hostVersion: String(res.hostVersion || "1.0.0"),
        platform: String(res.platform || ""),
        extDir: String(res.extDir || ""),
        installedVersion: extensionUpdateCore.normalizeVersion(res.installedVersion || ""),
        detail: outdated ? "当前助手不支持 master 分支，请在新版扩展目录重新运行一次安装脚本。" : "本地热更新助手已连接就绪",
        checkedAt: now
      };
    } else {
      const mapped = extensionUpdateCore.translateNativeHostError(res?.error || "助手返回异常状态");
      helperState = {
        status: mapped.status,
        hostVersion: "",
        platform: "",
        extDir: "",
        installedVersion: "",
        detail: mapped.detail,
        checkedAt: now
      };
    }
  } catch (error) {
    const mapped = extensionUpdateCore.translateNativeHostError(error?.message || "");
    helperState = {
      status: mapped.status,
      hostVersion: "",
      platform: "",
      extDir: "",
      installedVersion: "",
      detail: mapped.detail,
      checkedAt: now
    };
  } finally {
    clearTimeout(timer);
  }

  if (persist) {
    const { data } = await loadUpdateState();
    data.helper = helperState;
    await saveUpdateData(data);
  }
  return helperState;
}

async function checkForExtensionUpdate({ silent = false, includeHelperPing = true } = {}) {
  if (activeUpdateCheckPromise) return activeUpdateCheckPromise;

  activeUpdateCheckPromise = (async () => {
    const { data: prevData, settings } = await loadUpdateState();
    const currentVersion = getCurrentExtensionVersion();
    const os = await detectPlatformOs();

    const working = extensionUpdateCore.normalizeUpdateData({
      ...prevData,
      checking: true,
      lastError: ""
    });
    if (!silent) {
      await saveUpdateData(working);
    }

    try {
      const [releaseRes, manifestRes, helperState] = await Promise.all([
        fetchJsonWithTimeout(
          extensionUpdateCore.GITHUB_LATEST_RELEASE_API,
          { Accept: "application/vnd.github+json" },
          12000
        ).catch(err => ({ ok: false, status: 0, error: err?.message || "" })),
        fetchBranchManifest(),
        // 先把本地检测结果发给弹窗，避免 GitHub 响应慢时助手一直显示未检测。
        includeHelperPing ? pingNativeUpdater({ persist: true }) : Promise.resolve(prevData.helper)
      ]);

      const releaseCand = releaseRes?.ok ? extensionUpdateCore.parseReleaseInfo(releaseRes.json) : null;
      const branchCand = manifestRes?.ok ? extensionUpdateCore.parseBranchManifestInfo(manifestRes.json) : null;
      const best = extensionUpdateCore.selectLatestCandidate(releaseCand, branchCand);

      if (!best) {
        const rateLimited = [403, 429].includes(manifestRes.status);
        const errMsg = manifestRes.status === 404
          ? "未找到 master 分支的 manifest.json，也没有可用的 Release。"
          : rateLimited
            ? "GitHub 暂时限制了版本查询，请稍后再试。"
            : (manifestRes.error || releaseRes?.error || "未能读取 master 分支的版本号和 GitHub Release。");
        const failedData = extensionUpdateCore.normalizeUpdateData({
          ...prevData,
          checking: false,
          lastCheckedAt: Date.now(),
          lastError: errMsg,
          helper: helperState
        });
        await saveUpdateData(failedData);
        return {
          ok: false,
          error: errMsg,
          currentVersion,
          platformOs: os,
          data: failedData,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(failedData, currentVersion)
        };
      }

      const now = Date.now();
      const nextData = extensionUpdateCore.normalizeUpdateData({
        ...prevData,
        latestVersion: best.version,
        source: best.source,
        refType: best.refType,
        ref: best.ref,
        title: best.title,
        notes: best.notes,
        publishedAt: best.publishedAt,
        pageUrl: best.pageUrl,
        downloadUrl: best.downloadUrl,
        lastCheckedAt: now,
        lastError: "",
        checking: false,
        helper: helperState
      });

      const summary = extensionUpdateCore.summarizeUpdateState(nextData, currentVersion);
      if (
        silent &&
        summary.hasUpdate &&
        settings.autoCheck && settings.notifyOnUpdate &&
        nextData.notifiedVersion !== best.version &&
        chrome.notifications?.create &&
        (await loadUpdateState()).settings.autoCheck
      ) {
        nextData.notifiedVersion = best.version;
        const notifyId = `${extensionUpdateCore.UPDATE_NOTIFY_PREFIX}${best.version}:${now}`;
        const body = helperState.status === "ready"
          ? `检测到新版本 v${best.version}（当前 v${currentVersion}），打开扩展点击「立即更新」即可热更新生效。`
          : `检测到新版本 v${best.version}（当前 v${currentVersion}），打开扩展查看更新内容与下载方式。`;
        await chrome.notifications.create(notifyId, {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/icon-128.png"),
          title: `原页播放发现新版本 v${best.version}`,
          message: body,
          priority: 1
        }).catch(() => {});
      }

      await saveUpdateData(nextData);
      return {
        ok: true,
        currentVersion,
        platformOs: os,
        data: nextData,
        settings,
        summary
      };
    } catch (error) {
      const errMsg = error?.message || "检查更新失败，请稍后重试。";
      const failedData = extensionUpdateCore.normalizeUpdateData({
        ...prevData,
        checking: false,
        lastCheckedAt: Date.now(),
        lastError: errMsg
      });
      await saveUpdateData(failedData);
      return {
        ok: false,
        error: errMsg,
        currentVersion,
        platformOs: os,
        data: failedData,
        settings,
        summary: extensionUpdateCore.summarizeUpdateState(failedData, currentVersion)
      };
    }
  })().finally(() => {
    activeUpdateCheckPromise = null;
  });

  return activeUpdateCheckPromise;
}

async function applyExtensionUpdate({ force = false } = {}) {
  if (activeUpdateApplyPromise) return activeUpdateApplyPromise;

  activeUpdateApplyPromise = (async () => {
    const currentVersion = getCurrentExtensionVersion();
    const os = await detectPlatformOs();
    let { data, settings } = await loadUpdateState();

    // 弹窗可能刚用缓存展示更新按钮。等待正在进行的补查，避免用旧目标覆盖新结果。
    if (activeUpdateCheckPromise || !data.latestVersion || !data.lastCheckedAt || Date.now() - data.lastCheckedAt > 10 * 60 * 1000) {
      const checked = await checkForExtensionUpdate({ silent: false, includeHelperPing: true });
      data = checked.data;
      if (!checked.ok && !force) {
        return {
          ok: false,
          error: checked.error || "检查最新版本失败，无法启动热更新。",
          currentVersion,
          platformOs: os,
          data,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
        };
      }
    }

    const summaryBefore = extensionUpdateCore.summarizeUpdateState(data, currentVersion);
    if (!force && !summaryBefore.hasUpdate) {
      return {
        ok: true,
        alreadyLatest: true,
        currentVersion,
        platformOs: os,
        data,
        settings,
        summary: summaryBefore
      };
    }

    // 执行前再确认一次本地更新助手连接状态
    const helper = await pingNativeUpdater({ persist: false });
    data.helper = helper;
    if (helper.status !== "ready") {
      await saveUpdateData(data);
      return {
        ok: false,
        needHelper: true,
        error: helper.detail || "未检测到本地热更新助手，请先运行一次注册脚本。",
        currentVersion,
        platformOs: os,
        data,
        settings,
        summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
      };
    }

    const refType = extensionUpdateCore.validateUpdateRef(data.refType, data.ref) ? data.refType : "branch";
    const ref = extensionUpdateCore.validateUpdateRef(refType, data.ref) ? data.ref : extensionUpdateCore.GITHUB_BRANCH;

    data.updating = true;
    data.lastError = "";
    data.updateProgress = `正在从 GitHub 拉取 v${data.latestVersion || "最新版"} 并安全校验…`;
    await saveUpdateData(data);

    try {
      const resp = await sendNativeUpdaterMessage({
        action: "update",
        refType,
        ref,
        expectedVersion: data.latestVersion || ""
      });

      if (!resp || !resp.ok) {
        const errText = resp?.error || "本地更新助手未能完成覆盖安装，请重试。";
        data.updating = false;
        data.updateProgress = "";
        data.lastError = errText;
        await saveUpdateData(data);
        return {
          ok: false,
          error: errText,
          currentVersion,
          platformOs: os,
          data,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
        };
      }

      const installedVer = extensionUpdateCore.normalizeVersion(resp.version || data.latestVersion || currentVersion);
      const finishedData = extensionUpdateCore.normalizeUpdateData({
        ...data,
        updating: false,
        updateProgress: "",
        lastError: "",
        latestVersion: installedVer || data.latestVersion,
        helper: {
          ...data.helper,
          installedVersion: installedVer || data.helper.installedVersion,
          checkedAt: Date.now()
        },
        justUpdated: {
          fromVersion: currentVersion,
          toVersion: installedVer,
          at: Date.now()
        }
      });
      await saveUpdateData(finishedData);

      // 给调用方弹窗预留 350ms 接收成功响应，随后热重载扩展生效
      setTimeout(() => {
        try {
          chrome.runtime.reload();
        } catch {
          // 忽略测试环境无 reload
        }
      }, 350);

      return {
        ok: true,
        reloading: true,
        previousVersion: currentVersion,
        version: installedVer,
        fileCount: Number(resp.fileCount) || 0,
        currentVersion,
        platformOs: os,
        data: finishedData,
        settings,
        summary: extensionUpdateCore.summarizeUpdateState(finishedData, installedVer || currentVersion)
      };
    } catch (error) {
      const mapped = extensionUpdateCore.translateNativeHostError(error?.message || "");
      data.updating = false;
      data.updateProgress = "";
      data.lastError = mapped.detail;
      data.helper = {
        ...data.helper,
        status: mapped.status,
        detail: mapped.detail,
        checkedAt: Date.now()
      };
      await saveUpdateData(data);
      return {
        ok: false,
        error: mapped.detail,
        currentVersion,
        platformOs: os,
        data,
        settings,
        summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
      };
    }
  })().finally(() => {
    // 助手未就绪等提前返回的分支也要释放，允许重新检测后再次更新。
    activeUpdateApplyPromise = null;
  });

  return activeUpdateApplyPromise;
}

async function initExtensionUpdateScheduler({ checkNow = false } = {}) {
  const state = await loadUpdateState();
  const name = extensionUpdateCore.UPDATE_ALARM_NAME;
  if (!state.settings.autoCheck) {
    await chrome.alarms?.clear?.(name).catch(() => {});
    return;
  }
  if (checkNow) checkForUpdatesIfDue(state);
  if (!chrome.alarms?.create) return;
  const existing = await chrome.alarms.get(name).catch(() => null);
  // 升级时替换旧的每日闹钟，后台服务再次唤醒时保留已有闹钟的触发时间。
  if (existing?.periodInMinutes !== UPDATE_CHECK_PERIOD_MINUTES) {
    await chrome.alarms.create(name, {
      delayInMinutes: UPDATE_CHECK_PERIOD_MINUTES,
      periodInMinutes: UPDATE_CHECK_PERIOD_MINUTES
    }).catch(() => {});
  }
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm?.name !== extensionUpdateCore.UPDATE_ALARM_NAME) return;
    void loadUpdateState().then(checkForUpdatesIfDue).catch(() => {});
  });
}

if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener(notifyId => {
    const idStr = String(notifyId || "");
    if (!idStr.startsWith(extensionUpdateCore.UPDATE_NOTIFY_PREFIX)) return;
    chrome.notifications.clear(notifyId).catch(() => {});
    chrome.tabs.create({ url: extensionUpdateCore.GITHUB_RELEASES_PAGE_URL }).catch(() => {});
  });
}

if (chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    void initExtensionUpdateScheduler({ checkNow: true });
  });
}

if (chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    void initExtensionUpdateScheduler({ checkNow: true });
  });
}

function handleExtensionUpdateMessage(message, respond) {
  if (!message || typeof message.type !== "string" || !message.type.startsWith("quiet-play:update-")) {
    return false;
  }

  if (message.type === "quiet-play:update-get-state") {
    Promise.all([loadUpdateState(), detectPlatformOs()])
      .then(([{ data, settings }, platformOs]) => {
        const currentVersion = getCurrentExtensionVersion();
        respond({
          ok: true,
          currentVersion,
          extensionId: chrome.runtime?.id || "",
          platformOs,
          data,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
        });
        // 先返回缓存，弹窗随时关闭也不会取消后台检查。
        checkForUpdatesIfDue({ data, settings });
      })
      .catch(() => respond({ ok: false, error: "读取更新状态失败。" }));
    return true;
  }

  if (message.type === "quiet-play:update-check") {
    checkForExtensionUpdate({ silent: false, includeHelperPing: true })
      .then(respond)
      .catch(() => respond({ ok: false, error: "检查更新失败，请稍后重试。" }));
    return true;
  }

  if (message.type === "quiet-play:update-ping-helper") {
    Promise.all([pingNativeUpdater({ persist: false }), detectPlatformOs()])
      .then(async ([helper, platformOs]) => {
        // 版本检查和助手检测可能同时完成，避免用检测前的旧版本信息覆盖新结果。
        if (activeUpdateCheckPromise) await activeUpdateCheckPromise;
        const { data, settings } = await loadUpdateState();
        const currentVersion = getCurrentExtensionVersion();
        data.helper = helper;
        await saveUpdateData(data);
        respond({
          ok: true,
          currentVersion,
          platformOs,
          helper,
          data,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
        });
      })
      .catch(() => respond({ ok: false, error: "检测本地热更新助手状态失败。" }));
    return true;
  }

  if (message.type === "quiet-play:update-apply") {
    applyExtensionUpdate({ force: Boolean(message.force) })
      .then(respond)
      .catch(() => respond({ ok: false, error: "执行一键热更新失败，请稍后重试。" }));
    return true;
  }

  if (message.type === "quiet-play:update-save-settings") {
    saveUpdateSettings(message.settings || {})
      .then(async settings => {
        const { data } = await loadUpdateState();
        const currentVersion = getCurrentExtensionVersion();
        respond({
          ok: true,
          currentVersion,
          data,
          settings,
          summary: extensionUpdateCore.summarizeUpdateState(data, currentVersion)
        });
      })
      .catch(() => respond({ ok: false, error: "保存更新偏好失败。" }));
    return true;
  }

  if (message.type === "quiet-play:update-open-url") {
    let target = extensionUpdateCore.GITHUB_RELEASES_PAGE_URL;
    if (message.target === "extensions") {
      target = "chrome://extensions/";
    } else if (message.target === "download" && typeof message.url === "string" && /^https:\/\/(codeload\.)?github\.com\/lynchONE\/chromeTools\//i.test(message.url)) {
      target = message.url;
    } else if (typeof message.url === "string" && /^https:\/\/github\.com\/lynchONE\/chromeTools(\/|$)/i.test(message.url)) {
      target = message.url;
    }
    chrome.tabs.create({ url: target })
      .then(() => respond({ ok: true }))
      .catch(() => respond({ ok: false, error: "打开页面失败。" }));
    return true;
  }

  return false;
}

void initExtensionUpdateScheduler();
