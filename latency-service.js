/* 并发任务由扩展后台负责。只使用本轮新建的标签页，不改动用户自己的部署页。 */
(() => {
  const { url, keys, config, schedule, dayMs } = latencyCore;
  const alarm = "quiet-play:latency";
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const get = async key => (await chrome.storage.local.get(key))[key];
  const put = (key, value) => chrome.storage.local.set({ [key]: value });
  let active = null;

  async function closeTab(id, address) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab && (tab.pendingUrl || tab.url) === address) await chrome.tabs.remove(id).catch(() => {});
  }

  function guard(job) {
    if (job.stopped) throw new Error("测试已停止。");
  }

  async function openTab(job, channel) {
    guard(job);
    const tab = await chrome.tabs.create({ url: job.address, active: false });
    channel.id = tab.id;
    job.tabs.add(tab.id);
    if (job.state) await put(keys.run, snapshot(job));
    for (let i = 0; i < 80; i++) {
      guard(job);
      const current = await chrome.tabs.get(tab.id);
      if (current.status === "complete" && !current.pendingUrl && current.url !== "about:blank") {
        if (current.url !== job.address) throw Object.assign(new Error("请先在独角鲸云完成登录，再重新测试。"), { fatal: true });
        // complete 可能早于 document_idle，确认脚本就绪后才发出唯一一次任务。
        const ready = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:latency-ready" }, { frameId: 0 }).catch(() => false);
        if (ready === true) return tab.id;
      }
      await sleep(300);
    }
    throw new Error("部署页加载超时，请检查网络或登录状态。");
  }

  async function request(job, tabId, task) {
    guard(job);
    let timer;
    const message = { type: "quiet-play:latency-worker", ...task,
      config: { ...job.cfg, probes: task.probes || job.cfg.probes } };
    try {
      const response = await Promise.race([
        chrome.tabs.sendMessage(tabId, message, { frameId: 0 })
          .catch(() => { throw new Error("测速页已关闭或无法连接。"); }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("部署页操作超时。")),
            task.action === "measure" ? (job.cfg.timeout + 60) * 1000 : 45000);
        })
      ]);
      guard(job);
      if (!response || response.error) {
        throw Object.assign(new Error(response?.error || "站点未返回测速结果。"),
          { fatal: response?.fatal, beforeStart: response?.started === false });
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  function snapshot(job) {
    return { ...job.state, tabs: [...job.tabs], address: job.address };
  }

  async function pause(job) {
    for (let i = 0; i < job.cfg.interval && !job.stopped; i++) await sleep(1000);
    guard(job);
  }

  async function resetTab(job, channel) {
    if (!channel.id) return;
    await closeTab(channel.id, job.address);
    job.tabs.delete(channel.id);
    channel.id = null;
  }

  // 同一并发页串行处理任务。只有明确尚未点击「开始测试」时才允许重试。
  async function perform(job, channel, task) {
    for (let i = 0; ; i++) {
      guard(job);
      let sent = false;
      try {
        if (!channel.id) await openTab(job, channel);
        sent = true;
        const response = await request(job, channel.id, task);
        if (response.timedOut) await resetTab(job, channel);
        return response;
      } catch (err) {
        guard(job);
        if (err.fatal) throw err;
        await resetTab(job, channel);
        if (i >= job.cfg.retries || (task.host && sent && !err.beforeStart)) {
          return { failure: /[一-龥]/.test(err.message) ? err.message : "页面加载失败" };
        }
        job.state.retried++;
        await pause(job);
      }
    }
  }

  // 只为用户点选的旧记录补齐套餐。与测速、定时任务串行，不改动进度和样本时间。
  async function readPlans(id, at) {
    const records = await get(keys.history) || [];
    const record = records.find(r => r.host.id === id && r.at === at);
    const cfg = config(await get(keys.config));
    if (!record || !latencyCore.matches(record.host, cfg)) throw new Error("记录已更新，请刷新榜单。");
    const host = { ...record.host };
    host.word = cfg.keywords.find(word => latencyCore.clean(host.name + " " + (host.tags || "")).includes(word));
    const job = { cfg, address: url + "#qp-latency-" + crypto.randomUUID(), tabs: new Set() };
    const channel = {};
    try {
      const tab = await openTab(job, channel);
      const result = await request(job, tab, { action: "plans", host });
      if (!result.cost?.plans?.length) throw new Error(result.skip || "未读到套餐，请刷新扩展后重试。");
      Object.assign(record.host, result.cost, { plansAt: Date.now() });
      await put(keys.history, records);
    } finally {
      await resetTab(job, channel);
    }
  }

  async function discover(job, channel) {
    const { cfg, state } = job;
    const seen = new Set();
    // 各地区独立计时，较宽的关键词不会因整次搜索超过固定时限而中断。
    for (const [i, word] of cfg.keywords.entries()) {
      state.message = "查找关键词 " + (i + 1) + "/" + cfg.keywords.length + " · " + word;
      await put(keys.run, snapshot(job));
      const result = await perform(job, channel, { action: "regions", word });
      if (result.failure) {
        state.issues.push(word + " · " + result.failure);
        continue;
      }
      for (const [j, code] of result.codes.entries()) {
        const part = await perform(job, channel, { action: "discover", word, code });
        if (part.failure) state.issues.push(word + " · " + code + " · " + part.failure);
        for (const host of part.hosts || []) {
          if (seen.has(host.id)) continue;
          seen.add(host.id);
          state.hosts.push({ ...host, word });
        }
        state.total = seen.size;
        state.message = "正在筛选「" + word + "」· 地区 " + (j + 1) + "/" + result.codes.length;
        await put(keys.run, snapshot(job));
      }
    }
    state.scanning = false;
    state.incomplete = state.issues.length > 0;
  }

  async function execute(job) {
    const { cfg, state } = job;
    let save = Promise.resolve();
    // 长时间等待站点响应时检查临时标签页是否仍存在，并保持本轮任务可被取消。
    const heartbeat = setInterval(() => {
      for (const id of job.tabs) chrome.tabs.get(id).catch(() => {});
    }, 15000);
    try {
      await put(keys.run, snapshot(job));
      const first = {};
      await discover(job, first);
      if (!state.total) {
        state.error = state.incomplete;
        state.message = state.incomplete ? "部分地区读取失败，未找到可测机器。请查看匹配清单。" : "没有匹配的机器，请调整关键词后重试。";
        return;
      }
      if (state.preview) {
        state.message = "已匹配 " + state.total + " 台，尚未发起测试。";
        return;
      }
      const batches = latencyCore.batches(cfg.probes);
      state.message = "正在测试 · 共匹配 " + state.total + " 台" + (batches.length > 1 ? "，每台分 " + batches.length + " 批" : "");
      await put(keys.run, snapshot(job));
      const records = (await get(keys.history) || []).filter(r => r.at > Date.now() - 14 * dayMs);
      let cursor = 0;
      async function worker(index) {
        const channel = index ? {} : first;
        while (!job.stopped && cursor < state.total) {
          const pos = cursor++;
          const host = state.hosts[pos];
          const values = {};
          let skip = false;
          for (const [i, probes] of batches.entries()) {
            state.outcomes[pos] = "测试中 " + (i + 1) + "/" + batches.length;
            await put(keys.run, snapshot(job));
            const part = await perform(job, channel, { action: "measure", host, probes });
            if (part.skip || part.failure) {
              skip = !!part.skip;
              state.issues.push(host.name + " · " + (part.skip || part.failure));
              break;
            }
            Object.assign(host, part.cost);
            Object.assign(values, part.values);
            if (part.timedOut) state.issues.push(host.name + " · 第 " + (i + 1) + " 批超时，缺失线路按失败计");
            if (i + 1 < batches.length) await pause(job);
          }
          const measured = Object.keys(values).length;
          const ok = Object.values(values).filter(Boolean).length;
          if (measured) {
            const record = { host, at: Date.now(), slot: state.slot, values };
            if (measured < cfg.probes.length) record.requested = cfg.probes;
            records.push(record);
          }
          if (ok) state.success++;
          else if (!measured && skip) state.skipped++;
          state.outcomes[pos] = ok ? (ok === cfg.probes.length ? "完成" : "部分成功 " + ok + "/" + cfg.probes.length)
            : (!measured && skip ? "跳过" : "失败");
          state.done++;
          // 并发结果按完成顺序写入，防止慢写覆盖更新的样本。
          save = save.then(() => chrome.storage.local.set({
            [keys.history]: records.slice(-1800), [keys.run]: snapshot(job)
          }));
          await save;
          if (cursor >= state.total) break;
          await pause(job);
        }
      }
      const pool = Array.from({ length: Math.min(cfg.concurrency, state.total) }, (_, i) => worker(i));
      try {
        await Promise.all(pool);
      } catch (err) {
        job.stopped = true;
        await Promise.all([...job.tabs].map(id => closeTab(id, job.address)));
        await Promise.allSettled(pool);
        throw err;
      }
      state.message = "本轮完成，成功 " + state.success + " 台，失败 " + (state.done - state.success - state.skipped) +
        " 台，跳过 " + state.skipped + " 台。";
    } catch (err) {
      state.message = /[一-龥]/.test(err.message) ? err.message : "测试中断，请检查站点登录状态及浏览器权限。";
      state.error = true;
    } finally {
      clearInterval(heartbeat);
      if (job.cancelled) {
        state.message = "已停止，已完成的结果已保留。";
        state.error = false;
      }
      await Promise.all([...job.tabs].map(id => closeTab(id, job.address)));
      await save.catch(() => {});
      state.outcomes = state.outcomes.map(s => s?.startsWith("测试中") ? "已中断" : s);
      await put(keys.run, { ...state, running: false, finished: Date.now() });
    }
  }

  function start(cfg, preview = false, slot = -1) {
    if (active) throw new Error("已有任务在运行，请先停止或等待完成。");
    const job = {
      cfg, address: url + "#qp-latency-" + crypto.randomUUID(), tabs: new Set(),
      state: { running: true, preview, slot, at: Date.now(), hosts: [], total: 0, done: 0, success: 0,
        skipped: 0, retried: 0, scanning: true, outcomes: [], issues: [], message: "正在按关键词查找机器…" }
    };
    active = job;
    void execute(job).catch(() => console.error("延迟测试结果保存失败。")).finally(() => { active = null; });
  }

  let queue = Promise.resolve();
  function enqueue(operation) {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  async function reconcile() {
    const saved = await get(keys.config);
    if (!saved?.enabled) return chrome.alarms.clear(alarm);
    const cfg = config(saved);
    const plan = schedule(cfg, await get(keys.slot));
    if (plan.due && !active) {
      await put(keys.slot, plan.due);
      start(cfg, false, plan.index);
    }
    const when = plan.due && active?.state.slot !== plan.index ? Date.now() + 60000 : plan.next;
    await chrome.alarms.create(alarm, { when });
  }

  async function initialize() {
    const last = await get(keys.run);
    if (last?.running && !active) {
      await Promise.all((last.tabs || []).map(id => closeTab(id, last.address)));
      await put(keys.run, { ...last, tabs: [], running: false, error: true, message: "上次任务已中断，已完成的记录已保留。" });
    }
    await reconcile();
  }

  chrome.alarms.onAlarm.addListener(a => {
    if (a.name === alarm) void enqueue(reconcile);
  });
  chrome.runtime.onStartup.addListener(() => void enqueue(reconcile));
  chrome.runtime.onInstalled.addListener(() => void enqueue(reconcile));
  void enqueue(initialize);

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg?.type === "quiet-play:latency-open" && sender.url?.split(/[?#]/)[0].replace(/\/$/, "") === url) {
      chrome.tabs.create({ url: chrome.runtime.getURL("latency.html") }).then(() => respond(true));
      return true;
    }
    if (msg?.type !== "quiet-play:latency" || sender.url !== chrome.runtime.getURL("latency.html")) return;
    enqueue(async () => {
      if (msg.action === "stop") {
        if (active) {
          active.cancelled = active.stopped = true;
          await Promise.all([...active.tabs].map(id => closeTab(id, active.address)));
        }
        return;
      }
      if (active) throw new Error("任务运行中，请先停止或等待完成。");
      if (msg.action === "plans") return readPlans(msg.id, msg.at);
      const cfg = config(msg.config);
      if (msg.action === "save") {
        // 启用计划从下一次开始，不在保存时突然打开测试页。
        const plan = schedule(cfg, "");
        if (plan.due) await put(keys.slot, plan.due);
        await put(keys.config, cfg);
        await reconcile();
      } else if (msg.action === "preview" || msg.action === "run") {
        start(cfg, msg.action === "preview");
      } else throw new Error("未知操作。");
    }).then(() => respond({ ok: true }), e => respond({ ok: false, error: e.message }));
    return true;
  });
})();
