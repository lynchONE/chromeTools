const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { BANK_OFFICIAL_LINKS, newYear2027 } = require("../coin-parser.js");
const reservation = require("../coin-reservation.js");
require("../coin-options.js");
require("../coin-outlets-ah.js");

// 编造的地区码。所有网页均由本地拦截提供，禁止向真实银行发送测试数据。
const profile = { name: "测试用户", idCard: "99000020000101008X", phone: "13800000000" };
const targets = {
  中国工商银行: "https://jnb.icbc.com.cn/ICBCCOINWEBPC/?v=1#/1/pc",
  中国农业银行: "https://eapply.abchina.com.cn/coin/coin/Index",
  交通银行: "https://apply.95559.com.cn/personbank/commemorativeOrderCoins/index.html",
  中国邮政储蓄银行: "https://pbank.psbc.com/perbank/index.html?ZmFxVGFnPXBvc3RDb2lu"
};

async function testScope() {
  const quotaUrl = "https://jnb.icbc.com.cn/ICBCCOINWEBPC/#/amountQuery";
  assert.equal(reservation.isQuotaPage(quotaUrl), true);
  assert.equal(reservation.bankForUrl(quotaUrl), "");
  const agricultural = "https://eapply.abchina.com.cn/coin/coin/";
  assert.equal(reservation.isQuotaPage(agricultural + "CoinAppointmentInfo?typeid=202307"), true);
  assert.equal(reservation.bankForUrl(agricultural + "CoinAppointmentInfo?typeid=202307"), "");
  assert.equal(reservation.bankForUrl(agricultural + "CoinSearch?typeid=202307"), "");
  assert.equal(coinOptions.remaining("网上可预约数量：15,000 枚"), 15000);
  assert.equal(coinOptions.remaining("剩余可预约量 0 张"), 0);
  assert.equal(coinOptions.remaining("剩余 8 枚，剩余 2 张", "钞"), 2);
  assert.equal(coinOptions.remaining("现场可预约数量 30，已预约数量 20，分配总额度 50"), null);
  assert.equal(coinOptions.matches("outlet", "合肥包河支行营业室（剩余3枚）", "合肥包河支行"), false);
  for (const [name, [size, total]] of Object.entries({
    中国工商银行: [89, 543000], 中国农业银行: [96, 646500], 交通银行: [33, 346000], 中国邮政储蓄银行: [109, 690500]
  })) {
    const rows = coinAnhui2027[name];
    assert.equal(rows.length, size);
    assert.equal(new Set(rows.map(r => r[0] + "/" + r[2])).size, size);
    assert.equal(rows.reduce((n, row) => n + row[4], 0), total);
  }
  assert.deepEqual(reservation.validateProfile({ name: " 测试用户 ", idCard: profile.idCard.toLowerCase(),
    phone: "138-0000-0000" }).profile, profile);
  for (const [field, invalid] of [["name", ""], ["idCard", profile.idCard.slice(0, 17) + "1"],
    ["idCard", "990000200002300011"], ["phone", "123"]]) {
    assert.equal(reservation.validateProfile({ ...profile, [field]: invalid }).field, field);
  }
  for (const bank of Object.keys(targets)) {
    assert.equal(reservation.bankForUrl(BANK_OFFICIAL_LINKS[bank].url), bank);
    assert.equal(reservation.bankForUrl(targets[bank]), bank);
    assert.equal(reservation.entryUrl(bank, "其他期次"), BANK_OFFICIAL_LINKS[bank].url);
    assert.equal(reservation.isEntryPage(reservation.entryUrl(bank, newYear2027.id)), true);
  }
  assert.equal(reservation.isEntryPage(targets.中国农业银行), false);
  assert.equal(reservation.isEntryPage(targets.交通银行 + "#/confirm"), false);
  assert.equal(reservation.isEntryPage(targets.交通银行 + "#/query"), false);
  for (const url of ["http://jnb.icbc.com.cn/ICBCCOINWEBPC/", "https://jnb.icbc.com.cn.example.org/ICBCCOINWEBPC/",
    "https://eapply.abchina.com.cn/other/", "https://pbank.psbc.com/perbank/index.html",
    targets.交通银行 + "#/query", targets.中国农业银行 + "?action=cancel", newYear2027.hsNotice]) {
    assert.equal(reservation.bankForUrl(url), "");
  }
  const url = targets.交通银行;
  const sender = { frameId: 0, tab: { id: 7 }, url, origin: new URL(url).origin };
  const record = { profiles: { a: { ...profile, gender: "男" } }, tabs: { 7: { profileId: "a", bank: "交通银行", until: Date.now() + 10000 } } };
  global.chrome = { storage: { session: { get: async key => ({ [key]: record }) } } };
  assert.deepEqual((await reservation.requestedFields(sender, ["phone", "unknown"])).values, { phone: profile.phone });
  record.tabs[7].preferences = { bank: "中国工商银行", city: "合肥市", gender: "男", province: "安徽省", outlet: "合肥包河支行营业室", quantity: "10" };
  assert.deepEqual((await reservation.requestedFields(sender, ["preferences"])).values.preferences,
    { city: "合肥市", gender: "男", province: "安徽省" });
  for (const other of [{ frameId: 1 }, { origin: "null" }, { tab: { id: 8 } },
    { url: targets.中国工商银行, origin: new URL(targets.中国工商银行).origin }]) {
    assert.equal(await reservation.requestedFields({ ...sender, ...other }, ["name"]), null);
  }
  record.tabs[7].until = Date.now() - 1;
  assert.equal(await reservation.requestedFields(sender, ["idCard"]), null);
  delete global.chrome;
}

