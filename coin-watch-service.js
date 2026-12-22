/* 预约人和银行偏好保存在本机，实际填写只认当前会话的标签页授权。 */
(() => {
  const api = coinReservation;
  const alarmPrefix = "quiet-play:coin-open:";
  const lifetime = 8 * 3600000;
  let pending = Promise.resolve();
  function serialize(task) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }
  const persist = record => chrome.storage.session.set({ [api.key]: record });
  const send = (id, type) => chrome.tabs.sendMessage(Number(id), { type }, { frameId: 0 }).catch(() => {});

  async function revoke(tabId, closed = false) {
    const record = await api.session();
    if (!record?.tabs?.[tabId]) return;
    delete record.tabs[tabId];
    await persist(record);
    await chrome.alarms.clear(alarmPrefix + tabId);
    if (!closed) void send(tabId, "quiet-play:coin-revoked");
    return record;
  }

  function makePlan({ kind = "", autoSms, seconds = api.defaultSeconds }, manual = false) {
    const { coinAt, noteAt } = coinParser.newYear2027;
    if (!["", "币", "钞"].includes(kind) || !api.validSeconds(seconds)) throw new Error("品种或刷新间隔无效");
    const at = kind === "钞" ? noteAt : coinAt;
    const endAt = (kind === "币" ? coinAt : noteAt) + 3600000;
    if (!manual && (at >= Date.now() + lifetime || Date.now() > endAt)) throw new Error("开约时间不在授权范围内");
    return { at, noteAt, endAt, kind, seconds, sms: Boolean(autoSms), manual, refreshes: 0, locked: false,
      paused: false, next: Date.now() + seconds * 1000 };
  }

  async function manage(message) {
    const { action, bank, tabId } = message;
    if (action === "cancel") return revoke(tabId);
    const record = await api.read() || { profiles: {}, tabs: {}, sent: {}, presets: {} };
    const { tabs, profiles } = record;
    if (action === "clear") {
      await coinStore.clear();
      await chrome.storage.session.remove(api.key);
      await Promise.all(Object.keys(tabs).map(id => chrome.alarms.clear(alarmPrefix + id)));
      for (const id of Object.keys(tabs)) void send(id, "quiet-play:coin-revoked");
      return;
    }
    let invalidate;
    if (action === "remove") {
      const id = message.profileId;
      if (!Object.hasOwn(profiles, id)) throw new Error("预约人不存在");
      delete profiles[id];
      if (record.selected === id) record.selected = api.people(record)[0]?.[0];
      if (!record.selected) return manage({ action: "clear" });
      invalidate = id;
    } else {
      const { profile } = api.validateProfile(message.profile);
      if (action !== "save" || !profile || !message.preferences) throw new Error("预约资料无效");
      const { gender, ...preferences } = message.preferences;
      if (preferences.seconds !== undefined && !api.validSeconds(preferences.seconds)) throw new Error("刷新间隔无效");
      const id = Object.keys(profiles).find(key => profiles[key].idCard === profile.idCard) || crypto.randomUUID();
      profile.gender = ["男", "女", ""].includes(gender) ? gender : profiles[id]?.gender || "";
      profile.createdAt = profiles[id]?.createdAt || Date.now();
      if (profiles[id] && ["name", "phone", "gender"].some(k => profiles[id][k] !== profile[k])) invalidate = id;
      profiles[id] = profile;
      record.selected = id;
      record.preferences = preferences;
      if (api.banks.includes(preferences.bank) && (!bank || bank === preferences.bank)) {
        record.presets[preferences.bank] = preferences;
      }
    }
    record.until = Date.now() + lifetime;
    const stopped = [];
    for (const [id, grant] of Object.entries(tabs)) {
      if (grant.profileId === invalidate || grant.until <= Date.now()) {
        delete tabs[id];
        stopped.push(id);
      }
    }
    if (Number.isInteger(tabId)) {
      if (!api.banks.includes(bank)) throw new Error("预约银行无效");
      if (!api.activeTab(record, tabId, bank)) {
        const saved = record.preferences;
        const preferences = saved.bank && saved.bank !== bank
          ? { bank, province: saved.province, city: saved.city } : saved;
        const grant = tabs[tabId] = { bank, profileId: record.selected, preferences, until: record.until };
        if (preferences.autoStart && preferences.bank === bank && preferences.issue === coinParser.newYear2027.id) {
          grant.plan = makePlan(preferences);
        }
      }
    }
    await coinStore.save(record);
    record.savedLocally = true;
    await persist(record);
    for (const id of stopped) {
      await chrome.alarms.clear(alarmPrefix + id);
      if (!tabs[id]) void send(id, "quiet-play:coin-revoked");
    }
    const plan = tabs[tabId]?.plan;
    if (plan && !plan.locked && api.nextOpening(plan)) {
      await chrome.alarms.create(alarmPrefix + tabId, { when: api.nextOpening(plan) });
    }
    return record;
  }

  // 银行页的面板仅接收随机编号、脱敏标签及本页选项。完整资料仍按具体空白字段申请。
  async function panel(message, sender) {
    const bank = api.senderBank(sender);
    if (!bank || !sender.documentId) return null;
    if (message.action === "manage") {
      await chrome.tabs.create({ url: chrome.runtime.getURL("coin-calendar.html#reservation") });
      return { ok: true };
    }
    const record = await api.read();
    if (!record) return { profiles: [] };
    const id = sender.tab.id;
    let grant = api.activeTab(record, id, bank);
    const plan = grant?.plan;
    if (message.action !== "read") {
      if (plan?.doc && plan.doc !== sender.documentId) return null;
      if (message.action === "select") {
        if (!Object.hasOwn(record.profiles, message.profileId) || plan?.locked) return null;
        if (!grant) {
          const preferences = record.presets[bank] || { bank };
          grant = record.tabs[id] = { bank, preferences, until: Date.now() + lifetime };
        }
        grant.profileId = message.profileId;
      } else if (message.action === "refresh" && grant && !plan && api.isEntryPage(sender.url)) {
        const autoStart = message.autoStart === true;
        const autoSms = autoStart && message.autoSms === true;
        grant.preferences = { ...grant.preferences, kind: message.kind, issue: coinParser.newYear2027.id,
          seconds: message.seconds, autoStart, autoSms };
        grant.plan = makePlan(grant.preferences, !autoStart);
      } else if (["pause", "resume", "interval"].includes(message.action) && plan && !plan.locked && api.isEntryPage(sender.url)) {
        if (message.action === "interval") {
          if (!api.validSeconds(message.seconds)) return null;
          plan.seconds = message.seconds;
          grant.preferences = { ...grant.preferences, seconds: message.seconds };
        } else plan.paused = message.action === "pause";
        plan.ticketUntil = 0;
        if (!plan.paused) plan.next = Date.now() + plan.seconds * 1000;
      } else return null;
      await persist(record);
    }
    const prefs = grant?.preferences || record.presets[bank] || {};
    const { kind, province, city, district, outlet, quantity, date } = prefs;
    const current = grant?.plan;
    return { profiles: api.people(record).map(([key, person]) =>
      ({ id: key, label: api.summary(person), gender: person.gender })),
      selected: grant?.profileId, until: grant?.until, kind: kind || current?.resolved || "", province, city, district, outlet, quantity, date,
      seconds: prefs.seconds || api.defaultSeconds, autoStart: prefs.autoStart,
      plan: current && { at: current.at, noteAt: current.noteAt, endAt: current.endAt, kind: current.kind,
        ambiguous: current.ambiguous, next: current.next, paused: current.paused, locked: current.locked,
        manual: current.manual, refreshes: current.refreshes, sms: current.sms } };
  }

  async function progress(message, sender) {
    const record = await api.session();
    const grant = api.authorized(sender, record);
    const plan = grant?.plan;
    if (!plan || !sender.documentId || message.profileId !== grant.profileId) return null;
    const now = Date.now();
    const doc = sender.documentId;
    const postal = grant.bank === "中国邮政储蓄银行" && api.isEntryPage(sender.url);
    const action = message.action;
    if (!plan.kind && !plan.resolved && ["enter", "lock"].includes(action) &&
        ["币", "钞"].includes(message.kind) && plan.doc === doc) {
      plan.resolved = message.kind;
      plan.ambiguous = false;
    }
    const selected = plan.kind || plan.resolved;
    const at = selected === "钞" ? plan.noteAt : plan.at;
    const smsKey = [grant.profileId, grant.bank, grant.preferences.issue, selected || "通用"].join("/");
    if (action === "register") {
      if (plan.doc && plan.doc !== doc) {
        const expected = message.reloaded && plan.entry === sender.url &&
          (plan.ticketUntil >= now || (postal && plan.postalWaiting));
        if (!expected) plan.locked = true;
      }
      if (postal && message.postalWaiting) plan.postalWaiting = true;
      plan.doc = doc;
      plan.ticketUntil = 0;
      plan.entry = sender.url;
    } else {
      if (plan.doc !== doc) return null;
      if (action === "lock" || action === "manual-code") {
        plan.locked = true;
        if (message.ambiguous && !selected) plan.ambiguous = true;
        if (action === "manual-code") record.sent[smsKey] = true;
      } else {
        if (plan.paused || (!plan.manual && now > plan.endAt)) return null;
        const onEntry = !plan.locked && plan.entry === sender.url && api.isEntryPage(sender.url);
        if (onEntry && postal && action === "notice" && plan.noticeDoc !== doc) {
          plan.noticeDoc = doc;
          plan.postalWaiting = true;
        } else if (action === "sms") {
          if (now < at || !plan.sms || !plan.locked || record.sent[smsKey]) return null;
          record.sent[smsKey] = true;
        } else if (onEntry && !plan.manual && selected && now >= at && action === "enter") {
          plan.locked = true;
          plan.entered = true;
        } else if (onEntry && action === "reload" && now >= plan.next) {
          plan.refreshes++;
          plan.next = now + plan.seconds * 1000;
          plan.ticketUntil = now + 12000;
        } else return null;
      }
    }
    if (plan.locked) {
      plan.ticketUntil = 0;
      delete plan.entry;
    }
    await persist(record);
    return { at: plan.at, noteAt: plan.noteAt, endAt: plan.endAt, kind: plan.kind, locked: plan.locked, paused: plan.paused, manual: plan.manual,
      next: plan.next, refreshes: plan.refreshes, sms: plan.sms, sent: Boolean(record.sent[smsKey]) };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === "quiet-play:coin-manage") {
      if (!["popup.html","coin-calendar.html"].some(page => sender.url?.split("#")[0] === chrome.runtime.getURL(page))) return;
      serialize(() => manage(message)).then(record => respond({ ok: true, record, local: true }), () => respond({ ok: false }));
    } else if (message?.type === "quiet-play:coin-watch") {
      serialize(() => progress(message, sender)).then(respond, () => respond(null));
    } else if (message?.type === "quiet-play:coin-panel") {
      serialize(() => panel(message, sender)).then(respond, () => respond(null));
    } else return;
    return true;
  });
  chrome.tabs.onRemoved.addListener(id => { void serialize(() => revoke(id, true)); });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (!alarm.name.startsWith(alarmPrefix)) return;
    const tabId = Number(alarm.name.slice(alarmPrefix.length));
    void send(tabId, "quiet-play:coin-wake");
  });
})();
