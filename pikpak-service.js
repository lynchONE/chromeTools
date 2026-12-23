/* PikPak 后台转存调度：复用已有会话或创建离屏文档，仅手动打开网盘时操作标签页。 */
const pikpakService = (() => {
  "use strict";

  const SESSION_TABS_KEY = "quiet-play:pikpak-tabs";
  const TAB_LOAD_TIMEOUT_MS = 15000;
  const knownTabs = new Map(); // tabId -> { href, updatedAt }
  let sessionLoaded = false;
  let activeQueue = Promise.resolve();

  async function ensureKnownTabsLoaded() {
    if (sessionLoaded) return;
    sessionLoaded = true;
    if (!chrome.storage?.session) return;
    try {
      const stored = await chrome.storage.session.get(SESSION_TABS_KEY);
      const raw = stored?.[SESSION_TABS_KEY];
      if (raw && typeof raw === "object") {
        for (const [idStr, meta] of Object.entries(raw)) {
          const id = Number(idStr);
          if (Number.isInteger(id) && meta && typeof meta === "object") {
            knownTabs.set(id, meta);
          }
        }
      }
    } catch {
      /* 忽略会话存储读取异常 */
    }
  }

  function persistKnownTabs() {
    if (!chrome.storage?.session) return;
    const serialized = {};
    for (const [id, meta] of knownTabs.entries()) {
      serialized[String(id)] = meta;
    }
    chrome.storage.session.set({ [SESSION_TABS_KEY]: serialized }).catch(() => {});
  }

  function registerBridgeTab(tabId, href) {
    if (!Number.isInteger(tabId)) return;
    knownTabs.set(tabId, { href: String(href || ""), updatedAt: Date.now() });
    persistKnownTabs();
  }

  function unregisterBridgeTab(tabId) {
    if (!knownTabs.has(tabId)) return;
    knownTabs.delete(tabId);
    persistKnownTabs();
  }

  if (chrome.tabs?.onRemoved) {
    chrome.tabs.onRemoved.addListener(tabId => {
      unregisterBridgeTab(tabId);
    });
  }

  function waitForTabComplete(tabId, timeoutMs = TAB_LOAD_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("PikPak 网页加载超时，请检查网络连接后重试。")), timeoutMs);

      function finish(error, tab) {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        if (error) reject(error);
        else resolve(tab);
      }

      function onUpdated(id, change, tab) {
        if (id === tabId && change.status === "complete") {
          finish(null, tab);
        }
      }

      function onRemoved(id) {
        if (id === tabId) {
          finish(new Error("PikPak 标签页在完成前被关闭。"));
        }
      }

      chrome.tabs.onUpdated.addListener(onUpdated);
      chrome.tabs.onRemoved.addListener(onRemoved);
      chrome.tabs.get(tabId).then(tab => {
        if (tab?.status === "complete") finish(null, tab);
      }, err => finish(err));
    });
  }

  /* 查找并验证当前存活的 mypikpak.com 标签页（通过 ping 校验桥接脚本实际在线，无需 tabs 权限读取 tab.url） */
  async function findExistingPikPakTab() {
    await ensureKnownTabsLoaded();
    const candidates = [...knownTabs.entries()]
      .sort((a, b) => {
        const aDrive = /\/drive\b/i.test(a[1].href) ? 1 : 0;
        const bDrive = /\/drive\b/i.test(b[1].href) ? 1 : 0;
        return bDrive - aDrive || (b[1].updatedAt || 0) - (a[1].updatedAt || 0);
      });

    for (const [tabId] of candidates) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) {
        unregisterBridgeTab(tabId);
        continue;
      }
      const pong = await chrome.tabs.sendMessage(
        tabId,
        { type: "quiet-play:pikpak-bridge-ping" },
        { frameId: 0 }
      ).catch(() => null);

      if (pong?.ok && typeof pong.href === "string" && pong.href.startsWith("https://mypikpak.com/")) {
        registerBridgeTab(tabId, pong.href);
        return tab;
      }
      unregisterBridgeTab(tabId);
    }

    return null;
  }

  async function focusTab(tab) {
    if (!tab || tab.id === undefined) return;
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (tab.windowId !== undefined && chrome.windows?.update) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  }

  async function sendWhenReady(tabId, links) {
    await waitForTabComplete(tabId);
    // 只重试无副作用的就绪检查，提交后即使响应中断也不能重放整批任务。
    for (let attempt = 0; attempt < 12; attempt++) {
      const pong = await chrome.tabs.sendMessage(
        tabId, { type: "quiet-play:pikpak-bridge-ping" }, { frameId: 0 }
      ).catch(() => null);
      if (pong?.ok) {
        return chrome.tabs.sendMessage(tabId, {
          type: "quiet-play:pikpak-bridge-save", links
        }, { frameId: 0 });
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error("无法连接 PikPak 页面，请确认网盘能正常打开。");
  }

  // 串行队列中只允许一个转存请求占用离屏文档。登录状态始终留在网盘域内。
  async function submitOffscreen(links, viaDialog) {
    if (!chrome.offscreen) {
      return { ok: false, status: "error", message: "当前浏览器不支持离屏转存，请先打开 PikPak 网盘。" };
    }

    // 服务工作线程被浏览器回收后，恢复时可能仍留有上一次的离屏文档。
    const url = chrome.runtime.getURL("pikpak-offscreen.html");
    if (chrome.runtime.getContexts) {
      const stale = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
      if (stale.length) await chrome.offscreen.closeDocument();
    }
    let listener;
    let timer;
    let created = false;
    const result = new Promise((resolve, reject) => {
      listener = port => {
        if (port.name !== "quiet-play:pikpak-offscreen" || port.sender?.id !== chrome.runtime.id ||
            port.sender.origin !== "https://mypikpak.com" || port.sender.tab?.id >= 0) return;
        chrome.runtime.onConnect.removeListener(listener);
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error("提交超时")), 30000 + links.length * 12500);
        port.onDisconnect.addListener(() => reject(new Error("网盘连接中断")));
        port.onMessage.addListener(resolve);
        port.postMessage({ links, viaDialog });
      };
      chrome.runtime.onConnect.addListener(listener);
      timer = setTimeout(() => reject(new Error("网盘加载超时")), TAB_LOAD_TIMEOUT_MS);
    });
    try {
      const opening = chrome.offscreen.createDocument({
        url,
        reasons: ["IFRAME_SCRIPTING"],
        justification: "在不打开标签页的情况下用现有 PikPak 登录状态提交用户选择的云下载任务。"
      }).then(() => { created = true; });
      const [, response] = await Promise.all([opening, result]);
      return response;
    } finally {
      clearTimeout(timer);
      chrome.runtime.onConnect.removeListener(listener);
      if (created) await chrome.offscreen.closeDocument().catch(() => {});
    }
  }

  async function executeSave(links) {
    try {
      const existing = await findExistingPikPakTab();
      let result = existing
        ? await sendWhenReady(existing.id, links)
        : await submitOffscreen(links, false);
      if (result.status === "dialog") {
        const { remainingFrom = 0, savedCount = 0, lastError } = result;
        const ui = await submitOffscreen(links.slice(remainingFrom), true);
        result = { ...ui, remainingFrom, savedCount, lastError };
      }
      const { remainingFrom = 0, savedCount = 0, lastError } = result;
      if (result.status === "submitted") {
        result.savedCount = savedCount + (links.length - remainingFrom);
        result.partial = result.savedCount < links.length;
        result.message = result.partial
          ? `已提交 ${result.savedCount}/${links.length} 条。${lastError || ""}`
          : `PikPak 转存任务提交成功，共 ${links.length} 条。`;
      } else if (remainingFrom) {
        result.message = `已提交 ${savedCount}/${links.length} 条。${lastError || ""}${result.message}`;
      }
      return result;
    } catch {
      return {
        ok: false, status: "error",
        message: "未能获取 PikPak 的转存结果，请先查看网盘任务，避免重复提交。"
      };
    }
  }

  function saveLinks(rawLinks) {
    const validLinks = pikpakCore.sanitizeBatchLinks(rawLinks);
    if (!validLinks.length) {
      return Promise.resolve({
        ok: false,
        status: "invalid",
        message: "未识别到有效的磁力链接或 ed2k 资源链接。"
      });
    }
    const job = activeQueue.catch(() => {}).then(() => executeSave(validLinks));
    activeQueue = job;
    return job;
  }

  async function openDrive() {
    const existing = await findExistingPikPakTab();
    if (existing && existing.id !== undefined) {
      await focusTab(existing);
      return { ok: true, reused: true };
    }
    await chrome.tabs.create({ url: pikpakCore.PIKPAK_DRIVE_URL, active: true });
    return { ok: true, reused: false };
  }

  function handleMessage(message, sender, respond) {
    if (message?.type === "quiet-play:pikpak-bridge-ready") {
      if (sender.frameId === 0 && sender.tab?.id !== undefined &&
          typeof sender.url === "string" && sender.url.startsWith("https://mypikpak.com/")) {
        registerBridgeTab(sender.tab.id, message.href || sender.url);
      }
      respond({ ok: true });
      return false;
    }

    if (message?.type === "quiet-play:pikpak-save") {
      if (sender.tab?.id === undefined) {
        respond({ ok: false, status: "forbidden", message: "无效的请求来源。" });
        return false;
      }
      saveLinks(message.links).then(
        res => respond(res),
        () => respond({ ok: false, status: "error", message: "存入 PikPak 失败，请稍后重试。" })
      );
      return true;
    }

    if (message?.type === "quiet-play:pikpak-open-drive") {
      openDrive().then(
        res => respond(res),
        () => respond({ ok: false })
      );
      return true;
    }

    return false;
  }

  return {
    saveLinks,
    openDrive,
    handleMessage
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = pikpakService;
}
