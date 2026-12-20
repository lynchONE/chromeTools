const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const core = require("../latency-core.js");

// 仅模拟部署页可见控件，不访问实际商家，不发出真实测速或下单请求。
function fixture(probes, cap) {
  const choices = {
    SG: ["新加坡 ARM", "月抛 ARM", "无关机器"],
    JP: ["东京二号", "东京三号 ARM", "东京四号 ARM", ...Array.from({ length: 34 }, (_, i) => "批量机" + i)]
  };
  const cards = document.querySelector("#cards");
  const panel = document.querySelector("#config");
  const search = document.querySelector("input");
  const params = new URLSearchParams(location.search);
  let region = params.get("region") || "SG";
  function select(b) {
    for (const x of b.parentElement.children) x.classList.toggle("border-blue-600", x === b);
    panel.innerHTML = '<div><h3>选择配置</h3></div><div>所属商家 #12345678</div><button>测试延迟</button><div><button><h4>误点套餐 ARM</h4></button></div>';
    const plans = panel.lastElementChild;
    plans.innerHTML = '<button><h4>小杯 ARM</h4><div>重置流量需 $9/月</div><p>硬盘</p><p>10G</p>' +
      '<div><p>流量</p><p>500G</p></div><div><span>$</span><div>0.29</div><span>/月</span></div></button>' +
      '<button><h4>大杯</h4><div>流量：1.5 TB</div><div>$ 12.00 /年</div></button>' +
      '<button><h4>标准型</h4><div>内存 4G 硬盘 60G</div><div>$ 0.80 /月</div></button>';
    plans.onclick = () => window.badClick();
    panel.querySelector("button").onclick = e => {
      e.target.innerText = "取消";
      const box = document.createElement("div");
      panel.insertBefore(box, panel.lastElementChild);
      box.innerHTML = '<div></div><div><input placeholder="自定义代码 (逗号分隔)"><button>开始测试</button></div>';
      const selected = new Set(probes.slice(-cap));
      function renderLines() {
        const group = box.firstElementChild;
        group.replaceChildren();
        for (const line of ["中国电信", ...probes]) {
          const option = document.createElement("button");
          option.innerText = line;
          option.classList.toggle("border-blue-600", selected.has(line));
          option.onclick = () => {
            if (!selected.delete(line)) selected.add(line);
            if (selected.size > cap) selected.delete(selected.values().next().value);
            queueMicrotask(renderLines);
          };
          group.append(option);
        }
      }
      renderLines();
      box.lastChild.querySelector("button").onclick = async e => {
        const start = e.target;
        const lines = [...selected];
        start.disabled = true;
        start.innerText = "测试中";
        const partial = await window.startProbe(b.querySelector("h4").innerText, lines);
        if (partial) lines.pop();
        const grid = document.createElement("div");
        for (const p of lines) grid.innerHTML += "<div><div>" + p + "</div><span>" +
          (p === "中国电信" ? "252.8ms (丢包 20%)" : "46.9ms") + "</span></div>";
        box.append(grid);
        start.disabled = false;
        start.innerText = "开始测试";
      };
    };
  }
  function render() {
    cards.replaceChildren();
    document.querySelector("#noMatch").hidden = search.value !== "空";
    for (const reg of document.querySelectorAll("[id^=region-]")) {
      reg.classList.toggle("border-blue-600", reg.id.endsWith(region));
      reg.onclick = () => { region = reg.id.slice(7); render(); };
    }
    for (const name of choices[region]) {
      const item = document.createElement("button");
      item.__reactFiber$fixture = { key: region + "-" + cards.children.length };
      item.innerHTML = "<h4>" + name + '</h4><span>#12345678</span><div class="inline-flex">' +
        (name === "东京二号" ? "ARM" : "PODMAN") + "</div><p>描述 ARM $0.01 起</p><span>$0.29 起</span>";
      item.onclick = () => select(item);
      cards.append(item);
    }
    select([...cards.children].find(card => card.__reactFiber$fixture.key === params.get("machine_id")) || cards.firstChild);
  }
  search.oninput = render;
  render();
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    headless: true, executablePath: process.env.CHROMIUM_PATH, viewport: { width: 1340, height: 980 },
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root, "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(30000);
    const calls = [], errors = [];
    let concurrent = 0, peak = 0, bad = 0, login = false, partial = false, cap = 10;
    await context.exposeFunction("badClick", () => { bad++; });
    await context.exposeFunction("startProbe", async (host, lines) => {
      calls.push({ host, lines });
      concurrent++;
      peak = Math.max(peak, concurrent);
      await new Promise(resolve => setTimeout(resolve, 1800));
      concurrent--;
      return partial && lines.length === 10;
    });
    const html = () => '<!doctype html><meta charset="utf-8"><h2>新建实例</h2><section><input placeholder="搜索母鸡/套餐/Tag 关键字..."><button id="region-SG">新加坡</button><button id="region-JP">日本</button><div id="noMatch" hidden>没有找到相关地区</div></section><div><div><div><h3>选择母鸡</h3></div></div><div id="cards"></div></div><section id="config"></section><script>(' + fixture.toString() + ')(' + JSON.stringify(core.probes) + ',' + cap + ')</script>';
    await context.route(/^https?:/, route => route.request().url().startsWith(core.url)
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: login ? '<input type="password">' :
        html() })
      : route.abort());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    for (const menu of [false, true]) {
      const popup = await context.newPage();
      await popup.goto(new URL("/popup.html", worker.url()).href);
      if (menu) await popup.getByRole("tab", { name: "搞鸡", exact: true }).click();
      const opened = context.waitForEvent("page");
      await popup.getByRole("button", { name: menu ? /独角鲸云延迟榜/ : /云机延迟榜/ }).click();
      const ranking = await opened;
      await ranking.waitForURL(new URL("/latency.html", worker.url()).href);
      await ranking.close();
    }
    const site = await context.newPage();
    await site.goto(core.url);
    const pending = context.waitForEvent("page");
    await site.locator("#qp-latency-open").click();
    const page = await pending;
    page.on("pageerror", e => errors.push(e.message));
    await page.waitForURL(new URL("/latency.html", worker.url()).href);
    // 后台创建的标签页可能先于测试路由发出首次请求，等测试框架接管后才导航。
    await worker.evaluate(url => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.latencyFixtures = [];
      chrome.tabs.create = async options => {
        if (!options.url.startsWith(url)) return create(options);
        const ready = new Promise(resolve => globalThis.latencyFixtures.push(resolve));
        const tab = await create({ ...options, url: "about:blank" });
        await ready;
        return chrome.tabs.update(tab.id, { url: options.url });
      };
    }, core.url);
    context.on("page", tab => {
      if (!tab.url() || tab.url() === "about:blank") void worker.evaluate(() => globalThis.latencyFixtures.shift()?.()).catch(() => {});
    });
    const status = page.locator("#status");
    const waitStatus = async re => {
      try { await status.filter({ hasText: re }).waitFor(); }
      catch (e) { throw new Error((await status.textContent()) + " " + errors + " " + e.message); }
    };
    await page.fill('[name="keywords"]', "批量，批量机");
    await page.click("#preview");
    await waitStatus(/已匹配 34 台/);
    assert.equal(await page.locator("#total").innerText(), "34");
    await page.fill('[name="keywords"]', "ARM，东京");
    await page.fill('[name="exclude"]', "月抛");
    await page.fill('[name="interval"]', "1");
    await page.click("#choose");
    await page.locator('#line-list input[value="中国联通"]').uncheck();
    await page.click("#confirm");
    await page.click("#preview");
    await waitStatus(/已匹配 4 台/);
    assert.equal(calls.length, 0);
    assert.deepEqual(await worker.evaluate(key => chrome.storage.local.get(key), core.keys.config), {});
    await page.click("#run");
    await waitStatus(/共匹配 4 台/);
    assert.equal(await page.locator("#total").innerText(), "4");
    await waitStatus(/本轮完成/);
    assert.equal(peak, 2);
    assert.deepEqual(calls.map(c => c.host).sort(), ["新加坡 ARM", "东京二号", "东京三号 ARM", "东京四号 ARM"].sort());
    for (const call of calls) assert.deepEqual(call.lines.sort(), ["中国电信", "中国移动"].sort());
    assert.equal(bad, 0);
    assert.equal(await page.locator("#done").innerText(), "4");
    assert.equal(await page.locator("#ranking .summary-row button").count(), 4);
    assert.equal(await page.locator(".trend-toggle[aria-expanded=false]").count(), 4);
    assert.equal(await page.locator(".chart").count(), 0);
    const plans = page.locator(".plans").first();
    assert.equal(await plans.locator(".plan").count(), 3);
    assert.match(await plans.innerText(), /小杯 ARM\s*\$0.29\/月\s*流量 500G/);
    assert.match(await plans.innerText(), /大杯\s*\$12.00\/年\s*流量 1.5TB/);
    assert.match(await plans.innerText(), /标准型\s*\$0.80\/月\s*流量未标明/);
    assert.equal(await page.locator(".price").first().innerText(), "$0.29/月起");
    const buy = page.getByRole("link", { name: /购买 东京三号 ARM/ });
    const address = new URL(await buy.getAttribute("href"));
    assert.equal(address.searchParams.get("machine_id"), "JP-1");
    assert.equal(address.searchParams.get("region"), "JP");
    const opened = context.waitForEvent("page");
    await buy.click();
    const deploy = await opened;
    await deploy.waitForURL(address.href);
    await deploy.locator("#qp-latency-open").waitFor();
    const chosen = deploy.locator("#cards .border-blue-600 h4");
    assert.equal(await chosen.innerText(), "东京三号 ARM");
    assert.equal(await deploy.getByRole("alert").count(), 0);
    // 旧记录由扩展匹配卡片，新记录的编号失效时保留提示，不能替用户选错。
    address.searchParams.set("machine_id", "expired");
    await deploy.goto(address.href);
    await deploy.getByRole("alert").filter({ hasText: "当前机器与榜单不一致" }).waitFor();
    address.searchParams.delete("machine_id");
    await deploy.goto(address.href);
    await chosen.filter({ hasText: "东京三号 ARM" }).waitFor();
    address.hash = "qp-buy=" + encodeURIComponent(JSON.stringify(["#87654321", "东京三号 ARM"]));
    await deploy.goto(address.href);
    await deploy.reload();
    await deploy.getByRole("alert").filter({ hasText: "已下架" }).waitFor();
    assert.equal(await chosen.innerText(), "东京二号");
    await deploy.close();
    assert.equal(bad, 0);
    assert.equal(calls.length, 4);
    assert.equal(await page.locator(".reading:visible").count(), 8);
    assert.match(await page.locator(".line-grid").first().innerText(), /中国电信\s*252.8 ms/);
    assert.match(await page.locator("#ranking").innerText(), /149.9 ms/);
    await page.locator(".trend-toggle").first().click();
    assert.equal(await page.locator(".chart:visible").count(), 2);
    assert.match(await page.locator(".breakdown:visible").innerText(), /当前只有一次测速/);
    assert.equal(await page.locator(".chart.loss strong").innerText(), "10.0%");
    assert.match(await page.locator(".breakdown:visible").innerText(), /丢包 20.0%/);
    await page.selectOption("#probe", "中国移动");
    assert.equal(await page.locator(".chart.ms strong").innerText(), "46.9 ms");
    assert.equal(await page.locator(".chart.loss strong").innerText(), "0.0%");
    assert.match(await page.locator("#ranking").innerText(), /46.9 ms/);
    await page.selectOption("#probe", "");
    await page.locator("#ranking button").first().click();
    assert.equal(await page.locator(".chart:visible").count(), 0);
    assert.equal(await site.locator("#qp-latency-open").count(), 1);
    assert.equal(context.pages().filter(p => p.url().startsWith(core.url)).length, 1);
    if (process.env.LATENCY_PREVIEW) await page.screenshot({ path: process.env.LATENCY_PREVIEW, fullPage: true });
    await page.setViewportSize({ width: 360, height: 740 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(await page.locator("#table-wrap").evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.locator('[name="enabled"]').check();
    await page.click("#save");
    await page.locator("#schedule").filter({ hasText: /08:00/ }).waitFor();
    const alarm = await worker.evaluate(() => chrome.alarms.get("quiet-play:latency"));
    assert(alarm.scheduledTime > Date.now());
    // 模拟刚错过一个时间点，首批有一条未返回，超时后下一批仍应成功。
    partial = true;
    const due = await worker.evaluate(async ({ keys, probes }) => {
      const cfg = (await chrome.storage.local.get(keys.config))[keys.config];
      const now = new Date(Date.now() + 28800000).toISOString().slice(11, 16);
      const index = now < "10:00" ? 0 : now < "16:00" ? 1 : 2;
      cfg.times = ["00:00", "10:00", "16:00"];
      cfg.times[index] = now;
      cfg.keywords = ["新加坡"];
      cfg.limit = 1;
      cfg.timeout = 10;
      cfg.interval = 1;
      cfg.probes = probes;
      await chrome.storage.local.set({ [keys.config]: cfg, [keys.slot]: "" });
      await chrome.alarms.create("quiet-play:latency", { when: Date.now() + 150 });
      return index;
    }, { keys: core.keys, probes: core.probes.slice(0, 11) });
    await page.locator("#stop").waitFor();
    await waitStatus(/本轮完成/);
    const state = await worker.evaluate(keys => chrome.storage.local.get(Object.values(keys)), core.keys);
    const last = state[core.keys.history].at(-1);
    assert.equal(last.slot, due);
    assert.equal(last.values["中国电信"].loss, 20);
    assert.equal(last.values["孟买"], null);
    assert.equal(last.values["洛杉矶"].ms, 46.9);
    assert.equal(state[core.keys.run].issues.length, 1);
    assert.equal(calls.length, 6);
    partial = false;
    await page.reload();
    await page.locator('[name="enabled"]:checked').waitFor();
    await page.locator('[name="enabled"]').uncheck();
    await page.click("#save");
    await page.locator("#schedule").filter({ hasText: /未开启/ }).waitFor();
    await page.fill('[name="interval"]', "1");
    await page.click("#choose");
    for (const input of await page.locator("#line-list input").all()) await input.check();
    assert.match(await page.locator("#line-count").innerText(), /23 条.*3 批/);
    await page.click("#confirm");
    await page.locator("#batch-note").filter({ hasText: /分 3 批/ }).waitFor();
    await page.click("#run");
    await page.locator("#stop").waitFor();
    await waitStatus(/本轮完成，成功 1 台/);
    const multi = calls.slice(6);
    assert.deepEqual(multi.map(c => c.lines.length), [10, 10, 3]);
    assert.deepEqual(multi.flatMap(c => c.lines), core.probes);
    assert(multi.every(c => c.host === "新加坡 ARM"));
    const history = await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], core.keys.history);
    assert.equal(history.length, 6);
    assert.deepEqual(Object.keys(history.at(-1).values).sort(), [...core.probes].sort());
    assert(Object.values(history.at(-1).values).every(Boolean));
    assert.equal(await page.locator(".reading:visible").count(), 23);
    // 在隔离环境加入多天样本，覆盖旧版无套餐、断线、筛选和窄屏展开。
    const series = [60, 57, 67, 52, 56, 70, 61, 64, null, 54, 68, 59].map((ms, i) => {
      const host = { ...history.at(-1).host };
      if (i < 11) delete host.plans;
      return { host, slot: i % 3, at: Date.now() - (i === 0 ? 9 : (11 - i) / 2) * core.dayMs,
        values: Object.fromEntries(core.probes.map(p => [p, ms === null ? null : { ms, loss: i % 3 * 5 }])) };
    });
    const setHistory = records => worker.evaluate(({ key, records }) => chrome.storage.local.set({ [key]: records }),
      { key: core.keys.history, records });
    await setHistory(series.slice(0, -1));
    await page.getByText("下次测速时自动补齐流量").waitFor();
    await page.getByRole("button", { name: "读取套餐" }).click();
    await page.locator(".plans").filter({ hasText: "流量 500G" }).waitFor();
    const supplemented = await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], core.keys.history);
    assert.equal(supplemented.length, series.length - 1);
    assert.equal(supplemented.at(-1).at, series.at(-2).at);
    assert.deepEqual(supplemented.at(-1).values, series.at(-2).values);
    assert.equal(supplemented.at(-1).host.plans[1].traffic, "1.5TB");
    assert.equal(supplemented[0].host.plans, undefined);
    assert.equal(calls.length, 9);
    assert.equal(bad, 0);
    await page.locator(".trend-toggle").click();
    await page.locator(".trend-head").filter({ hasText: "10 次测速" }).waitFor();
    await setHistory(series);
    await page.locator(".trend-head").filter({ hasText: "11 次测速" }).waitFor();
    assert.equal((await page.locator(".chart.ms path").getAttribute("d")).split("M").length, 3);
    assert.equal((await page.locator(".chart.loss path").getAttribute("d")).split("M").length, 2);
    await page.selectOption("#period", "14");
    assert.match(await page.locator(".trend-head").innerText(), /12 次测速/);
    await page.locator(".charts").press("ArrowLeft");
    assert.equal(await page.locator(".chart.ms strong").innerText(), "68.0 ms");
    await page.locator(".chart.loss .plot").hover({ position: { x: 1, y: 30 } });
    assert.equal(await page.locator(".chart.ms strong").innerText(), "60.0 ms");
    await page.selectOption("#period", "7");
    await page.emulateMedia({ colorScheme: "dark" });
    for (const width of [1340, 360]) {
      await page.setViewportSize({ width, height: 980 });
      assert(await page.locator("#table-wrap").evaluate(el => el.scrollWidth <= el.clientWidth));
      assert(await page.locator(".reading").evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth)));
      assert(await page.locator(".chart,.plans").evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth)));
      if (process.env.LATENCY_PREVIEW && width === 1340) await page.locator(".board").screenshot({
        path: process.env.LATENCY_PREVIEW.replace(/\.png$/, "-board.png")
      });
      if (process.env.LATENCY_PREVIEW) await page.screenshot({
        path: process.env.LATENCY_PREVIEW.replace(/\.png$/, "-" + width + ".png"), fullPage: true
      });
    }
    await setHistory(history);
    await page.locator(".trend-toggle").click();
    await page.setViewportSize({ width: 1200, height: 900 });
    cap = 9;
    await page.click("#run");
    await waitStatus(/本轮完成，成功 0 台，失败 1 台/);
    assert.match(await page.locator("#warning").innerText(), /未选中 中国电信/);
    assert.match(await page.locator("#meta").innerText(), /启动重试 1 次/);
    assert.equal(calls.length, 9, "站点踢掉线路后不得启动测试");
    assert.equal(bad, 0);
    await page.click("#run");
    await page.locator("#stop").click();
    await waitStatus(/已停止/);
    login = true;
    await page.click("#preview");
    await waitStatus(/登录/);
    assert.equal(context.pages().filter(p => p.url().startsWith(core.url)).length, 1);
    assert.deepEqual(errors, []);
    console.log("部署页入口、筛选、预览、双路并发、线路分批与误测拦截、排名、趋势图、套餐读取、购买链接、计划、停止与登录异常测试通过");
  } finally { await context.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
