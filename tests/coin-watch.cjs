const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { newYear2027 } = require("../coin-parser.js");
const reservation = require("../coin-reservation.js");
const entryUrl = bank => reservation.entryUrl(bank, newYear2027.id);

// 根据 12 月 22 日四行实际入口的可见文字、按钮编号和卡片结构复现。所有网络均拦截。
const icbc = "中国工商银行";
const postal = "中国邮政储蓄银行";
const abc = "中国农业银行";
const comm = "交通银行";
const fixtures = {
  [abc]: '<div id="list">选择纪念币发行产品' + ["币", "钞"].map(kind =>
    '<div class="main"><div class="title"><div class="header-text">2027年贺岁纪念' + kind + '</div></div>' +
    '<div class="main-box"><div class="main-box-desc">线上发行时间：2026年12月22日22点' +
    (kind === "币" ? "" : "30分") + '至23日24点。安徽省</div><div class="main-box-button-group">' +
    '<div class="basic-button" id="农行' + kind + '">预约</div><div class="basic-button">查询/修改</div>' +
    '<div class="basic-button">网点查询</div></div></div></div>').join("") + '</div>',
  [comm]: '<nav>纪念币/钞预约 查询/修改/撤销已有预约 预约兑换进度表</nav>' + ["币", "钞"].map(kind =>
    '<section><h3>2027年贺岁' + (kind === "币" ? "普通" : "") + '纪念' + kind + '预约</h3>' +
    '<span>预约开始时间:</span> 2026年12月22日 22:' + (kind === "币" ? "00" : "30") +
    '<div>本批次可兑换地区：安徽省</div><button disabled id="交行' + kind + '"><span>预约</span></button>' +
    '<button>预约查询</button></section>').join(""),
  [icbc]: '<button>预约申请</button><div class="city-item">2027年贺岁币' +
    '<div class="city-box">预约时间：2026-12-22 22:00:00<div>倒计时：00:00:01</div>' +
    '<div id="coin" class="book-nostart-btn">未开始</div></div></div>' +
    '<div class="city-item">2027年贺岁钞 2026-12-22 22:30:00<div class="book-start-btn">立即预约</div></div>',
  [postal]: '<ul><li>预约入口</li><li>信息录入</li><li>预约成功</li></ul><form><ul>' +
    '<li>2027年贺岁普通纪念币</li><li>预约时间：2026/12/22 22:00 - 2026/12/23 24:00</li>' +
    '<li><button type="button" id="201949_coinOrder">我要预约</button></li>' +
    '<li>2027年贺岁纪念钞</li><li>预约时间：2026/12/22 22:30 - 2026/12/23 24:00</li>' +
    '<li><input type="button" id="201950_coinOrder" value="我要预约"></li></ul></form>'
};
const form = '<form><label>姓名<input id="name"></label><label>身份证号<input id="idCard"></label>' +
  '<label>手机号<input id="phone"></label><input placeholder="短信验证码" id="otp">' +
  '<button type="button" id="sms">获取短信验证码</button><button type="submit">提交预约</button></form>';
const welcome = '<div id="zhezhaoDiv"><iframe style="position:absolute;z-index:-1"></iframe></div>' +
  '<section class="pop-box_top" role="dialog"><h3>温馨提示</h3><ul><li>请务必使用有效期内的第二代居民身份证预约兑换' +
  '2027年贺岁普通纪念币和纪念钞，并提前将预约设备的系统时间校准为北京时间。需经中国人民银行核查。' +
  '如您的预约通过核查，则您预约成功。</li></ul><button class="pop-search1" id="yesBtn">同意并继续</button>' +
  '<button class="pop-search1" id="noBtn">不同意退出</button></section>';

