const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const core = require("../latency-core.js");

// 仅模拟部署页可见控件，不访问实际商家，不发出真实测速或下单请求。
function fixture() {
  const choices = {
    SG: ["新加坡 ARM", "月抛 ARM", "无关机器"],
    JP: ["东京二号", "东京三号 ARM", "东京四号 ARM"]
  };
  const cards = document.querySelector("#cards");
  const panel = document.querySelector("#config");
  const search = document.querySelector("input");
  let region = "SG";
  function select(b) {
    for (const x of b.parentElement.children) x.classList.toggle("border-blue-600", x === b);
    panel.innerHTML = '<div><h3>选择配置</h3></div><div>所属商家 #12345678</div><button>测试延迟</button><div><button><h4>误点套餐 ARM</h4></button></div>';
    panel.lastElementChild.querySelector("button").onclick = () => window.badClick();
    panel.querySelector("button").onclick = e => {
      e.target.innerText = "取消";
      const box = document.createElement("div");
      panel.insertBefore(box, panel.lastElementChild);
      box.innerHTML = '<div><button class="border-blue-600">香港</button><button class="border-blue-600">中国电信</button><button>中国移动</button><button>中国联通</button><button class="border-blue-600">中国电信</button></div><div><input placeholder="自定义代码 (逗号分隔)"><button>开始测试</button></div>';
      const opts = [...box.firstChild.querySelectorAll("button")];
      for (const option of opts) option.onclick = () => {
        for (const o of opts) if (o.innerText === option.innerText) o.classList.toggle("border-blue-600");
      };
      box.lastChild.querySelector("button").onclick = async e => {
        const start = e.target;
        const lines = [...new Set(opts.filter(o => o.classList.contains("border-blue-600")).map(o => o.innerText))];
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
      item.innerHTML = "<h4>" + name + '</h4><span>#12345678</span><div class="inline-flex">' +
        (name === "东京二号" ? "ARM" : "PODMAN") + "</div><p>描述 ARM</p>";
      item.onclick = () => select(item);
      cards.append(item);
    }
    select(cards.firstChild);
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
    let concurrent = 0, peak = 0, bad = 0, login = false, partial = false;
    await context.exposeFunction("badClick", () => { bad++; });
    await context.exposeFunction("startProbe", async (host, lines) => {
      calls.push({ host, lines });
      concurrent++;
      peak = Math.max(peak, concurrent);
      await new Promise(resolve => setTimeout(resolve, 1800));
      concurrent--;
      return partial;
    });
    const html = '<!doctype html><meta charset="utf-8"><h2>新建实例</h2><section><input placeholder="搜索母鸡/套餐/Tag 关键字..."><button id="region-SG">新加坡</button><button id="region-JP">日本</button><div id="noMatch" hidden>没有找到相关地区</div></section><div><div><div><h3>选择母鸡</h3></div></div><div id="cards"></div></div><section id="config"></section><script>(' + fixture.toString() + ')()</script>';
    await context.route(/^https?:/, route => route.request().url().startsWith(core.url)
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: login ? '<input type="password">' : html })
      : route.abort());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const site = await context.newPage();
    await site.goto(new URL("/popup.html", worker.url()).href);
    assert.equal(await site.getByRole("link", { name: "延迟榜" }).getAttribute("href"), "latency.html");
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
    await page.fill('[name="keywords"]', "ARM");
    await page.fill('[name="exclude"]', "月抛");
    await page.fill('[name="limit"]', "3");
    await page.click("#choose");
    await page.locator('#line-list input[value="中国联通"]').uncheck();
    await page.click("#confirm");
    await page.click("#preview");
    await waitStatus(/已匹配 3 台/);
    assert.equal(calls.length, 0);
    assert.deepEqual(await worker.evaluate(key => chrome.storage.local.get(key), core.keys.config), {});
    await page.click("#run");
    await waitStatus(/本轮完成/);
    assert.equal(peak, 2);
    assert.deepEqual(calls.map(c => c.host).sort(), ["新加坡 ARM", "东京二号", "东京三号 ARM"].sort());
    for (const call of calls) assert.deepEqual(call.lines.sort(), ["中国电信", "中国移动"].sort());
    assert.equal(bad, 0);
    assert.equal(await page.locator("#ranking button").count(), 3);
    assert.match(await page.locator("#ranking").innerText(), /149.9 ms/);
    await page.locator("#ranking button").first().click();
    assert.match(await page.locator(".breakdown:visible").innerText(), /丢包 20.0%/);
    await page.selectOption("#probe", "中国移动");
    assert.match(await page.locator("#ranking").innerText(), /46.9 ms/);
    assert.equal(await site.locator("#qp-latency-open").count(), 1);
    assert.equal(context.pages().filter(p => p.url().startsWith(core.url)).length, 1);
    if (process.env.LATENCY_PREVIEW) await page.screenshot({ path: process.env.LATENCY_PREVIEW, fullPage: true });
    await page.setViewportSize({ width: 360, height: 740 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.locator('[name="enabled"]').check();
    await page.click("#save");
    await page.locator("#schedule").filter({ hasText: /08:00/ }).waitFor();
    const alarm = await worker.evaluate(() => chrome.alarms.get("quiet-play:latency"));
    assert(alarm.scheduledTime > Date.now());
    // 在隔离配置中唤醒真实闹钟，模拟刚错过一个时间点，第二条线路未返回。
    partial = true;
    const due = await worker.evaluate(async keys => {
      const cfg = (await chrome.storage.local.get(keys.config))[keys.config];
      const now = new Date(Date.now() + 28800000).toISOString().slice(11, 16);
      const index = now < "10:00" ? 0 : now < "16:00" ? 1 : 2;
      cfg.times = ["00:00", "10:00", "16:00"];
      cfg.times[index] = now;
      cfg.limit = 1;
      cfg.timeout = 10;
      await chrome.storage.local.set({ [keys.config]: cfg, [keys.slot]: "" });
      await chrome.alarms.create("quiet-play:latency", { when: Date.now() + 150 });
      return index;
    }, core.keys);
    await page.locator("#stop").waitFor();
    await waitStatus(/本轮完成/);
    const state = await worker.evaluate(keys => chrome.storage.local.get(Object.values(keys)), core.keys);
    const last = state[core.keys.history].at(-1);
    assert.equal(last.slot, due);
    assert.equal(last.values["中国电信"].loss, 20);
    assert.equal(last.values["中国移动"], null);
    assert.equal(state[core.keys.run].issues.length, 1);
    assert.equal(calls.length, 4);
    partial = false;
    await page.reload();
    await page.locator('[name="enabled"]:checked').waitFor();
    await page.locator('[name="enabled"]').uncheck();
    await page.click("#save");
    await page.locator("#schedule").filter({ hasText: /未开启/ }).waitFor();
    await page.click("#run");
    await page.locator("#stop").click();
    await waitStatus(/已停止/);
    login = true;
    await page.click("#preview");
    await waitStatus(/登录/);
    assert.equal(context.pages().filter(p => p.url().startsWith(core.url)).length, 1);
    assert.deepEqual(errors, []);
    console.log("部署页入口、筛选、预览、双路并发、线路选择、排名、计划、停止与登录异常测试通过");
  } finally { await context.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
