/* 纪念币预约资料只在扩展的会话存储中暂存，不写入地址簿或日历缓存。 */
(function (root) {
  "use strict";

  const key = "quiet-play:coin-reservation";
  const fields = ["name", "idCard", "phone"];
  const rules = [
    ["中国工商银行", "jnb.icbc.com.cn", /^\/ICBCCOINWEBPC\//i],
    ["中国工商银行", "static.jnb.icbc.com.cn", /^\/ICBC\/ICBCCOIN\//i],
    ["中国农业银行", "eapply.abchina.com.cn", /^\/coin\//i],
    ["中国农业银行", "eapply.abchina.com", /^\/coin\//i],
    ["中国农业银行", "coin.abchina.com.cn", /^\/(?:static\/.*)?$/i],
    ["交通银行", "apply.95559.com.cn", /^\/personbank\/commemorativeOrderCoins\//i],
    ["中国邮政储蓄银行", "pbank.psbc.com", /^\/perbank\/commemorativeCoinMake\.gate$/i],
    ["中国邮政储蓄银行", "pbank.psbc.com", /^\/perbank\/index\.html\?ZmFxVGFnPXBvc3RDb2lu(?:&|$)/]
  ];
  const banks = [...new Set(rules.map(([bank]) => bank))];

  function bankForUrl(raw) {
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.port || url.username || url.password) return "";
      if (/query|modify|cancel|login|maintenance|查询|撤销|修改/i.test(decodeURIComponent(url.pathname + url.search + url.hash))) return "";
      return rules.find(([, host, path]) => url.hostname === host &&
        (path.test(url.pathname) || path.test(url.pathname + url.search)))?.[0] || "";
    } catch {
      return "";
    }
  }

  function validateProfile(raw) {
    const name = String(raw?.name || "").trim();
    const idCard = String(raw?.idCard || "").replace(/\s/g, "").toUpperCase();
    const phone = String(raw?.phone || "").replace(/[\s-]/g, "");
    if (!name || name.length > 50 || /[\d<>]/.test(name)) return { error: "请按身份证填写姓名。", field: "name" };
    if (!/^[1-9]\d{16}[\dX]$/.test(idCard)) return { error: "请输入 18 位居民身份证号。", field: "idCard" };
    const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
    const sum = weights.reduce((s, w, i) => s + w * Number(idCard[i]), 0);
    const date = idCard.slice(6, 10) + "-" + idCard.slice(10, 12) + "-" + idCard.slice(12, 14);
    const birth = new Date(date);
    if ("10X98765432"[sum % 11] !== idCard[17] || !Number.isFinite(birth.getTime()) ||
        birth.toISOString().slice(0, 10) !== date || birth.getTime() > Date.now()) {
      return { error: "身份证号的出生日期或校验位不正确，请核对。", field: "idCard" };
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) return { error: "请输入 11 位手机号码。", field: "phone" };
    return { profile: { name, idCard, phone } };
  }

  async function read() {
    return (await chrome.storage.session.get(key))[key];
  }

  async function save(profile, bank = "", tabId = null) {
    const checked = validateProfile(profile);
    if (!checked.profile) throw new Error(checked.error);
    // 仅最后一次指定的标签页有权读取。允许提前打开页面等候晚间开约。
    const record = { profile: checked.profile, bank, tabId, until: Date.now() + 8 * 3600000 };
    await chrome.storage.session.set({ [key]: record });
    return record;
  }

  async function requestedFields(sender, requested) {
    const bank = bankForUrl(sender.url);
    if (!bank || sender.frameId !== 0 || sender.origin !== new URL(sender.url).origin ||
        !Number.isInteger(sender.tab?.id) || !Array.isArray(requested)) return null;
    const record = await read();
    if (record?.bank !== bank || record.tabId !== sender.tab.id || !(record.until > Date.now())) return null;
    const values = {};
    for (const field of fields) {
      if (requested.includes(field)) values[field] = record.profile[field];
    }
    return { values, until: record.until };
  }

  const api = { banks, bankForUrl, validateProfile, requestedFields, read, save, clear: () => chrome.storage.session.remove(key) };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.coinReservation = api;
})(globalThis);
