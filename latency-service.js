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

  async function openTab(job) {
    guard(job);
    const tab = await chrome.tabs.create({ url: job.address, active: false });
    job.tabs.add(tab.id);
    await put(keys.run, snapshot(job));
    for (let i = 0; i < 80; i++) {
      guard(job);
      const current = await chrome.tabs.get(tab.id);
      if (current.status === "complete" && !current.pendingUrl && current.url !== "about:blank") {
        if (current.url !== job.address) throw new Error("请先在独角鲸云完成登录，再重新测试。");
        // complete 可能早于 document_idle，确认脚本就绪后才发出唯一一次任务。
        const ready = await chrome.tabs.sendMessage(tab.id, { type: "quiet-play:latency-ready" }, { frameId: 0 }).catch(() => false);
        if (ready === true) return tab.id;
      }
      await sleep(300);
    }
    throw new Error("部署页加载超时，请检查网络或登录状态。");
  }

  async function request(job, tabId, host, probes = job.cfg.probes) {
    guard(job);
    let timer;
    const message = { type: "quiet-play:latency-worker", action: host ? "measure" : "discover",
      config: { ...job.cfg, probes }, host };
    try {
      const response = await Promise.race([
        chrome.tabs.sendMessage(tabId, message, { frameId: 0 })
          .catch(() => { throw new Error("测速页已关闭或无法连接，请确认站点已登录。"); }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("部署页操作超时，请缩小关键词范围或检查登录状态。")),
            host ? (job.cfg.timeout + 50) * 1000 : 180000);
        })
      ]);
      guard(job);
      if (!response || response.error) throw new Error(response?.error || "站点未返回测速结果。");
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  function snapshot(job) {
    return { ...job.state, tabs: [...job.tabs], address: job.address };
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
      const first = await openTab(job);
      const { hosts } = await request(job, first);
      state.hosts = hosts.slice(0, cfg.limit);
      state.total = state.hosts.length;
      if (!state.total) {
        state.message = "没有匹配的机器，请调整关键词后重试。";
        return;
      }
      if (state.preview) {
        state.message = "已匹配 " + state.total + " 台，尚未发起测试。";
        return;
      }
      const batches = latencyCore.batches(cfg.probes);
      state.message = batches.length > 1 ? "正在测试，每台分 " + batches.length + " 批" : "正在测试";
      await put(keys.run, snapshot(job));
      const records = (await get(keys.history) || []).filter(r => r.at > Date.now() - 14 * dayMs);
      let cursor = 0;
      async function worker(index) {
        let tabId = index ? await openTab(job) : first;
        async function waitInterval() {
          for (let i = 0; i < cfg.interval && !job.stopped; i++) await sleep(1000);
          guard(job);
        }
        while (!job.stopped && cursor < state.total) {
          const host = state.hosts[cursor++];
          const result = { values: {}, timedOut: false };
          for (const [i, probes] of batches.entries()) {
            if (!tabId) tabId = await openTab(job);
            const part = await request(job, tabId, host, probes);
            if (part.skip) {
              result.skip = part.skip;
              break;
            }
            Object.assign(result.values, part.values);
            if (part.timedOut) {
              result.timedOut = true;
              // 超时页可能仍在接收上一批的结果，不能用它开始下一批。
              await closeTab(tabId, job.address);
              job.tabs.delete(tabId);
              tabId = null;
            }
            if (i + 1 < batches.length) await waitInterval();
          }
          if (result.skip) {
            state.skipped++;
            state.issues.push(host.name + " · " + result.skip);
          } else {
            records.push({ host, at: Date.now(), slot: state.slot, values: result.values });
            if (result.timedOut) state.issues.push(host.name + " · 结果超时，缺失线路按失败计");
            if (Object.values(result.values).some(Boolean)) state.success++;
          }
          state.done++;
          // 各并发页共用一条写入队列，防止慢写覆盖更新的样本。
          save = save.then(async () => {
            await put(keys.history, records.slice(-1800));
            await put(keys.run, snapshot(job));
          });
          await save;
          if (cursor >= state.total) break;
          await waitInterval();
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
      await put(keys.run, { ...state, running: false, finished: Date.now() });
    }
  }

  function start(cfg, preview = false, slot = -1) {
    if (active) throw new Error("已有任务在运行，请先停止或等待完成。");
    const job = {
      cfg, address: url + "#qp-latency-" + crypto.randomUUID(), tabs: new Set(),
      state: { running: true, preview, slot, at: Date.now(), hosts: [], total: 0, done: 0, success: 0,
        skipped: 0, issues: [], message: "正在按关键词查找机器…" }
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
    const cfg = await get(keys.config);
    if (!cfg?.enabled) return chrome.alarms.clear(alarm);
    const plan = schedule(config(cfg), await get(keys.slot));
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