async function testSelections(page) {
  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<form><label><input type="radio" name="sex" value="1">男</label>' +
      '<label><input type="radio" name="sex" value="2">女</label>' +
      '<label>品种<select name="coinType"><option value="">请选择</option><option>2027年贺岁币</option><option>2027年贺岁钞</option></select></label>' +
      '<label>省份<select name="province"><option value="">请选择</option><option>安徽</option></select></label>' +
      '<label>城市<select name="city" disabled><option value="">请选择</option></select></label>' +
      '<label>区县<select name="district"><option value="">请选择</option><option>包河区</option></select></label>' +
      '<label>兑换网点<select name="branch"><option value="">请选择</option><option>合肥包河支行</option>' +
      '<option value="b">合肥包河支行营业室（剩余 3 枚）</option></select></label>' +
      '<label>兑换日期<input type="date"></label><span>分配总额度 15000</span>' +
      '<label>预约数量<input type="number" id="qty"></label><input placeholder="手机验证码"><button>提交</button></form>';
    document.querySelector("[name=province]").onchange = () => setTimeout(() => {
      const city = document.querySelector("[name=city]");
      city.disabled = false;
      city.add(new Option("合肥市", "hf"));
    }, 250);
    window.submits = 0;
    document.querySelector("form").onsubmit = e => { e.preventDefault(); window.submits++; };
  });
  await page.waitForFunction(() => document.querySelector("#qty").value !== "");
  assert.deepEqual(await page.locator("form select[name]").evaluateAll(nodes => nodes.map(el => el.value)),
    ["2027年贺岁币", "安徽", "hf", "包河区", "b"]);
  assert.equal(await page.inputValue("#qty"), "3");
  assert.equal(await page.inputValue("input[type=date]"), "2027-01-06");
  assert.equal(await page.inputValue("input:checked"), "2");
  assert.equal(await page.inputValue("input[placeholder=手机验证码]"), "");
  assert.equal(await page.evaluate(() => window.submits), 0);
  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<form><div>网上可预约数量：0 枚</div><input placeholder="预约数量" id="qty" type="number"></form>';
  });
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue("#qty"), "");
  await page.evaluate(() => { document.querySelector("form div").textContent = "网上可预约数量：20 枚"; });
  await page.waitForFunction(() => document.querySelector("#qty").value);
  assert.equal(await page.inputValue("#qty"), "10");
  await page.evaluate(() => { document.querySelector("form div").textContent = "网上可预约数量：5 枚"; });
  await page.waitForFunction(() => document.querySelector("#qty").value === "5");
  await page.fill("#qty", "4");
  await page.evaluate(() => { document.querySelector("form div").textContent = "网上可预约数量：2 枚"; });
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue("#qty"), "4", "余量变化不能覆盖用户输入");
  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<select name="branch"><option value="">请选择</option>' +
      '<option value="a">合肥包河支行营业室</option><option value="b">合肥包河支行营业室</option></select><input placeholder="预约数量">';
  });
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue("select[name=branch]"), "");
  assert.equal(await page.inputValue("input[placeholder=预约数量]"), "");
  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<div class="el-form-item"><label>兑换网点</label><div class="el-select">' +
      '<input readonly role="combobox" aria-controls="places"></div></div>' +
      '<ul role="listbox" hidden id="places"><li role="option">合肥包河支行营业室</li><li role="option">合肥蜀山支行营业室</li></ul>';
    const box = document.querySelector("[role=combobox]");
    const list = document.querySelector("#places");
    box.onclick = () => { list.hidden = false; };
    list.onclick = event => { box.value = event.target.innerText; list.hidden = true; };
  });
  await page.waitForFunction(() => document.querySelector("[role=combobox]").value === "合肥包河支行营业室");
}

