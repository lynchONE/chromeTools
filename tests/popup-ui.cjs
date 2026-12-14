const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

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
    assert.equal(await page.locator("#hw-task-list details").count(), 5);
    await click('[data-tag="daily_login"] summary');
    await page.locator('[data-tag="daily_login"] details[open]').waitFor();
    await worker.evaluate(() => {
      const at = Date.now();
      const day = huaweiGrowCore.todayYmd();
      return chrome.storage.local.set({
        "quiet-play:huawei-grow:data": {
          loggedIn: true, lastSyncAt: at, lastSyncDate: day,
          tasks: { daily_login: { isFinish: true, runDate: day, runAt: at, runDetail: "任务完成" } }
        }
      });
    });
    await projects.first().filter({ hasText: "1/5" }).waitFor();
    await page.locator('[data-tag="daily_login"] details[open]').waitFor();
    assert.match(await page.locator('[data-tag="daily_login"] .hw-task-detail').innerText(), /任务完成/);
    await projects.first().press("ArrowRight");
    assert.match(await page.locator("#checkin-site-title").innerText(), /WorkBuddy/);
    assert.equal(await page.locator("#site-today-count").innerText(), "1/1");
    assert.match(await page.locator("#site-last-result").innerText(), /北京时间/);
    await projects.nth(1).press("ArrowLeft");
    assert.equal(await page.locator("#checkin-huawei-panel").isVisible(), true);
    for (const key of ["1", "2", "3", "4", "5", "6", "7", "8"]) {
      await page.keyboard.press(key);
      assert.equal(await page.locator('.nav-item[aria-selected="true"]').getAttribute("aria-keyshortcuts"), key);
      assert(await page.locator(".panes").evaluate(el => el.scrollWidth <= el.clientWidth));
    }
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
    for (const name of ["address-book", "coin-calendar", "image-search", "github-repos-review"]) {
      await page.goto(url(name));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    }
    assert.deepEqual(errors, []);
    console.log("弹窗排序、签到项目与任务详情、键盘导航及窄屏工具页回归测试通过");
  } finally {
    await context.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
