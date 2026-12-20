/* 后台任务负责测速，购买链接只定位机器和配置区。 */
(() => {
  const core = latencyCore;
  const onDeploy = () => location.origin === new URL(core.url).origin && /^\/deploy\/?$/.test(location.pathname);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const text = el => el?.innerText?.trim() || "";
  const buttons = root => [...root.querySelectorAll("button")];
  const button = (root, label) => buttons(root).find(b => text(b) === label);
  const selected = b => b?.getAttribute("aria-pressed") === "true" || b?.classList.contains("border-blue-600");
  const heading = name => [...document.querySelectorAll("h3")].find(h => text(h) === name);
  const panel = () => heading("选择配置")?.closest("section");
  const search = () => document.querySelector('input[placeholder*="搜索母鸡"]');
  const regions = () => [...document.querySelectorAll('button[id^="region-"]')];
  const regionButton = code => regions().find(b => b.id === "region-" + code);
  const error = message => { throw new Error(message); };
  const halt = message => { throw Object.assign(new Error(message), { fatal: true }); };
  function setInput(input, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function checkSite() {
    if (!onDeploy() || document.querySelector('input[type="password"]')) halt("请先在独角鲸云登录，再重新测试。");
    const notice = [...document.querySelectorAll('[role="alert"],[data-sonner-toast]')].map(text).join(" ");
    if (/请先登录|登录过期|请重新登录/.test(notice)) halt("登录已失效，请先登录独角鲸云。");
    if (/频繁|限流|稍后再试|请求过多|人机验证|验证码|次数已达/.test(notice)) halt("站点要求验证或限制了测试频率，本轮已停止。");
  }

  async function wait(read, message, timeout = 10000) {
    const end = Date.now() + timeout;
    do {
      checkSite();
      const value = read();
      if (value) return value;
      await sleep(150);
    } while (Date.now() < end);
    error(message);
  }

  // 使用站点的搜索框缩小地区范围，再独立校验名称与标签，避免命中无关套餐或描述。
  async function filter(word) {
    const input = await wait(search, "未找到搜索框，请确认已登录且部署页使用中文。", 18000);
    if (input.value !== word) {
      setInput(input, word);
      await sleep(400);
    }
    await wait(() => regions().length || document.body.innerText.includes("没有找到相关地区"), "地区列表加载超时。");
  }

  function cards(region, selectedOnly = false) {
    // 选机列表与右侧套餐都使用 h4，限定在「选择母鸡」的列表内。
    const root = heading("选择母鸡")?.parentElement?.parentElement?.parentElement;
    if (!root) return [];
    const labels = text(regionButton(region)).split(/\n+/);
    const regionName = labels[labels.indexOf(region) - 1] || labels[0] || region;
    const items = [];
    for (const title of root.querySelectorAll("button h4")) {
      const b = title.closest("button");
      if (selectedOnly && !selected(b)) continue;
      const spans = [...b.querySelectorAll("span")].map(text);
      const seller = spans.find(t => /^#[0-9a-f]{8}$/i.test(t));
      if (!seller || !text(title) || b.disabled) continue;
      const name = text(title).slice(0, 150);
      const tags = [...b.querySelectorAll("div.inline-flex")].filter(d => !d.querySelector("button,h4"))
        .map(text).join(" ").slice(0, 300);
      const id = JSON.stringify([region, seller, name]);
      const priceText = spans.find(t => /^\$\s*\d+(?:\.\d+)?\s*起$/.test(t));
      const price = priceText ? Number(priceText.match(/[\d.]+/)[0]) : null;
      items.push({ b, host: { name, seller, tags, id, region, regionName, price } });
    }
    return items;
  }

  async function chooseRegion(code) {
    const b = regionButton(code);
    if (!b || b.disabled) return [];
    if (!selected(b)) {
      b.click();
      await wait(() => selected(regionButton(code)), "未能切换到地区 " + code);
      await sleep(250);
    }
    await wait(() => cards(code).length || document.body.innerText.includes("该区域暂无可用的母鸡"), "机器列表未加载，请检查站点语言或登录状态。");
    return cards(code);
  }

  function machineId(card) {
    card.dispatchEvent(new Event("qp-latency-machine"));
    const id = card.dataset.qpMachine;
    delete card.dataset.qpMachine;
    return id;
  }

  async function locatePurchase() {
    const address = new URL(location.href);
    const region = address.searchParams.get("region");
    const target = address.searchParams.get("machine_id");
    const data = JSON.parse(decodeURIComponent(address.hash.slice("#qp-buy=".length)));
    if (!Array.isArray(data) || !region || !/^#[0-9a-f]{8}$/i.test(data[0]) ||
        typeof data[1] !== "string" || !data[1]) error("购买链接无效。");
    const [seller, name] = data;
    // 部署页会根据 region 和 machine_id 初始化，缺货时可能自动选中第一台。
    await wait(() => selected(regionButton(region)) && cards(region).length,
      "没有找到目标地区或机器，请确认已登录且部署页使用中文。", 18000);
    if (location.href !== address.href) return;
    const matches = cards(region).filter(({ host }) => host.name === name && host.seller === seller);
    if (matches.length !== 1) error("机器已下架、改名或存在同名机器，请手动核对。");
    const card = matches[0].b;
    if (target) {
      if (!selected(card) || machineId(card) !== target) error("当前机器与榜单不一致，请手动核对。");
    } else if (!selected(card)) {
      // 只有旧版记录需要补选机器，不操作任何套餐或下单按钮。
      card.click();
    }
    const section = await wait(() => {
      const current = panel();
      return selected(card) && current?.innerText.includes(seller) && current;
    }, "未能确认机器配置，请手动核对。");
    section.scrollIntoView({ block: "start" });
  }

  // 逐张读取套餐，避免把说明里的价格、硬盘或带宽当成套餐费和流量。
  function pricing(host, section) {
    const plans = [];
    let monthly = false;
    for (const b of buttons(section)) {
      const name = text(b.querySelector("h4"));
      if (!name) continue;
      const card = text(b);
      const fields = [...b.querySelectorAll("p,span")];
      const fee = fields.find(el => text(el) === "$");
      const quota = fields.find(el => text(el) === "流量");
      const amount = (fee ? text(fee.parentElement) : card)
        .match(/(?:^|\n)\s*\$\s*(\d+(?:\.\d+)?)\s*\/\s*(小时|天|日|周|月|季度?|半年|年)/);
      const traffic = (quota ? text(quota.parentElement) : card)
        .match(/(?:^|\n)\s*流量\s*[:：]?\s*([\d,.]+\s*[KMGTPE](?:i?B)?|不限量?|无限量?|不限制|∞)(?=\s|$)/i);
      if (!amount && !traffic) continue;
      if (amount?.[2] === "月" && Number(amount[1]) === host.price) monthly = true;
      plans.push({
        name: name.slice(0, 80),
        fee: amount ? "$" + amount[1] + "/" + amount[2] : "",
        traffic: traffic ? traffic[1].replace(/\s+/g, "") : ""
      });
    }
    return { price: host.price, monthly, plans };
  }

  function probeButtons(box) {
    // 「常用」与地区组中会重复展示同一线路，每条只操作一次。
    const groups = box.firstElementChild;
    return new Map(buttons(groups).map(b => [text(b), b]).filter(([name]) => name));
  }

  function testPanel() {
    const section = panel();
    const start = section && button(section, "开始测试");
    const box = start?.parentElement?.parentElement;
    if (!box?.firstElementChild) return null;
    return { start, box, custom: box.querySelector('input[placeholder*="自定义代码"]'), choices: probeButtons(box) };
  }

  async function selectProbes(probes, correct) {
    if (probes.length > core.batchSize) error("本批线路过多，请重新加载扩展后再试。");
    const initial = await wait(testPanel, "未找到站内测试面板。");
    if (initial.custom?.value) setInput(initial.custom, "");
    const missing = probes.filter(p => !initial.choices.has(p));
    if (missing.length) error("部署页缺少线路 " + missing.join("、") + "，请重新选择线路。");
    // 先释放预选名额。页面可能重绘控件，每次点击都核对最新状态。
    for (const want of [false, true]) {
      for (const name of initial.choices.keys()) {
        if (probes.includes(name) !== want) continue;
        const b = testPanel()?.choices.get(name);
        if (!b) error("部署页线路已改变，未找到 " + name + "。");
        if (Boolean(selected(b)) === want) continue;
        if (b.disabled || !core.probes.includes(name)) error("无法切换线路 " + name + "。");
        b.click();
        // 先让页面提交点击后的微任务，避免后台标签页逐条等待节流定时器。
        await Promise.resolve();
        await wait(() => {
          const current = testPanel()?.choices.get(name);
          return current && Boolean(selected(current)) === want;
        }, "切换线路 " + name + " 未生效，请检查部署页。", 3000);
      }
    }
    const current = await wait(() => {
      const state = testPanel();
      return state && !state.start.disabled && state;
    }, "站点的「开始测试」按钮不可用，请检查部署页。", 3000);
    if (!correct()) error("测试前选中的地区、机器或商家已改变。");
    if (current.custom?.value) error("部署页仍有自定义线路代码，已取消本批以免误测。");
    const checked = [...current.choices].filter(([, b]) => selected(b)).map(([name]) => name);
    const absent = probes.filter(p => !checked.includes(p));
    const extra = checked.filter(p => !probes.includes(p));
    if (absent.length || extra.length) {
      const reasons = [];
      if (absent.length) reasons.push("未选中 " + absent.join("、"));
      if (extra.length) reasons.push("额外选中 " + extra.join("、"));
      error("部署页" + reasons.join("，") + "，已取消本批以免误测。");
    }
    return current;
  }

  function results(box, probes) {
    const values = {};
    const grid = box.lastElementChild;
    if (!grid || grid.querySelector("button,input")) return values;
    for (const row of grid.children) {
      const name = text(row.firstElementChild);
      if (!probes.includes(name) || row.children.length < 2) continue;
      const raw = text(row.lastElementChild);
      const parsed = core.reading(raw);
      if (parsed || /失败|超时|不可达|无响应|丢包\s*100%|timeout|error|^--$/i.test(raw)) values[name] = parsed;
    }
    return values;
  }

  async function measure(host, cfg, attempt, plansOnly) {
    if (!core.matches(host, cfg)) error("机器不再匹配关键词。");
    await filter(host.word);
    const list = (await chooseRegion(host.region)).filter(item => item.host.id === host.id && core.matches(item.host, cfg));
    if (list.length !== 1) return { skip: "机器下架或同名机器无法区分" };
    if (host.machineId && machineId(list[0].b) !== host.machineId) return { skip: "机器编号已改变" };
    if (!selected(list[0].b)) list[0].b.click();
    const correct = () => selected(regionButton(host.region)) &&
      cards(host.region, true).some(x => x.host.id === host.id && selected(x.b))
      && panel()?.innerText.includes(host.seller);
    await wait(correct, "选中机器与配置不一致。");
    if (plansOnly) {
      const cost = await wait(() => {
        if (!correct()) error("读取套餐时选中的机器已改变。");
        const info = pricing(list[0].host, panel());
        return info.plans.length && info;
      }, "未读到套餐信息，请在部署页核对。", 3500);
      return { cost };
    }
    const section = panel();
    const cost = pricing(list[0].host, section);
    const open = button(section, "测试延迟");
    if (open && !open.disabled) open.click();
    if (!open && !button(section, "开始测试")) return { skip: "站点未提供测试入口" };
    const { box, start } = await selectProbes(cfg.probes, correct);
    if (!start.isConnected || start.disabled || !correct()) error("测试面板已刷新，请重新测试。");
    const old = JSON.stringify(results(box, cfg.probes));
    let changed = old === "{}";
    attempt.started = true;
    start.click();
    const deadline = Date.now() + cfg.timeout * 1000;
    do {
      await sleep(300);
      checkSite();
      if (!box.isConnected || !correct()) error("部署页选择已改变，已放弃该批结果。");
      if (/测试过于频繁|操作频繁|稍后再试|次数已达|人机验证/.test(text(box))) halt("站点暂时限制了测试，本轮已停止。");
      const ready = button(box, "开始测试");
      const values = results(box, cfg.probes);
      if (!ready || ready.disabled || JSON.stringify(values) !== old) changed = true;
      if (changed && ready && !ready.disabled && cfg.probes.every(p => Object.hasOwn(values, p))) return { values, cost };
    } while (Date.now() < deadline);
    const partial = changed ? results(box, cfg.probes) : {};
    return { timedOut: true, cost, values: Object.fromEntries(cfg.probes.map(p => [p, partial[p] || null])) };
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !location.hash.startsWith("#qp-latency-")) return;
    if (msg?.type === "quiet-play:latency-ready") {
      respond(onDeploy());
      return;
    }
    if (msg?.type !== "quiet-play:latency-worker") return;
    const attempt = { started: false };
    (async () => {
      checkSite();
      const cfg = core.config(msg.config);
      if (msg.action === "measure" || msg.action === "plans") return measure(msg.host, cfg, attempt, msg.action === "plans");
      if (!cfg.keywords.includes(msg.word)) error("无效的筛选关键词。");
      await filter(msg.word);
      if (msg.action === "regions") return { codes: regions().map(b => b.id.slice(7)) };
      if (msg.action === "discover") {
        const region = regionButton(msg.code);
        if (!region || region.disabled) error("该地区已不可用。");
        const list = await chooseRegion(msg.code);
        const hosts = list.filter(({ host }) => core.matches(host, cfg) &&
          core.clean(host.name + " " + host.tags).includes(msg.word))
          .map(({ b, host }) => ({ ...host, machineId: machineId(b) }));
        return { hosts };
      }
      error("未知测速操作。");
    })().then(respond, e => respond({ error: e.message, fatal: !!e.fatal, started: attempt.started }));
    return true;
  });

  // 支持从站点的其他页面通过前端路由进入部署页。
  function mount() {
    if (!onDeploy() || location.hash.startsWith("#qp-latency-") || document.getElementById("qp-latency-open")) return;
    const title = [...document.querySelectorAll("h2")].find(el => text(el) === "新建实例");
    if (!title) return;
    const link = document.createElement("button");
    link.id = "qp-latency-open";
    link.type = "button";
    link.textContent = "延迟榜";
    link.style.cssText = "margin-left:12px;padding:5px 12px;font-size:13px;font-weight:600;color:white;background:#2563eb;border-radius:8px;vertical-align:middle;cursor:pointer";
    link.addEventListener("click", () => chrome.runtime.sendMessage({ type: "quiet-play:latency-open" }));
    title.append(link);
  }
  if (onDeploy() && location.hash.startsWith("#qp-buy=")) {
    const address = location.href;
    locatePurchase().catch(e => {
      if (location.href !== address) return;
      const notice = document.createElement("div");
      notice.setAttribute("role", "alert");
      notice.textContent = "延迟榜未能定位服务器。" + (/[一-龥]/.test(e.message) ? e.message : "请检查购买链接。");
      notice.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#fff7ed;color:#9a3412;padding:12px 16px;border:1px solid #fdba74;border-radius:8px";
      const close = document.createElement("button");
      close.textContent = "关闭";
      close.onclick = () => notice.remove();
      notice.append(" ", close);
      document.body.append(notice);
    });
  }
  mount();
  new MutationObserver(mount).observe(document.body, { childList: true, subtree: true });
})();
