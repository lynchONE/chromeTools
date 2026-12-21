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
  assert.deepEqual(Object.keys(defaults.tasks), [
    "daily_login",
    "hm_daily_case_view",
    "hm_star_case_repo",
    "ai_native_daily_case",
    "ai_devspace_try"
  ]);
  assert.equal(core.DAILY_TASK_DEFS.reduce((s, d) => s + d.points, 0), 110, "5 项核心每日任务应合计 110 积分");
  assert.equal(core.TASK_DEF_BY_TAG.hm_star_case_repo.points, 30, "应包含 Star 鸿蒙案例仓每日任务（+30 分）");

  const sanitized = core.sanitizeSettings({
    enabled: false,
    runTime: "99:99",
    tasks: { ai_devspace_try: false, unknown_tag: true }
  });
  assert.equal(sanitized.enabled, false);
  assert.equal(sanitized.runTime, "09:40", "非法时间应回退默认 09:40");
  assert.equal(sanitized.tasks.ai_devspace_try, false);
  assert.equal(sanitized.tasks.daily_login, true);
  assert.equal("unknown_tag" in sanitized.tasks, false);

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

  // 5. 任务合并、跨日复位与 12 分钟异步到账宽限期
  const nowMs = Date.UTC(2026, 11, 8, 2, 0, 0);
  const prevTasks = core.defaultData().tasks;
  prevTasks.hm_daily_case_view.runStatus = "pending_sync";
  prevTasks.hm_daily_case_view.runDetail = "已浏览满 30 秒，预计 5 分钟内到账";
  prevTasks.hm_daily_case_view.runAt = nowMs - 3 * 60 * 1000;
  prevTasks.hm_daily_case_view.runDate = "2026-12-08";

  prevTasks.ai_native_daily_case.runStatus = "pending_sync";
  prevTasks.ai_native_daily_case.runAt = nowMs - 20 * 60 * 1000; // 超过 12 分钟宽限期
  prevTasks.ai_native_daily_case.runDate = "2026-12-08";

  const records = [
    { id: "1", task_tag: "daily_login", title: "每日签到", points: 10, is_finish: true, completed_times: 1, task_limit: 1 },
    { id: "2", task_tag: "hm_daily_case_view", title: "每日浏览一个鸿蒙案例", points: 10, is_finish: false, completed_times: 0, task_limit: 1 },
    { id: "3", task_tag: "ai_native_daily_case", title: "体验AI云原生实践案例", points: 30, is_finish: false, completed_times: 0, task_limit: 1 },
    { id: "4", task_tag: "ai_devspace_try", title: "体验 AI DevSpace", points: 30, is_finish: false, completed_times: 0, task_limit: 1 },
    { id: "5", task_tag: "hm_star_case_repo", title: "Star一个鸿蒙案例代码仓", points: 30, is_finish: false, completed_times: 0, task_limit: 1 }
  ];
  const merged = core.mergeGrowTasks(prevTasks, records, nowMs, "2026-12-08");
  assert.equal(merged.daily_login.runStatus, "done");
  assert.equal(merged.hm_daily_case_view.runStatus, "pending_sync", "3 分钟内的异步上报应保留 pending_sync");
  assert.equal(merged.ai_native_daily_case.runStatus, "idle", "超过 12 分钟未到账应回落为 idle 供重试");
  assert.equal(merged.ai_devspace_try.url, core.DEVSPACE_TRIAL_URL, "DevSpace 链接应锁定免费非持久化体验版");
  assert.equal(merged.hm_star_case_repo.points, 30, "应正常合并 Star 鸿蒙案例仓任务");
  assert.equal(merged.hm_star_case_repo.isFinish, false);

  // 跨日自动清零旧状态
  const nextDayData = core.normalizeData({
    loggedIn: true,
    lastSyncDate: "2026-12-08",
    tasks: merged
  }, "2026-12-09");
  assert.equal(nextDayData.tasks.daily_login.isFinish, false);
  assert.equal(nextDayData.tasks.daily_login.runStatus, "idle");

  // 6. 案例轮换挑选与可实操过滤
  const practices = [
    { id: "p1", title: "只读案例", start_button_enabled: false, devspace_button_enabled: false },
    { id: "p2", title: "可实操A", start_button_enabled: true, devspace_button_enabled: false },
    { id: "p3", title: "可实操B", start_button_enabled: false, devspace_button_enabled: true }
  ];
  const firstPick = core.pickNextCase(practices, ["p2"], it => it.start_button_enabled || it.devspace_button_enabled);
  assert.equal(firstPick.item.id, "p3", "应跳过近期已体验的 p2 并选择合格项 p3");
  assert.deepEqual(firstPick.nextRecentIds, ["p2", "p3"]);
  const secondPick = core.pickNextCase(practices, ["p2", "p3"], it => it.start_button_enabled || it.devspace_button_enabled);
  assert.equal(secondPick.item.id, "p2", "全部体验过时应轮换到最久未用的 p2");

  // 7. 摘要与通知文案生成
  const sumData = core.normalizeData({
    loggedIn: true,
    lastSyncDate: "2026-12-08",
    account: { totalPoints: 120 },
    tasks: merged
  }, "2026-12-08");
  const summary = core.summarizeDayStatus(sumData, defaults, "2026-12-08");
  assert.equal(summary.confirmedCount, 1);
  assert.equal(summary.pendingSyncCount, 1);
  assert.equal(summary.effectiveDoneCount, 2);
  assert.equal(summary.earnedPoints, 10);
  assert.equal(summary.pendingPoints, 10);
  assert.equal(summary.targetPoints, 110);
  assert.equal(summary.badge, "2/5");

  // 7.5 Star 鸿蒙案例仓核心工具函数与异常引导摘要
  assert.equal(core.normalizeGitCodeRepoPath("\thttps://gitcode.com/harmony-practice-center/word-check-in.git "), "harmony-practice-center/word-check-in");
  assert.equal(core.normalizeGitCodeRepoPath("https://atomgit.com/harmony-practice-center/treehole/blob/main/README.md"), "harmony-practice-center/treehole");
  assert.equal(core.normalizeGitCodeRepoPath("harmony-practice-center/todo_list"), "harmony-practice-center/todo_list");
  assert.equal(core.normalizeGitCodeRepoPath("https://github.com/foo/bar"), "", "非 GitCode/AtomGit 域名应拒绝");
  assert.equal(core.extractGitCodeUsername({ data: { atomgit_username: "dev_atom" } }), "dev_atom");
  assert.equal(core.extractGitCodeUsername({ username: "dev_gc" }), "dev_gc");

  const pickedRepos = core.pickNextUnstarredRepos(
    [
      { id: 1, name: "已Star仓", path_with_namespace: "harmony-practice-center/r1", starred: true },
      { id: 2, name: "已归档仓", path_with_namespace: "harmony-practice-center/r2", starred: false, archived: true },
      { id: 3, name: "本地记过", path_with_namespace: "harmony-practice-center/r3", starred: false },
      { id: 4, name: "待Star仓", path_with_namespace: "harmony-practice-center/r4", starred: false }
    ],
    ["HARMONY-PRACTICE-CENTER/R3"]
  );
  assert.equal(pickedRepos.candidates.length, 1);
  assert.equal(pickedRepos.candidates[0].pathWithNamespace, "harmony-practice-center/r4");
  assert.equal(pickedRepos.knownStarred.includes("harmony-practice-center/r1"), true, "应归集服务端已知已 Star 仓");
  assert.equal(core.translateHarmonyStarError("not_bound").status, "need_bind");
  assert.equal(core.isActionNeededStatus("need_bind"), true);
  assert.equal(core.isActionNeededStatus("need_gitcode_login"), true);

  const bindNeedData = core.normalizeData({
    loggedIn: true,
    lastSyncDate: "2026-12-08",
    tasks: {
      hm_star_case_repo: {
        runStatus: "need_bind",
        runDetail: "请先绑定 AtomGit 账号",
        runDate: "2026-12-08"
      }
    }
  }, "2026-12-08");
  assert.equal(core.summarizeDayStatus(bindNeedData, defaults, "2026-12-08").badge, "需绑仓号");

  // 8. JWT 过期时间解析与有效期推算
  const makeJwt = expSec => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "u1", exp: expSec })).toString("base64url");
    return `${header}.${payload}.sig`;
  };
  const baseNow = 1765248000000;
  const futureJwt = makeJwt(Math.floor((baseNow + 30 * 60 * 1000) / 1000));
  const expiredJwt = makeJwt(Math.floor((baseNow - 60 * 1000) / 1000));
  const soonJwt = makeJwt(Math.floor((baseNow + 60 * 1000) / 1000));
  assert.equal(core.parseJwtExpiryMs(futureJwt), Math.floor((baseNow + 30 * 60 * 1000) / 1000) * 1000);
  assert.equal(core.parseJwtExpiryMs("not-a-jwt"), 0);
  assert.equal(core.isJwtExpired(futureJwt, 120000, baseNow), false);
  assert.equal(core.isJwtExpired(expiredJwt, 120000, baseNow), true);
  assert.equal(core.isJwtExpired(soonJwt, 120000, baseNow), true, "距离过期不足缓冲期应判为即将过期");
  assert.equal(core.isJwtExpired("opaque-token", 120000, baseNow), false, "非标准令牌应交由服务端校验");
  assert.equal(core.resolveAiDevBpExpiresAt(futureJwt, 45 * 60 * 1000, baseNow), core.parseJwtExpiryMs(futureJwt));
  assert.equal(core.resolveAiDevBpExpiresAt("opaque-token", 45 * 60 * 1000, baseNow), baseNow + 45 * 60 * 1000);
}

