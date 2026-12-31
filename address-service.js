/* 后台地址表单跨帧汇总、补齐调度、默认预设初始化与地址簿标签页管理服务 */
(() => {
  const framesByTab = new Map();
  let seedPresetsPromise = null;

  async function ensureAddressPresetProfiles() {
    if (typeof addressCore === "undefined" || !chrome.storage?.local) {
      return { ok: false, profiles: [], addedCount: 0 };
    }
    if (seedPresetsPromise) return seedPresetsPromise;
    seedPresetsPromise = (async () => {
      const {
        ADDRESS_PROFILES_KEY,
        ADDRESS_PRESETS_SEEDED_KEY,
        seedPresetProfiles
      } = addressCore;
      const stored = await chrome.storage.local.get([
        ADDRESS_PROFILES_KEY,
        ADDRESS_PRESETS_SEEDED_KEY
      ]);
      const seeded = seedPresetProfiles(
        stored[ADDRESS_PROFILES_KEY],
        stored[ADDRESS_PRESETS_SEEDED_KEY]
      );
      if (seeded.changed) {
        const patch = {
          [ADDRESS_PRESETS_SEEDED_KEY]: seeded.seededPresetIds
        };
        if (seeded.profilesChanged) {
          patch[ADDRESS_PROFILES_KEY] = seeded.profiles;
        }
        await chrome.storage.local.set(patch);
      }
      return {
        ok: true,
        profiles: seeded.profiles,
        addedCount: seeded.addedCount
      };
    })().finally(() => {
      seedPresetsPromise = null;
    });
    return seedPresetsPromise;
  }

  chrome.runtime.onInstalled?.addListener(() => {
    void ensureAddressPresetProfiles().catch(() => {});
  });
  void ensureAddressPresetProfiles().catch(() => {});

  chrome.tabs.onRemoved?.addListener(tabId => {
    framesByTab.delete(tabId);
  });

  chrome.tabs.onUpdated?.addListener((tabId, changeInfo) => {
    if (changeInfo.status === "loading") {
      framesByTab.delete(tabId);
    }
  });

  function getTabFrameMap(tabId) {
    let map = framesByTab.get(tabId);
    if (!map) {
      map = new Map();
      framesByTab.set(tabId, map);
    }
    return map;
  }

  function getChildFrameIds(tabId) {
    const map = framesByTab.get(tabId);
    if (!map) return [];
    const ids = [];
    for (const [frameId, summary] of map.entries()) {
      if (frameId > 0 && summary?.totalFields > 0) {
        ids.push(frameId);
      }
    }
    return ids;
  }

  function notifyTopFrameChildren(tabId) {
    const map = framesByTab.get(tabId);
    if (!map) return;
    const children = [];
    for (const [frameId, summary] of map.entries()) {
      if (frameId > 0 && summary?.totalFields > 0) {
        children.push({ frameId, ...summary });
      }
    }
    chrome.tabs.sendMessage(tabId, {
      type: "quiet-play:address-frames-updated",
      children
    }, { frameId: 0 }).catch(() => {});
  }

  async function openAddressBookTab(profileId) {
    const baseUrl = chrome.runtime.getURL("address-book.html");
    const targetUrl = profileId ? `${baseUrl}#id=${encodeURIComponent(profileId)}` : baseUrl;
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
  }

  function mergeFrameSummaries(list) {
    let totalFields = 0;
    let emptyFields = 0;
    let emptyCoreFields = 0;
    const fieldTypes = [];
    const seen = new Set();
    let zhVotes = 0;
    let enVotes = 0;

    for (const summary of list) {
      if (!summary || !summary.totalFields) continue;
      totalFields += summary.totalFields;
      emptyFields += summary.emptyFields || 0;
      emptyCoreFields += summary.emptyCoreFields || 0;
      if (summary.lang === "zh") zhVotes += summary.totalFields;
      else enVotes += summary.totalFields;
      for (const t of summary.fieldTypes || []) {
        if (!seen.has(t)) {
          seen.add(t);
          fieldTypes.push(t);
        }
      }
    }

    return {
      totalFields,
      emptyFields,
      emptyCoreFields,
      fieldTypes,
      lang: zhVotes >= enVotes && zhVotes > 0 ? "zh" : (enVotes > 0 ? "en" : "zh")
    };
  }

  async function scanTabFrames(tabId, { relaxed = false, showBar = false } = {}) {
    const frameIds = [0, ...getChildFrameIds(tabId)];
    const uniqueIds = [...new Set(frameIds)];
    const responses = await Promise.all(
      uniqueIds.map(frameId =>
        chrome.tabs.sendMessage(tabId, {
          type: "quiet-play:address-scan",
          relaxed,
          showBar: showBar && frameId === 0
        }, { frameId }).catch(() => null)
      )
    );

    const summaries = [];
    let reachable = false;
    for (let i = 0; i < responses.length; i++) {
      const res = responses[i];
      if (res?.ok && res.summary) {
        reachable = true;
        getTabFrameMap(tabId).set(uniqueIds[i], res.summary);
        summaries.push(res.summary);
      }
    }
    return { ok: true, reachable, summary: mergeFrameSummaries(summaries) };
  }

  async function fillFrames(tabId, frameIds, payload) {
    const uniqueIds = [...new Set(frameIds)];
    const results = await Promise.all(
      uniqueIds.map(frameId =>
        chrome.tabs.sendMessage(tabId, {
          type: "quiet-play:address-fill",
          profileId: payload.profileId,
          langOverride: payload.langOverride,
          overwrite: payload.overwrite,
          relaxed: Boolean(payload.relaxed)
        }, { frameId }).catch(() => null)
      )
    );

    let filled = 0;
    let skippedOccupied = 0;
    let total = 0;
    let usedFallback = false;
    let canUndo = false;
    let lang = payload.langOverride || "zh";
    let firstError = "";

    for (const res of results) {
      if (!res) continue;
      if (!res.ok) {
        if (!firstError && res.error) firstError = res.error;
        continue;
      }
      filled += res.filled || 0;
      skippedOccupied += res.skippedOccupied || 0;
      total += res.total || 0;
      if (res.usedFallback) usedFallback = true;
      if (res.canUndo) canUndo = true;
      if (res.lang) lang = res.lang;
    }

    if (filled === 0 && skippedOccupied === 0 && firstError) {
      return { ok: false, error: firstError };
    }
    return { ok: true, filled, skippedOccupied, total, usedFallback, canUndo, lang };
  }

  async function undoFrames(tabId, frameIds) {
    const uniqueIds = [...new Set(frameIds)];
    const results = await Promise.all(
      uniqueIds.map(frameId =>
        chrome.tabs.sendMessage(tabId, { type: "quiet-play:address-undo" }, { frameId }).catch(() => null)
      )
    );
    let restored = 0;
    for (const res of results) {
      if (res?.ok) restored += res.restored || 0;
    }
    return { ok: true, restored };
  }

  function isExtensionSender(sender) {
    const extOrigin = chrome.runtime.getURL("");
    return Boolean(sender?.url && sender.url.startsWith(extOrigin));
  }

  function handleAddressMessage(message, sender, respond) {
    const type = message?.type;
    if (typeof type !== "string" || !type.startsWith("quiet-play:address-")) {
      return false;
    }

    if (type === "quiet-play:address-open-book") {
      openAddressBookTab(message.profileId)
        .then(() => respond({ ok: true }), () => respond({ ok: false, error: "打开地址簿失败" }));
      return true;
    }

    if (type === "quiet-play:address-frame-status") {
      const tabId = sender.tab?.id;
      const frameId = sender.frameId;
      if (tabId !== undefined && typeof frameId === "number" && message.summary) {
        const map = getTabFrameMap(tabId);
        if (message.summary.totalFields > 0) {
          map.set(frameId, message.summary);
        } else {
          map.delete(frameId);
        }
        if (frameId > 0) {
          notifyTopFrameChildren(tabId);
        }
      }
      respond({ ok: true });
      return true;
    }

    if (type === "quiet-play:address-fill-children") {
      const tabId = sender.tab?.id;
      if (tabId === undefined || sender.frameId !== 0) {
        respond({ ok: false, error: "仅支持由当前页主帧发起补齐" });
        return true;
      }
      const childIds = getChildFrameIds(tabId);
      fillFrames(tabId, childIds, message)
        .then(respond, () => respond({ ok: false, error: "子框架地址补齐失败" }));
      return true;
    }

    if (type === "quiet-play:address-undo-children") {
      const tabId = sender.tab?.id;
      if (tabId === undefined || sender.frameId !== 0) {
        respond({ ok: false, error: "仅支持由当前页主帧发起撤销" });
        return true;
      }
      const childIds = getChildFrameIds(tabId);
      undoFrames(tabId, childIds)
        .then(respond, () => respond({ ok: false, error: "子框架撤销失败" }));
      return true;
    }

    // 下列操作仅限扩展弹窗或管理页调用
    if (!isExtensionSender(sender)) {
      respond({ ok: false, error: "无权调用地址自动补齐接口" });
      return true;
    }

    if (type === "quiet-play:address-ensure-presets") {
      ensureAddressPresetProfiles()
        .then(respond, () => respond({ ok: false, error: "初始化预设地址模板失败" }));
      return true;
    }

    if (type === "quiet-play:address-get-tab-state") {
      const tabId = message.tabId;
      if (typeof tabId !== "number") {
        respond({ ok: false, error: "缺少有效标签页编号" });
        return true;
      }
      scanTabFrames(tabId, { relaxed: Boolean(message.relaxed), showBar: Boolean(message.showBar) })
        .then(respond, () => respond({ ok: false, error: "扫描当前页面地址表单失败" }));
      return true;
    }

    if (type === "quiet-play:address-fill-tab") {
      const tabId = message.tabId;
      if (typeof tabId !== "number") {
        respond({ ok: false, error: "缺少有效标签页编号" });
        return true;
      }
      const targetFrames = [0, ...getChildFrameIds(tabId)];
      fillFrames(tabId, targetFrames, message)
        .then(respond, () => respond({ ok: false, error: "补齐网页地址失败，请刷新页面后重试" }));
      return true;
    }

    if (type === "quiet-play:address-undo-tab") {
      const tabId = message.tabId;
      if (typeof tabId !== "number") {
        respond({ ok: false, error: "缺少有效标签页编号" });
        return true;
      }
      const targetFrames = [0, ...getChildFrameIds(tabId)];
      undoFrames(tabId, targetFrames)
        .then(respond, () => respond({ ok: false, error: "撤销地址补齐失败" }));
      return true;
    }

    return false;
  }

  self.handleAddressMessage = handleAddressMessage;
})();
