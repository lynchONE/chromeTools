const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../huawei-grow-core.js");

function runCoreTests() {
  // 1. 设置归一化与时间校验
  const defaults = core.sanitizeSettings(null);
  assert.equal(defaults.enabled, true);
  assert.equal(defaults.runTime, "09:40");
  assert.equal(defaults.autoResumeAfterLogin, true, "默认开启登录后自动续跑");
  assert.equal(core.CHECKIN_PROJECTS.length, 1);
  assert.equal(core.CHECKIN_PROJECTS[0].id, "huawei-grow");
  assert.equal(core.CHECKIN_PROJECTS[0].name, "华为云成长中心");
  assert.deepEqual(core.DAILY_TASK_TAGS, ["daily_login"]);
  assert.equal(core.CHECKIN_PROJECTS[0].maxDailyPoints, 10);
  assert.deepEqual(Object.keys(core.defaultData().tasks), ["daily_login"]);

  const sanitized = core.sanitizeSettings({
    enabled: true,
    runTime: "99:99",
    tasks: { daily_login: false, ai_devspace_try: true }
  });
  assert.equal(sanitized.enabled, false, "旧版取消勾选签到后不能自动开启");
  assert.equal(sanitized.runTime, "09:40", "非法时间应回退默认 09:40");
  assert.equal("tasks" in sanitized, false);
  assert.equal(core.sanitizeSettings({ enabled: false, tasks: { daily_login: true } }).enabled, false);
  assert.equal(core.sanitizeSettings({ tasks: { ai_devspace_try: false } }).enabled, true);

  // 2. 定时时间戳计算（未到点排今天，已过排明天）
  const morning = new Date(2026, 11, 8, 9, 0, 0);
  const nextSameDay = new Date(core.computeNextRunTimestamp("09:40", morning));
  assert.equal(core.todayYmd(nextSameDay), "2026-12-08");
  assert.equal(nextSameDay.getHours(), 9);
  assert.equal(nextSameDay.getMinutes(), 40);

  const afterTime = new Date(2026, 11, 8, 9, 40, 0);
  const nextDay = new Date(core.computeNextRunTimestamp("09:40", afterTime));
  assert.equal(core.todayYmd(nextDay), "2026-12-09");
  assert.equal(core.passedScheduledTime("09:40", afterTime), true);
  assert.equal(core.passedScheduledTime("09:40", morning), false);

  // 随机抖动边界：应在原定时点后 10 秒 ~ 8 分钟之间
  const jitterLo = core.computeJitteredRunTimestamp("09:40", morning, 8, () => 0);
  const jitterHi = core.computeJitteredRunTimestamp("09:40", morning, 8, () => 0.999999);
  const exactBase = core.computeNextRunTimestamp("09:40", morning);
  assert.equal(jitterLo - exactBase, 10000);
  assert.equal(jitterHi - exactBase, 8 * 60 * 1000);

  // 3. 签到错误码中文翻译（20020 / 20021 / 20023 / 401）
  assert.equal(core.translateSignInError(20020, "").status, "need_realname");
  assert.match(core.translateSignInError(20020, "").detail, /实名认证/);
  assert.equal(core.translateSignInError(20021, "").status, "need_selection");
  assert.equal(core.translateSignInError(20023, "").status, "need_selection");
  assert.equal(core.translateSignInError(401, "").status, "need_login");
  assert.equal(core.translateSignInError(50001, "系统繁忙").status, "error");
  assert.match(core.translateSignInError(50001, "系统繁忙").detail, /系统繁忙/);

  // 4. 账号脱敏
  assert.equal(core.maskAccountName("13812345678"), "138****5678");
  assert.equal(core.maskAccountName("developer@example.com"), "de***@example.com");
  assert.equal(core.maskAccountName("hw_dev_user"), "hw_dev_user");

  // 服务端和本地仍有其他活动时，签到状态和积分只取 daily_login。
  const nowMs = Date.UTC(2026, 11, 8, 2, 0, 0);
  const prevTasks = core.defaultData().tasks;
  prevTasks.hm_daily_case_view = { runStatus: "pending_sync", runDate: "2026-12-08" };
  const others = ["hm_daily_case_view", "hm_star_case_repo", "ai_native_daily_case", "ai_devspace_try"]
    .map(task_tag => ({ task_tag, points: 30, is_finish: true }));
  const idle = core.mergeGrowTasks(prevTasks, others, nowMs, "2026-12-08");
  assert.deepEqual(Object.keys(idle), ["daily_login"]);
  assert.equal(idle.daily_login.isFinish, false);
  const merged = core.mergeGrowTasks(prevTasks, [
    ...others, { task_tag: "daily_login", points: 10, completed_times: 1, task_limit: 1 }
  ], nowMs, "2026-12-08");
  assert.deepEqual(Object.keys(merged), ["daily_login"]);
  assert.equal(merged.daily_login.runStatus, "done");
  const missingRecord = core.mergeGrowTasks(merged, others, nowMs, "2026-12-08");
  assert.equal(missingRecord.daily_login.isFinish, true, "当日列表缺少签到项时保留已确认的签到状态");

  // 跨日自动清零旧状态
  const nextDayData = core.normalizeData({
    loggedIn: true,
    lastSyncDate: "2026-12-08",
    tasks: merged
  }, "2026-12-09");
  assert.equal(nextDayData.tasks.daily_login.isFinish, false);
  assert.equal(nextDayData.tasks.daily_login.runStatus, "idle");

  const sumData = core.normalizeData({
    loggedIn: true,
    lastSyncDate: "2026-12-08",
    account: { totalPoints: 120 },
    tasks: merged
  }, "2026-12-08");
  const summary = core.summarizeDayStatus(sumData, defaults, "2026-12-08");
  assert.equal(summary.confirmedCount, 1);
  assert.equal(summary.enabledCount, 1);
  assert.equal(summary.allDone, true);
  assert.equal(summary.earnedPoints, 10);
  assert.equal(summary.targetPoints, 10);
  assert.equal(summary.badge, "已签到");
  assert.match(core.buildRunSummary(sumData, defaults, "2026-12-08").message, /总积分 120/);
}

