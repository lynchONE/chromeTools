/* 每个预约页独立授权。闹钟只唤醒页面检查，后台不会刷新或导航银行页面。 */
(() => {
  const api = coinReservation;
  const alarmPrefix = "quiet-play:coin-open:";
  let pending = Promise.resolve();
  function serialize(task) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }
  const persist = record => chrome.storage.session.set({ [api.key]: record });

  async function revoke(tabId) {
    const record = await api.read();
    if (!record?.tabs?.[tabId]) return;
    delete record.tabs[tabId];
    await persist(record);
    await chrome.alarms.clear(alarmPrefix + tabId);
    return record;
  }

  async function manage(message) {
    const { action, bank, tabId, preferences } = message;
    if (action === "cancel") return revoke(tabId);
    const old = await api.read();
    if (action === "clear") {
      await chrome.storage.session.remove(api.key);
      await Promise.all(Object.keys(old?.tabs || {}).map(id => chrome.alarms.clear(alarmPrefix + id)));
      return;
    }
    const { profile } = api.validateProfile(message.profile);
    if (action !== "save" || !profile || !preferences) throw new Error("预约资料无效");
    const same = old && ["idCard", "name", "phone"].every(field => old.profile[field] === profile[field]);
    const tabs = (same && old.tabs) || {};
    const until = Date.now() + 8 * 3600000;
    const record = { profile, preferences, until, tabs, sent: (same && old.sent) || {} };
    for (const id of Object.keys(old?.tabs || {})) {
      if (!same || tabs[id].until <= Date.now()) {
        delete tabs[id];
        await chrome.alarms.clear(alarmPrefix + id);
      }
    }
    if (Number.isInteger(tabId)) {
      if (!api.banks.includes(bank)) throw new Error("预约银行无效");
      const previous = api.activeTab(record, tabId, bank);
      // 弹窗「填入当前页」只恢复填写，不重置已停止的刷新或已申请的短信。
      if (!previous) {
        const grant = tabs[tabId] = { bank, preferences, until };
        const issue = coinParser.newYear2027;
        if (preferences.autoStart && preferences.bank === bank && preferences.issue === issue.id &&
            ["币", "钞"].includes(preferences.kind)) {
          const at = preferences.kind === "币" ? issue.coinAt : issue.noteAt;
          if (at >= until || Date.now() > at + 3600000) throw new Error("开约时间不在授权范围内");
          grant.plan = { at, kind: preferences.kind, sms: Boolean(preferences.autoSms), refreshes: 0, locked: false };
        }
      }
    }
    await persist(record);
    const plan = tabs[tabId]?.plan;
    if (plan && !plan.locked && plan.at > Date.now()) {
      await chrome.alarms.create(alarmPrefix + tabId, { when: plan.at });
    }
    return record;
  }

  async function progress(message, sender) {
    const record = await api.read();
    const grant = api.authorized(sender, record);
    const plan = grant?.plan;
    if (!plan || !sender.documentId) return null;
    const now = Date.now();
    const doc = sender.documentId;
    const smsKey = [grant.bank, grant.preferences.issue, plan.kind].join("/");
    const action = message.action;
    if (action === "register") {
      // 只有等待页自己刚刚发起的同址刷新可以继续等待。任何其他文档切换永久停刷。
      if (plan.doc && plan.doc !== doc) {
        const expected = message.reloaded && plan.ticketUntil >= now && plan.entry === sender.url;
        if (!expected) plan.locked = true;
      }
      plan.doc = doc;
      plan.ticketUntil = 0;
      plan.entry = sender.url;
    } else {
      if (plan.doc !== doc) return null;
      if (action === "lock" || action === "manual-code") {
        plan.locked = true;
        if (action === "manual-code") record.sent[smsKey] = true;
      } else {
        if (now < plan.at || now > plan.at + 3600000) return null;
        if (action === "sms") {
          if (!plan.sms || !plan.locked || record.sent[smsKey]) return null;
          record.sent[smsKey] = true;
        } else if (!plan.locked && plan.entry === sender.url && action === "enter") {
          plan.locked = true;
          plan.entered = true;
        } else if (!plan.locked && plan.entry === sender.url && action === "reload" &&
            plan.refreshes < 4 && now <= plan.at + 60000 && now >= (plan.next || 0)) {
          plan.refreshes++;
          plan.next = now + 15000;
          plan.ticketUntil = now + 12000;
        } else return null;
      }
    }
    if (plan.locked) {
      plan.ticketUntil = 0;
      delete plan.entry;
    }
    await persist(record);
    return { at: plan.at, kind: plan.kind, locked: plan.locked, entered: plan.entered,
      next: plan.next, refreshes: plan.refreshes, sms: plan.sms, sent: Boolean(record.sent[smsKey]) };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === "quiet-play:coin-manage") {
      if (!["popup.html","coin-calendar.html"].some(page => sender.url?.split("#")[0] === chrome.runtime.getURL(page))) return;
      serialize(() => manage(message)).then(record => respond({ ok: true, record }), () => respond({ ok: false }));
    } else if (message?.type === "quiet-play:coin-watch") {
      serialize(() => progress(message, sender)).then(respond, () => respond(null));
    } else return;
    return true;
  });
  chrome.tabs.onRemoved.addListener(id => { void serialize(() => revoke(id)); });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (!alarm.name.startsWith(alarmPrefix)) return;
    const tabId = Number(alarm.name.slice(alarmPrefix.length));
    chrome.tabs.sendMessage(tabId, { type: "quiet-play:coin-wake" }, { frameId: 0 }).catch(() => {});
  });
})();