function makeTestJwt(expMs) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "hw_user", exp: Math.floor(expMs / 1000) })).toString("base64url");
  return `${header}.${payload}.sig`;
}

/* 在受控沙箱中直接测试 huawei-grow-bridge.js 的 AI 云原生验活 / refresh / 清死令牌 / eui-session 恢复闭环 */
async function runBridgeTests() {
  const bridgeCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-bridge.js"), "utf8");

  function createBridgeHarness(fetchImpl) {
    const lsMap = new Map();
    const dispatchedEvents = [];
    let messageListener = null;

    const localStorage = {
      getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: k => { lsMap.delete(k); }
    };
    class FakeCustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    }
    const windowObj = {
      localStorage,
      CustomEvent: FakeCustomEvent,
      addEventListener: () => {},
      dispatchEvent: ev => { dispatchedEvents.push(ev?.type || ""); },
      getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" })
    };
    const sandbox = {
      console,
      Date,
      Math,
      Promise,
      Set,
      Map,
      Array,
      Object,
      Number,
      String,
      Boolean,
      JSON,
      Error,
      RegExp,
      URL,
      AbortController,
      atob: b64 => Buffer.from(b64, "base64").toString("binary"),
      setTimeout: () => 0,
      clearTimeout: () => {},
      location: { hostname: "aidevbp.developer.huaweicloud.com", href: "https://aidevbp.developer.huaweicloud.com/#tasks" },
      window: windowObj,
      localStorage,
      document: { body: { innerText: "" }, querySelectorAll: () => [] },
      Element: class {},
      fetch: fetchImpl,
      chrome: {
        runtime: {
          onMessage: {
            addListener: fn => { messageListener = fn; }
          }
        }
      }
    };
    vm.runInNewContext(bridgeCode, sandbox, { filename: "huawei-grow-bridge.js" });

    const probe = (msg = {}) =>
      new Promise(resolve => {
        const asyncRet = messageListener(
          { type: "quiet-play:huawei-bridge-aidevbp-probe", ...msg },
          {},
          resolve
        );
        assert.equal(asyncRet, true, "aidevbp-probe 消息处理器必须返回 true 保持异步响应通道");
      });

    return { lsMap, dispatchedEvents, probe };
  }

  function makeJsonResp(status, data) {
    const text = typeof data === "string" ? data : JSON.stringify(data);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
      json: async () => JSON.parse(text)
    };
  }

  const now = Date.now();
  const expiredToken = makeTestJwt(now - 3600 * 1000);
  const validTokenA = makeTestJwt(now + 3600 * 1000);
  const validTokenB = makeTestJwt(now + 7200 * 1000);

  // B1：localStorage 残留过期 JWT + 有效 refresh_token -> 自动续签并验活，不再秒返过期 JWT
  {
    let refreshHits = 0;
    const h = createBridgeHarness(async (url, opts) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        refreshHits += 1;
        assert.deepEqual(JSON.parse(opts.body), { refresh_token: "rt_good" });
        return makeJsonResp(200, { code: 0, data: { access_token: validTokenA, refresh_token: "rt_new" } });
      }
      if (url.endsWith("/api/v1/growth/points/completion")) {
        if (opts.headers?.Authorization === `Bearer ${validTokenA}`) {
          return makeJsonResp(200, { code: 0, data: { daily_practice: { completed: false } } });
        }
        return makeJsonResp(401, { code: "UNAUTHORIZED", message: "Authentication required" });
      }
      throw new Error("未预期请求: " + url);
    });
    h.lsMap.set("practicehub.access_token", expiredToken);
    h.lsMap.set("practicehub.refresh_token", "rt_good");

    const res = await h.probe({ allowRetryClick: false });
    assert.equal(res.status, "ok", "过期 JWT 应通过 refresh 自动恢复成功");
    assert.equal(res.accessToken, validTokenA);
    assert.equal(res.refreshToken, "rt_new");
    assert.equal(refreshHits, 1);
    assert.equal(h.lsMap.get("practicehub.access_token"), validTokenA);
    assert.equal(res.completion?.data?.daily_practice?.completed, false);
  }

  // B2：旧 token 实测 401 + refresh 也 401 -> 立刻清掉死令牌并派发 session-cleared，再调 eui-session 换新并验活
  {
    let euiHits = 0;
    const h = createBridgeHarness(async (url, opts) => {
      if (url.endsWith("/api/v1/growth/points/completion")) {
        if (opts.headers?.Authorization === `Bearer ${validTokenB}`) {
          return makeJsonResp(200, { code: 0, data: { daily_practice: { completed: false } } });
        }
        return makeJsonResp(401, { code: "UNAUTHORIZED" });
      }
      if (url.endsWith("/api/v1/auth/refresh")) {
        return makeJsonResp(401, { code: "UNAUTHORIZED", message: "Invalid refresh token" });
      }
      if (url.endsWith("/api/v1/auth/huawei/eui-session")) {
        euiHits += 1;
        const body = JSON.parse(opts.body);
        assert.equal(body.huawei_cloud_id, "bbs_12345");
        return makeJsonResp(200, { code: 0, data: { access_token: validTokenB, refresh_token: "rt_eui" } });
      }
      throw new Error("未预期请求: " + url);
    });
    h.lsMap.set("practicehub.access_token", validTokenA); // 未到 exp 但服务端已吊销 -> 实测 401
    h.lsMap.set("practicehub.refresh_token", "rt_dead");
    h.lsMap.set("practicehub.eui_identity", JSON.stringify({ userInfo: { bbs_userID: "bbs_12345", username: "dev" }, at: now }));

    const res = await h.probe({ allowRetryClick: true });
    assert.equal(res.status, "ok", "旧令牌与 refresh 均 401 时应清缓存并经 eui-session 重建成功");
    assert.equal(res.accessToken, validTokenB);
    assert.equal(euiHits, 1);
    assert.ok(h.dispatchedEvents.includes("practicehub:session-cleared"), "清理死令牌时应同步派发 practicehub:session-cleared");
  }

  // B3：旧 eui_identity 报 401 不重复猛打，等 eco-login 更新新时间戳后重新换取成功
  {
    let euiHits = 0;
    const h = createBridgeHarness(async (url, opts) => {
      if (url.endsWith("/api/v1/auth/huawei/eui-session")) {
        euiHits += 1;
        if (euiHits === 1) {
          return makeJsonResp(401, { code: "UNAUTHORIZED", message: "EUI login identity could not be verified" });
        }
        return makeJsonResp(200, { code: 0, data: { access_token: validTokenB, refresh_token: "rt_fresh" } });
      }
      if (url.endsWith("/api/v1/growth/points/completion")) {
        return opts.headers?.Authorization === `Bearer ${validTokenB}`
          ? makeJsonResp(200, { code: 0, data: { daily_practice: { completed: false } } })
          : makeJsonResp(401, { code: "UNAUTHORIZED" });
      }
      throw new Error("未预期请求: " + url);
    });
    h.lsMap.set("practicehub.eui_identity", JSON.stringify({ userInfo: { bbs_userID: "u_old" }, at: 1000 }));

    const p1 = await h.probe({ allowRetryClick: true });
    assert.equal(p1.status, "waiting");
    assert.equal(p1.sawEui401, true);
    assert.equal(euiHits, 1);

    const p2 = await h.probe({ allowRetryClick: true });
    assert.equal(p2.status, "waiting");
    assert.equal(euiHits, 1, "同一份已 401 的 eui_identity 不应重复猛打 eui-session");

    // 模拟 eco-login.js 拉到最新身份并刷新 at 时间戳
    h.lsMap.set("practicehub.eui_identity", JSON.stringify({ userInfo: { bbs_userID: "u_old" }, at: 2000 }));
    const p3 = await h.probe({ allowRetryClick: true });
    assert.equal(p3.status, "ok", "eui_identity 更新后应自动重试 eui-session 并验活成功");
    assert.equal(euiHits, 2);
  }

  // B4：网关偶发 502 时只返回 waiting，绝不误删有效 localStorage 令牌
  {
    const h = createBridgeHarness(async url => {
      if (url.endsWith("/api/v1/growth/points/completion")) {
        return makeJsonResp(502, "Bad Gateway");
      }
      throw new Error("未预期请求: " + url);
    });
    h.lsMap.set("practicehub.access_token", validTokenA);
    h.lsMap.set("practicehub.refresh_token", "rt_keep");

    const res = await h.probe({ allowRetryClick: false });
    assert.equal(res.status, "waiting");
    assert.equal(h.lsMap.get("practicehub.access_token"), validTokenA, "502 时绝不能误删本地有效 token");
    assert.equal(h.lsMap.get("practicehub.refresh_token"), "rt_keep");
  }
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

  let scenario = {
    loggedIn: true,
    signInCode: 0,
    signedInOnServer: false,
    aiDevBp502Count: 1,
    devspaceProbeStatus: "need_consent"
  };

  let aiDevBpStartHits = 0;
  let aiDevBpReportBody = null;
  let harmonyHeartbeats = 0;
  let gitcodeStarredIds = [];
  let harmonyStarCheckHits = 0;

  function makeResponse(status, body) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text
    };
  }

  const fakeFetch = async (url, opts = {}) => {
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
    if (u.endsWith("/api/growth/tasks/case-view-daily")) {
      return makeResponse(200, { logged_in: true, task: { today_status: "todo", need_seconds: 30 } });
    }
    if (u.endsWith("/api/growth/tasks/gitcode-star")) {
      return makeResponse(200, {
        logged_in: true,
        task: {
          task_key: "gitcode-star",
          today_status: gitcodeStarredIds.length ? "done" : "todo",
          git_bound: true,
          orgs: ["harmony-practice-center"],
          points_hint: 30
        }
      });
    }
    if (u.endsWith("/api/growth/bindings")) {
      return makeResponse(200, { bindings: [{ provider: "gitcode", login: "hw_dev_gc" }], gitcode_ready: true });
    }
    if (u.endsWith("/api/growth/tasks/gitcode-star/submit")) {
      harmonyStarCheckHits += 1;
      const body = JSON.parse(opts.body || "{}");
      assert.equal(body.payload?.action, "check");
      return makeResponse(200, { completed: gitcodeStarredIds.length > 0 });
    }
    if (u.includes("web-api.gitcode.com/api/v2/groups/harmony-practice-center/projects")) {
      return makeResponse(200, {
        page_num: 1,
        page_size: 100,
        total: 2,
        page_count: 1,
        content: [
          { id: 1001, name: "已点仓", path_with_namespace: "harmony-practice-center/already-starred", starred: true },
          { id: 1002, name: "鸿蒙待Star仓", path_with_namespace: "harmony-practice-center/treehole", starred: false }
        ]
      });
    }
    if (u.endsWith("web-api.gitcode.com/api/v2/projects/harmony-practice-center%2Ftreehole")) {
      return makeResponse(200, { id: 1002, name: "鸿蒙待Star仓", path_with_namespace: "harmony-practice-center/treehole", starred: false });
    }
    if (u.endsWith("web-api.gitcode.com/api/v2/projects/1002/star")) {
      gitcodeStarredIds.push(1002);
      return makeResponse(200, { star_count: 2537 });
    }
    if (u.includes("/api/cases?")) {
      return makeResponse(200, { total: 2, cases: [{ id: "hm_case_1", title: "鸿蒙端云一体签到" }] });
    }
    if (u.endsWith("/api/cases/hm_case_1/document")) {
      return makeResponse(200, { ok: true });
    }
    if (u.endsWith("/api/growth/tasks/case-view-daily/sessions")) {
      return makeResponse(200, { session_id: "sess_abc", need_seconds: 30 });
    }
    if (u.includes("/api/growth/sessions/sess_abc/heartbeat")) {
      harmonyHeartbeats += 1;
      // 模拟服务端在首拍心跳时轮换下发新 session_id，验证客户端能同步切换
      return makeResponse(200, { session_id: "sess_rotated", accumulated_ms: 0, need_ms: 30000, completed: false });
    }
    if (u.includes("/api/growth/sessions/sess_rotated/heartbeat")) {
      harmonyHeartbeats += 1;
      const done = harmonyHeartbeats >= 3;
      return makeResponse(200, { session_id: "sess_rotated", accumulated_ms: done ? 30000 : 15000, need_ms: 30000, completed: done, points: 10 });
    }
    if (u.startsWith("https://aidevbp.developer.huaweicloud.com")) {
      if (scenario.aiDevBp502Count > 0) {
        scenario.aiDevBp502Count -= 1;
        return makeResponse(502, "Bad Gateway");
      }
      assert.equal(opts.headers?.Authorization, "Bearer mock_jwt_token", "AI 云原生请求必须携带 Bearer token");
      if (u.endsWith("/api/v1/growth/points/completion")) {
        return makeResponse(200, { code: 0, data: { daily_practice: { completed: Boolean(aiDevBpReportBody) } } });
      }
      if (u.includes("/api/v1/practices?")) {
        return makeResponse(200, {
          code: 0,
          data: { items: [{ id: "p_cloud_1", title: "定时任务案例", start_button_enabled: true }] }
        });
      }
      if (u.endsWith("/api/v1/practices/p_cloud_1")) {
        return makeResponse(200, { code: 0, data: { id: "p_cloud_1" } });
      }
      if (u.endsWith("/api/v1/practices/p_cloud_1/start")) {
        assert.equal(opts.body, undefined, "官方 start 接口不应附带多余请求体");
        aiDevBpStartHits += 1;
        return makeResponse(200, { code: 0, data: {} });
      }
      if (u.endsWith("/api/v1/analytics/practice-starts")) {
        aiDevBpReportBody = JSON.parse(opts.body);
        return makeResponse(200, { code: 0, data: {} });
      }
    }
    if (u.endsWith("/api/track/aishell_click")) {
      return makeResponse(200, { ok: true });
    }
    throw new Error("未预期的测试请求 URL: " + u);
  };

  const tabStore = new Map();
  // 预置一个用户已打开的成长中心标签页，验证优先零开销复用且绝不关闭用户标签页
  tabStore.set(1, { id: 1, url: "https://grow.developer.huaweicloud.com/", active: true, status: "complete", discarded: false });

  let bridgeFetchUrls = [];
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
          const resp = await fakeFetch(msg.url, { method: msg.method || "GET", body: msg.body });
          const text = await resp.text();
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { json = null; }
          return { ok: resp.ok, status: resp.status, json, text };
        }
        if (msg.type === "quiet-play:huawei-bridge-aidevbp-probe") {
          return { status: "ok", accessToken: "mock_jwt_token", refreshToken: "mock_refresh" };
        }
        if (msg.type === "quiet-play:huawei-bridge-gitcode-probe") {
          return {
            status: "ok",
            host: "gitcode.com",
            apiBase: "https://web-api.gitcode.com",
            accessToken: "mock_gitcode_token",
            username: "hw_dev_gc",
            userInfo: { username: "hw_dev_gc" }
          };
        }
        if (msg.type === "quiet-play:huawei-bridge-devspace-probe") {
          return { status: scenario.devspaceProbeStatus, detail: scenario.devspaceProbeStatus === "need_consent" ? "需首次签署协议" : "就绪" };
        }
        return null;
      },
      onRemoved: { addListener: () => {}, removeListener: () => {} },
      onUpdated: { addListener: () => {}, removeListener: () => {} }
    },
    runtime: {
      getURL: p => `chrome-extension://test-ext/${p}`,
      getPlatformInfo: async () => ({ os: "win" }),
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} }
    }
  };

  const sandbox = {
    console,
    Date,
    Math,
    Promise,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    JSON,
    Error,
    RegExp,
    encodeURIComponent,
    AbortController,
    crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000001" },
    setTimeout: fn => { fn(); return 0; },
    clearTimeout: () => {},
    fetch: fakeFetch,
    chrome: fakeChrome,
    huaweiGrowCore: core
  };

  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-service.js"), "utf8");
  vm.runInNewContext(serviceCode, sandbox, { filename: "huawei-grow-service.js" });

  // 加速 sleep/sleepWithKeepAlive，避免单测真的等 31 秒
  sandbox.sleep = async () => {};
  sandbox.sleepWithKeepAlive = async (_ms, onTick) => {
    if (typeof onTick === "function") await onTick(31500, 31500);
  };

  // 测试场景 A：已登录 + 鸿蒙 Star 自动跳过已点仓并核验完成 + AI 云原生网关首次 502 重试成功 + DevSpace 触发首次协议弹窗（绝不自动签）
  const runRes = await sandbox.runHuaweiDailyTasks({ reason: "daily-alarm" });
  assert.equal(runRes.ok, true);
  assert.equal(runRes.loggedIn, true);
  assert.equal(runRes.results.length, 5, "应执行全部 5 项开启的每日任务");

  const byTag = Object.fromEntries(runRes.results.map(r => [r.tag, r]));
  assert.equal(byTag.daily_login.status, "done");
  assert.equal(byTag.hm_daily_case_view.status, "pending_sync");
  assert.equal(harmonyHeartbeats, 3, "鸿蒙任务应立即发首拍心跳并在服务端轮换 session_id 后切换完成");
  assert.equal(byTag.hm_star_case_repo.status, "pending_sync", "鸿蒙案例仓 Star 任务应自动跳过已点仓、点亮未 Star 仓并完成核验");
  assert.deepEqual(gitcodeStarredIds, [1002], "只应对未 Star 仓库调用 1 次 POST /star");
  assert.ok(harmonyStarCheckHits >= 2, "应先乐观核验一次并在点 Star 后再次核验完成");
  assert.ok(runRes.data.recentCaseIds.gitcodeStarred.includes("harmony-practice-center/treehole"), "点 Star 成功后应持久化记录防重");
  assert.equal(byTag.ai_native_daily_case.status, "pending_sync", "AI 云原生 502 后应重试成功");
  assert.equal(aiDevBpStartHits, 1);
  assert.equal(aiDevBpReportBody.practice_id, "p_cloud_1");
  assert.ok(aiDevBpReportBody.dwell_ms >= 36200 && aiDevBpReportBody.dwell_ms <= 58000, "AI 云原生停留时间应自然延长至 36–55 秒区间而非卡死 30 秒");
  assert.equal(byTag.ai_devspace_try.status, "need_consent", "检测到协议弹窗必须回报 need_consent，绝不代签");

  // 验证已打开的成长中心标签页被零开销复用且未被关闭；其余后台页均不聚焦且全部安全关闭
  assert.equal(tabStore.has(1), true, "用户原本打开的成长中心标签页绝不能被关闭");
  assert.equal(bridgeFetchUrls.some(u => u.includes("/v1/hdgrowservice/user/sign-in")), true, "成长中心签到必须经由同站页面桥接发起");
  assert.equal(bridgeFetchUrls.some(u => u.includes("/api/growth/sessions/sess_rotated/heartbeat")), true, "鸿蒙心跳必须在服务端轮换后使用新 session_id");
  assert.equal(createdTabs.some(t => t.url.includes("/cases/hm_case_1")), true, "鸿蒙浏览应打开真实案例详情页作为后台上下文");
  assert.equal(createdTabs.some(t => t.url.startsWith("https://gitcode.com/harmony-practice-center")), true, "未打开 GitCode 时应按需创建后台页");
  assert.equal(createdTabs.every(t => t.active === false), true, "辅助标签页均必须为不聚焦后台页");
  assert.equal(removedTabs.length, createdTabs.length, "全部辅助标签页完成后必须安全关闭零残留");
  assert.ok(alarmsMap.has(core.HUAWEI_FOLLOWUP_ALARM_NAME), "存在异步到账任务时应注册回查闹钟");
  assert.equal(notifications.length, 1, "定时任务检测到需签协议时应推送提醒通知");
  assert.match(notifications[0].id, /consent:/);

  // 测试场景 B：未登录状态优雅退出并发送登录提醒（且同日去重不连发，并写入待续跑标记）
  scenario.loggedIn = false;
  const beforeLogout = await sandbox.loadHuaweiState();
  const completed = structuredClone(beforeLogout.data);
  completed.lastRunDate = "2020-01-01";
  for (const task of Object.values(completed.tasks)) task.isFinish = true;
  await sandbox.saveHuaweiData(completed);
  const expired = await sandbox.syncGrowStatus({ silent: true });
  assert.equal(expired.loggedIn, false);
  assert.equal(core.summarizeDayStatus(expired.data, beforeLogout.settings).badge, "今日已满");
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
  await sandbox.saveHuaweiData(beforeLogout.data);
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
  scenario.devspaceProbeStatus = "need_consent";
  const resumedRun = await sandbox.handleGrowHomeTabLoaded("https://grow.developer.huaweicloud.com/", 1);
  assert.ok(resumedRun?.ok, "登录恢复后应自动触发并完成续跑");
  const resumedState = await sandbox.loadHuaweiState();
  assert.equal(resumedState.data.loggedIn, true, "登录恢复后应同步为已登录态");
  assert.equal(resumedState.data.pendingResumeDate, "", "续跑后应清除待续跑标记");
  assert.equal(resumedState.data.tasks.daily_login.isFinish, true, "登录后应自动补跑并完成每日签到");

  // 测试场景 D：初始化调度自动清理旧版残留保活闹钟，并在错过定时后下午开机安排延迟补跑闹钟
  alarmsMap.set(core.HUAWEI_LEGACY_KEEPALIVE_ALARM, { name: core.HUAWEI_LEGACY_KEEPALIVE_ALARM, scheduledTime: Date.now() + 60000 });
  const prevState = await sandbox.loadHuaweiState();
  prevState.data.lastRunDate = "2020-01-01";
  prevState.data.lastSyncAt = Date.now() - 3600000;
  prevState.data.loggedIn = false;
  await sandbox.saveHuaweiData(prevState.data);
  await sandbox.saveHuaweiSettings({ enabled: true, runTime: "00:01" });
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
  const flush = () => new Promise(resolve => setImmediate(resolve));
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
  storageMap.set(core.HUAWEI_SETTINGS_KEY, { tasks: Object.fromEntries(core.DAILY_TASK_TAGS.map(tag => [tag, tag === "daily_login"])) });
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

  // 场景 F：仅签到接口失败，其余子任务不随它重跑。恢复前再次连接失败仍保留重试范围。
  now = new Date(2026, 11, 10, 10).getTime();
  scenario.signInCode = 50001;
  scenario.signedInOnServer = false;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().autoRetry.signInOnly, true);
  await worker.saveHuaweiSettings({ tasks: { daily_login: false, ai_devspace_try: true } });
  assert.equal(alarmsMap.has(catchup), false, "取消勾选签到后不再重试此项");
  await worker.saveHuaweiSettings({ tasks: { daily_login: true } });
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
  assert.equal(state().tasks.ai_devspace_try.runStatus, "idle", "签到重试不能启动其他子任务");
  assert.equal(state().autoRetry, null);
  assert.equal(alarmsMap.has(catchup), false);

  now = new Date(2026, 11, 11, 10).getTime();
  await worker.saveHuaweiSettings({ tasks: { ai_devspace_try: false } });
  scenario.signInCode = 20020;
  scenario.signedInOnServer = false;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().tasks.daily_login.runStatus, "need_realname");
  assert.equal(state().autoRetry, null, "需要实名时停止自动重试");
  assert.equal(alarmsMap.has(catchup), false);
  now = new Date(2026, 11, 12, 23, 55).getTime();
  scenario.unavailable = true;
  await fireAlarm(core.HUAWEI_ALARM_NAME);
  assert.equal(state().autoRetry.nextAt, 0, "重试不跨午夜");
  assert.equal(alarmsMap.has(catchup), false);
}

