const imageOwnerKey = tabId => imageSessionPrefix + "owner:" + tabId;
const imageFrameKey = (tabId, frameId) => imageSessionPrefix + "frame:" + tabId + ":" + frameId;
const imageResultKey = (id, engine) => imageSessionPrefix + "result:" + id + ":" + engine;

async function cancelImageSearch(tabId, expectedId) {
  const values = await chrome.storage.session.get(null);
  const ownerKey = imageOwnerKey(tabId);
  const id = values[ownerKey]?.id;
  if (!id || (expectedId && id !== expectedId)) return;
  const keys = Object.keys(values).filter(key => key === ownerKey || key === imageSessionPrefix + id
    || key.startsWith(imageSessionPrefix + "result:" + id + ":")
    || (key.startsWith(imageSessionPrefix + "frame:" + tabId + ":") && values[key].id === id));
  await chrome.storage.session.remove(keys);
}

async function prepareImageSearch(sender, message) {
  if (!imagePageSender(sender, "image-search.html")) throw new Error("请从截图页发起搜图。");
  const engines = [...new Set(Array.isArray(message.engines) ? message.engines : [])].filter(id => Object.hasOwn(imageSearchEngines, id));
  if (!engines.length || typeof message.dataUrl !== "string" || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(message.dataUrl) || message.dataUrl.length > 3 * 1024 * 1024) throw new Error("请重新框选图片，并至少选择一个搜图平台。");
  await clearExpiredImages();
  await cancelImageSearch(sender.tab.id);
  const id = crypto.randomUUID();
  const expires = Date.now() + imageSessionLifetime;
  await chrome.storage.session.set({
    [imageOwnerKey(sender.tab.id)]: { id, expires },
    [imageSessionPrefix + id]: { kind: "search", owner: sender.tab.id, engines, dataUrl: message.dataUrl, expires }
  });
  return { ok: true, id };
}

async function imageFrameTask(sender, googleUpload = false) {
  if (!sender.tab || !sender.frameId) return null;
  const owner = (await chrome.storage.session.get(imageOwnerKey(sender.tab.id)))[imageOwnerKey(sender.tab.id)];
  if (!owner) return null;
  const job = (await chrome.storage.session.get(imageSessionPrefix + owner.id))[imageSessionPrefix + owner.id];
  if (!job || job.expires < Date.now()) return null;
  const key = imageFrameKey(sender.tab.id, sender.frameId);
  let route = (await chrome.storage.session.get(key))[key];
  const pageUrl = new URL(sender.url);
  const engineId = googleUpload ? "google" : Object.keys(imageSearchEngines).find(id => id === "bing" && imageSearchEngines[id].hosts.includes(pageUrl.hostname));
  if (!job.engines.includes(engineId)) return null;
  if (googleUpload) {
    if (sender.url.split("#")[0] !== chrome.runtime.getURL("image-search-upload.html") || pageUrl.hash !== "#" + owner.id + "/google") return null;
  } else if (pageUrl.protocol !== "https:") return null;
  if (route && (route.id !== owner.id || route.engine !== engineId)) return null;
  if (!route) {
    if (!googleUpload && !pageUrl.pathname.startsWith(imageSearchEngines[engineId].path)) return null;
    route = { id: owner.id, engine: engineId, submitted: false, expires: job.expires };
    await chrome.storage.session.set({ [key]: route });
  }
  return { id: owner.id, engine: engineId, submitted: route.submitted, dataUrl: route.submitted ? undefined : job.dataUrl };
}

async function collectImageResults(sender, id) {
  if (!imagePageSender(sender, "image-search.html")) return null;
  const values = await chrome.storage.session.get(null);
  if (values[imageOwnerKey(sender.tab.id)]?.id !== id) return null;
  return Object.fromEntries(Object.keys(imageSearchEngines).flatMap(engine => values[imageResultKey(id, engine)] ? [[engine, values[imageResultKey(id, engine)]]] : []));
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!chrome.storage.session) return;
  let operation;
  if (message?.type === "quiet-play:image-capture") {
    if (sender.url !== chrome.runtime.getURL("popup.html") || !Number.isInteger(message.tabId)) return;
    operation = captureForImageSearch(message.tabId);
  } else if (message?.type === "quiet-play:image-take") operation = takeImageCapture(sender);
  else if (message?.type === "quiet-play:image-prepare") operation = prepareImageSearch(sender, message);
  else if (message?.type === "quiet-play:image-collect") operation = collectImageResults(sender, message.id);
  else if (message?.type === "quiet-play:image-cancel") {
    operation = imagePageSender(sender, "image-search.html") ? cancelImageSearch(sender.tab.id, message.id) : Promise.resolve();
  } else if (message?.type === "quiet-play:image-upload") operation = imageFrameTask(sender, true);
  else if (message?.type === "quiet-play:image-frame-task") operation = imageFrameTask(sender);
  else if (message?.type === "quiet-play:image-frame-submitted" || message?.type === "quiet-play:image-frame-result") {
    operation = (async () => {
      const task = await imageFrameTask(sender);
      if (!task || task.id !== message.id) return null;
      if (message.type.endsWith("submitted")) {
        await chrome.storage.session.set({ [imageFrameKey(sender.tab.id, sender.frameId)]: { id: task.id, engine: task.engine, submitted: true, expires: Date.now() + imageSessionLifetime } });
      } else {
        const result = message.result || {};
        await chrome.storage.session.set({ [imageResultKey(task.id, task.engine)]: {
          status: ["done", "blocked", "error"].includes(result.status) ? result.status : "error",
          items: imageSearchResults.normalize(Array.isArray(result.items) ? result.items.slice(0, 40) : [], sender.url),
          message: String(result.message || "").slice(0, 200), verificationUrl: result.status === "blocked" ? sender.url : "", expires: Date.now() + imageSessionLifetime
        } });
      }
      return { ok: true };
    })();
  } else return;
  operation.then(value => respond(value ?? { ok: true }), error => respond({ ok: false, error: message.type === "quiet-play:image-capture" ? "截图失败，请重新点击扩展图标后再试。" : error.message || "搜图暂时不可用，请重试。" }));
  return true;
});

// Observe only the navigation response to a user-requested Google image upload.
// This reads its results URL; it does not alter response headers or embed restrictions.
chrome.webRequest.onBeforeRedirect.addListener(details => {
  if (!chrome.storage.session || details.tabId < 0 || details.frameId === 0) return;
  (async () => {
    const key = imageFrameKey(details.tabId, details.frameId);
    const route = (await chrome.storage.session.get(key))[key];
    const owner = (await chrome.storage.session.get(imageOwnerKey(details.tabId)))[imageOwnerKey(details.tabId)];
    if (!route || route.engine !== "google" || route.id !== owner?.id) return;
    const url = safeParseUrl(details.redirectUrl);
    if (!url || url.protocol !== "https:" || !["www.google.com", "lens.google.com"].includes(url.hostname)) return;
    await chrome.storage.session.set({ [imageResultKey(route.id, "google")]: { status: "redirect", url: url.href, expires: route.expires } });
  })().catch(() => {});
}, { urls: ["https://lens.google.com/v3/upload*"], types: ["sub_frame"] });

chrome.tabs.onRemoved.addListener(tabId => {
  if (!chrome.storage.session) return;
  cancelImageSearch(tabId).catch(() => {});
  chrome.storage.session.get(null).then(values => {
    const keys = Object.keys(values).filter(key => key.startsWith(imageSessionPrefix) && values[key].kind === "capture" && values[key].tabId === tabId);
    if (keys.length) return chrome.storage.session.remove(keys);
  }).catch(() => {});
});
