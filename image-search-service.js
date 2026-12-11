const imageSessionPrefix = "quiet-play:image:";
const imageSessionLifetime = 5 * 60 * 1000;

function imagePageSender(sender, page) {
  return sender.tab?.id !== undefined && sender.url?.split("#")[0] === chrome.runtime.getURL(page);
}

async function clearExpiredImages() {
  const values = await chrome.storage.session.get(null);
  const expired = Object.keys(values).filter(key => key.startsWith(imageSessionPrefix) && values[key].expires < Date.now());
  if (expired.length) await chrome.storage.session.remove(expired);
}

async function captureForImageSearch(tabId) {
  await clearExpiredImages();
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error("页面已切换，请重新点击当前页面的截图搜图。");
  let dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 95 });
  if (!(await chrome.tabs.get(tabId)).active) throw new Error("截图时页面发生切换，请重新截图。");
  // Keep large displays within session storage's quota. Nothing is saved to disk.
  if (dataUrl.length > 3 * 1024 * 1024) {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    try {
      let blob;
      for (const limit of [3200, 2400, 1600]) {
        const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
        const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        blob = await canvas.convertToBlob({ type: "image/jpeg", quality: .88 });
        if (blob.size < 2 * 1024 * 1024) break;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      dataUrl = "data:image/jpeg;base64," + btoa(binary);
    } finally { bitmap.close(); }
  }
  const id = crypto.randomUUID();
  const key = imageSessionPrefix + id;
  const preview = await chrome.tabs.create({ url: "about:blank", active: false, windowId: tab.windowId, index: tab.index + 1 });
  try {
    await chrome.storage.session.set({ [key]: { kind: "capture", tabId: preview.id, sourceTabId: tab.id, dataUrl, expires: Date.now() + imageSessionLifetime } });
    await chrome.tabs.update(preview.id, { url: chrome.runtime.getURL("image-search.html#" + id), active: true });
    return { ok: true };
  } catch (error) {
    await chrome.storage.session.remove(key);
    await chrome.tabs.remove(preview.id).catch(() => {});
    throw error;
  }
}

async function takeImageCapture(sender) {
  if (!imagePageSender(sender, "image-search.html")) return null;
  const id = new URL(sender.url).hash.slice(1);
  const key = imageSessionPrefix + id;
  const capture = (await chrome.storage.session.get(key))[key];
  if (capture?.kind !== "capture" || capture.tabId !== sender.tab.id || capture.expires < Date.now()) return null;
  await chrome.storage.session.remove(key);
  return { dataUrl: capture.dataUrl, sourceTabId: capture.sourceTabId };
}