/* 针对 AI 云原生任务 401 自愈场景的专项服务编排单测 */
async function runAiNativeRecoveryTests() {
  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-service.js"), "utf8");
  const now = Date.now();
  const expiredJwt = makeTestJwt(now - 3600 * 1000);
  const freshJwt = makeTestJwt(now + 3600 * 1000);
  const midRefreshedJwt = makeTestJwt(now + 7200 * 1000);

  function makeResponse(status, body) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  }

  function createServiceSandbox({ fetchImpl, onProbe }) {
    const createdTabs = [];
    const removedTabs = [];
    const tabStore = new Map();
    let tabSeq = 500;
    const chrome = {
      storage: { local: { get: async () => ({}), set: async () => {} } },
      alarms: { create: async () => {}, clear: async () => {}, get: async () => null, onAlarm: { addListener: () => {} } },
      notifications: { create: async () => {}, clear: async () => {}, onClicked: { addListener: () => {} } },
      tabs: {
        query: async () => [],
        create: async opts => {
          const id = ++tabSeq;
          const tab = { id, url: opts.url, active: Boolean(opts.active), status: "complete", discarded: false };
          tabStore.set(id, tab);
          createdTabs.push(tab);
          return tab;
        },
        get: async id => tabStore.get(id) || null,
        remove: async id => { tabStore.delete(id); removedTabs.push(id); },
        sendMessage: async (_tabId, msg) => (onProbe ? onProbe(msg) : null),
        onRemoved: { addListener: () => {}, removeListener: () => {} },
        onUpdated: { addListener: () => {}, removeListener: () => {} }
      },
      runtime: {
        getURL: p => `chrome-extension://test-ext/${p}`,
        getPlatformInfo: async () => ({ os: "win" }),
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} }
      }
    };
    const sandbox = {
      console, Date, Math, Promise, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, RegExp,
      encodeURIComponent, AbortController,
      crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000002" },
      setTimeout: fn => { fn(); return 0; },
      clearTimeout: () => {},
      fetch: fetchImpl,
      chrome,
      huaweiGrowCore: core
    };
    vm.runInNewContext(serviceCode, sandbox, { filename: "huawei-grow-service.js" });
    sandbox.sleep = async () => {};
    sandbox.sleepWithKeepAlive = async (_ms, onTick) => {
      if (typeof onTick === "function") await onTick(38000, 38000);
    };
    return { sandbox, createdTabs, removedTabs };
  }

  // R1：缓存 JWT 已过期 -> 零标签页后台 POST /api/v1/auth/refresh 自动续签并完成上报，且按真实 JWT exp 保存有效期
  {
    let refreshCount = 0;
    let reportCount = 0;
    const { sandbox, createdTabs } = createServiceSandbox({
      fetchImpl: async (url, opts = {}) => {
        if (url.endsWith("/api/v1/auth/refresh")) {
          refreshCount += 1;
          assert.deepEqual(JSON.parse(opts.body), { refresh_token: "rt_valid" });
          return makeResponse(200, { code: 0, data: { access_token: freshJwt, refresh_token: "rt_rotated" } });
        }
        assert.equal(opts.headers?.Authorization, `Bearer ${freshJwt}`);
        if (url.endsWith("/api/v1/growth/points/completion")) {
          return makeResponse(200, { code: 0, data: { daily_practice: { completed: reportCount > 0 } } });
        }
        if (url.includes("/api/v1/practices?")) {
          return makeResponse(200, { code: 0, data: { items: [{ id: "p_auto_1", title: "自动续签案例", start_button_enabled: true }] } });
        }
        if (url.endsWith("/api/v1/practices/p_auto_1") || url.endsWith("/api/v1/practices/p_auto_1/start")) {
          return makeResponse(200, { code: 0, data: {} });
        }
        if (url.endsWith("/api/v1/analytics/practice-starts")) {
          reportCount += 1;
          return makeResponse(200, { code: 0, data: {} });
        }
        throw new Error("未预期请求: " + url);
      }
    });

    const res = await sandbox.executeAiNativePractice(
      { accessToken: expiredJwt, refreshToken: "rt_valid", expiresAt: now + 3600 * 1000, updatedAt: now - 7200 * 1000 },
      [],
      () => {}
    );
    assert.equal(res.status, "pending_sync");
    assert.equal(refreshCount, 1, "缓存 JWT 过期时应直接走后台 refresh 续签");
    assert.equal(createdTabs.length, 0, "refresh 续签成功时不应打开任何后台标签页");
    assert.equal(res.updatedToken.accessToken, freshJwt);
    assert.equal(res.updatedToken.refreshToken, "rt_rotated");
    assert.equal(res.updatedToken.expiresAt, core.parseJwtExpiryMs(freshJwt), "应写入真实 JWT exp 而非硬编码 +6 小时");
  }

  // R2：阅读 40 秒后上报 practice-starts 时令牌中途过期返回 401 -> 自动 refresh 并重试上报成功
  {
    let reportAttempt = 0;
    const { sandbox, createdTabs } = createServiceSandbox({
      fetchImpl: async (url, opts = {}) => {
        if (url.endsWith("/api/v1/auth/refresh")) {
          return makeResponse(200, { code: 0, data: { access_token: midRefreshedJwt, refresh_token: "rt_mid_new" } });
        }
        if (url.endsWith("/api/v1/growth/points/completion")) {
          return makeResponse(200, { code: 0, data: { daily_practice: { completed: reportAttempt >= 2 } } });
        }
        if (url.includes("/api/v1/practices?")) {
          return makeResponse(200, { code: 0, data: { items: [{ id: "p_mid_1", title: "中途续签案例", start_button_enabled: true }] } });
        }
        if (url.endsWith("/api/v1/practices/p_mid_1") || url.endsWith("/api/v1/practices/p_mid_1/start")) {
          return makeResponse(200, { code: 0, data: {} });
        }
        if (url.endsWith("/api/v1/analytics/practice-starts")) {
          reportAttempt += 1;
          if (reportAttempt === 1) {
            return makeResponse(401, { code: "UNAUTHORIZED" });
          }
          assert.equal(opts.headers?.Authorization, `Bearer ${midRefreshedJwt}`);
          return makeResponse(200, { code: 0, data: {} });
        }
        throw new Error("未预期请求: " + url);
      }
    });

    const res = await sandbox.executeAiNativePractice(
      { accessToken: freshJwt, refreshToken: "rt_mid", expiresAt: core.parseJwtExpiryMs(freshJwt), updatedAt: now },
      [],
      () => {}
    );
    assert.equal(res.status, "pending_sync", "上报中途遇 401 应自动 refresh 并重试成功");
    assert.equal(reportAttempt, 2);
    assert.equal(createdTabs.length, 0);
    assert.equal(res.updatedToken.accessToken, midRefreshedJwt);
  }

  // R3：缓存 401 + refresh 401 + 后台页 eco-login 确认为未登录 -> 返回 need_login 且必须清空缓存（绝不毒化缓存）
  {
    let probeStep = 0;
    let receivedRejected = null;
    const { sandbox, createdTabs, removedTabs } = createServiceSandbox({
      fetchImpl: async url => {
        if (url.endsWith("/api/v1/growth/points/completion") || url.endsWith("/api/v1/auth/refresh")) {
          return makeResponse(401, { code: "UNAUTHORIZED" });
        }
        throw new Error("未预期请求: " + url);
      },
      onProbe: msg => {
        receivedRejected = msg.rejectedTokens;
        probeStep += 1;
        if (probeStep === 1) {
          return { status: "waiting", hasEuiIdentity: true, sawEui401: true, detail: "等待同步…" };
        }
        // eco-login 确认未登录后清除 eui_identity
        return { status: "waiting", hasEuiIdentity: false, sawEui401: true, detail: "等待同步…" };
      }
    });

    const res = await sandbox.executeAiNativePractice(
      { accessToken: freshJwt, refreshToken: "rt_dead", expiresAt: core.parseJwtExpiryMs(freshJwt), updatedAt: now },
      [],
      () => {}
    );
    assert.equal(res.status, "need_login");
    assert.deepEqual([...receivedRejected], [freshJwt], "应将已 401 的缓存令牌传给桥接脚本拒用");
    assert.equal(res.updatedToken.accessToken, "", "401 失败时必须清空缓存令牌，绝不再写回失效 token");
    assert.equal(res.updatedToken.expiresAt, 0);
    assert.equal(createdTabs.length, 1);
    assert.equal(removedTabs.length, 1, "后台辅助页必须安全关闭");
  }
}

