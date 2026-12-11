const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

async function test() {
  const repo = path.resolve(__dirname, "..");
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "quiet-play-checkin-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      headless: true,
      args: [
        `--disable-extensions-except=${repo}`, `--load-extension=${repo}`,
        "--host-resolver-rules=MAP www.workbuddy.cn ~NOTFOUND, MAP www.nodeseek.com ~NOTFOUND"
      ]
    });
    context.setDefaultTimeout(8000);
    await context.addCookies([
      { name: "checkin-fixture", value: "workbuddy", url: "https://www.workbuddy.cn/", httpOnly: true },
      { name: "checkin-fixture", value: "nodeseek", url: "https://www.nodeseek.com/", httpOnly: true }
    ]);
    let workbuddyDone = false;
    let nodeStatus = "login";
    const posts = [];
    const boards = [];
    await context.route(/^https:\/\/.*\.huaweicloud\.com\//, route => route.abort());
    await context.route(/^https:\/\/www\.(workbuddy\.cn|nodeseek\.com)\//, async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "GET") {
        let body = "<title>Check-in fixture</title>";
        if (url.hostname === "www.nodeseek.com" && url.pathname === "/board") {
          boards.push(nodeStatus);
          if (nodeStatus === "login") body += '<p class="board-intro">请先登录后签到</p>';
          else if (nodeStatus === "verify") body = "<title>Just a moment...</title>";
          else if (nodeStatus === "already") body += '<div class="board"><div class="head-info"><div>今日签到获得鸡腿5个，当前排名第1</div></div></div>';
          else body += `<div class="board-intro">
            <button id="fixed" type="button">鸡腿 × 5</button>
            <button id="random" type="button">试试手气</button>
          </div><script>
            document.querySelector("#fixed").onclick = async () => {
              const response = await fetch("/api/attendance?random=false", { method: "POST" });
              const result = await response.json();
              document.querySelector(".board-intro").textContent = result.message;
            };
            document.querySelector("#random").onclick = () => fetch("/api/attendance?random=true", { method: "POST" });
          </script>`;
        }
        await route.fulfill({ contentType: "text/html; charset=utf-8", body });
        return;
      }
      posts.push(url.pathname + url.search);
      assert.match(await request.headerValue("cookie"), new RegExp(`checkin-fixture=${url.hostname.split(".")[1]}`));
      if (url.hostname === "www.workbuddy.cn") {
        assert.equal(request.headers()["x-client-platform"], "web");
        if (url.pathname.endsWith("/checkin-activity-status")) {
          await route.fulfill({ json: { code: 0, data: { active: true, today_checked_in: workbuddyDone } } });
        } else {
          assert.ok(url.pathname.endsWith("/daily-checkin"));
          workbuddyDone = true;
          await route.fulfill({ json: { code: 0, data: { today_credit: 100 } } });
        }
      } else {
        assert.equal(url.pathname + url.search, "/api/attendance?random=false");
        await route.fulfill({ json: { message: "签到成功，获得 5 个鸡腿" } });
      }
    });

    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    await worker.evaluate(() => chrome.storage.local.set({
      "quiet-play:huawei-grow:data": { loggedIn: false, lastSyncAt: Date.now() }
    }));
    const popup = await context.newPage();
    await popup.goto(new URL("/popup.html", worker.url()).href);
    // Chrome can start tabs.create's initial request before Playwright attaches
    // to the target. Hold fixture navigation until the target is attached.
    await worker.evaluate(() => {
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async options => {
        if (!/^https:\/\/www\.(workbuddy\.cn|nodeseek\.com)\//.test(options.url)) return create(options);
        const attached = new Promise(resolve => { globalThis.checkinFixtureReady = resolve; });
        const tab = await create({ ...options, url: "about:blank" });
        await attached;
        return chrome.tabs.update(tab.id, { url: options.url });
      };
    });
    context.on("page", page => {
      if (page.url() && page.url() !== "about:blank") return;
      void worker.evaluate(() => globalThis.checkinFixtureReady?.()).catch(() => {});
    });
    await popup.locator('[data-tab="checkin"]').click();
    const tabs = popup.locator("#checkin-project-tabs").getByRole("tab");
    assert.equal(await tabs.count(), 3);
    assert.equal(await popup.locator("#hw-periodic-tasks").count(), 0);
    assert.equal(await popup.locator("#hw-issue-form").count(), 0);
    assert.equal(await popup.locator("#hw-periodic-open").count(), 0);
    assert.equal(await popup.locator("#hw-star-check").count(), 0);
    const run = popup.locator("#checkin-site-run");
    const status = popup.locator("#checkin-site-status");
    const enabled = popup.locator("#checkin-site-enabled");
    await tabs.filter({ hasText: "WorkBuddy" }).click();
    await enabled.waitFor();
    assert.equal(await popup.locator("#checkin-huawei-panel").isVisible(), false);
    await run.click();
    await status.filter({ hasText: "签到成功，获得 100 积分" }).waitFor();
    await run.click();
    await status.filter({ hasText: "今日已签到" }).waitFor();
    assert.equal(posts.filter(url => url.endsWith("/daily-checkin")).length, 1);

    await tabs.filter({ hasText: "NodeSeek" }).click();
    await status.filter({ hasText: "登录原站后重试" }).waitFor().catch(async error => {
      throw new Error(`NodeSeek login status: ${await status.innerText()}, board requests: ${boards.join(", ")}`, { cause: error });
    });
    nodeStatus = "verify";
    await run.click();
    await status.filter({ hasText: "完成站点验证后重试" }).waitFor();
    nodeStatus = "already";
    await tabs.filter({ hasText: "WorkBuddy" }).click();
    await tabs.filter({ hasText: "NodeSeek" }).click();
    await status.filter({ hasText: "今日已签到" }).waitFor();
    assert.equal(posts.filter(url => url.startsWith("/api/attendance")).length, 0);

    nodeStatus = "signed";
    await worker.evaluate(() => {
      const at = Date.now();
      const { day } = siteCheckin.clock(at);
      return chrome.storage.local.set({
        "quiet-play:site-checkin-settings:nodeseek": { enabled: false, time: "00:00" },
        "quiet-play:site-checkin-result:nodeseek": {
          status: "error", message: "签到接口暂不可用", at, day, autoDay: day
        }
      });
    });
    await popup.waitForFunction(() => document.querySelector("#checkin-site-time").value === "00:00");
    assert.equal(await worker.evaluate(() => chrome.alarms.get("quiet-play:site-checkin")), undefined);
    await enabled.check();
    // Saving a time already passed starts the run without an alarm firing first.
    await status.filter({ hasText: "签到成功，获得 5 鸡腿" }).waitFor();
    const alarm = await worker.evaluate(() => chrome.alarms.get("quiet-play:site-checkin"));
    assert.ok(alarm.scheduledTime > Date.now());
    assert.equal(alarm.periodInMinutes, undefined);
    const result = await worker.evaluate(async () => {
      const key = "quiet-play:site-checkin-result:nodeseek";
      return (await chrome.storage.local.get(key))[key];
    });
    assert.equal(result.autoDay, result.day);
    assert.equal(result.autoTime, "00:00");
    nodeStatus = "already";
    await worker.evaluate(async () => {
      await chrome.storage.local.remove("quiet-play:site-checkin-result:nodeseek");
      await chrome.alarms.create("quiet-play:site-checkin", { when: Date.now() + 300 });
    });
    await status.filter({ hasText: "今日已签到" }).waitFor();
    assert.equal(posts.filter(url => url.startsWith("/api/attendance")).length, 1);
    assert.equal(context.pages().filter(page => /^https:\/\/www\.(workbuddy\.cn|nodeseek\.com)\//.test(page.url())).length, 0);
    await tabs.filter({ hasText: "WorkBuddy" }).click();
    assert.equal(await enabled.isChecked(), false);
    await tabs.filter({ hasText: "华为云成长中心" }).click();
    assert.equal(await popup.locator("#checkin-huawei-panel").isVisible(), true);
    console.log("WorkBuddy 和 NodeSeek 浏览器签到回归测试通过");
  } finally {
    await context?.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
