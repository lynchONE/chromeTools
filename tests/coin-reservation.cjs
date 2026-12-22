const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { BANK_OFFICIAL_LINKS, newYear2027 } = require("../coin-parser.js");
const reservation = require("../coin-reservation.js");

// 编造的地区码。所有网页均由本地拦截提供，禁止向真实银行发送测试数据。
const profile = { name: "测试用户", idCard: "99000020000101008X", phone: "13800000000" };
const targets = {
  中国工商银行: "https://jnb.icbc.com.cn/ICBCCOINWEBPC/?v=1#/1/pc",
  中国农业银行: "https://eapply.abchina.com.cn/coin/coin/Index",
  交通银行: "https://apply.95559.com.cn/personbank/commemorativeOrderCoins/index.html",
  中国邮政储蓄银行: "https://pbank.psbc.com/perbank/index.html?ZmFxVGFnPXBvc3RDb2lu"
};

async function testScope() {
  assert.deepEqual(reservation.validateProfile({ name: " 测试用户 ", idCard: profile.idCard.toLowerCase(),
    phone: "138-0000-0000" }).profile, profile);
  for (const [field, invalid] of [["name", ""], ["idCard", profile.idCard.slice(0, 17) + "1"],
    ["idCard", "990000200002300011"], ["phone", "123"]]) {
    assert.equal(reservation.validateProfile({ ...profile, [field]: invalid }).field, field);
  }
  for (const bank of Object.keys(targets)) {
    assert.equal(reservation.bankForUrl(BANK_OFFICIAL_LINKS[bank].url), bank);
    assert.equal(reservation.bankForUrl(targets[bank]), bank);
  }
  for (const url of ["http://jnb.icbc.com.cn/ICBCCOINWEBPC/", "https://jnb.icbc.com.cn.example.org/ICBCCOINWEBPC/",
    "https://eapply.abchina.com.cn/other/", "https://pbank.psbc.com/perbank/index.html",
    targets.交通银行 + "#/query", targets.中国农业银行 + "?action=cancel", newYear2027.hsNotice]) {
    assert.equal(reservation.bankForUrl(url), "");
  }
  const url = targets.交通银行;
  const sender = { frameId: 0, tab: { id: 7 }, url, origin: new URL(url).origin };
  const record = { bank: "交通银行", tabId: 7, profile, until: Date.now() + 10000 };
  global.chrome = { storage: { session: { get: async key => ({ [key]: record }) } } };
  assert.deepEqual((await reservation.requestedFields(sender, ["phone", "unknown"])).values, { phone: profile.phone });
  for (const other of [{ frameId: 1 }, { origin: "null" }, { tab: { id: 8 } },
    { url: targets.中国工商银行, origin: new URL(targets.中国工商银行).origin }]) {
    assert.equal(await reservation.requestedFields({ ...sender, ...other }, ["name"]), null);
  }
  record.until = Date.now() - 1;
  assert.equal(await reservation.requestedFields(sender, ["idCard"]), null);
  delete global.chrome;
}

const form = '<form><label>预约人姓名<input id="person" placeholder="与身份证一致"></label>' +
  '<div><label for="cert">证件号码</label><input id="cert" maxlength="18"></div>' +
  '<div class="form-item"><input type="tel" name="mobileNo" id="cell"><button type="button">获取验证码</button></div>' +
  '<input placeholder="手机验证码"><input autocomplete="one-time-code" name="phone">' +
  '<input type="password" name="userName"><input style="display:none" name="idCard">' +
  '<input readonly name="phone"><input disabled name="name"><input placeholder="代办人姓名">' +
  '<input placeholder="身份证号后4位"><input placeholder="网点名称" name="name">' +
  '<input placeholder="预约数量"><button>提交预约</button></form>';

async function mount(page) {
  await page.evaluate(html => {
    window.events = [];
    for (const type of ["input", "change", "click", "submit"]) {
      document.addEventListener(type, e => {
        window.events.push(type + "/" + e.target.id);
        if (type === "submit") e.preventDefault();
      });
    }
    document.body.innerHTML = html;
  }, form);
}

async function verifyFilled(page) {
  await page.waitForFunction(() => document.querySelector("#cell").value);
  assert.deepEqual(await page.locator("input").evaluateAll(inputs => inputs.map(i => i.value)),
    [profile.name, profile.idCard, profile.phone, ...Array(10).fill("")]);
  assert.deepEqual(await page.evaluate(() => window.events),
    ["input/person", "change/person", "input/cert", "change/cert", "input/cell", "change/cell"]);
}