/* 针对 AtomGit / GitCode 桥接白名单、禁 unstar 与三层会话自愈的专项单测 */
async function runGitCodeBridgeTests() {
  const bridgeCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-bridge.js"), "utf8");

  function createGitCodeHarness(hostname, fetchImpl) {
    const lsMap = new Map();
    let messageListener = null;
    const localStorage = {
      getItem: k => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => { lsMap.set(k, String(v)); },
      removeItem: k => { lsMap.delete(k); }
    };
    const sandbox = {
      console, Date, Math, Promise, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, RegExp, URL,
      AbortController, encodeURIComponent,
      atob: b64 => Buffer.from(b64, "base64").toString("binary"),
      setTimeout: () => 0,
      clearTimeout: () => {},
      location: { hostname, href: `https://${hostname}/harmony-practice-center` },
      window: { localStorage, addEventListener: () => {}, dispatchEvent: () => {}, getComputedStyle: () => ({}) },
      localStorage,
      document: { body: { innerText: "" }, querySelectorAll: () => [] },
      Element: class {},
      fetch: fetchImpl,
      chrome: { runtime: { onMessage: { addListener: fn => { messageListener = fn; } } } }
    };
    vm.runInNewContext(bridgeCode, sandbox, { filename: "huawei-grow-bridge.js" });

    const send = msg => new Promise(resolve => {
      const ret = messageListener(msg, {}, resolve);
      assert.equal(ret, true);
    });
    return { lsMap, send };
  }

  function makeJsonResp(status, data) {
    const text = typeof data === "string" ? data : JSON.stringify(data);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
      json: async () => JSON.parse(text)
    };
  }

  // G1：严格白名单 + 严禁 /unstar
  {
    let fetchHits = 0;
    const h = createGitCodeHarness("gitcode.com", async (url, opts) => {
      fetchHits += 1;
      assert.equal(url, "https://web-api.gitcode.com/api/v2/projects/10597215/star");
      assert.equal(opts.headers.Authorization, "Bearer tok_gc");
      assert.equal(opts.headers["X-App-Channel"], "gitcode-fe");
      return makeJsonResp(200, { star_count: 100 });
    });
    h.lsMap.set("access_token", "tok_gc");

    const blockedUnstar = await h.send({
      type: "quiet-play:huawei-bridge-fetch",
      url: "https://web-api.gitcode.com/api/v2/projects/10597215/unstar",
      method: "POST"
    });
    assert.equal(blockedUnstar.ok, false);
    assert.equal(blockedUnstar.status, 403, "必须严格拦截任何 unstar 请求并返回 403");

    const blockedDelete = await h.send({
      type: "quiet-play:huawei-bridge-fetch",
      url: "https://web-api.gitcode.com/api/v2/projects/10597215",
      method: "POST"
    });
    assert.equal(blockedDelete.status, 400, "非白名单写接口必须返回 400");

    const okStar = await h.send({
      type: "quiet-play:huawei-bridge-fetch",
      url: "https://web-api.gitcode.com/api/v2/projects/10597215/star",
      method: "POST"
    });
    assert.equal(okStar.ok, true);
    assert.equal(fetchHits, 1);
  }

  // G2：无 localStorage access_token 时借 SSO Cookie 调用 /uc/api/v1/user/oauth/token 换票并验活
  {
    const h = createGitCodeHarness("atomgit.com", async (url, opts) => {
      if (url === "https://web-api.atomgit.com/uc/api/v1/user/oauth/token") {
        return makeJsonResp(200, { access_token: "atom_sso_tok", refresh_token: "atom_rt" });
      }
      if (url === "https://web-api.atomgit.com/uc/api/v1/user/oauth/userInfo") {
        assert.equal(opts.headers.Authorization, "Bearer atom_sso_tok");
        return makeJsonResp(200, { data: { username: "atom_user_1" } });
      }
      throw new Error("未预期请求: " + url);
    });
    const res = await h.send({ type: "quiet-play:huawei-bridge-gitcode-probe" });
    assert.equal(res.status, "ok");
    assert.equal(res.apiBase, "https://web-api.atomgit.com");
    assert.equal(res.username, "atom_user_1");
    assert.equal(h.lsMap.get("access_token"), "atom_sso_tok");
  }

  // G3：旧 access_token 返回 401 时走 /uc/api/v1/user/token/refresh 自动续签并验活
  {
    let refreshCalled = 0;
    const h = createGitCodeHarness("gitcode.com", async (url, opts) => {
      if (url === "https://web-api.gitcode.com/uc/api/v1/user/oauth/userInfo") {
        if (opts.headers.Authorization === "Bearer tok_new") {
          return makeJsonResp(200, { username: "gc_refreshed" });
        }
        return makeJsonResp(401, { error_message: "Unauthorized" });
      }
      if (url === "https://web-api.gitcode.com/uc/api/v1/user/token/refresh") {
        refreshCalled += 1;
        assert.equal(opts.body, "refresh_token=rt_good");
        return makeJsonResp(200, { access_token: "tok_new", refresh_token: "rt_next" });
      }
      throw new Error("未预期请求: " + url);
    });
    h.lsMap.set("access_token", "tok_stale");
    h.lsMap.set("refresh_token", "rt_good");

    const res = await h.send({ type: "quiet-play:huawei-bridge-gitcode-probe" });
    assert.equal(res.status, "ok");
    assert.equal(refreshCalled, 1);
    assert.equal(res.username, "gc_refreshed");
    assert.equal(h.lsMap.get("refresh_token"), "rt_next");
  }
}