async function testQuotaPage(page, worker) {
  await page.goto("https://jnb.icbc.com.cn/ICBCCOINWEBPC/#/amountQuery");
  await page.evaluate(() => {
    document.body.innerHTML = '<div class="selectedClass coin-tab-item0">2027年贺岁币</div>' +
      '<p>统计截止日期：2026-12-22 19:00:00</p><input placeholder="身份证号">' +
      '<div class="el-table"><table class="el-table__header"><thead><tr><th>网点</th><th>网上已预约数量</th>' +
      '<th>网上可预约数量</th><th>现场可预约数量</th><th>分配总额度</th></tr></thead></table>' +
      '<table class="el-table__body"><tbody><tr><td>合计</td><td>300</td><td>999</td><td>20</td><td>9000</td></tr>' +
      '<tr><td>甲支行</td><td>100</td><td>0</td><td>100</td><td>200</td></tr>' +
      '<tr><td>乙支行</td><td>200</td><td>1,200</td><td>0</td><td>1400</td></tr></tbody></table></div>';
  });
  const id = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  const popup = await page.context().newPage();
  await popup.addInitScript(tab => { chrome.tabs.query = async () => [tab]; }, { id, url: page.url() });
  await popup.goto(new URL("/popup.html", worker.url()).href);
  await popup.click('[data-tab="coin"]');
  await popup.locator("#coin-quota-time").filter({ hasText: "2027年贺岁币" }).waitFor();
  assert.match(await popup.innerText("#coin-quota-time"), /19:00:00/);
  assert.deepEqual(await popup.locator("#coin-quota-rows > div").allTextContents(), ["乙支行1,200", "甲支行已约满"]);
  assert.equal(await popup.isHidden("#coin-fill-current"), true);
  assert.equal(await page.inputValue("input[placeholder=身份证号]"), "");
  await page.goto("https://eapply.abchina.com.cn/coin/coin/CoinAppointmentInfo?typeid=202307");
  await page.evaluate(() => {
    document.body.innerHTML = '<table><tr><th>地区</th><th>分配总额度</th><th>线上分配总额度</th>' +
      '<th>线下分配总额度</th></tr><tr><td>安徽省分行</td><td>646500</td><td>646500</td><td>0</td></tr></table>';
  });
  await popup.click("#coin-quota-refresh");
  await popup.locator("#coin-quota-time").filter({ hasText: "分配总额度" }).waitFor();
  assert.equal(await popup.locator("#coin-quota-rows > div").count(), 0);
  await page.evaluate(() => { document.querySelector("th:nth-child(3)").textContent = "线上可预约数量"; });
  await popup.click("#coin-quota-refresh");
  await popup.locator("#coin-quota-rows > div").filter({ hasText: "安徽省分行" }).waitFor();
  await popup.close();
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

// 分别模拟不同布局，不假定今晚各家银行正式表单的元素编号或字段顺序。
const layouts = [
  '<table><tr><th>证件号码</th><td><input id="cert"></td><th>客户姓名</th><td><input id="person"></td></tr>' +
    '<tr><th>手机号码</th><td><input id="cell"><span>获取短信验证码</span></td></tr></table>',
  '<div class="el-form-item"><label>真实姓名</label><div><input id="person"></div></div>' +
    '<div class="el-form-item"><label>身份证</label><div><input id="cert"></div></div>' +
    '<div class="el-form-item"><label>手机</label><div><input id="cell"><span>发送验证码</span></div></div>',
  '<div><input id="cell" autocomplete="tel-national"></div>' +
    '<div><input id="person" name="appointInfo.custNm"></div>' +
    '<div><input id="cert" formcontrolname="certNo"></div>',
  '<div><input id="person" aria-label="预约人姓名"></div>' +
    '<div><span id="cert-label">有效身份证件号码</span><input id="cert" aria-labelledby="cert-label"></div>' +
    '<div><label>手机号码<input id="cell" type="tel"><button>获取验证码</button></label></div>'
];

async function testLayout(page, index) {
  await page.evaluate(html => {
    document.body.innerHTML = '<form>' + html + '<input placeholder="预约数量"><input placeholder="短信验证码"></form>';
  }, layouts[index]);
  await page.waitForFunction(() => ["person", "cert", "cell"].every(id => document.getElementById(id).value));
  assert.deepEqual(await page.evaluate(() => ["person", "cert", "cell"].map(id => document.getElementById(id).value)),
    [profile.name, profile.idCard, profile.phone]);
  assert.deepEqual(await page.locator("input[placeholder]").evaluateAll(nodes => nodes.map(n => n.value)), ["", ""]);
}

async function testDelayedFields(page) {
  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<form><input id="n"><input id="d"><input id="p" readonly>' +
      '<input name="name" placeholder="币种名称"><input name="mobile" placeholder="短信动态口令">' +
      '<fieldset><legend>代办人</legend><input name="idCard"></fieldset></form>' +
      '<form><h2>预约记录查询</h2><input name="idCard"></form>';
    window.rewrites = 0;
    document.querySelector("#n").addEventListener("input", event => {
      if (++window.rewrites === 1) setTimeout(() => { event.target.value = ""; }, 60);
    });
  });
  await page.waitForTimeout(250);
  assert.ok(await page.locator("input").evaluateAll(nodes => nodes.every(n => !n.value)));
  // 只改属性，不插入新的 DOM 节点。
  await page.evaluate(() => {
    document.querySelector("#n").setAttribute("aria-label", "预约人姓名");
    document.querySelector("#d").name = "certNo";
    document.querySelector("#p").placeholder = "手机号码";
  });
  await page.waitForFunction(() => window.rewrites === 2);
  assert.equal(await page.inputValue("#n"), profile.name);
  assert.equal(await page.inputValue("#d"), profile.idCard);
  assert.equal(await page.inputValue("#p"), "");
  await page.evaluate(() => { document.querySelector("#p").readOnly = false; });
  await page.waitForFunction(() => document.querySelector("#p").value);
  await page.fill("#p", "");
  await page.evaluate(() => document.body.append("重绘"));
  await page.waitForTimeout(650);
  assert.equal(await page.inputValue("#p"), "", "不补写用户主动清空的字段");
  await page.evaluate(() => {
    const phone = document.querySelector("#p");
    phone.replaceWith(phone.cloneNode());
  });
  await page.waitForTimeout(300);
  assert.equal(await page.inputValue("#p"), "", "替换控件后也不补写用户主动清空的字段");
  assert.ok(await page.locator("input:not([id])").evaluateAll(nodes => nodes.every(n => !n.value)));

  await page.reload();
  await page.evaluate(() => {
    document.body.innerHTML = '<input name="phone"><input name="idCard">';
    window.mounts = 0;
    window.resets = 0;
    document.addEventListener("input", event => {
      if (event.target.name === "phone") {
        window.mounts++;
        event.target.replaceWith(event.target.cloneNode());
        document.querySelector("[name=phone]").value = "";
      } else {
        window.resets++;
        event.target.value = "";
      }
    });
  });
  await page.waitForFunction(() => window.mounts >= 3 && window.resets >= 2);
  await page.waitForTimeout(650);
  assert.deepEqual(await page.evaluate(() => [window.mounts, window.resets]), [3, 2]);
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
    assert.equal(await calendar.isDisabled("#reserve-sms"), true);
    await calendar.check("#reserve-start");
    await calendar.check("#reserve-sms");
    await calendar.click("#reservation-save");
    assert.match(await calendar.innerText("#reservation-status"), /选择银行/);
    assert.equal(await calendar.inputValue("#reserve-kind"), "");
    await calendar.uncheck("#reserve-start");
    assert.equal(await calendar.isChecked("#reserve-sms"), false);
    await calendar.selectOption("#reserve-gender", "女");
    await calendar.fill("#reserve-city", "合肥市");
    await calendar.selectOption("#reserve-bank", "中国工商银行");
    await calendar.selectOption("#reserve-outlets", "合肥包河支行营业室");
    assert.equal(await calendar.inputValue("#reserve-district"), "包河区");
    assert.match(await calendar.innerText("#reserve-allocation"), /15000.*非实时余量/);
    await calendar.selectOption("#reserve-kind", "币");
    await calendar.fill("#reserve-date", "2027-01-06");
    await calendar.fill("#reserve-quantity", "11");
    await calendar.click("#reservation-save");
    assert.match(await calendar.innerText("#reservation-status"), /限额/);
    await calendar.fill("#reserve-quantity", "10");
    await calendar.fill("#reserve-seconds", "0");
    await calendar.click("#reservation-save");
    assert.match(await calendar.innerText("#reservation-status"), /刷新间隔/);
    await calendar.fill("#reserve-seconds", "7");
    await calendar.click("#reservation-save");
    await calendar.locator("#reservation-status").filter({ hasText: "已加密保存" }).waitFor();
    await calendar.click("#reservation-close");
    await calendar.click("#open-reservation");
    assert.equal(await calendar.inputValue("#reserve-outlets"), "合肥包河支行营业室");
    assert.equal(await calendar.inputValue("#reserve-seconds"), "7");
    const storage = await worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
    for (const value of Object.values(profile)) assert.ok(!storage.includes(value));

    async function launchBank(bank, target) {
      if (await calendar.inputValue("#reserve-bank") !== bank) await calendar.selectOption("#reserve-bank", bank);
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
      await page.waitForURL(reservation.entryUrl(bank, newYear2027.id));
      if (page.url() !== target) await page.goto(target);
      return page;
    }
    const optionsPage = await launchBank("中国工商银行", targets.中国工商银行);
    await testSelections(optionsPage);
    await testQuotaPage(optionsPage, worker);
    await optionsPage.close();
    let last;
    for (const [bank, target] of Object.entries(targets)) {
      await calendar.bringToFront();
      await calendar.click("#open-reservation");
      if (!last) {
        await calendar.fill("#reserve-quantity", "");
        await calendar.fill("#reserve-city", "");
        await calendar.fill("#reserve-date", "");
        await calendar.selectOption("#reserve-kind", "");
        await calendar.selectOption("#reserve-gender", "");
      }
      const page = await launchBank(bank, target);
      await mount(page);
      await verifyFilled(page);
      await testLayout(page, Object.keys(targets).indexOf(bank));
      if (bank === "中国农业银行") {
        await page.goto("https://eapply.abchina.com.cn/coin/coin/CoinSearch?typeid=202307");
        await mount(page);
        await page.waitForTimeout(350);
        assert.equal(await page.inputValue("#cert"), "", "农行查询修改页面不能收到身份证号");
        assert.equal(await page.inputValue("#cell"), "");
      }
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
    await testDelayedFields(last);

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
    await popup.locator("#coin-fill-status").filter({ hasText: "本页未启用" }).waitFor();
    assert.equal(await manual.inputValue("#cell"), "");
    await popup.click("#coin-fill-current");
    await manual.waitForFunction(() => document.querySelector("#cell").value);
    assert.equal(await manual.inputValue("#person"), "已填写");
    assert.equal(await manual.inputValue("#cert"), profile.idCard);
    await popup.locator("#coin-fill-status").filter({ hasText: "核对三项" }).waitFor();
    assert.doesNotMatch(await popup.innerText("#coin-fill-status"), /已填写|990000|138000/);
    await manual.fill("#cell", "");
    await popup.click("#coin-fill-current");
    await manual.waitForFunction(() => document.querySelector("#cell").value);
    assert.equal(await manual.inputValue("#cell"), profile.phone);
    await last.reload();
    await mount(last);
    await manual.evaluate(() => document.body.innerHTML = '<input name="name"><input name="name"><input name="phone">');
    await manual.waitForFunction(() => document.querySelector("[name=phone]").value);
    assert.deepEqual(await manual.locator("[name=name]").evaluateAll(nodes => nodes.map(node => node.value)), ["", ""]);
    await popup.reload();
    await popup.click('[data-tab="coin"]');
    await popup.locator("#coin-fill-status").filter({ hasText: "请检查姓名、身份证号" }).waitFor();
    await last.waitForFunction(() => document.querySelector("#cert").value);
    assert.equal(await last.inputValue("#cert"), profile.idCard, "新增授权后原页仍可独立填写");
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
