const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { newYear2027 } = require("../coin-parser.js");
const reservation = require("../coin-reservation.js");

// 虚构资料，仅运行在禁网的临时浏览器中。用键盘操作封闭的面板，不向网页开放内部节点。
const one = { name: "甲测试", idCard: "99000020000101008X", phone: "13800000000" };
const two = { name: "乙测试", idCard: "990000199902020095", phone: "13900000001" };
const bank = "中国工商银行";
const abc = "中国农业银行";
const mock = '<div class="city-item">2027年贺岁币 2026-12-22 22:00:00<div class="book-nostart-btn">未开始</div></div>';
const farm = '<div id="list"><div class="main"><div class="header-text">2027年贺岁纪念币</div>' +
  '<div class="main-box-desc">线上发行时间：2026年12月22日22点至23日24点。</div>' +
  '<div class="main-box-button-group"><div class="basic-button">预约</div></div></div></div>';
async function run() {
  const root = path.resolve(__dirname, "..");
  const ctx = await chromium.launchPersistentContext("", {
    headless: true, executablePath: process.env.CHROMIUM_PATH, viewport: { width: 1200, height: 760 },
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    ctx.setDefaultTimeout(5500);
    const errors = [];
    ctx.on("weberror", event => errors.push(event.error().message));
    await ctx.route(/^https?:/, route => route.request().isNavigationRequest() ?
      route.fulfill({ contentType: "text/html; charset=utf-8", body: "<body>" +
        (route.request().url().includes("icbc") ? mock : farm) + "</body>" }) : route.abort());
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const calendar = await ctx.newPage();
    await calendar.goto(new URL("/coin-calendar.html#reservation", worker.url()).href);
    const read = () => calendar.evaluate(() => coinReservation.read());
    async function waitForTab(id, check) {
      const end = Date.now() + 5500;
      while (Date.now() < end) {
        const tab = (await read()).tabs[id];
        if (tab && check(tab)) return;
        await calendar.waitForTimeout(60);
      }
      assert.fail("未等到预约面板设置生效");
    }
    const save = (person, name, id, options) => calendar.evaluate(({ person, name, id, options }) =>
      coinReservation.save(person, name, id, options), { person, name, id, options });
    const newTab = async () => {
      const page = await ctx.newPage();
      await page.bringToFront();
      const id = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
      const host = page.locator("#quiet-play-coin-assistant");
      return { page, id, host };
    };
    async function keys(page, ...keys) {
      for (const key of keys) await page.keyboard.press(key);
    }
    const a = await newTab();
    await worker.evaluate(() => { coinParser.newYear2027.coinAt = Date.now() + 180000; });
    const prefs = { bank, issue: newYear2027.id, gender: "女", province: "安徽省", city: "合肥市",
      outlet: "合肥包河支行营业室", quantity: "10", kind: "币", autoStart: true };
    const first = await save(one, bank, a.id, prefs);
    await worker.evaluate(async () => {
      const record = await coinReservation.read();
      Object.values(record.tabs)[0].plan.refreshes = 4;
      await chrome.storage.session.set({ [coinReservation.key]: record });
    });
    let loads = 0;
    a.page.on("load", () => loads++);
    await a.page.goto(reservation.entryUrl(bank, newYear2027.id));
    await a.host.waitFor();
    await waitForTab(a.id, tab => tab.plan.doc);
    await a.page.waitForTimeout(350);
    assert.equal(await a.host.evaluate(el => el.shadowRoot), null);
    assert.doesNotMatch(await a.page.content(), /990000|138000|甲测试/);
    await keys(a.page, "Tab", "Tab", "Enter");
    await a.page.waitForTimeout(250);
    const expanded = await a.host.boundingBox();
    assert.doesNotMatch(await a.page.content(), /990000|138000|甲测试/);
    await keys(a.page, "Enter");
    await a.page.waitForTimeout(100);
    assert.ok(expanded.height > (await a.host.boundingBox()).height, "完整资料可以查看和隐藏");
    await keys(a.page, "Tab", "Tab", "Tab", "Enter");
    await waitForTab(a.id, tab => tab.plan.paused);
    const second = await save(two, "", null, { bank: abc, gender: "男", kind: "", quantity: "3", issue: newYear2027.id });
    assert.notEqual(second.selected, first.selected);
    assert.equal(second.tabs[a.id].profileId, first.selected);
    assert.equal(second.tabs[a.id].plan.locked, false);
    assert.equal(Object.keys(second.profiles).length, 2);
    assert.ok(!("bank" in second.profiles[second.selected]));
    await calendar.reload();
    if (!await calendar.isVisible("#reservation")) await calendar.click("#open-reservation");
    await calendar.locator("#reservation-mask").waitFor();
    assert.equal(await calendar.locator("#reservation-mask option").count(), 2);
    await calendar.selectOption("#reservation-mask", first.selected);
    await calendar.waitForFunction(() => document.querySelector("#reserve-gender").value === "女");
    await calendar.click("#reservation-edit");
    await calendar.locator("#reserve-name").waitFor();
    assert.equal(await calendar.inputValue("#reserve-gender"), "");
    for (const [name, value] of Object.entries(two)) await calendar.fill("#reserve-" + name, value);
    await calendar.selectOption("#reserve-gender", "男");
    await calendar.click("#reservation-save");
    await calendar.locator("#reservation-status").filter({ hasText: "已加密保存" }).waitFor();
    assert.equal(Object.keys((await read()).profiles).length, 2, "同一证件更新时不重复添加");
    const b = await newTab();
    await b.page.goto(reservation.entryUrl(abc, newYear2027.id));
    await b.host.waitFor();
    await b.page.waitForTimeout(350);
    assert.equal((await read()).tabs[b.id], undefined);
    await keys(b.page, "Tab", "Tab", "Tab", "End");
    await waitForTab(b.id, tab => tab.profileId);
    assert.equal((await read()).tabs[b.id].profileId, second.selected);
    await b.page.waitForTimeout(200);
    await keys(b.page, "ArrowUp");
    await waitForTab(b.id, tab => tab.profileId === first.selected);
    assert.equal((await read()).tabs[b.id].preferences.quantity, "3");
    await b.page.waitForTimeout(200);
    await keys(b.page, "Tab", "Tab", "Enter");
    await waitForTab(b.id, tab => tab.plan?.manual);
    assert.equal((await read()).tabs[b.id].plan.kind, "");
    await a.page.bringToFront();
    await a.page.waitForTimeout(300);
    assert.equal((await read()).tabs[a.id].plan.paused, true);
    await a.page.keyboard.press("Enter");
    await waitForTab(a.id, tab => !tab.plan.paused);
    await a.page.waitForTimeout(250);
    await keys(a.page, "Shift+Tab", "End");
    await waitForTab(a.id, tab => tab.profileId === second.selected);
    assert.equal((await read()).tabs[a.id].preferences.outlet, prefs.outlet);
    await a.page.waitForTimeout(250);
    await keys(a.page, "Tab", "Tab", "Control+a", "2", "Enter");
    await waitForTab(a.id, tab => tab.plan.seconds === 2);
    assert.equal((await read()).tabs[b.id].plan.seconds, 15);
    await a.page.waitForEvent("load", { timeout: 6000 });
    assert.equal(loads, 2);
    await waitForTab(a.id, tab => tab.plan.refreshes === 5);
    assert.equal((await read()).tabs[a.id].profileId, second.selected);
    for (const [tab, person, gender] of [[a, two, "男"], [b, one, "女"]]) {
      await tab.page.evaluate(() => { document.body.innerHTML =
        '<form><label>姓名<input id="name"></label><label>身份证号<input id="idCard"></label>' +
        '<label>手机号码<input id="phone"></label><label>性别<select id="gender"><option value="">请选择</option>' +
        '<option>男</option><option>女</option></select></label></form>'; });
      await tab.page.waitForFunction(() => document.querySelector("#phone")?.value, null, { polling: 100 });
      for (const field of Object.keys(person)) assert.equal(await tab.page.inputValue("#" + field), person[field]);
      assert.equal(await tab.page.inputValue("#gender"), gender);
      assert.equal((await read()).tabs[tab.id].plan.locked, true);
    }
    await b.page.evaluate(() => {
      document.querySelector("form").insertAdjacentHTML("beforeend",
        '<label>预约品种<select name="coinType"><option value="">请选择</option>' +
        '<option>贺岁币</option><option>贺岁钞</option></select></label>' +
        '<span>可预约数量：1 枚，剩余 2 张</span><input placeholder="预约数量" id="qty">');
    });
    await b.page.waitForTimeout(350);
    assert.equal(await b.page.inputValue("#qty"), "");
    await b.page.bringToFront();
    await b.page.press("[name=coinType]", "End");
    await b.page.waitForFunction(() => document.querySelector("#qty").value === "2", null, { polling: 100 });
    await calendar.evaluate(id => coinReservation.remove(id), first.selected);
    const final = await read();
    assert.equal(final.tabs[b.id], undefined);
    assert.equal(final.tabs[a.id].profileId, second.selected);
    assert.deepEqual(errors, []);
    console.log("预约人跨银行选择、标签页隔离、暂停继续、第五次刷新、表单停刷、独立删除测试通过");
  } finally {
    await ctx.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
