/* 预约人保存在扩展本机数据库，标签页授权只在当前浏览器会话内有效。 */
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
  const defaultSeconds = 15;
  const validSeconds = n => Number.isInteger(n) && n >= 1 && n <= 3600;
  function nextOpening(plan, now = Date.now()) {
    if (plan.at > now) return plan.at;
    return !plan.kind && plan.noteAt > now ? plan.noteAt : 0;
  }

  // 只对本期使用已核对过的产品列表地址。其他期次保留银行通用首页。
  function entryUrl(bank, issue) {
    const home = coinParser.BANK_OFFICIAL_LINKS[bank]?.url;
    if (issue !== coinParser.newYear2027.id) return home;
    if (bank === "中国农业银行") return "https://eapply.abchina.com.cn/coin/coin/CoinIssuesDistribution?typeid=202307";
    if (bank === "交通银行") return home + "#/order";
    return home;
  }

  // 已打开的页面须处于产品选择步骤。后续填表页即使也有「预约」字样，也不能启动定时点击。
  function isEntryPage(raw) {
    const bank = bankForUrl(raw);
    if (!bank) return false;
    const url = new URL(raw);
    if (bank === "交通银行") return url.pathname === "/personbank/commemorativeOrderCoins/index.html" &&
      (!url.hash || url.hash === "#/order");
    if (url.hash) return false;
    if (bank === "中国农业银行") return url.pathname === "/coin/coin/CoinIssuesDistribution" &&
      url.searchParams.get("typeid") === "202307";
    if (bank === "中国工商银行") return url.pathname === "/ICBC/ICBCCOIN/roccentryPC.html";
    return bank === "中国邮政储蓄银行" && url.pathname === "/perbank/commemorativeCoinMake.gate";
  }

  // 额度查询仅允许查看公开表格，不能获得任何预约资料。
  function isQuotaPage(raw) {
    try {
      const url = new URL(raw);
      if (url.username || url.password) return false;
      if (["https://eapply.abchina.com.cn", "https://eapply.abchina.com"].includes(url.origin)) {
        return /^\/coin\/coin\/CoinAppointmentInfo\/?$/i.test(url.pathname);
      }
      return url.origin === "https://jnb.icbc.com.cn" && url.pathname === "/ICBCCOINWEBPC/" &&
        /^#\/amountQuery(?:[/?]|$)/i.test(url.hash);
    } catch {
      return false;
    }
  }

  function bankForUrl(raw) {
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.port || url.username || url.password) return "";
      if (/query|search|modify|cancel|login|maintenance|CoinAppointmentInfo|查询|撤销|修改/i.test(decodeURIComponent(url.pathname + url.search + url.hash))) return "";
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

  async function session() {
    return (await chrome.storage.session.get(key))[key];
  }

  async function migrateSession() {
    const current = await session();
    // 已覆盖代码但还没有重载旧扩展时，先将仍在内存里的多人资料迁移到本机。
    if (root.coinStore && !current?.savedLocally && current?.profiles?.[current.selected]) {
      await root.coinStore.save(current);
    }
    return current;
  }

  async function read() {
    return await migrateSession() || root.coinStore?.read();
  }

  function activeTab(record, tabId, bank) {
    const grant = record?.tabs?.[tabId];
    return grant && grant.bank === bank && grant.until > Date.now() && record.profiles[grant.profileId] ? grant : null;
  }

  function senderBank(sender) {
    const bank = bankForUrl(sender.url);
    if (!bank || sender.frameId !== 0 || sender.origin !== new URL(sender.url).origin ||
        !Number.isInteger(sender.tab?.id)) return "";
    return bank;
  }

  function authorized(sender, record) {
    const bank = senderBank(sender);
    return bank ? activeTab(record, sender.tab.id, bank) : null;
  }

  function summary(profile) {
    return profile.name.slice(0, 1) + (profile.name.length > 1 ? "*" : "") +
      (profile.name.length > 2 ? profile.name.slice(-1) : "") +
      " · 证件 " + profile.idCard.slice(-4) + " · 手机 " + profile.phone.slice(-4);
  }

  // 选择器始终按首次添加顺序排列。
  function people(record) {
    return Object.entries(record?.profiles || {}).sort((a, b) => a[1].createdAt - b[1].createdAt);
  }

  // 扩展页面只发送保存意图。后台串行修改会话，避免两家银行同时写入时互相覆盖。
  async function manage(action, data = {}) {
    const result = await chrome.runtime.sendMessage({ type: "quiet-play:coin-manage", action, ...data });
    if (!result?.ok) throw new Error("预约设置未保存");
    // 新页面仍连接旧版后台时，后台尚不会持久化。同步保存或清除，避免重载后回退。
    if (root.coinStore && !result.local) {
      if (result.record) await root.coinStore.save(result.record);
      else if (["clear", "remove"].includes(action)) await root.coinStore.clear();
    }
    return result.record;
  }

  function save(profile, bank = "", tabId = null, preferences = {}) {
    return manage("save", { profile, bank, tabId, preferences });
  }

  async function requestedFields(sender, requested) {
    if (!Array.isArray(requested)) return null;
    const record = await session();
    const grant = authorized(sender, record);
    if (!grant) return null;
    const profile = record.profiles[grant.profileId];
    const values = {};
    for (const field of fields) {
      if (requested.includes(field)) values[field] = profile[field];
    }
    if (requested.includes("preferences") && grant.preferences) {
      const prefs = grant.preferences;
      values.preferences = prefs.bank && prefs.bank !== grant.bank
        ? { gender: profile.gender, province: prefs.province, city: prefs.city }
        : { ...prefs, gender: profile.gender, kind: prefs.kind || grant.plan?.resolved || "" };
    }
    return { values, until: grant.until, scheduled: Boolean(grant.plan), profileId: grant.profileId };
  }

  const api = { banks, bankForUrl, entryUrl, isEntryPage, isQuotaPage, validateProfile, requestedFields, read, save, activeTab, authorized, key,
    session, migrateSession, senderBank, summary, people, defaultSeconds, validSeconds, nextOpening, remove: profileId => manage("remove", { profileId }),
    clear: () => manage("clear"), cancel: tabId => manage("cancel", { tabId }) };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.coinReservation = api;
})(globalThis);