async function runBridgeTests() {
  const manifest = require("../manifest.json");
  const bridge = manifest.content_scripts.find(script => script.js.includes("huawei-grow-bridge.js"));
  assert.deepEqual(bridge.matches, [core.GROW_HOME_URL + "*"]);
  assert.doesNotMatch(manifest.host_permissions.join(" "), /harmonybp|aidevbp|hands-on-agent|devstation|gitcode|atomgit/);

  const source = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-bridge.js"), "utf8");
  const calls = [];
  let listener;
  function loadBridge(hostname) {
    vm.runInNewContext(source, {
      location: { hostname },
      chrome: { runtime: { onMessage: { addListener: fn => { listener = fn; } } } },
      localStorage: { getItem: key => key === "token" ? "test-token" : null },
      AbortController, setTimeout, clearTimeout,
      fetch: async (url, options) => {
        calls.push({ url, options });
        return { ok: true, status: 200, text: async () => '{"code":0}' };
      }
    });
  }

  loadBridge("gitcode.com");
  assert.equal(listener, undefined, "其他站点不能接入签到脚本");
  loadBridge(new URL(core.GROW_HOME_URL).hostname);
  const send = (url, method, body) => new Promise(resolve => {
    assert.equal(listener({ type: "quiet-play:huawei-bridge-fetch", url, method, body }, {}, resolve), true);
  });
  const base = core.GROW_API_BASE + "/v1/hdgrowservice/user/";
  for (const [endpoint, method] of [["info", "GET"], ["natural-person/local", "GET"], ["tasks", "POST"], ["sign-in", "POST"]]) {
    const res = await send(base + endpoint, method, endpoint === "tasks" ? "{}" : undefined);
    assert.equal(res.json.code, 0);
    assert.equal(calls.at(-1).options.credentials, "include");
    assert.equal(calls.at(-1).options.headers.Authorization, "Bearer test-token");
  }
  assert.equal(calls[2].options.headers["Content-Type"], "application/json");
  assert.equal((await send(base + "sign-in", "GET")).status, 400);
  assert.equal((await send(base + "other", "POST")).status, 400);
  assert.equal((await send("https://harmonybp.developer.huaweicloud.com/api/", "POST")).status, 400);
  assert.equal(calls.length, 4);
}

