const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

// 禁网的临时浏览器，使用虚构资料验证旧版迁移、扩展重载和浏览器重启。
const root = path.resolve(__dirname, "..");
const one = { name: "甲测试", idCard: "99000020000101008X", phone: "13800000000", gender: "女", createdAt: 1 };
const two = { name: "乙测试", idCard: "990000199902020095", phone: "13900000001" };
const prefs = { bank: "中国工商银行", outlet: "测试网点", quantity: "10", seconds: 3 };

async function run() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "coin-store-"));
  let context;
  async function launch() {
    context = await chromium.launchPersistentContext(temp, {
      headless: true, executablePath: process.env.CHROMIUM_PATH,
      args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
        "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
    });
    context.setDefaultTimeout(9000);
    return context.serviceWorkers()[0] || context.waitForEvent("serviceworker");
  }
  async function open(source) {
    const page = await context.newPage();
    const url = new URL("/coin-calendar.html#reservation", source.url()).href;
    for (let attempt = 0; ; attempt++) {
      try {
        await page.goto(url);
        break;
      } catch (error) {
        if (attempt >= 30 || !error.message.includes("ERR_BLOCKED_BY_CLIENT")) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    await page.locator("#reservation").waitFor();
    return page;
  }
  try {
    const worker = await launch();
    let page = await open(worker);
    const read = () => page.evaluate(() => coinReservation.read());
    const forgetSession = () => page.evaluate(() => chrome.storage.session.remove(coinReservation.key));
    await page.evaluate(async ({ one, prefs }) => {
      const preferences = { ...prefs, autoStart: true, autoSms: true };
      await chrome.storage.session.set({ [coinReservation.key]: {
        profiles: { old: one }, selected: "old", preferences, presets: { [prefs.bank]: preferences },
        until: Date.now() + 60000, tabs: { 33: { bank: prefs.bank, profileId: "old", preferences, until: Date.now() + 60000 } },
        sent: { example: true }
      } });
    }, { one, prefs });
    await page.reload();
    await page.locator("#open-reservation").click();
    await page.locator("#reservation-status").filter({ hasText: "旧版资料已加密保存" }).waitFor();
    await forgetSession();
    const migrated = await read();
    assert.deepEqual(migrated.profiles.old, one);
    assert.deepEqual(migrated.preferences, prefs);
    assert.deepEqual(migrated.presets[prefs.bank], prefs);
    assert.deepEqual(migrated.tabs, {});
    assert.deepEqual(migrated.sent, {});
    const record = await page.evaluate(two => coinReservation.save(two, "中国农业银行", 123, {
      gender: "男", bank: "中国农业银行", city: "合肥市", seconds: 7, autoSms: true
    }), two);
    assert.ok(record.tabs[123]);
    const id = record.selected;
    async function check() {
      const saved = await read();
      assert.deepEqual(saved.profiles.old, one);
      assert.deepEqual(saved.profiles[id], record.profiles[id]);
      assert.equal(saved.selected, id);
      assert.deepEqual(saved.presets[prefs.bank], prefs);
      assert.deepEqual(saved.preferences, { bank: "中国农业银行", city: "合肥市", seconds: 7 });
      assert.deepEqual(saved.tabs, {});
      assert.equal(saved.until, 0);
      await page.waitForFunction(() => document.querySelector("#reservation-mask").options.length === 2);
      assert.equal(await page.locator("#reservation-mask").inputValue(), id);
      assert.equal(await page.locator("#reserve-seconds").inputValue(), "7");
      assert.equal(await page.locator("#reserve-sms").isChecked(), false);
      assert.equal(await page.evaluate(() => coinReservation.requestedFields({
        url: coinReservation.entryUrl("中国农业银行"), frameId: 0, tab: { id: 123 },
        origin: new URL(coinReservation.entryUrl("中国农业银行")).origin
      }, ["phone"])), null);
    }
    // 仅在当前临时配置中开启开发者模式，允许重新加载未打包扩展。
    const extensions = await context.newPage();
    await extensions.goto("chrome://extensions/");
    const toggle = extensions.locator("#devMode, #developer-mode");
    await toggle.waitFor();
    if (!await toggle.evaluate(el => el.checked)) await toggle.click();
    await Promise.all([
      worker.waitForEvent("close", { timeout: 8000 }),
      page.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); })
    ]);
    page = await open(worker);
    assert.equal(await page.evaluate(() => coinReservation.session()), undefined);
    await check();
    await context.close();
    const fresh = await launch();
    page = await open(fresh);
    await check();
    const protectedData = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("quiet-play-coin-profiles");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const item = await new Promise((resolve, reject) => {
          const req = db.transaction("reservations").objectStore("reservations").get("saved");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        return {
          extractable: item.secret.extractable,
          stored: [JSON.stringify(item), new TextDecoder().decode(item.payload),
            JSON.stringify(await chrome.storage.local.get(null)), JSON.stringify(await chrome.storage.sync.get(null))].join("")
        };
      } finally {
        db.close();
      }
    });
    assert.equal(protectedData.extractable, false);
    for (const person of [one, two]) {
      for (const data of [person.idCard, person.name, person.phone]) assert.ok(!protectedData.stored.includes(data));
    }
    // 写入异常不能假报成功，也不能用不完整的记录覆盖原资料。
    await fresh.evaluate(() => {
      const original = coinStore.save;
      coinStore.save = async () => {
        coinStore.save = original;
        throw new Error("模拟本地存储失败");
      };
    });
    await assert.rejects(page.evaluate(() => coinReservation.remove("old")), /预约设置未保存/);
    assert.deepEqual((await read()).profiles.old, one);
    await page.evaluate(() => coinReservation.remove("old"));
    await forgetSession();
    assert.deepEqual(Object.keys((await read()).profiles), [id]);
    await page.evaluate(() => coinReservation.clear());
    assert.equal(await read(), undefined);
    console.log("预约资料迁移、扩展重载、浏览器重启、授权隔离及持久删除测试通过");
  } finally {
    await context?.close();
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith("coin-store-")) {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