async function run() {
  const root = path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    headless: true, executablePath: process.env.CHROMIUM_PATH,
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    await context.route(/^https?:/, route => {
      const req = route.request();
      const bank = Object.keys(fixtures).find(name => entryUrl(name).split("#")[0] === req.url());
      if (!bank || !req.isNavigationRequest()) return route.abort();
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: "<body>" + fixtures[bank] +
        '<script>window.log=[]; document.onclick=e=>log.push(e.target.id || "其他");' +
        'document.onsubmit=e=>{ e.preventDefault(); log.push("提交"); };</script></body>' });
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const errors = [];
    context.on("weberror", event => errors.push(event.error().message));
    context.setDefaultTimeout(8000);
    const calendar = await context.newPage();
    await calendar.goto(new URL("/coin-calendar.html", worker.url()).href);
    async function waitForPlan(id, check) {
      const end = Date.now() + 8000;
      while (Date.now() < end) {
        const plan = await calendar.evaluate(async id => (await coinReservation.read()).tabs[id]?.plan, id);
        if (plan && check(plan)) return;
        await calendar.waitForTimeout(60);
      }
      assert.fail("未等到预期的定时预约状态");
    }
    async function open(bank, kind, ms, autoSms = true, seconds = 2, noteMs = 60000) {
      const page = await context.newPage();
      page.setDefaultTimeout(6500);
      await page.bringToFront();
      const id = await worker.evaluate(async ({ kind, ms, noteMs }) => {
        coinParser.newYear2027[kind === "钞" ? "noteAt" : "coinAt"] = Date.now() + ms;
        if (!kind) coinParser.newYear2027.noteAt = Date.now() + noteMs;
        return (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id;
      }, { kind, ms, noteMs });
      await calendar.evaluate(({ bank, kind, id, autoSms, seconds }) => coinReservation.save(
        { name: "测试用户", idCard: "99000020000101008X", phone: "13800000000" }, bank, id,
        { bank, issue: "pbc-2026-31", kind, quantity: "10", autoStart: true, autoSms, seconds }), { bank, kind, id, autoSms, seconds });
      let loads = 0;
      page.on("load", () => loads++);
      await page.goto(entryUrl(bank));
      const plan = () => worker.evaluate(async id => (await coinReservation.read()).tabs[id]?.plan, id);
      await waitForPlan(id, plan => plan.doc);
      return { page, id, plan, loads: () => loads, log: () => page.evaluate(() => window.log) };
    }
    const a = await open(icbc, "币", 300);
    const b = await open(postal, "钞", 2500, false, 5);
    await b.page.waitForTimeout(400);
    assert.deepEqual(await b.log(), [], "邮储两个按钮提前可见，不能抢先点击");
    assert.equal((await b.plan()).locked, false);
    if (a.loads() < 2) await a.page.waitForEvent("load");
    await a.page.evaluate(() => {
      const target = document.querySelector("#coin");
      target.className = "book-start-btn";
      target.textContent = "立即预约";
    });
    await a.page.waitForFunction(() => window.log?.length, null, { polling: 100 });
    assert.deepEqual(await a.log(), ["coin"]);
    assert.equal((await a.plan()).locked, true);
    assert.equal((await a.plan()).refreshes, 1);
    await a.page.evaluate(html => { document.body.innerHTML = html; }, form.replace("</form>",
      '<span id="stock">可预约数量：0 枚</span><input id="qty" placeholder="预约数量" type="number"></form>'));
    await a.page.waitForFunction(() => document.querySelector("#phone").value, null, { polling: 100 });
    await a.page.waitForTimeout(400);
    assert.deepEqual(await a.log(), ["coin"], "余量为零时不能发送短信");
    await a.page.evaluate(() => { document.querySelector("#stock").textContent = "可预约数量：3 枚"; });
    await a.page.waitForFunction(() => window.log.includes("sms"), null, { polling: 100 });
    assert.equal(await a.page.inputValue("#qty"), "3");
    assert.equal(await a.page.inputValue("#otp"), "");
    await a.page.fill("#otp", "000000");
    await b.page.waitForFunction(() => window.log.length, null, { polling: 100 });
    assert.deepEqual(await b.log(), ["201950_coinOrder"]);
    assert.equal((await b.plan()).locked, true);
    const ag = await open(abc, "钞", 1400);
    const bc = await open(comm, "币", 200);
    assert.match(ag.page.url(), /CoinIssuesDistribution\?typeid=202307$/);
    assert.match(bc.page.url(), /#\/order$/);
    await ag.page.evaluate(() => history.replaceState({}, "", location.href));
    await bc.page.evaluate(() => { document.querySelector("#交行钞").disabled = false; });
    assert.deepEqual(await ag.log(), [], "农行提前显示预约按钮也应等到开约");
    if (bc.loads() < 2) await bc.page.waitForEvent("load");
    await bc.page.evaluate(() => { document.querySelector("#交行币").disabled = false; });
    await bc.page.waitForFunction(() => window.log.length, null, { polling: 100 });
    await ag.page.waitForFunction(() => window.log.length, null, { polling: 100 });
    assert.deepEqual(await bc.log(), ["交行币"]);
    assert.deepEqual(await ag.log(), ["农行钞"]);
    for (const tab of [ag, bc]) {
      assert.equal((await tab.plan()).locked, true);
      await tab.page.evaluate(html => { document.body.innerHTML = html; }, form);
      await tab.page.waitForFunction(() => window.log.includes("sms"), null, { polling: 100 });
      assert.equal(await tab.page.inputValue("#otp"), "");
      assert.equal(await tab.page.inputValue("#phone"), "13800000000");
      assert.equal((await tab.log()).length, 2);
    }
    assert.equal(bc.loads(), 2);
    assert.equal(ag.loads(), 1);
    await b.page.evaluate(html => { document.body.innerHTML = html; }, form);
    await b.page.waitForFunction(() => document.querySelector("#phone").value, null, { polling: 100 });
    assert.equal(await b.page.inputValue("#idCard"), "99000020000101008X");
    assert.equal(await a.page.inputValue("#otp"), "000000");
    assert.deepEqual(await a.log(), ["coin", "sms"]);
    assert.deepEqual(await b.log(), ["201950_coinOrder"], "未勾选短信时只填表");
    assert.equal(a.loads(), 2);
    assert.equal(b.loads(), 1);
    await a.page.reload();
    await a.page.evaluate(html => { document.body.innerHTML = html; }, form);
    await a.page.waitForFunction(() => document.querySelector("#phone").value, null, { polling: 100 });
    await a.page.waitForTimeout(400);
    assert.deepEqual(await a.log(), [], "重载后不得再次请求短信");
    const c = await open(icbc, "币", 1200);
    await c.page.click("button");
    const d = await open(icbc, "币", 1200);
    await d.page.evaluate(() => document.body.insertAdjacentHTML("beforeend", "<p>正在排队</p>"));
    await d.page.waitForTimeout(250);
    await d.page.evaluate(() => document.querySelector("p").remove());
    const e = await open(postal, "币", 900);
    await e.page.evaluate(() => {
      document.querySelector("form li").textContent = "2027年贺岁纪念钞";
    });
    await e.page.waitForTimeout(2700);
    assert.equal((await c.plan()).locked, true);
    assert.equal((await d.plan()).locked, true);
    assert.deepEqual([c.loads(), d.loads(), e.loads()], [1, 1, 1]);
    assert.deepEqual(await e.log(), [], "按钮编号与品种不符时不操作");
    await calendar.evaluate(id => coinReservation.cancel(id), a.id);
    assert.equal(await a.plan(), undefined);
    assert.equal((await b.plan()).locked, true);
    // 已经打开的真实地址也可从弹窗单独授权。仅暂存不得自动激活其他标签页。
    for (const bank of [postal, abc, comm, icbc]) {
      const current = await context.newPage();
      await current.goto(entryUrl(bank));
      await calendar.evaluate(async bank => {
        const record = await coinReservation.read();
        await coinReservation.save(record.profiles[record.selected], "", null, { ...record.preferences, bank, autoStart: true, kind: "币" });
      }, bank);
      await current.bringToFront();
      const id = await worker.evaluate(async () => {
        coinParser.newYear2027.coinAt = Date.now() + 60000;
        return (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id;
      });
      const popup = await context.newPage();
      await popup.addInitScript(tab => { chrome.tabs.query = async () => [tab]; }, { id, url: current.url() });
      await popup.goto(new URL("/popup.html", worker.url()).href);
      await popup.click('[data-tab="coin"]');
      await popup.locator("#coin-watch-current").waitFor();
      assert.deepEqual(await current.evaluate(() => window.log), []);
      await popup.click("#coin-watch-current");
      await popup.locator("#coin-fill-status").filter({ hasText: bank === comm || bank === icbc ? "等待按钮开放" : "已识别入口，到点检查" }).waitFor();
      assert.equal(await worker.evaluate(async id => (await coinReservation.read()).tabs[id].plan.kind, id), "币");
      await current.evaluate(() => history.pushState({}, "", "#next"));
      await waitForPlan(id, plan => plan.locked);
      await popup.close();
      await current.close();
    }
    const generic = await open(abc, "", 4300, false, 1);
    await generic.page.waitForEvent("load");
    assert.ok(Date.now() < (await generic.plan()).at, "最后十秒也必须刷新");
    assert.deepEqual(await generic.log(), []);
    await waitForPlan(generic.id, plan => plan.locked);
    await generic.page.waitForTimeout(250);
    assert.deepEqual(await generic.log(), ["农行币"]);
    assert.equal((await generic.plan()).resolved, "币");
    const afterEntry = generic.loads();
    assert.ok(afterEntry >= 3, "一秒间隔应连续刷新");
    const both = await open(postal, "", -60000, false, 1, -2000);
    await waitForPlan(both.id, plan => plan.ambiguous && plan.locked);
    assert.deepEqual(await both.log(), [], "两种都能预约时不能猜选");
    const noteOnly = await open(icbc, "", -60000, false, 1, -1000);
    await waitForPlan(noteOnly.id, plan => plan.resolved === "钞" && plan.locked);
    await noteOnly.page.waitForTimeout(1400);
    assert.equal(noteOnly.loads(), 1);
    assert.equal(both.loads(), 1);
    assert.equal(generic.loads(), afterEntry, "进入预约后不再刷新");
    const list = fixtures[postal];
    fixtures[postal] = '<main><div class="loading-mask"><iframe src="https://static-pbank.psbc.com/perbank/css/loadding.html"></iframe></div></main>' +
      '<script>setTimeout(()=>{document.querySelector("main").innerHTML=' +
      JSON.stringify(welcome) + ';document.getElementById("yesBtn").onclick=()=>{document.querySelector("main").innerHTML=' +
      JSON.stringify(list) + ';};},100)</script>';
    const ps = await open(postal, "", 5100, false, 1);
    await ps.page.locator('[id="201949_coinOrder"]').waitFor();
    assert.deepEqual(await ps.log(), ["yesBtn"]);
    assert.equal((await ps.plan()).locked, false, "温馨提示及其同意按钮不应导致停刷");
    await ps.page.reload();
    await ps.page.locator('[id="201949_coinOrder"]').waitFor();
    assert.deepEqual(await ps.log(), ["yesBtn"], "手动刷新同址等待页后应继续");
    await waitForPlan(ps.id, plan => plan.entered);
    await ps.page.waitForTimeout(150);
    assert.deepEqual(await ps.log(), ["yesBtn", "201949_coinOrder"]);
    const booked = ps.loads();
    assert.ok(booked >= 4, "邮储自动刷新时应逐页处理提示");
    await ps.page.waitForTimeout(1200);
    assert.equal(ps.loads(), booked);
    await ps.page.reload();
    await ps.page.locator("#yesBtn").waitFor();
    await ps.page.waitForTimeout(250);
    assert.deepEqual(await ps.log(), [], "已进入预约的页面不允许恢复点击");
    fixtures[postal] = welcome.replace("2027年", "2026年");
    const wrong = await open(postal, "", 60000, false, 1);
    await waitForPlan(wrong.id, plan => plan.locked);
    assert.deepEqual(await wrong.log(), [], "其他期次同名按钮不能自动同意");
    fixtures[postal] = welcome + form;
    const unsafe = await open(postal, "", 60000, false, 1);
    await waitForPlan(unsafe.id, plan => plan.locked);
    assert.deepEqual(await unsafe.log(), [], "已显示录入表单不能点击提示");
    fixtures[postal] = welcome + '<iframe srcdoc="<p>安全验证</p>"></iframe>';
    const verification = await open(postal, "", 60000, false, 1);
    await waitForPlan(verification.id, plan => plan.locked);
    assert.deepEqual(await verification.log(), [], "非邮储空白遮罩的验证框仍须停刷");
    fixtures[postal] = welcome;
    const ordinary = await context.newPage();
    await ordinary.goto(entryUrl(postal));
    await ordinary.waitForTimeout(350);
    assert.deepEqual(await ordinary.evaluate(() => window.log), [], "未授权的标签页不自动同意");
    assert.deepEqual(errors, []);
    console.log("四行计时、邮储入口提示与重复刷新、进入停刷、短信去重和单页停止测试通过");
  } finally {
    await context.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
