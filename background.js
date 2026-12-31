importScripts("sites.js", "ad-rules.js", "request-signals.js", "subtitle-data.js", "subtitle-service.js", "coin-doc-extract.js", "coin-parser.js", "coin-service.js", "address-core.js", "address-service.js", "huawei-grow-core.js", "huawei-grow-service.js");
importScripts("site-checkin-core.js", "site-checkin-service.js");
importScripts("coin-store.js", "coin-reservation.js", "coin-watch-service.js");
importScripts("github-repos-core.js");
importScripts("update-core.js", "update-service.js");
importScripts("latency-core.js", "latency-service.js");
importScripts("pikpak-core.js", "pikpak-service.js");

chrome.storage.local.remove("subtitleSpeechLanguage").catch(() => {});

let adRuleDomainField = "topDomains";

function buildAdRules(settings, domainField) {
  const requestMatches = domainField === "domains"
    ? adDomains.map(domain => ({ urlFilter: `||${domain}^` }))
    : [{ requestDomains: adDomains }];
  const defaultRule = { priority: 1, action: { type: "block" }, condition: {} };
  const siteRules = Object.entries(adSiteSettings(settings))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([site, enabled]) => ({
      // 越具体的域名优先级越高，支持按站点放行或屏蔽
      priority: site.split(".").length + 1,
      action: { type: enabled ? "block" : "allow" },
      condition: { [domainField]: [site] }
    }));
  return [defaultRule, ...siteRules].flatMap(({ priority, action, condition }, ruleIndex) =>
    requestMatches.map((requestMatch, matchIndex) => ({
      id: ruleIndex * requestMatches.length + matchIndex + 1,
      priority,
      action,
      condition: { ...condition, ...requestMatch, excludedResourceTypes: ["main_frame"] }
    }))
  );
}

async function applyAdRules(settings) {
  const currentRules = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = currentRules.map(rule => rule.id);
  while (true) {
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds,
        addRules: buildAdRules(settings, adRuleDomainField)
      });
      return;
    } catch (error) {
      const message = String(error?.message || error);
      if (adRuleDomainField === "topDomains" && /topDomains|Unexpected property|Invalid value/i.test(message)) {
        adRuleDomainField = "initiatorDomains";
      } else if (adRuleDomainField === "initiatorDomains" && /requestDomains|initiatorDomains|Unexpected property/i.test(message)) {
        // Chrome 101 之前用 URL 匹配广告域名，并以 domains 限定发起域。
        adRuleDomainField = "domains";
      } else {
        throw error;
      }
    }
  }
}

// Reconcile persisted settings on every worker start, including install/update.
let adUpdates = chrome.storage.local.get(null).then(applyAdRules);
adUpdates.catch(error => console.error("广告规则加载失败", error));