/* 针对鸿蒙案例仓 Star 任务的边界与异常分支专项单测 */
async function runHarmonyStarTests() {
  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "huawei-grow-service.js"), "utf8");

  function createStarSandbox({ bridgeFetch, gitcodeProbe }) {
    const createdTabs = [];
    const removedTabs = [];
    const tabStore = new Map();
    let tabSeq = 700;
    const chrome = {
      storage: { local: { get: async () => ({}), set: async () => {} } },
      alarms: { create: async () => {}, clear: async () => {}, get: async () => null, onAlarm: { addListener: () => {} } },
      notifications: { create: async () => {}, clear: async () => {}, onClicked: { addListener: () => {} } },
      tabs: {
        query: async () => [],
        create: async opts => {
          const id = ++tabSeq;
          const tab = { id, url: opts.url, active: Boolean(opts.active), status: "complete", discarded: false };
          tabStore.set(id, tab);
          createdTabs.push(tab);
          return tab;
        },
        get: async id => tabStore.get(id) || null,
        remove: async id => { tabStore.delete(id); removedTabs.push(id); },
        sendMessage: async (tabId, msg) => {
          const tab = tabStore.get(tabId);
          if (!tab) throw new Error("tab not found");
          const host = new URL(tab.url).hostname;
          if (msg.type === "quiet-play:huawei-bridge-ping") return { ok: true, host };
          if (msg.type === "quiet-play:huawei-bridge-gitcode-probe") return gitcodeProbe(host, tab);
          if (msg.type === "quiet-play:huawei-bridge-fetch") return bridgeFetch(msg.url, msg, host);
          return null;
        },
        onRemoved: { addListener: () => {}, removeListener: () => {} },
        onUpdated: { addListener: () => {}, removeListener: () => {} }
      },
      runtime: {
        getURL: p => `chrome-extension://test-ext/${p}`,
        getPlatformInfo: async () => ({ os: "win" }),
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} }
      }
    };
    const sandbox = {
      console, Date, Math, Promise, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, RegExp,
      encodeURIComponent, AbortController,
      crypto: { randomUUID: () => "00000000-0000-4000-8000-000000000003" },
      setTimeout: fn => { fn(); return 0; },
      clearTimeout: () => {},
      fetch: async () => { throw new Error("不应绕过同站桥接直调 fetch"); },
      chrome,
      huaweiGrowCore: core
    };
    vm.runInNewContext(serviceCode, sandbox, { filename: "huawei-grow-service.js" });
    sandbox.sleep = async () => {};
    return { sandbox, createdTabs, removedTabs };
  }

  // S1：鸿蒙未绑定 GitCode -> 返回 need_bind，绝不打开 GitCode 标签页
  {
    const { sandbox, createdTabs, removedTabs } = createStarSandbox({
      gitcodeProbe: () => { throw new Error("未绑定时不应探查 GitCode"); },
      bridgeFetch: async url => {
        if (url.endsWith("/api/growth/tasks/gitcode-star")) {
          return { ok: true, status: 200, json: { logged_in: true, task: { today_status: "todo", git_bound: false } }, text: "" };
        }
        if (url.endsWith("/api/growth/bindings")) {
          return { ok: true, status: 200, json: { bindings: [], gitcode_ready: true }, text: "" };
        }
        throw new Error("未预期请求: " + url);
      }
    });
    const res = await sandbox.executeHarmonyStarCaseRepo([], () => {});
    assert.equal(res.status, "need_bind");
    assert.equal(createdTabs.length, 1);
    assert.equal(removedTabs.length, 1);
  }

  // S2：浏览器登录 GitCode 账号与鸿蒙绑定账号不一致 -> 返回 need_gitcode_login 且绝不点 Star
  {
    let starHits = 0;
    const { sandbox, removedTabs, createdTabs } = createStarSandbox({
      gitcodeProbe: () => ({
        status: "ok",
        host: "gitcode.com",
        apiBase: "https://web-api.gitcode.com",
        accessToken: "tok",
        username: "other_user",
        userInfo: { username: "other_user" }
      }),
      bridgeFetch: async url => {
        if (url.endsWith("/api/growth/tasks/gitcode-star")) {
          return { ok: true, status: 200, json: { logged_in: true, task: { today_status: "todo", git_bound: true, orgs: ["harmony-practice-center"] } }, text: "" };
        }
        if (url.endsWith("/api/growth/bindings")) {
          return { ok: true, status: 200, json: { bindings: [{ provider: "gitcode", login: "bound_user" }] }, text: "" };
        }
        if (url.endsWith("/api/growth/tasks/gitcode-star/submit")) {
          return { ok: true, status: 200, json: { completed: false }, text: "" };
        }
        if (url.endsWith("/star")) starHits += 1;
        throw new Error("未预期请求: " + url);
      }
    });
    const res = await sandbox.executeHarmonyStarCaseRepo([], () => {});
    assert.equal(res.status, "need_gitcode_login");
    assert.match(res.detail, /不一致/);
    assert.equal(starHits, 0, "账号不一致时绝不能执行 Star");
    assert.equal(removedTabs.length, createdTabs.length);
  }

  // S3：gitcode.com 未登录，但 atomgit.com 已登录 -> 自动切换 atomgit.com，跳过实测已 Star 仓并对未 Star 仓完成点 Star 与核验
  {
    let starredProjectId = null;
    const { sandbox, createdTabs, removedTabs } = createStarSandbox({
      gitcodeProbe: host => {
        if (host === "gitcode.com") return { status: "need_login", host, apiBase: "https://web-api.gitcode.com" };
        return {
          status: "ok",
          host: "atomgit.com",
          apiBase: "https://web-api.atomgit.com",
          accessToken: "atom_tok",
          username: "my_dev",
          userInfo: { username: "my_dev" }
        };
      },
      bridgeFetch: async url => {
        if (url.endsWith("/api/growth/tasks/gitcode-star")) {
          return { ok: true, status: 200, json: { logged_in: true, task: { today_status: starredProjectId ? "done" : "todo", git_bound: true, orgs: ["harmony-practice-center"], points_hint: 30 } }, text: "" };
        }
        if (url.endsWith("/api/growth/bindings")) {
          return { ok: true, status: 200, json: { bindings: [{ provider: "gitcode", login: "my_dev" }] }, text: "" };
        }
        if (url.endsWith("/api/growth/tasks/gitcode-star/submit")) {
          return { ok: true, status: 200, json: { completed: Boolean(starredProjectId) }, text: "" };
        }
        if (url.startsWith("https://web-api.atomgit.com/api/v2/groups/harmony-practice-center/projects")) {
          return {
            ok: true,
            status: 200,
            json: {
              page_count: 1,
              content: [
                { id: 201, name: "仓A", path_with_namespace: "harmony-practice-center/repo-a", starred: null },
                { id: 202, name: "仓B", path_with_namespace: "harmony-practice-center/repo-b", starred: null }
              ]
            },
            text: ""
          };
        }
        if (url.endsWith("/api/v2/projects/harmony-practice-center%2Frepo-a")) {
          return { ok: true, status: 200, json: { id: 201, name: "仓A", starred: true }, text: "" };
        }
        if (url.endsWith("/api/v2/projects/harmony-practice-center%2Frepo-b")) {
          return { ok: true, status: 200, json: { id: 202, name: "仓B", starred: false }, text: "" };
        }
        if (url.endsWith("/api/v2/projects/202/star")) {
          starredProjectId = 202;
          return { ok: true, status: 200, json: { star_count: 10 }, text: "" };
        }
        throw new Error("未预期请求: " + url);
      }
    });
    const res = await sandbox.executeHarmonyStarCaseRepo([], () => {});
    assert.equal(res.status, "pending_sync");
    assert.equal(starredProjectId, 202, "应自动跳过实测已 Star 的 201 并只 Star 202");
    assert.equal(res.nextStarredRepos.includes("harmony-practice-center/repo-b"), true);
    assert.equal(createdTabs.some(t => t.url.startsWith("https://atomgit.com/")), true, "gitcode.com 未登录时应自动回退探测 atomgit.com");
    assert.equal(removedTabs.length, createdTabs.length);
  }

  // S4：今天早些时候已手动 Star，阶段 A 乐观核验直接达标 -> 零新增 Star、不打开 GitCode 标签页
  {
    const { sandbox, createdTabs, removedTabs } = createStarSandbox({
      gitcodeProbe: () => { throw new Error("已达标不应打开 GitCode"); },
      bridgeFetch: async url => {
        if (url.endsWith("/api/growth/tasks/gitcode-star")) {
          return { ok: true, status: 200, json: { logged_in: true, task: { today_status: "todo", git_bound: true, orgs: ["harmony-practice-center"] } }, text: "" };
        }
        if (url.endsWith("/api/growth/bindings")) {
          return { ok: true, status: 200, json: { bindings: [{ provider: "gitcode", login: "my_dev" }] }, text: "" };
        }
        if (url.endsWith("/api/growth/tasks/gitcode-star/submit")) {
          return { ok: true, status: 200, json: { completed: true }, text: "" };
        }
        throw new Error("未预期请求: " + url);
      }
    });
    const res = await sandbox.executeHarmonyStarCaseRepo([], () => {});
    assert.equal(res.status, "pending_sync");
    assert.equal(createdTabs.length, 1, "只应打开一次鸿蒙站核验，绝不多开 GitCode 页");
    assert.equal(removedTabs.length, 1);
  }
}

async function main() {
  runCoreTests();
  await runBridgeTests();
  await runGitCodeBridgeTests();
  await runServiceTests();
  await runAiNativeRecoveryTests();
  await runHarmonyStarTests();
  console.log("华为云每日积分模块单元测试全部通过（核心逻辑 + 桥接脚本 + GitCode白名单与自愈 + 服务编排与梯度重试 + AI云原生401自愈 + 鸿蒙Star边界）");
}

main().catch(err => {
  console.error("测试失败：", err);
  process.exit(1);
});