async function testExtension() {
  const root = path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    headless: true, executablePath: process.env.CHROMIUM_PATH,
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(10000);
    await context.route(/^https?:/, route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html><body>模拟预约页</body>" })
      : route.abort());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    await worker.evaluate(async banks => {
      await chrome.storage.local.set({
        "quiet-play:coins:settings": { province: "安徽省", enabled: false },
        "quiet-play:coins:data": {
          lastCheckDate: coinParser.todayYmd(), lastCheckedAt: Date.now(), unreadIds: [],
          items: [{ id: "pbc-2026-31", category: "ordinary", name: "2027年贺岁普通纪念币和纪念钞",
            shortName: "2027贺岁", reserveStart: "2026-12-22", reserveEnd: "2026-12-23",
            issueDate: "2027-01-05", limitPerPerson: "10枚", bankMap: { 安徽省: [...banks, "徽商银行"] } }]
        }
      });
    }, Object.keys(targets));
    const calendar = await context.newPage();
    const errors = [];
    context.on("weberror", error => errors.push(error.error().message));
    await calendar.goto(new URL("/coin-calendar.html#reservation", worker.url()).href);
    await calendar.locator("#reservation").waitFor();
    assert.match(await calendar.innerText("#reservation-schedule"), /安徽省.*22:00.*22:30/s);
    assert.equal(await calendar.getAttribute("#reservation-schedule a", "href"), newYear2027.hsNotice);
    assert.equal(await calendar.locator(".province-highlight .bank-link").count(), 5);
    assert.equal(await calendar.locator(".province-highlight .bank-link").last().getAttribute("href"), newYear2027.hsNotice);
    assert.deepEqual(await calendar.locator("#reserve-bank option").allTextContents(), ["请选择承办银行", ...Object.keys(targets)]);
    await calendar.click("#reservation-save");
    assert.match(await calendar.innerText("#reservation-status"), /姓名/);
    for (const key of Object.keys(profile)) await calendar.fill("#reserve-" + key, profile[key]);
    await calendar.click("#reservation-save");
    await calendar.locator("#reservation-mask").waitFor();
    assert.match(await calendar.innerText("#reservation-mask"), /008X.*0000/);
    assert.equal(await calendar.inputValue("#reserve-idCard"), "");
    assert.ok(!(await calendar.innerText("#reservation")).includes(profile.idCard));
    const storage = await worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
    for (const value of Object.values(profile)) assert.ok(!storage.includes(value));

    let last;
    for (const [bank, target] of Object.entries(targets)) {
      await calendar.bringToFront();
      if (last) await calendar.click("#open-reservation");
      await calendar.selectOption("#reserve-bank", bank);
      if (bank === "交通银行") assert.equal(await calendar.getAttribute("#reservation-route a:last-child", "href"), "https://www.bankcomm.com/");
      if (bank === "中国邮政储蓄银行") assert.equal(await calendar.getAttribute("#reservation-route a:last-child", "href"), newYear2027.psbcNotice);
      // Chromium 有时会在 Playwright 接管新标签页之前导航。先让本地拦截器就绪，
      // 再放行日历实际调用的 tabs.update，避免断网模式下进入浏览器错误页。
      await calendar.evaluate(() => {
        const update = chrome.tabs.update.bind(chrome.tabs);
        const ready = new Promise(resolve => { window.allowNavigation = resolve; });
        chrome.tabs.update = async (...args) => {
          chrome.tabs.update = update;
          await ready;
          return update(...args);
        };
      });
      const [page] = await Promise.all([context.waitForEvent("page"), calendar.click("#reservation-launch")]);
      await page.waitForLoadState();
      await calendar.evaluate(() => window.allowNavigation());
      await page.waitForURL(BANK_OFFICIAL_LINKS[bank].url);
      if (page.url() !== target) await page.goto(target);
      await mount(page);
      await verifyFilled(page);
      last = page;
    }
    await last.fill("#cell", "");
    await last.evaluate(() => document.body.append("更新"));
    await last.waitForTimeout(250);
    assert.equal(await last.inputValue("#cell"), "");
    await last.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.srcdoc = '<label>身份证号<input name="idCard"></label>';
      document.body.append(frame);
    });
    assert.equal(await last.frameLocator("iframe").locator("input").inputValue(), "");

    // 独立打开同一银行也没有权限。模拟从该标签页弹出扩展并主动指定它。
    const manual = await context.newPage();
    await manual.goto(targets.中国邮政储蓄银行);
    await mount(manual);
    await manual.fill("#person", "已填写");
    const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
    const popup = await context.newPage();
    await popup.addInitScript(tab => { chrome.tabs.query = async () => [tab]; }, { id: tabId, url: manual.url() });
    await popup.goto(new URL("/popup.html", worker.url()).href);
    await popup.click('[data-tab="coin"]');
    assert.equal(await manual.inputValue("#cell"), "");
    await popup.click("#coin-fill-current");
    await manual.waitForFunction(() => document.querySelector("#cell").value);
    assert.equal(await manual.inputValue("#person"), "已填写");
    assert.equal(await manual.inputValue("#cert"), profile.idCard);
    await manual.fill("#cell", "");
    await popup.click("#coin-fill-current");
    await manual.waitForFunction(() => document.querySelector("#cell").value);
    assert.equal(await manual.inputValue("#cell"), profile.phone);
    await last.reload();
    await mount(last);
    await manual.evaluate(() => document.body.innerHTML = '<input name="name"><input name="name"><input name="phone">');
    await manual.waitForFunction(() => document.querySelector("[name=phone]").value);
    assert.deepEqual(await manual.locator("[name=name]").evaluateAll(nodes => nodes.map(node => node.value)), ["", ""]);
    assert.equal(await last.inputValue("#cert"), "");
    await calendar.bringToFront();
    await calendar.click("#open-reservation");
    await calendar.click("#reservation-clear");
    await calendar.locator("#reserve-name").waitFor();
    assert.equal(await worker.evaluate(() => coinReservation.read()), undefined);
    await mount(manual);
    await manual.waitForTimeout(250);
    assert.equal(await manual.inputValue("#cert"), "");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

testScope().then(testExtension).then(() => console.log("纪念币四家银行模拟填表、资料保护和手动填入测试通过。"))
  .catch(error => { console.error(error); process.exitCode = 1; });