function setAds(site, enabled) {
  const operation = adUpdates.catch(() => {}).then(async () => {
    const settings = await chrome.storage.local.get(null);
    const nextSettings = { ...settings, [adSettingPrefix + site]: enabled };
    await applyAdRules(nextSettings);
    try {
      await chrome.storage.local.set({ [adSettingPrefix + site]: enabled });
    } catch (error) {
      await applyAdRules(settings);
      throw error;
    }
    return adRuleDomainField === "topDomains" ? "top-level" : "initiator";
  });
  adUpdates = operation;
  return operation;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === "quiet-play:coin-prefill") {
    coinReservation.requestedFields(sender, message.fields).then(respond, () => respond(null));
    return true;
  }
  if (message?.type === "quiet-play:github-repos-review") {
    openGithubRepoReview(message, sender)
      .then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:site-checkin-")) {
    return siteCheckinService.handleMessage(message, sender, respond);
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:pikpak-")) {
    return pikpakService.handleMessage(message, sender, respond);
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:address-")) {
    if (handleAddressMessage(message, sender, respond)) {
      return true;
    }
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:coins-")) {
    const extOrigin = chrome.runtime.getURL("");
    if (!sender.url || !sender.url.startsWith(extOrigin)) {
      respond({ ok: false, error: "无权访问纪念币服务" });
      return;
    }
    if (handleCoinMessage(message, respond)) {
      return true;
    }
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:huawei-")) {
    const extOrigin = chrome.runtime.getURL("");
    if (!sender.url || !sender.url.startsWith(extOrigin)) {
      respond({ ok: false, error: "无权访问自动签到服务" });
      return;
    }
    if (handleHuaweiGrowMessage(message, respond)) {
      return true;
    }
  }
  if (typeof message?.type === "string" && message.type.startsWith("quiet-play:update-")) {
    const extOrigin = chrome.runtime.getURL("");
    if (!sender.url || !sender.url.startsWith(extOrigin)) {
      respond({ ok: false, error: "无权访问扩展更新服务" });
      return;
    }
    if (handleExtensionUpdateMessage(message, respond)) {
      return true;
    }
  }
  if (message?.type === "quiet-play:open-book" && message.book?.chapterUrl) {
    const book = message.book;
    const mode = book.mode === "comic" ? "comic" : "novel";
    const parsed = safeParseUrl(book.chapterUrl);
    if (!parsed || !/^https?:$/.test(parsed.protocol)) {
      respond({ ok: false });
      return;
    }
    parsed.hash = "";
    const chapUrl = parsed.href;
    const posKey = "quiet-play:reading:" + mode + ":" + chapUrl;
    chrome.storage.local.set({
      [posKey]: { url: chapUrl, item: book.item || 0, fraction: book.fraction || 0, updated: Date.now() },
      "quiet-play:auto-open": { url: chapUrl, mode, time: Date.now() }
    })
      .then(() => chrome.tabs.create({ url: chapUrl }))
      .then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (message?.type === "quiet-play:open-markdown" && typeof message.markdown === "string") {
    if (!chrome.storage.session) {
      respond({ ok: false, error: "当前浏览器无法自动导入网页，可在 Markdown 阅读器中手动粘贴。" });
      return;
    }
    chrome.storage.session.set({
      "quiet-play:md-payload": {
        markdown: message.markdown,
        sourceTitle: message.title || "Markdown 文档",
        sourceTabId: sender.tab?.id
      }
    }).then(() => chrome.tabs.create({ url: chrome.runtime.getURL("markdown.html") }))
      .then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (message?.type === "quiet-play:subtitle-lookup") {
    lookupSubtitles(sender).then(respond, () => respond({ status: "error" }));
    return true;
  }
  if (message?.type === setAdsMessage) {
    // Only the extension popup may change persistent site rules.
    const popupUrl = chrome.runtime.getURL("popup.html");
    if (sender.url !== popupUrl || typeof message.site !== "string" ||
        siteFromUrl("https://" + message.site) !== message.site ||
        typeof message.enabled !== "boolean") {
      respond({ ok: false });
      return;
    }
    setAds(message.site, message.enabled)
      .then(scope => respond({ ok: true, scope }), () => respond({ ok: false }));
    return true;
  }
  if (message !== topSiteMessage || !sender.frameId || sender.tab?.id === undefined) {
    return;
  }
  chrome.tabs.sendMessage(sender.tab.id, topSiteMessage, { frameId: 0 })
    .then(respond, () => respond(null));
  return true;
});

async function openGithubRepoReview(message, sender) {
  const url = new URL(message.url);
  const route = githubRepos.listRoute(url);
  if (!route || sender.frameId !== 0 || sender.tab?.id === undefined ||
      sender.origin !== url.origin || !Array.isArray(message.names) ||
      !message.names.length || message.names.length > 100 ||
      !message.names.every(name => githubRepos.repoName(name, route.owner))) {
    throw new Error("无效的仓库选择");
  }

  const names = [...new Map(message.names.map(name => [name.toLowerCase(), name])).values()];
  const batchId = crypto.randomUUID();
  const key = githubRepos.batchPrefix + batchId;
  await chrome.storage.session.set({ [key]: { names, url: url.href, tabId: sender.tab.id } });
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL(`${githubRepos.reviewPage}?batch=${batchId}`) });
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}
