/* 仅在扩展页面和后台加载。将预约人资料加密保存到扩展自己的 IndexedDB。 */
globalThis.coinStore = (() => {
  "use strict";
  const database = "quiet-play-coin-profiles";
  const storeName = "reservations";
  const key = "saved";

  async function transaction(mode, run) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const request = run(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error || new Error("预约资料保存失败"));
      });
    } finally {
      db.close();
    }
  }

  // 只保留填写偏好。更新后必须重新授权具体页面、自动进入和短信操作。
  function preferences(source = {}) {
    const result = {};
    for (const field of ["issue", "kind", "bank", "province", "city", "district", "outlet",
      "quantity", "limit", "date", "seconds"]) {
      if (source[field] !== undefined) result[field] = source[field];
    }
    return result;
  }

  async function save(record) {
    const { profiles, selected, presets = {} } = record;
    if (!profiles?.[selected]) throw new Error("缺少预约人资料");
    const data = {
      profiles, selected, preferences: preferences(record.preferences),
      presets: Object.fromEntries(Object.entries(presets).map(([bank, prefs]) => [bank, preferences(prefs)]))
    };
    const secret = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, secret,
      new TextEncoder().encode(JSON.stringify(data)));
    // 密钥与密文原子写入，事务失败保留上次成功保存的内容。
    await transaction("readwrite", store => store.put({ secret, iv, payload }, key));
  }

  async function read() {
    const item = await transaction("readonly", store => store.get(key));
    if (!item) return undefined;
    const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: item.iv }, item.secret, item.payload);
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data.profiles?.[data.selected]) throw new Error("无法读取已保存的预约人");
    return { ...data, savedLocally: true, tabs: {}, sent: {}, until: 0 };
  }

  const clear = () => transaction("readwrite", store => store.delete(key));
  return { save, read, clear };
})();