/* 在受控沙箱中测试 huawei-grow-service.js 完整编排（零真实网络请求、零真实等待） */
async function runServiceTests() {
  const storageMap = new Map();
  const alarmsMap = new Map();
  const notifications = [];
  const createdTabs = [];
  const removedTabs = [];
  let tabSeq = 100;
  let onAlarm;
  let clock = Date;

  const scenario = {
    loggedIn: true,
    signInCode: 0,
    signedInOnServer: false
  };

  function makeResponse(status, body) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text
    };
  }

  const fakeFetch = async url => {
    const u = String(url);
    if (u.endsWith("/v1/hdgrowservice/user/info")) {
      if (scenario.unavailable) return makeResponse(503, "维护中");
      if (!scenario.loggedIn) return makeResponse(401, { code: 401, message: "unauthorized" });
      return makeResponse(200, {
        code: 0,
        data: { iam_name: "13900001234", total_points: 210, is_first_natural_person: 1 }
      });
    }
    if (u.endsWith("/v1/hdgrowservice/user/natural-person/local")) {
      return makeResponse(200, { code: 0, data: { enabled: true, is_first: true, selection_required: false, multi_account: false } });
    }
    if (u.endsWith("/v1/hdgrowservice/user/tasks")) {
      return makeResponse(200, {
        code: 0,
        data: {
          records: [
            { id: "t1", task_tag: "daily_login", title: "每日签到", points: 10, is_finish: scenario.signedInOnServer, completed_times: scenario.signedInOnServer ? 1 : 0, task_limit: 1 },
            { id: "t2", task_tag: "hm_daily_case_view", title: "每日浏览一个鸿蒙案例", points: 10, is_finish: false, completed_times: 0, task_limit: 1 },
            { id: "t5", task_tag: "hm_star_case_repo", title: "Star一个鸿蒙案例代码仓", points: 30, is_finish: false, completed_times: 0, task_limit: 1 },
            { id: "t3", task_tag: "ai_native_daily_case", title: "体验AI云原生实践案例", points: 30, is_finish: false, completed_times: 0, task_limit: 1 },
            { id: "t4", task_tag: "ai_devspace_try", title: "体验 AI DevSpace", points: 30, is_finish: false, completed_times: 0, task_limit: 1 }
          ]
        }
      });
    }
    if (u.endsWith("/v1/hdgrowservice/user/sign-in")) {
      if (scenario.signInCode !== 0) {
        return makeResponse(200, { code: scenario.signInCode, message: scenario.signInCode === 20020 ? "未实名认证" : "签到暂时关闭" });
      }
      scenario.signedInOnServer = true;
      return makeResponse(200, { code: 0, data: { signed: false, points: 10, total_points: 220 } });
    }
    throw new Error("未预期的测试请求 URL: " + u);
  };

  const tabStore = new Map();
  // 预置一个用户已打开的成长中心标签页，验证优先零开销复用且绝不关闭用户标签页
  tabStore.set(1, { id: 1, url: "https://grow.developer.huaweicloud.com/", active: true, status: "complete", discarded: false });

  const bridgeFetchUrls = [];
  const fakeChrome = {
    storage: {
      local: {
        get: async keys => {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) {
            if (storageMap.has(k)) out[k] = structuredClone(storageMap.get(k));
          }
          return out;
        },
        set: async obj => {
          for (const [k, v] of Object.entries(obj)) {
            storageMap.set(k, structuredClone(v));
          }
        }
      }
    },
    alarms: {
      create: async (name, info) => { alarmsMap.set(name, { name, scheduledTime: info.when || (clock.now() + (info.delayInMinutes || 1) * 60000) }); },
      clear: async name => { alarmsMap.delete(name); },
      get: async name => alarmsMap.get(name) || null,
      onAlarm: { addListener: fn => { onAlarm = fn; } }
    },
    notifications: {
      create: async (id, opt) => { notifications.push({ id, ...opt }); },
      clear: async () => {},
      onClicked: { addListener: () => {} }
    },
    tabs: {
      query: async filter => {
        const pattern = String(filter?.url || "").replace(/\*$/, "");
        return [...tabStore.values()].filter(t => String(t.url || "").startsWith(pattern));
      },
      create: async opts => {
        const id = ++tabSeq;
        const tab = { id, url: opts.url, active: Boolean(opts.active), status: "complete", discarded: false };
        tabStore.set(id, tab);
        createdTabs.push(tab);
        return tab;
      },
      get: async id => tabStore.get(id) || null,
      remove: async id => {
        tabStore.delete(id);
        removedTabs.push(id);
      },
      sendMessage: async (tabId, msg) => {
        const tab = tabStore.get(tabId);
        if (!tab) throw new Error("tab not found");
        if (msg.type === "quiet-play:huawei-bridge-ping") {
          return { ok: true, host: new URL(tab.url).hostname };
        }
        if (msg.type === "quiet-play:huawei-bridge-fetch") {
          bridgeFetchUrls.push(msg.url);
          const resp = await fakeFetch(msg.url);
          const text = await resp.text();
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { json = null; }
          return { ok: resp.ok, status: resp.status, json, text };
        }
        return null;
      },
      onRemoved: { addListener: () => {}, removeListener: () => {} },
      onUpdated: { addListener: () => {}, removeListener: () => {} }
    },
    runtime: {
      getURL: p => `chrome-extension://test-ext/${p}`,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} }
    }
  };

  const sandbox = { chrome: fakeChrome, huaweiGrowCore: core, setTimeout, clearTimeout };
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const followup = "quiet-play:huawei-grow-followup";
  const today = core.todayYmd();
  storageMap.set(core.HUAWEI_SETTINGS_KEY, {
    enabled: true, runTime: "08:10", notifyOnComplete: true,
    tasks: { daily_login: false, hm_star_case_repo: true }
  });
  storageMap.set(core.HUAWEI_DATA_KEY, {
    loggedIn: true, lastSyncDate: today, lastSyncAt: Date.now(),
    tasks: { daily_login: { isFinish: true }, hm_star_case_repo: { runStatus: "pending_sync" } },
    account: { totalPoints: 210 }, recentCaseIds: {}, aidevbpToken: { accessToken: "obsolete" },
    followupRemaining: 2, lastRunDate: today, autoRetry: { failures: 1, signInOnly: false, nextAt: Date.now() + 60000 }
  });
  for (const name of [followup, core.HUAWEI_ALARM_NAME, core.HUAWEI_CATCHUP_ALARM_NAME]) {
    alarmsMap.set(name, { name, scheduledTime: Date.now() + 60000 });
  }
  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-service.js"), "utf8");
  vm.runInNewContext(serviceCode, sandbox, { filename: "huawei-grow-service.js" });

  const balanceRequests = [];
  const result = await sandbox.executeDailySignIn(async url => {
    balanceRequests.push(url);
    const data = url.endsWith("/info") ? { total_points: 300 } : { signed: false };
    return { ok: true, json: { code: 0, data } };
  }, 15);
  assert.equal(result.points, 15, "缺少分值时使用成长中心返回的签到奖励");
  assert.equal(result.totalPoints, 300);
  assert.equal(balanceRequests.length, 2);

  // 场景 A：升级时清理旧任务，即使自动签到已停用也不能留下旧闹钟或会话。
  await flush();
  const migrated = storageMap.get(core.HUAWEI_DATA_KEY);
  const prefs = storageMap.get(core.HUAWEI_SETTINGS_KEY);
  assert.equal(prefs.enabled, false);
  assert.equal(prefs.runTime, "08:10");
  assert.equal("tasks" in prefs, false);
  assert.deepEqual(Object.keys(migrated.tasks), ["daily_login"]);
  assert.equal(migrated.tasks.daily_login.isFinish, true);
  assert.equal(migrated.account.totalPoints, 210);
  assert.equal(migrated.autoRetry, null);
  for (const key of ["recentCaseIds", "aidevbpToken", "followupRemaining"]) assert.equal(key in migrated, false);
  assert.equal(alarmsMap.size, 0);
  onAlarm({ name: followup });
  await sandbox.saveHuaweiData(core.defaultData());
  await sandbox.runHuaweiDailyTasks({ reason: "daily-alarm" });
  const retired = await sandbox.runHuaweiDailyTasks({ onlyTaskTags: ["hm_star_case_repo"] });
  assert.equal(retired.skipped, true);
  assert.equal(bridgeFetchUrls.length, 0);
  assert.equal(createdTabs.length, 0);

  await sandbox.saveHuaweiSettings({ enabled: true });
  const runRes = await sandbox.runHuaweiDailyTasks({ reason: "daily-alarm" });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.loggedIn, true);
  assert.equal(runRes.results.length, 1);
  assert.equal(runRes.results[0].tag, "daily_login");
  assert.equal(runRes.results[0].status, "done");
  assert.equal(runRes.data.account.totalPoints, 220);
  assert.equal(runRes.data.history[0].totalEnabled, 1);
  assert.equal(runRes.data.history[0].earnedPoints, 10);
  assert.equal(tabStore.has(1), true, "不能关闭已打开的成长中心标签页");
  assert.equal(createdTabs.length, 0);
  assert.deepEqual(bridgeFetchUrls, ["info", "tasks", "natural-person/local", "sign-in"]
    .map(endpoint => core.GROW_API_BASE + "/v1/hdgrowservice/user/" + endpoint));
  assert.equal(alarmsMap.has(followup), false);
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].title, /已签到/);
  assert.match(notifications[0].message, /总积分 220/);

  // 测试场景 B：未登录状态优雅退出并发送登录提醒（且同日去重不连发，并写入待续跑标记）
  scenario.loggedIn = false;
  const beforeLogout = await sandbox.loadHuaweiState();
  const completed = structuredClone(beforeLogout.data);
  completed.lastRunDate = "2020-01-01";
  for (const task of Object.values(completed.tasks)) task.isFinish = true;
  await sandbox.saveHuaweiData(completed);
  const expired = await sandbox.syncGrowStatus({ silent: true });
  assert.equal(expired.loggedIn, false);
  assert.equal(core.summarizeDayStatus(expired.data, beforeLogout.settings).badge, "已签到");
  const requestCount = bridgeFetchUrls.length;
  const tabCount = createdTabs.length;
  await sandbox.saveHuaweiSettings({ runTime: "00:00" });
  alarmsMap.delete(core.HUAWEI_CATCHUP_ALARM_NAME);
  await sandbox.initHuaweiGrowScheduler();
  assert.equal(alarmsMap.has(core.HUAWEI_CATCHUP_ALARM_NAME), false);
  for (const reason of ["daily-alarm", "catchup"]) {
    const skipped = await sandbox.runHuaweiDailyTasks({ reason });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.results.length, 0);
    assert.equal(skipped.data.pendingResumeDate, "");
  }
  await sandbox.markPendingResumeToday();
  assert.equal((await sandbox.loadHuaweiState()).data.pendingResumeDate, "");
  await sandbox.handleGrowHomeTabLoaded(core.GROW_HOME_URL, 1);
  assert.equal(bridgeFetchUrls.length, requestCount, "完成后掉线应在检查登录前退出");
  assert.equal(createdTabs.length, tabCount);
  assert.equal(notifications.length, 1);
  const nextDay = core.summarizeDayStatus(expired.data, beforeLogout.settings, "2099-01-01");
  assert.equal(nextDay.allDone, false, "昨日完成记录不能跳过今日任务");
  // 原站已签到时仅读取最新状态，不再次提交。
  await sandbox.saveHuaweiData(core.defaultData());
  scenario.loggedIn = true;
  const alreadySigned = await sandbox.runHuaweiDailyTasks({ onlyTaskTags: ["daily_login"] });
  assert.equal(alreadySigned.results.length, 0);
  assert.equal(alreadySigned.data.tasks.daily_login.isFinish, true);
  assert.equal(bridgeFetchUrls.filter(url => url.endsWith("/sign-in")).length, 1);
  scenario.loggedIn = false;
  await sandbox.saveHuaweiData(core.defaultData());
  await sandbox.saveHuaweiSettings(beforeLogout.settings);
  const unauth1 = await sandbox.runHuaweiDailyTasks({ reason: "daily-alarm" });
  assert.equal(unauth1.loggedIn, false);
  assert.equal(unauth1.data.pendingResumeDate, core.todayYmd(), "未登录中断应记录当日待续跑标记");
  assert.equal(notifications.length, 2);
  assert.match(notifications[1].id, /login:/);

  const unauth2 = await sandbox.runHuaweiDailyTasks({ reason: "daily-alarm" });
  assert.equal(unauth2.loggedIn, false);
  assert.equal(notifications.length, 2, "同一天未登录提醒应去重不重复骚扰");

  // 测试场景 C：用户在浏览器扫码登录华为云并回到成长中心，后台直接复用该 tabId 感知登录恢复并自动续跑今日待办
  scenario.loggedIn = true;
  scenario.signedInOnServer = false;
  const resumedRun = await sandbox.handleGrowHomeTabLoaded("https://grow.developer.huaweicloud.com/", 1);
  assert.ok(resumedRun?.ok, "登录恢复后应自动触发并完成续跑");
  const resumedState = await sandbox.loadHuaweiState();
  assert.equal(resumedState.data.loggedIn, true, "登录恢复后应同步为已登录态");
  assert.equal(resumedState.data.pendingResumeDate, "", "续跑后应清除待续跑标记");
  assert.equal(resumedState.data.tasks.daily_login.isFinish, true, "登录后应自动补跑并完成每日签到");

  // 测试场景 D：初始化调度自动清理旧版残留保活闹钟，并在错过定时后下午开机安排延迟补跑闹钟
  alarmsMap.set(core.HUAWEI_LEGACY_KEEPALIVE_ALARM, { name: core.HUAWEI_LEGACY_KEEPALIVE_ALARM, scheduledTime: Date.now() + 60000 });
  const prevState = await sandbox.loadHuaweiState();
  prevState.data.lastSyncDate = "2020-01-01";
  prevState.data.tasks.daily_login.runDate = "2020-01-01";
  prevState.data.lastRunDate = "2020-01-01";
  prevState.data.lastSyncAt = Date.now() - 3600000;
  prevState.data.loggedIn = false;
  await sandbox.saveHuaweiData(prevState.data);
  await sandbox.saveHuaweiSettings({ enabled: true, runTime: "00:00" });
  alarmsMap.delete(core.HUAWEI_CATCHUP_ALARM_NAME);
  await sandbox.initHuaweiGrowScheduler();
  assert.equal(alarmsMap.has(core.HUAWEI_LEGACY_KEEPALIVE_ALARM), false, "启动时应自动清理旧版残留保活闹钟");
  assert.ok(alarmsMap.has(core.HUAWEI_CATCHUP_ALARM_NAME), "错过设定时间后下午开机应安排延迟补跑闹钟");
  assert.equal("periodicTasks" in core.defaultData(), false, "默认状态不应再包含已移除的周月任务列表");
  assert.equal(core.periodicTaskSnapshot, undefined, "核心模块不应再导出周月任务快照函数");

  // 场景 E：成长中心维护中。模拟休眠、闹钟丢失及后台重启，不等待真实时间。
  let now = new Date(2026, 11, 8, 10).getTime();
  clock = class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const coreCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-core.js"), "utf8");
  const catchup = core.HUAWEI_CATCHUP_ALARM_NAME;
  const state = () => storageMap.get(core.HUAWEI_DATA_KEY);
  async function restartWorker() {
    const worker = vm.createContext({ chrome: fakeChrome, Date: clock, setTimeout: fn => fn(), clearTimeout: () => {} });
    vm.runInContext(coreCode, worker);
    vm.runInContext(serviceCode, worker);
    await flush();
    return worker;
  }
  async function fireAlarm(name) {
    alarmsMap.delete(name);
    onAlarm({ name });
    await flush();
  }
  storageMap.clear();
  alarmsMap.clear();
  tabStore.delete(1);
  scenario.unavailable = true;
  scenario.signedInOnServer = false;
  let worker = await restartWorker();
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().lastSyncAt, 0, "从未成功同步过也应进入梯度重试");
  assert.equal(state().lastRunDate, "2026-12-08");
  for (const minutes of [15, 30, 60, 120, 240]) {
    const due = now + minutes * 60000;
    const count = createdTabs.length;
    assert.equal(state().autoRetry.nextAt, due);
    assert.equal(alarmsMap.get(catchup)?.scheduledTime, due);
    now += 60000;
    alarmsMap.delete(catchup);
    worker = await restartWorker();
    assert.equal(alarmsMap.get(catchup)?.scheduledTime, due, "重启后按原时刻恢复");
    await worker.initHuaweiGrowScheduler();
    await worker.handleGrowHomeTabLoaded(core.GROW_HOME_URL, 1);
    await fireAlarm(catchup);
    await fireAlarm(core.HUAWEI_ALARM_NAME);
    assert.equal(createdTabs.length, count, "提前唤醒、页面加载或旧闹钟都不能提前打开辅助页");
    assert.equal(alarmsMap.get(catchup)?.scheduledTime, due);
    now = due;
    await fireAlarm(catchup);
    assert.equal(createdTabs.length, count + 1, "到期只尝试一次");
  }
  assert.equal(state().autoRetry.nextAt, 0);
  const stoppedCount = createdTabs.length;
  worker = await restartWorker();
  await fireAlarm(catchup);
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(alarmsMap.has(catchup), false);
  assert.equal(createdTabs.length, stoppedCount, "重试耗尽后当日停止");

  now = new Date(2026, 11, 9, 10).getTime();
  alarmsMap.clear();
  worker = await restartWorker();
  assert.equal(alarmsMap.get(catchup)?.scheduledTime, now + 24000, "只有昨日失败记录也应正常补跑");
  now += 24000;
  await fireAlarm(catchup);
  assert.equal(state().autoRetry.failures, 1, "跨日从第一档重新开始");
  const retryAt = state().autoRetry.nextAt;
  await worker.saveHuaweiSettings({ enabled: false });
  assert.equal(alarmsMap.has(catchup), false);
  await fireAlarm(catchup);
  assert.equal(createdTabs.length, stoppedCount + 1);
  await worker.saveHuaweiSettings({ enabled: true });
  assert.equal(alarmsMap.get(catchup)?.scheduledTime, retryAt);
  await worker.runHuaweiDailyTasks({ reason: "manual" });
  assert.equal(state().autoRetry.nextAt, retryAt, "手动失败不改变重试计划");
  scenario.unavailable = false;
  await worker.runHuaweiDailyTasks({ reason: "manual" });
  assert.equal(state().tasks.daily_login.isFinish, true, "手动签到可跳过等待");
  assert.equal(state().autoRetry, null);
  assert.equal(alarmsMap.has(catchup), false, "手动成功后必须取消重试");

  // 场景 F：签到接口失败后暂停、恢复重试。再次连接失败仍保留重试进度。
  now = new Date(2026, 11, 10, 10).getTime();
  scenario.signInCode = 50001;
  scenario.signedInOnServer = false;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().autoRetry.nextAt, now + 15 * 60000);
  await worker.saveHuaweiSettings({ enabled: false });
  assert.equal(alarmsMap.has(catchup), false, "关闭每日自动签到后停止重试");
  await worker.saveHuaweiSettings({ enabled: true });
  assert.equal(alarmsMap.get(catchup)?.scheduledTime, state().autoRetry.nextAt);
  now = state().autoRetry.nextAt;
  scenario.unavailable = true;
  await fireAlarm(catchup);
  assert.equal(state().autoRetry.nextAt, now + 30 * 60000);
  now = state().autoRetry.nextAt;
  scenario.unavailable = false;
  scenario.signInCode = 0;
  await fireAlarm(catchup);
  assert.equal(state().tasks.daily_login.isFinish, true);
  assert.deepEqual(Object.keys(state().tasks), ["daily_login"]);
  assert.equal(state().autoRetry, null);
  assert.equal(alarmsMap.has(catchup), false);

  now = new Date(2026, 11, 11, 10).getTime();
  scenario.signInCode = 20020;
  scenario.signedInOnServer = false;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().tasks.daily_login.runStatus, "need_realname");
  assert.equal(worker.huaweiGrowCore.summarizeDayStatus(state(), {}).actionNeeded.actionLabel, "去实名");
  assert.equal(state().autoRetry, null, "需要实名时停止自动重试");
  assert.equal(alarmsMap.has(catchup), false);
  now = new Date(2026, 11, 12, 23, 55).getTime();
  scenario.unavailable = true;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().autoRetry.nextAt, 0, "重试不跨午夜");
  assert.equal(alarmsMap.has(catchup), false);
  assert.ok(createdTabs.every(tab => tab.url === core.GROW_HOME_URL && tab.active === false));
  assert.deepEqual(removedTabs, createdTabs.map(tab => tab.id), "所有签到辅助页都已关闭");
  assert.equal(alarmsMap.has(followup), false);
}

async function main() {
  runCoreTests();
  await runBridgeTests();
  await runServiceTests();
  console.log("华为云每日签到测试通过（旧版迁移、接口范围、进度、登录续跑和梯度重试）");
}

main().catch(err => {
  console.error("测试失败：", err);
  process.exit(1);
});
