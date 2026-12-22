const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");

// 先启动旧清单，再覆盖磁盘文件，不重启浏览器，复现旧后台和新弹窗共存。
async function testPendingReload() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qp-reload-"));
  const root = path.resolve(__dirname, "..");
  let context;
  try {
    for (const file of await fs.readdir(root)) {
      if (/\.(js|css|html)$/.test(file) || file === "icons") {
        await fs.cp(path.join(root, file), path.join(dir, file), { recursive: true });
      }
    }
    const manifest = require("../manifest.json");
    const file = path.join(dir, "manifest.json");
    await fs.writeFile(file, JSON.stringify({ ...manifest, version: "1.18.2" }));
    context = await chromium.launchPersistentContext("", {
      headless: true, executablePath: process.env.CHROMIUM_PATH,
      args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir,
        "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
    });
    context.setDefaultTimeout(8000);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        [extensionUpdateCore.UPDATE_SETTINGS_KEY]: { autoCheck: false },
        [extensionUpdateCore.UPDATE_DATA_KEY]: {
          latestVersion: "1.18.5", lastCheckedAt: Date.now(),
          lastError: "更新包版本不高于本地版本，请重新检查更新。",
          helper: { status: "ready", installedVersion: "1.18.2", checkedAt: Date.now() }
        }
      });
      chrome.runtime.sendNativeMessage = () => { throw Error("不应请求助手下载"); };
    });
    // Chromium 在重载时检查开发者模式。仅操作本测试的全新临时配置。
    const manager = await context.newPage();
    await manager.goto("chrome://extensions/");
    const devMode = manager.locator("#devMode, #developer-mode");
    if (!await devMode.evaluate(el => el.checked)) await devMode.click();
    await fs.writeFile(file, JSON.stringify(manifest));
    const page = await context.newPage();
    const url = new URL("/popup.html", worker.url()).href;
    await page.goto(url);
    assert.equal(await page.evaluate(() => chrome.runtime.getManifest().version), "1.18.2");
    await page.locator("#sidebar-update-btn").filter({ hasText: "待重新加载" }).click();
    assert.match(await page.innerText("#update-subline"), /无需再次下载/);
    assert.ok(await page.isHidden("#update-download-btn"));
    assert.ok(await page.isHidden("#update-helper-box"));
    const button = page.locator("#update-primary-btn").filter({ hasText: "重新加载扩展" });
    await button.waitFor();
    // 模拟仍在使用旧版会话存储的预约人，没有提前打开新版预约窗口。
    await worker.evaluate(() => chrome.storage.session.set({
      [coinReservation.key]: {
        profiles: { old: { name: "测试甲", idCard: "99000020000101008X", phone: "13800000000" } },
        selected: "old", preferences: { seconds: 6, autoStart: true }, presets: {}, tabs: {}, sent: {}
      }
    }));
    await Promise.all([
      worker.waitForEvent("close", { timeout: 8000 }),
      button.click().catch(error => { if (!page.isClosed()) throw error; })
    ]);
    const fresh = await context.newPage();
    // 旧后台退出到新扩展完成注册之间，Chrome 会短暂拒绝访问扩展页。
    for (let attempt = 0; ; attempt++) {
      try {
        await fresh.goto(url);
        break;
      } catch (error) {
        if (attempt >= 30 || !error.message.includes("ERR_BLOCKED_BY_CLIENT")) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    assert.equal(await fresh.evaluate(() => chrome.runtime.getManifest().version), manifest.version);
    assert.equal(await fresh.evaluate(() => coinReservation.session()), undefined);
    const restored = await fresh.evaluate(() => coinReservation.read());
    assert.equal(restored.profiles.old.name, "测试甲");
    assert.deepEqual(restored.preferences, { seconds: 6 });
    await fresh.locator("#sidebar-update-btn").click();
    assert.doesNotMatch(await fresh.innerText("#update-subline"), /更新包版本不高于/);
    assert.ok(await fresh.isHidden("#update-primary-btn"));
    console.log("已验证磁盘覆盖后可直接重载，旧报错消失");
  } finally {
    await context?.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

// 只在临时浏览器配置中使用本地示例，不访问签到站点。
async function main() {
  const root = path.resolve(__dirname, "..");
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    viewport: { width: 604, height: 524 },
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(6000);
    await context.route(/^https?:/, route => route.abort());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const url = name => new URL("/" + name + ".html", worker.url()).href;
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await worker.evaluate(() => {
      const at = Date.now();
      return chrome.storage.local.set({
        "quiet-play:huawei-grow:data": { loggedIn: true, lastSyncAt: at },
        "quiet-play:site-checkin-result:workbuddy": {
          day: siteCheckin.clock().day, at, status: "signed", message: "今日签到成功"
        },
        "quiet-play:bookshelf": [{
          title: "阅读测试".repeat(15), chapterTitle: "第三章", updatedAt: at, chapterUrl: "https://example.test/3"
        }]
      });
    });
    await page.goto(url("popup"));
    const click = selector => page.locator(selector).click();
    await page.locator("#home-huawei-hint").filter({ hasText: "1/3" }).waitFor();
    await page.locator(".resume-book").waitFor();
    assert.equal(await page.locator('[data-action="image-search"], #engine-list').count(), 0);
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    assert(!manifest.permissions.includes("webRequest"));
    assert(!manifest.host_permissions.some(host => /bing\.com|google\.com|yandex\.|saucenao/.test(host)));
    assert(!JSON.stringify(manifest).includes("image-search"));
    await page.evaluate(() => {
      localStorage.setItem("quiet-play:popup-tab", "tools");
      localStorage.setItem("quiet-play:popup-shortcuts",
        JSON.stringify(["comic", "image-search", "novel", "mini-player", "markdown", "coin-calendar"]));
    });
    await page.reload();
    await page.locator("#pane-servers").waitFor();
    assert.equal(await page.locator("#detail-title").innerText(), "搞鸡");
    await page.locator("#server-ranking").filter({ hasText: "暂无上榜机器" }).waitFor();
    assert.deepEqual(await page.locator(".tiles .tile").evaluateAll(els => els.map(e => e.dataset.action)),
      ["comic", "latency", "novel", "mini-player", "markdown", "coin-calendar"]);
    await page.evaluate(() => {
      const { keys, defaults } = latencyCore;
      const cfg = { ...defaults, keywords: ["arm"], probes: ["中国电信"], enabled: true };
      const history = [55, 91, 22, 74, null].map(ms => ({
        host: { id: String(ms), name: "ARM-" + ms, region: "SG", seller: "#12345678" },
        values: { 中国电信: ms ? { ms, loss: 0 } : null }, at: Date.now(), slot: -1
      }));
      return chrome.storage.local.set({ [keys.config]: cfg, [keys.history]: history });
    });
    await page.locator("#server-plan").filter({ hasText: "08:00" }).waitFor();
    assert.deepEqual(await page.locator(".server-row strong").allTextContents(), ["1. ARM-22", "2. ARM-55", "3. ARM-74"]);
    const links = page.locator(".server-row a");
    assert.equal(await links.count(), 3);
    assert.match(await links.first().getAttribute("href"), /deploy\?region=SG#qp-buy=.*ARM-22/);
    assert.equal(await links.first().getAttribute("target"), "_blank");
    await page.evaluate(() => chrome.storage.local.set({ [latencyCore.keys.run]: { message: "测试已停止。" } }));
    await page.locator("#server-run").filter({ hasText: "测试已停止" }).waitFor();
    await page.keyboard.press("2");
    await page.locator('#pane-reader [data-action="markdown"]').waitFor();
    await page.keyboard.press("1");
    await page.locator("#pane-home").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    assert.equal(await page.locator(".panes").evaluate(el => el.scrollHeight), 524);
    await click("#edit-shortcuts");
    await page.keyboard.press("7");
    assert.equal(await page.locator("#pane-home").isVisible(), true);
    await click('#shortcut-options [data-tool="novel"]');
    assert.equal(await page.locator("#save-shortcuts").isDisabled(), true);
    await click('#shortcut-options [data-tool="huawei"]');
    await click("#save-shortcuts");
    await page.reload();
    await click(".tiles #home-huawei-bar");
    const projects = page.locator("#checkin-project-tabs [role=tab]");
    assert.equal(await projects.count(), 3);
    assert.equal(await page.locator("#hw-task-list details").count(), 1);
    assert.equal(await page.innerText("#hw-today-count"), "0/1");
    assert.equal(await page.innerText("#hw-task-list .hw-task-name"), "每日签到");
    assert.equal(await page.locator("#hw-task-list input").count(), 0);
    assert.doesNotMatch(await page.innerText("#checkin-huawei-panel"), /批量|勾选|5 项|到账中|鸿蒙|DevSpace/);
    await worker.evaluate(() => chrome.storage.local.set({
      [huaweiGrowCore.HUAWEI_SETTINGS_KEY]: { enabled: true, tasks: { daily_login: false, hm_daily_case_view: true } }
    }));
    await page.locator("#hw-next-time").filter({ hasText: "已关闭每日自动签到" }).waitFor();
    assert.equal(await page.locator('[data-hw="enabled"]').isChecked(), false);
    assert.equal(await page.locator("#hw-run-now").isEnabled(), true);
    await worker.evaluate(() => chrome.storage.local.set({
      [huaweiGrowCore.HUAWEI_SETTINGS_KEY]: { enabled: true, runTime: "00:00" },
      [huaweiGrowCore.HUAWEI_DATA_KEY]: {
        loggedIn: true, lastRunDate: huaweiGrowCore.todayYmd(), lastError: "成长中心维护中",
        autoRetry: { failures: 1, nextAt: new Date().setHours(23, 59, 59, 999) }
      }
    }));
    await page.locator("#hw-hero-sub").filter({ hasText: "23:59 自动重试" }).waitFor();
    assert.match(await page.innerText("#hw-next-time"), /23:59 自动重试/);
    assert.equal(await page.locator("#hw-run-now").isEnabled(), true);
    await projects.first().click();
    assert.equal(await page.locator("#hw-sync-now").innerText(), "刷新状态", "重试等待期间打开分页不应静默刷新");
    await worker.evaluate(async () => {
      const key = huaweiGrowCore.HUAWEI_DATA_KEY;
      const data = (await chrome.storage.local.get(key))[key];
      data.autoRetry = { failures: 6, nextAt: 0 };
      await chrome.storage.local.set({ [key]: data });
    });
    await page.locator("#hw-hero-sub").filter({ hasText: "今日已停止自动重试" }).waitFor();
    await click('[data-tag="daily_login"] summary');
    await page.locator('details[data-tag="daily_login"][open]').waitFor();
    await worker.evaluate(() => {
      const at = Date.now();
      const day = huaweiGrowCore.todayYmd();
      return chrome.storage.local.set({
        [huaweiGrowCore.HUAWEI_SETTINGS_KEY]: huaweiGrowCore.DEFAULT_SETTINGS,
        "quiet-play:huawei-grow:data": {
          loggedIn: true, lastSyncAt: at, lastSyncDate: day,
          tasks: { daily_login: { isFinish: true, runDate: day, runAt: at, runDetail: "任务完成" } }
        }
      });
    });
    await projects.first().filter({ hasText: "1/1" }).waitFor();
    assert.equal(await page.innerText("#hw-today-count"), "1/1");
    assert.equal(await page.innerText("#checkin-project-count"), "今日完成 2/3 个项目");
    assert.equal(await page.innerText("#hw-run-now"), "重新检查");
    await page.locator('details[data-tag="daily_login"][open]').waitFor();
    assert.match(await page.locator('[data-tag="daily_login"] .hw-task-detail').innerText(), /任务完成/);
    await projects.first().press("ArrowRight");
    assert.match(await page.locator("#checkin-site-title").innerText(), /WorkBuddy/);
    assert.equal(await page.locator("#site-today-count").innerText(), "1/1");
    assert.match(await page.locator("#site-last-result").innerText(), /北京时间/);
    await projects.nth(1).press("ArrowLeft");
    assert.equal(await page.locator("#checkin-huawei-panel").isVisible(), true);
    for (const key of ["1", "2", "3", "4", "5", "6", "7", "8", "9"]) {
      await page.keyboard.press(key);
      assert.equal(await page.locator('.nav-item[aria-selected="true"]').getAttribute("aria-keyshortcuts"), key);
      assert(await page.locator(".panes").evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    assert(await page.locator(".sidebar").evaluate(el => el.scrollHeight <= el.clientHeight));
    await click(".back-home");
    await click("#edit-shortcuts");
    await click("#reset-shortcuts");
    await click("#save-shortcuts");
    await page.reload();
    await page.locator(".quick-bar-stack #home-huawei-bar").waitFor();

    if (process.platform === "linux") {
      const setHelper = status => page.evaluate(status => chrome.storage.local.set({
        "quiet-play:extension-update:data": {
          lastCheckedAt: Date.now(), helper: { status, platform: "linux", checkedAt: Date.now() }
        }
      }), status);
      await setHelper("not_installed");
      await click("#sidebar-update-btn");
      await page.locator("#update-guide-text").filter({ hasText: "终端" }).waitFor();
      assert.equal(await page.locator("#update-script-path").innerText(), "bash updater/安装更新助手-Linux.sh");
      await setHelper("ready");
      await page.locator("#update-helper-title").filter({ hasText: "已就绪（Linux）" }).waitFor();
      assert(await page.locator("#update-helper-guide").isHidden());
      await click("#update-close-btn");
    }

    // 只打开主页，让真实后台读取模拟的版本文件，无需手动检查。
    await worker.evaluate(async () => {
      const original = globalThis.fetch;
      globalThis.fetch = (url, ...args) => {
        if (String(url).startsWith(extensionUpdateCore.GITHUB_MANIFEST_RAW_URL)) {
          return Promise.resolve(new Response(JSON.stringify({ version: "99.1.1" })));
        }
        if (url === extensionUpdateCore.GITHUB_LATEST_RELEASE_API) {
          return Promise.resolve(new Response("{}", { status: 404 }));
        }
        return original(url, ...args);
      };
      await chrome.storage.local.set({
        [extensionUpdateCore.UPDATE_SETTINGS_KEY]: { autoCheck: true, notifyOnUpdate: false },
        [extensionUpdateCore.UPDATE_DATA_KEY]: { lastCheckedAt: Date.now() - 90000 }
      });
    });
    await page.reload();
    await page.locator("#sidebar-update-btn.has-update").waitFor();
    assert.match(await page.locator("#sidebar-update-btn").getAttribute("title"), /99\.1\.1/);
    assert.ok(await page.locator("#sidebar-update-dot").isVisible());
    assert.equal(await page.locator("#purify-open-update").innerText(), "有新版本可更新");
    assert.ok(await page.locator("#update-dialog").isHidden());

    // 模拟后台发现更新，两个入口应同步提示，点击只打开详情。
    const setVersion = (latestVersion, status) => worker.evaluate(({ latestVersion, status }) => {
      const now = Date.now();
      return chrome.storage.local.set({
        "quiet-play:extension-update:data": {
          latestVersion, lastCheckedAt: now, helper: { status, checkedAt: now, platform: "windows" }
        }
      });
    }, { latestVersion, status });
    const sidebar = page.locator("#sidebar-update-btn");
    const settings = page.locator("#purify-open-update");
    const current = await worker.evaluate(() => chrome.runtime.getManifest().version);
    await setVersion("99.1.2", "not_installed");
    await sidebar.filter({ hasText: "有新版本可更新" }).waitFor();
    assert(await page.locator("#sidebar-update-dot").isVisible());
    assert.match(await sidebar.getAttribute("title"), /99\.1\.2/);
    assert(await page.locator("#sidebar-update-ver").evaluate(el => el.scrollWidth <= el.clientWidth));
    await sidebar.click();
    assert.match(await page.locator("#update-primary-btn").innerText(), /下载最新版/);
    await click("#update-close-btn");
    await setVersion("99.1.2", "ready");
    await click('.nav-item[data-tab="purify"]');
    await settings.filter({ hasText: "有新版本可更新" }).waitFor();
    await settings.click();
    await page.locator("#update-primary-btn").filter({ hasText: "立即热更新至 v99.1.2" }).waitFor();
    await worker.evaluate(() => chrome.storage.local.set({
      "quiet-play:extension-update:data": {
        latestVersion: "99.1.2", lastCheckedAt: Date.now(),
        helper: { status: "mismatch", extDir: "测试绑定目录", detail: "请重新加载扩展并核对目录", checkedAt: Date.now() }
      }
    }));
    await page.locator("#update-primary-btn").filter({ hasText: "重新加载扩展" }).waitFor();
    assert.match(await page.locator("#update-helper-desc").innerText(), /测试绑定目录/);
    assert(await page.locator("#update-helper-guide").isHidden());
    await click("#update-close-btn");
    for (const version of [current, "0.0.1"]) {
      await setVersion(version, "ready");
      await sidebar.filter({ hasText: "v" + current }).waitFor();
      assert(await page.locator("#sidebar-update-dot").isHidden());
      assert.equal(await settings.innerText(), "检查更新");
      assert.equal(await page.locator(".has-update:is(#sidebar-update-btn, #purify-open-update)").count(), 0);
    }
    await click(".back-home");

    // 模拟新弹窗仍连接旧后台，检查更新和重新检测都应给出可操作的重载提示。
    for (const action of ["check", "ping-helper"]) {
      await page.evaluate(action => {
        const send = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = async message => {
          if (message.type === "quiet-play:update-" + action) {
            if (action === "check") return undefined;
            throw new Error("Could not establish connection.");
          }
          return send(message);
        };
      }, action);
      await page.evaluate(() => chrome.storage.local.set({
        "quiet-play:extension-update:data": {
          lastCheckedAt: Date.now(), helper: { status: "unknown", checkedAt: Date.now() }
        }
      }));
      await click("#sidebar-update-btn");
      await click(action === "check" ? "#update-check-btn" : "#update-helper-reprobe");
      await page.locator("#update-check-btn").filter({ hasText: "重新加载扩展" }).waitFor();
      assert.match(await page.locator("#update-subline").innerText(), /后台未响应/);
      assert(await page.locator("#update-helper-guide").isHidden());
      await page.reload();
      await page.locator(".quick-bar-stack #home-huawei-bar").waitFor();
    }
    await page.setViewportSize({ width: 360, height: 720 });
    await page.goto(url("markdown"));
    await click("#toggle-toc");
    await page.locator("#toc-filter").waitFor();
    await page.keyboard.press("Escape");
    assert(await page.locator("#toc-sidebar").isHidden());
    await click('[data-mode="split"]');
    assert(await page.locator("#editor-pane").isVisible());
    assert(await page.locator("#reader-pane").isVisible());
    for (const name of ["address-book", "coin-calendar", "latency", "github-repos-review"]) {
      await page.goto(url(name));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    }
    assert.deepEqual(errors, []);
    console.log("弹窗排序迁移、搞鸡榜单、签到项目与任务详情、键盘导航及窄屏工具页回归测试通过");
  } finally {
    await context.close();
  }
}

testPendingReload().then(main).catch(error => { console.error(error); process.exitCode = 1; });
