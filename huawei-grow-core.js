/* 华为云开发者成长中心 · 每日积分任务核心逻辑与数据模型（零外部依赖，兼容扩展与 Node 单测） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.huaweiGrowCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const HUAWEI_DATA_KEY = "quiet-play:huawei-grow:data";
  const HUAWEI_SETTINGS_KEY = "quiet-play:huawei-grow:settings";
  const HUAWEI_ALARM_NAME = "quiet-play:huawei-grow-daily";
  const HUAWEI_FOLLOWUP_ALARM_NAME = "quiet-play:huawei-grow-followup";
  const HUAWEI_CATCHUP_ALARM_NAME = "quiet-play:huawei-grow-catchup";
  const HUAWEI_LEGACY_KEEPALIVE_ALARM = "quiet-play:huawei-grow-keepalive";
  const HUAWEI_NOTIFY_PREFIX = "quiet-play:huawei-grow-notify:";

  const GROW_HOME_URL = "https://grow.developer.huaweicloud.com/";
  const GROW_LOGIN_URL =
    "https://auth.huaweicloud.com/authui/login.html?service=https%3A%2F%2Fgrow.developer.huaweicloud.com%2F&locale=zh-cn#/login";
  const GROW_API_BASE = "https://grow-dataset.developer.huaweicloud.com/api";
  const HARMONY_BASE = "https://harmonybp.developer.huaweicloud.com";
  const AIDEVBP_BASE = "https://aidevbp.developer.huaweicloud.com";
  const AGENT_BASE = "https://hands-on-agent.developer.huaweicloud.com";
  const DEVSPACE_TRIAL_URL = "https://devstation.developer.huaweicloud.com/aidevspace?utm_source=officeagent";
  const GITCODE_BASE = "https://gitcode.com";
  const GITCODE_WEB_API_BASE = "https://web-api.gitcode.com";
  const GITCODE_LOGIN_URL = "https://gitcode.com/login";
  const ATOMGIT_BASE = "https://atomgit.com";
  const ATOMGIT_WEB_API_BASE = "https://web-api.atomgit.com";
  const DEFAULT_HARMONY_STAR_ORG = "harmony-practice-center";

  /* 5 项可自动化每日积分任务（合计 110 积分/天） */
  const DAILY_TASK_DEFS = Object.freeze([
    Object.freeze({
      tag: "daily_login",
      title: "每日签到",
      shortTitle: "每日签到",
      points: 10,
      mode: "api",
      modeLabel: "后台直连",
      url: GROW_HOME_URL,
      description: "每日登录成长中心并完成签到"
    }),
    Object.freeze({
      tag: "hm_daily_case_view",
      title: "每日浏览一个鸿蒙案例",
      shortTitle: "浏览鸿蒙案例",
      points: 10,
      mode: "api",
      modeLabel: "后台随机浏览",
      url: `${HARMONY_BASE}/#practice-tasks`,
      description: "在鸿蒙开发实践中心自然浏览任意案例超过 30 秒"
    }),
    Object.freeze({
      tag: "hm_star_case_repo",
      title: "Star一个鸿蒙案例代码仓",
      shortTitle: "Star 鸿蒙案例仓",
      points: 30,
      mode: "hybrid",
      modeLabel: "自动 Star 核验",
      url: `${HARMONY_BASE}/#practice-tasks`,
      description: "复用浏览器 AtomGit（GitCode）会话自动 Star 1 个未点过的鸿蒙案例仓并完成核验（不取消 Star）"
    }),
    Object.freeze({
      tag: "ai_native_daily_case",
      title: "体验AI云原生实践案例",
      shortTitle: "AI 云原生实践",
      points: 30,
      mode: "hybrid",
      modeLabel: "后台随机体验",
      url: `${AIDEVBP_BASE}/#tasks`,
      description: "在 AI 云原生开发实践中心随机浏览 36–54 秒后上报开始实践"
    }),
    Object.freeze({
      tag: "ai_devspace_try",
      title: "体验 AI DevSpace",
      shortTitle: "体验 DevSpace",
      points: 30,
      mode: "tab",
      modeLabel: "免费体验版",
      url: DEVSPACE_TRIAL_URL,
      description: "静默打开免费非持久化 AI DevSpace 体验版（不消耗核时额度）"
    })
  ]);

  const DAILY_TASK_TAGS = Object.freeze(DAILY_TASK_DEFS.map(t => t.tag));
  const TASK_DEF_BY_TAG = Object.freeze(
    Object.fromEntries(DAILY_TASK_DEFS.map(t => [t.tag, t]))
  );

  /* 自动签到项目注册表：便于后续扩展其他网站/平台的每日签到项目 */
  const CHECKIN_PROJECTS = Object.freeze([
    Object.freeze({
      id: "huawei-grow",
      name: "华为云成长中心",
      shortName: "华为云",
      homeUrl: GROW_HOME_URL,
      loginUrl: GROW_LOGIN_URL,
      maxDailyPoints: DAILY_TASK_DEFS.reduce((sum, item) => sum + item.points, 0),
      unitLabel: "积分",
      description: "每日签到、浏览与 Star 鸿蒙案例仓、体验 AI 云原生实践与免费版 AI DevSpace"
    })
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    runTime: "09:40",
    notifyOnComplete: true,
    notifyOnActionNeeded: true,
    autoResumeAfterLogin: true,
    tasks: Object.freeze({
      daily_login: true,
      hm_daily_case_view: true,
      hm_star_case_repo: true,
      ai_native_daily_case: true,
      ai_devspace_try: true
    })
  });

  /* 异步子站上报后，在 12 分钟内保持“预计 5 分钟内到账”状态避免误回退为待完成 */
  const PENDING_SYNC_GRACE_MS = 12 * 60 * 1000;
  const AUTO_RETRY_MINUTES = [15, 30, 60, 120, 240];

  function todayYmd(date) {
    const d = date instanceof Date ? date : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function sanitizeTimeString(raw, fallback = DEFAULT_SETTINGS.runTime) {
    if (typeof raw !== "string" || !/^\d{2}:\d{2}$/.test(raw)) return fallback;
    const [hh, mm] = raw.split(":").map(Number);
    if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return fallback;
    }
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }

  function sanitizeSettings(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const rawTasks = s.tasks && typeof s.tasks === "object" ? s.tasks : {};
    const tasks = {};
    for (const tag of DAILY_TASK_TAGS) {
      tasks[tag] = typeof rawTasks[tag] === "boolean" ? rawTasks[tag] : DEFAULT_SETTINGS.tasks[tag];
    }
    return {
      enabled: typeof s.enabled === "boolean" ? s.enabled : DEFAULT_SETTINGS.enabled,
      runTime: sanitizeTimeString(s.runTime, DEFAULT_SETTINGS.runTime),
      notifyOnComplete: typeof s.notifyOnComplete === "boolean" ? s.notifyOnComplete : DEFAULT_SETTINGS.notifyOnComplete,
      notifyOnActionNeeded: typeof s.notifyOnActionNeeded === "boolean" ? s.notifyOnActionNeeded : DEFAULT_SETTINGS.notifyOnActionNeeded,
      autoResumeAfterLogin: typeof s.autoResumeAfterLogin === "boolean" ? s.autoResumeAfterLogin : DEFAULT_SETTINGS.autoResumeAfterLogin,
      tasks
    };
  }

  function randomInt(min, max, rng = Math.random) {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (hi <= lo) return lo;
    const r = typeof rng === "function" ? rng() : Math.random();
    const clamped = Math.min(0.999999999, Math.max(0, Number.isFinite(r) ? r : 0));
    return lo + Math.floor(clamped * (hi - lo + 1));
  }

  function computeNextRunTimestamp(runTime, now) {
    const current = now instanceof Date ? now : new Date();
    const valid = sanitizeTimeString(runTime);
    const [hh, mm] = valid.split(":").map(Number);
    const target = new Date(
      current.getFullYear(),
      current.getMonth(),
      current.getDate(),
      hh,
      mm,
      0,
      0
    );
    // 已过设定时间（含 30 秒缓冲防止同分钟反复触发）则安排到明天同一时间
    if (target.getTime() <= current.getTime() + 30000) {
      target.setDate(target.getDate() + 1);
    }
    return target.getTime();
  }

  /* 在设定时间点后附加 0 ~ maxJitterMinutes 分钟自然随机偏移，避免每天同一秒准点触发 */
  function computeJitteredRunTimestamp(runTime, now, maxJitterMinutes = 8, rng = Math.random) {
    const base = computeNextRunTimestamp(runTime, now);
    const maxMs = Math.max(0, Number(maxJitterMinutes) || 0) * 60 * 1000;
    if (maxMs <= 0) return base;
    return base + randomInt(10000, maxMs, rng);
  }

  function passedScheduledTime(runTime, now) {
    const current = now instanceof Date ? now : new Date();
    const [hh, mm] = sanitizeTimeString(runTime).split(":").map(Number);
    return current.getHours() > hh || (current.getHours() === hh && current.getMinutes() >= mm);
  }

  // 每次从本次失败时刻起算。保留 nextAt 为 0 的记录，避免当天再次被当作漏跑。
  function nextAutoRetry(previous, signInOnly, nowMs, today) {
    const failures = (previous?.failures || 0) + 1;
    const minutes = AUTO_RETRY_MINUTES[failures - 1];
    const nextAt = minutes ? nowMs + minutes * 60000 : 0;
    return {
      failures,
      signInOnly,
      nextAt: nextAt && todayYmd(new Date(nextAt)) === today ? nextAt : 0
    };
  }

  function createDefaultTaskState(def) {
    return {
      id: "",
      tag: def.tag,
      title: def.title,
      shortTitle: def.shortTitle,
      points: def.points,
      url: def.url,
      mode: def.mode,
      modeLabel: def.modeLabel,
      enable: true,
      isFinish: false,
      completedTimes: 0,
      taskLimit: 1,
      runStatus: "idle",
      runDetail: "",
      runAt: 0,
      runDate: "",
      actionUrl: "",
      actionLabel: ""
    };
  }

  function defaultData() {
    const tasks = {};
    for (const def of DAILY_TASK_DEFS) {
      tasks[def.tag] = createDefaultTaskState(def);
    }
    return {
      loggedIn: null,
      account: {
        displayName: "",
        totalPoints: 0,
        isFirstNaturalPerson: null,
        selectionRequired: false,
        multiAccount: false
      },
      tasks,
      lastSyncAt: 0,
      lastSyncDate: "",
      lastRunAt: 0,
      lastRunDate: "",
      autoRetry: null,
      lastError: "",
      lastSummary: "",
      running: false,
      runningProgress: "",
      followupRemaining: 0,
      notifiedLoginDate: "",
      pendingResumeDate: "",
      aidevbpToken: {
        accessToken: "",
        refreshToken: "",
        expiresAt: 0,
        updatedAt: 0
      },
      recentCaseIds: {
        harmony: [],
        aidevbp: [],
        gitcodeStarred: []
      },
      history: []
    };
  }

  function normalizeData(raw, today) {
    const base = defaultData();
    if (!raw || typeof raw !== "object") return base;
    const currentDay = today || todayYmd();
    const rawTasks = raw.tasks && typeof raw.tasks === "object" ? raw.tasks : {};
    const tasks = {};

    for (const def of DAILY_TASK_DEFS) {
      const prev = rawTasks[def.tag] && typeof rawTasks[def.tag] === "object" ? rawTasks[def.tag] : {};
      const sameDay = prev.runDate === currentDay;
      const syncSameDay = raw.lastSyncDate === currentDay;
      const isFinish = syncSameDay ? Boolean(prev.isFinish) : false;
      const completedTimes = syncSameDay && Number.isFinite(Number(prev.completedTimes)) ? Number(prev.completedTimes) : 0;
      let runStatus = sameDay && typeof prev.runStatus === "string" ? prev.runStatus : "idle";
      let runDetail = sameDay && typeof prev.runDetail === "string" ? prev.runDetail : "";
      let actionUrl = sameDay && typeof prev.actionUrl === "string" ? prev.actionUrl : "";
      let actionLabel = sameDay && typeof prev.actionLabel === "string" ? prev.actionLabel : "";
      if (isFinish && runStatus !== "running") {
        runStatus = "done";
        if (!runDetail) runDetail = "今日已完成";
        actionUrl = "";
        actionLabel = "";
      }
      tasks[def.tag] = {
        ...createDefaultTaskState(def),
        id: typeof prev.id === "string" ? prev.id : "",
        title: typeof prev.title === "string" && prev.title ? prev.title : def.title,
        points: Number.isFinite(Number(prev.points)) && Number(prev.points) > 0 ? Number(prev.points) : def.points,
        url: typeof prev.url === "string" && prev.url ? prev.url : def.url,
        enable: typeof prev.enable === "boolean" ? prev.enable : true,
        isFinish,
        completedTimes,
        taskLimit: Number.isFinite(Number(prev.taskLimit)) && Number(prev.taskLimit) > 0 ? Number(prev.taskLimit) : 1,
        runStatus,
        runDetail,
        runAt: sameDay && Number.isFinite(Number(prev.runAt)) ? Number(prev.runAt) : 0,
        runDate: sameDay ? currentDay : "",
        actionUrl,
        actionLabel
      };
    }

    const rawAcct = raw.account && typeof raw.account === "object" ? raw.account : {};
    const rawToken = raw.aidevbpToken && typeof raw.aidevbpToken === "object" ? raw.aidevbpToken : {};
    const rawRecent = raw.recentCaseIds && typeof raw.recentCaseIds === "object" ? raw.recentCaseIds : {};
    const retry = raw.autoRetry;
    const autoRetry = raw.lastRunDate === currentDay &&
      Number.isInteger(retry?.failures) && retry.failures > 0 &&
      !(retry.signInOnly && tasks.daily_login.runStatus === "done")
      ? {
          failures: retry.failures,
          signInOnly: Boolean(retry.signInOnly),
          nextAt: retry.failures <= AUTO_RETRY_MINUTES.length && Number.isFinite(retry.nextAt) &&
            todayYmd(new Date(retry.nextAt)) === currentDay ? retry.nextAt : 0
        }
      : null;

    return {
      ...base,
      loggedIn: typeof raw.loggedIn === "boolean" ? raw.loggedIn : null,
      account: {
        displayName: typeof rawAcct.displayName === "string" ? rawAcct.displayName : "",
        totalPoints: Number.isFinite(Number(rawAcct.totalPoints)) ? Number(rawAcct.totalPoints) : 0,
        isFirstNaturalPerson: typeof rawAcct.isFirstNaturalPerson === "boolean" ? rawAcct.isFirstNaturalPerson : null,
        selectionRequired: Boolean(rawAcct.selectionRequired),
        multiAccount: Boolean(rawAcct.multiAccount)
      },
      tasks,
      lastSyncAt: Number.isFinite(Number(raw.lastSyncAt)) ? Number(raw.lastSyncAt) : 0,
      lastSyncDate: typeof raw.lastSyncDate === "string" ? raw.lastSyncDate : "",
      lastRunAt: Number.isFinite(Number(raw.lastRunAt)) ? Number(raw.lastRunAt) : 0,
      lastRunDate: typeof raw.lastRunDate === "string" ? raw.lastRunDate : "",
      autoRetry,
      lastError: typeof raw.lastError === "string" ? raw.lastError : "",
      lastSummary: typeof raw.lastSummary === "string" ? raw.lastSummary : "",
      running: Boolean(raw.running),
      runningProgress: typeof raw.runningProgress === "string" ? raw.runningProgress : "",
      followupRemaining: Number.isFinite(Number(raw.followupRemaining)) ? Number(raw.followupRemaining) : 0,
      notifiedLoginDate: typeof raw.notifiedLoginDate === "string" ? raw.notifiedLoginDate : "",
      pendingResumeDate: typeof raw.pendingResumeDate === "string" ? raw.pendingResumeDate : "",
      aidevbpToken: {
        accessToken: typeof rawToken.accessToken === "string" ? rawToken.accessToken : "",
        refreshToken: typeof rawToken.refreshToken === "string" ? rawToken.refreshToken : "",
        expiresAt: Number.isFinite(Number(rawToken.expiresAt)) ? Number(rawToken.expiresAt) : 0,
        updatedAt: Number.isFinite(Number(rawToken.updatedAt)) ? Number(rawToken.updatedAt) : 0
      },
      recentCaseIds: {
        harmony: Array.isArray(rawRecent.harmony) ? rawRecent.harmony.filter(x => typeof x === "string").slice(-12) : [],
        aidevbp: Array.isArray(rawRecent.aidevbp) ? rawRecent.aidevbp.filter(x => typeof x === "string").slice(-12) : [],
        gitcodeStarred: Array.isArray(rawRecent.gitcodeStarred)
          ? [...new Set(rawRecent.gitcodeStarred.map(x => normalizeGitCodeRepoPath(x)).filter(Boolean).map(x => x.toLowerCase()))].slice(-200)
          : []
      },
      history: Array.isArray(raw.history) ? raw.history.slice(-14) : []
    };
  }

  /* 解析标准 JWT 的 exp 过期时间戳（毫秒）；非标准令牌或无 exp 返回 0 */
  function parseJwtExpiryMs(token) {
    if (typeof token !== "string") return 0;
    const parts = token.trim().split(".");
    if (parts.length !== 3 || !parts[1]) return 0;
    try {
      const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padLen = (4 - (normalized.length % 4)) % 4;
      const b64 = normalized + "=".repeat(padLen);
      let decoded = "";
      if (typeof atob === "function") {
        decoded = atob(b64);
      } else if (typeof Buffer === "function") {
        decoded = Buffer.from(b64, "base64").toString("utf8");
      } else {
        return 0;
      }
      const payload = JSON.parse(decoded);
      const exp = Number(payload?.exp);
      if (!Number.isFinite(exp) || exp <= 0) return 0;
      return exp < 1e12 ? exp * 1000 : exp;
    } catch {
      return 0;
    }
  }

  /* 判断 JWT 是否已过期或临近过期（无 exp 的非标准令牌返回 false，交由服务端校验） */
  function isJwtExpired(token, bufferMs = 120000, nowMs = Date.now()) {
    const expMs = parseJwtExpiryMs(token);
    if (!expMs) return false;
    return expMs <= nowMs + Math.max(0, Number(bufferMs) || 0);
  }

  /* 推算 AI 云原生 access_token 的真实过期时间戳（优先取 JWT exp，否则采用保守 45 分钟） */
  function resolveAiDevBpExpiresAt(accessToken, fallbackMs = 45 * 60 * 1000, nowMs = Date.now()) {
    const expMs = parseJwtExpiryMs(accessToken);
    if (expMs > 0) return expMs;
    return nowMs + Math.max(60 * 1000, Number(fallbackMs) || 45 * 60 * 1000);
  }

  function maskAccountName(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    // 手机号脱敏
    if (/^1\d{10}$/.test(text)) {
      return `${text.slice(0, 3)}****${text.slice(7)}`;
    }
    // 邮箱脱敏
    const at = text.indexOf("@");
    if (at > 2) {
      return `${text.slice(0, 2)}***${text.slice(at)}`;
    }
    return text.length > 20 ? `${text.slice(0, 18)}…` : text;
  }

  function translateSignInError(code, rawMessage) {
    const numCode = Number(code);
    const msg = String(rawMessage || "").trim();
    if (numCode === 20020 || /未实名|实名认证/.test(msg)) {
      return {
        status: "need_realname",
        detail: "华为云账号尚未完成实名认证，无法领取签到积分。",
        actionUrl: GROW_HOME_URL,
        actionLabel: "去实名"
      };
    }
    if (numCode === 20021) {
      return {
        status: "need_selection",
        detail: "当前账号不是同实名下首个自然人账号，无法参与积分任务。",
        actionUrl: GROW_HOME_URL,
        actionLabel: "查看说明"
      };
    }
    if (numCode === 20023 || /选择.*自然人|选定.*账号/.test(msg)) {
      return {
        status: "need_selection",
        detail: "同实名下存在多个账号，请先在成长中心选定参与活动的账号。",
        actionUrl: GROW_HOME_URL,
        actionLabel: "去选定"
      };
    }
    if (numCode === 401 || /未登录|登录.*过期|unauthorized/i.test(msg)) {
      return {
        status: "need_login",
        detail: "华为云登录状态已失效，请重新登录。",
        actionUrl: GROW_LOGIN_URL,
        actionLabel: "去登录"
      };
    }
    return {
      status: "error",
      detail: msg ? `签到失败：${msg}` : "签到请求失败，请稍后重试。",
      actionUrl: GROW_HOME_URL,
      actionLabel: "打开成长中心"
    };
  }

  /* 将成长中心 POST /user/tasks 返回的记录合并到本地 5 项核心每日任务状态中 */
  function mergeGrowTasks(prevTasks, records, nowMs, today) {
    const currentMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    const currentDay = today || todayYmd(new Date(currentMs));
    const byTag = new Map();
    if (Array.isArray(records)) {
      for (const rec of records) {
        if (rec && typeof rec.task_tag === "string" && TASK_DEF_BY_TAG[rec.task_tag]) {
          byTag.set(rec.task_tag, rec);
        }
      }
    }

    const next = {};
    for (const def of DAILY_TASK_DEFS) {
      const prev = prevTasks?.[def.tag] || createDefaultTaskState(def);
      const rec = byTag.get(def.tag);
      const sameDay = prev.runDate === currentDay;
      const taskLimit = Number(rec?.task_limit) > 0 ? Number(rec.task_limit) : (prev.taskLimit || 1);
      const completedTimes = rec && Number.isFinite(Number(rec.completed_times))
        ? Number(rec.completed_times)
        : (sameDay ? prev.completedTimes : 0);
      const isFinish = rec
        ? (Boolean(rec.is_finish) || completedTimes >= taskLimit)
        : (sameDay ? Boolean(prev.isFinish) : false);

      let runStatus = sameDay ? prev.runStatus : "idle";
      let runDetail = sameDay ? prev.runDetail : "";
      let actionUrl = sameDay ? prev.actionUrl : "";
      let actionLabel = sameDay ? prev.actionLabel : "";

      if (isFinish) {
        runStatus = "done";
        runDetail = prev.runStatus === "done" && prev.runDetail ? prev.runDetail : "今日已完成";
        actionUrl = "";
        actionLabel = "";
      } else if (runStatus === "pending_sync") {
        // 子站刚上报成功，给予 12 分钟异步到账宽限期
        if (!prev.runAt || currentMs - prev.runAt > PENDING_SYNC_GRACE_MS) {
          runStatus = "idle";
          runDetail = "尚未同步到账，可重试或打开成长中心查看";
        }
      } else if (runStatus === "done") {
        // 服务端明确返回未完成（可能是跨日或回滚），重置回 idle
        runStatus = "idle";
        runDetail = "";
      }

      next[def.tag] = {
        ...createDefaultTaskState(def),
        id: typeof rec?.id === "string" ? rec.id : prev.id,
        title: typeof rec?.title === "string" && rec.title ? rec.title : def.title,
        points: Number(rec?.points) > 0 ? Number(rec.points) : def.points,
        // DevSpace 始终保留指向免费体验版的直达链接，其它任务可采用服务端 url
        url: def.tag === "ai_devspace_try"
          ? DEVSPACE_TRIAL_URL
          : (typeof rec?.url === "string" && rec.url ? rec.url : def.url),
        enable: rec && typeof rec.enable === "boolean" ? rec.enable : true,
        isFinish,
        completedTimes,
        taskLimit,
        runStatus,
        runDetail,
        runAt: sameDay ? prev.runAt : 0,
        runDate: sameDay ? currentDay : "",
        actionUrl,
        actionLabel
      };
    }
    return next;
  }

  /* 轮换挑选案例，尽量避开近期浏览/体验过的 ID */
  function pickNextCase(items, recentIds, predicate) {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    if (!list.length) return { item: null, nextRecentIds: Array.isArray(recentIds) ? recentIds.slice(-12) : [] };
    const eligible = typeof predicate === "function" ? list.filter(predicate) : list;
    const pool = eligible.length ? eligible : list;
    const recent = Array.isArray(recentIds) ? recentIds.filter(x => typeof x === "string") : [];
    const recentSet = new Set(recent);

    let chosen = pool.find(item => item?.id && !recentSet.has(String(item.id)));
    if (!chosen) {
      // 全都使用过时，选最近队列中最早出现（最久未用）的那一个
      let bestIndex = Infinity;
      for (const item of pool) {
        const idx = recent.indexOf(String(item?.id || ""));
        if (idx < bestIndex) {
          bestIndex = idx;
          chosen = item;
        }
      }
      if (!chosen) chosen = pool[0];
    }

    const chosenId = chosen?.id ? String(chosen.id) : "";
    const nextRecentIds = chosenId
      ? [...recent.filter(id => id !== chosenId), chosenId].slice(-12)
      : recent.slice(-12);
    return { item: chosen, nextRecentIds };
  }

  /* 规范化 AtomGit / GitCode 仓库地址或路径，统一输出 owner/repo（保留原始大小写） */
  function normalizeGitCodeRepoPath(raw) {
    if (typeof raw !== "string") return "";
    let text = raw.trim();
    if (!text) return "";
    if (/^https?:\/\//i.test(text)) {
      try {
        const u = new URL(text);
        if (!/(^|\.)(gitcode|atomgit)\.(com|net)$/i.test(u.hostname)) return "";
        text = u.pathname;
      } catch {
        return "";
      }
    }
    text = text.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
    const parts = text.split("/").filter(Boolean);
    if (parts.length < 2) return "";
    // 兼容含 /blob/... 或 /tree/... 的链接，仅保留前两段 owner/repo
    const owner = parts[0].trim();
    const repo = parts[1].trim();
    if (!owner || !repo) return "";
    return `${owner}/${repo}`;
  }

  /* 从 AtomGit / GitCode 的 userInfo 响应中安全提取登录账号名 */
  function extractGitCodeUsername(raw) {
    if (!raw || typeof raw !== "object") return "";
    const obj = raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw;
    for (const key of ["username", "atomgit_username", "login", "user_name"]) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    return "";
  }

  /* 筛选尚未 Star 的候选鸿蒙案例仓（过滤已归档、服务端已标 starred 与本地已记录项，并同步归集已 Star 集合） */
  function pickNextUnstarredRepos(candidates, starredPaths) {
    const knownStarred = new Set(
      (Array.isArray(starredPaths) ? starredPaths : [])
        .map(p => normalizeGitCodeRepoPath(p).toLowerCase())
        .filter(Boolean)
    );
    const seen = new Set();
    const unstarred = [];
    const list = Array.isArray(candidates) ? candidates : [];

    for (const entry of list) {
      if (!entry) continue;
      let pathWithNs = "";
      let id = null;
      let name = "";
      let webUrl = "";
      let starred = null;
      let archived = false;

      if (typeof entry === "string") {
        pathWithNs = normalizeGitCodeRepoPath(entry);
      } else if (typeof entry === "object") {
        pathWithNs = normalizeGitCodeRepoPath(
          entry.path_with_namespace || entry.full_path || entry.repoPath || entry.publicRepo || entry.web_url || ""
        );
        if (!pathWithNs && entry.owner && entry.path) {
          pathWithNs = normalizeGitCodeRepoPath(`${entry.owner}/${entry.path}`);
        }
        if (entry.id !== undefined && entry.id !== null && String(entry.id).trim() !== "") {
          id = entry.id;
        }
        name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "";
        webUrl = typeof entry.web_url === "string" ? entry.web_url.trim() : "";
        if (typeof entry.starred === "boolean") starred = entry.starred;
        archived = Boolean(entry.archived);
      }

      if (!pathWithNs) continue;
      const key = pathWithNs.toLowerCase();
      if (starred === true) {
        knownStarred.add(key);
        continue;
      }
      if (archived || knownStarred.has(key) || seen.has(key)) continue;
      seen.add(key);
      const repoShort = pathWithNs.split("/")[1] || pathWithNs;
      unstarred.push({
        id,
        pathWithNamespace: pathWithNs,
        key,
        name: name || repoShort,
        webUrl: webUrl || `${GITCODE_BASE}/${pathWithNs}`,
        starred
      });
    }

    return {
      candidates: unstarred,
      knownStarred: [...knownStarred].slice(-200)
    };
  }

  /* 将鸿蒙实践中心 gitcode-star 核验错误码映射为清晰中文提示 */
  function translateHarmonyStarError(codeOrMessage) {
    const raw = String(codeOrMessage || "").trim();
    if (raw === "not_bound" || /未绑定|先绑定/.test(raw)) {
      return {
        status: "need_bind",
        detail: "尚未在鸿蒙实践中心绑定 AtomGit（GitCode）账号，请先完成授权绑定。",
        actionUrl: `${HARMONY_BASE}/#practice-tasks`,
        actionLabel: "去绑定"
      };
    }
    if (raw === "gitcode_not_configured" || raw === "oauth_not_configured") {
      return {
        status: "error",
        detail: "鸿蒙实践中心 GitCode 核验功能正在配置中，请稍后再试。",
        actionUrl: `${HARMONY_BASE}/#practice-tasks`,
        actionLabel: "查看任务"
      };
    }
    if (raw === "gitcode_user_not_found") {
      return {
        status: "need_bind",
        detail: "鸿蒙实践中心未找到已绑定的 GitCode 账号，请重新绑定。",
        actionUrl: `${HARMONY_BASE}/#practice-tasks`,
        actionLabel: "去绑定"
      };
    }
    if (raw === "gitcode_query_failed") {
      return {
        status: "error",
        detail: "鸿蒙实践中心查询 GitCode Star 状态失败，请稍后重试。",
        actionUrl: `${HARMONY_BASE}/#practice-tasks`,
        actionLabel: "打开页面"
      };
    }
    if (raw === "task_repos_not_configured") {
      return {
        status: "error",
        detail: "鸿蒙实践中心暂未配置 Star 核验目标仓库，请稍后再试。",
        actionUrl: `${HARMONY_BASE}/#practice-tasks`,
        actionLabel: "查看任务"
      };
    }
    return {
      status: "error",
      detail: raw ? `核验鸿蒙案例仓 Star 失败：${raw}` : "核验鸿蒙案例仓 Star 失败，请稍后重试。",
      actionUrl: `${HARMONY_BASE}/#practice-tasks`,
      actionLabel: "打开页面"
    };
  }

  function isActionNeededStatus(status) {
    return ["need_login", "need_realname", "need_selection", "need_consent", "need_bind", "need_gitcode_login"].includes(status);
  }

  function summarizeDayStatus(data, settings, today) {
    const safeSettings = sanitizeSettings(settings);
    const currentDay = today || todayYmd();
    const safeData = normalizeData(data, currentDay);
    const enabledDefs = DAILY_TASK_DEFS.filter(def => safeSettings.tasks[def.tag]);

    let confirmedCount = 0;
    let pendingSyncCount = 0;
    let earnedPoints = 0;
    let pendingPoints = 0;
    let targetPoints = 0;
    const actionNeededItems = [];
    const errorItems = [];

    for (const def of enabledDefs) {
      const t = safeData.tasks[def.tag];
      const pts = t?.points || def.points;
      targetPoints += pts;
      if (t?.isFinish || t?.runStatus === "done") {
        confirmedCount += 1;
        earnedPoints += pts;
      } else if (t?.runStatus === "pending_sync") {
        pendingSyncCount += 1;
        pendingPoints += pts;
      } else if (isActionNeededStatus(t?.runStatus)) {
        actionNeededItems.push(t);
      } else if (t?.runStatus === "error") {
        errorItems.push(t);
      }
    }

    const effectiveDoneCount = confirmedCount + pendingSyncCount;
    const enabledCount = enabledDefs.length;
    const allDone = enabledCount > 0 && effectiveDoneCount >= enabledCount;
    // 暂停自动执行或取消勾选签到时，不展示或调度已暂停的重试，保留当天的原始记录。
    const autoRetry = safeSettings.enabled && enabledCount > 0 && !allDone &&
      (!safeData.autoRetry?.signInOnly || safeSettings.tasks.daily_login) ? safeData.autoRetry : null;

    let tone = "idle";
    let badge = "";
    let hint = "";

    if (safeData.running) {
      tone = "running";
      badge = "执行中";
      hint = safeData.runningProgress || "正在自动执行每日积分任务…";
    } else if (!allDone && safeData.loggedIn === false) {
      tone = "warm";
      badge = "未登录";
      hint = "需先登录华为云账号才能自动签到与领分";
    } else if (allDone) {
      tone = "ok";
      badge = pendingSyncCount > 0 ? `${confirmedCount}/${enabledCount} 到账中` : "今日已满";
      hint = pendingSyncCount > 0
        ? `今日 ${enabledCount} 项已全部提交（+${earnedPoints + pendingPoints} 积分，预计 5 分钟内到账）`
        : `今日 ${enabledCount} 项已全部完成（+${earnedPoints} 积分） · 总积分 ${safeData.account.totalPoints}`;
    } else if (actionNeededItems.length > 0) {
      tone = "warm";
      const first = actionNeededItems[0];
      badge = first.runStatus === "need_consent"
        ? "需签协议"
        : first.runStatus === "need_realname"
          ? "需实名"
          : first.runStatus === "need_selection"
            ? "需选账号"
            : first.runStatus === "need_bind"
              ? "需绑仓号"
              : first.runStatus === "need_gitcode_login"
                ? "需登仓号"
                : "需处理";
      hint = `${effectiveDoneCount}/${enabledCount} 已完成 · ${first.shortTitle}：${first.runDetail}`;
    } else if (errorItems.length > 0) {
      tone = "alert";
      badge = `${effectiveDoneCount}/${enabledCount}`;
      hint = `${errorItems[0].shortTitle}失败 · 可重试`;
    } else if (safeData.loggedIn === true) {
      tone = "pending";
      badge = `${effectiveDoneCount}/${enabledCount}`;
      hint = `总积分 ${safeData.account.totalPoints} · 剩余 ${enabledCount - effectiveDoneCount} 项可自动完成（+${targetPoints - earnedPoints - pendingPoints} 分）`;
    } else {
      tone = "idle";
      badge = "";
      hint = safeSettings.enabled
        ? `每日 ${safeSettings.runTime} 自动执行 · 最高 +${targetPoints} 积分/天`
        : "点击检查华为云登录状态并一键执行任务";
    }

    return {
      enabledCount,
      confirmedCount,
      pendingSyncCount,
      effectiveDoneCount,
      earnedPoints,
      pendingPoints,
      targetPoints,
      allDone,
      autoRetry,
      actionNeededItems,
      errorItems,
      tone,
      badge,
      hint
    };
  }

  function buildRunSummary(runResults, data, settings, today) {
    const summary = summarizeDayStatus(data, settings, today);
    if (!summary.allDone && data.loggedIn === false) {
      return {
        title: "华为云账号未登录",
        message: "无法自动完成今日积分任务，点击前往登录华为云账号。",
        notifyKind: "login",
        summary
      };
    }

    const doneNow = runResults.filter(r => r.status === "done" || r.status === "pending_sync");
    const needAction = runResults.filter(r => isActionNeededStatus(r.status));
    const failed = runResults.filter(r => r.status === "error");

    if (summary.allDone && doneNow.length === 0) {
      return {
        title: "华为云今日任务已全部完成",
        message: `今日 ${summary.enabledCount} 项任务已全部完成，当前总积分 ${data.account.totalPoints}。`,
        notifyKind: "done",
        summary
      };
    }

    const parts = [];
    if (doneNow.length > 0) {
      const names = doneNow.map(r => TASK_DEF_BY_TAG[r.tag]?.shortTitle || r.tag).join("、");
      const pts = doneNow.reduce((acc, r) => acc + (r.points || TASK_DEF_BY_TAG[r.tag]?.points || 0), 0);
      parts.push(`本次完成 ${doneNow.length} 项（${names}，+${pts} 积分）`);
    }
    if (needAction.length > 0) {
      const first = needAction[0];
      parts.push(`${TASK_DEF_BY_TAG[first.tag]?.shortTitle || first.tag}：${first.detail}`);
    } else if (failed.length > 0) {
      const first = failed[0];
      parts.push(`${TASK_DEF_BY_TAG[first.tag]?.shortTitle || first.tag}失败（${first.detail}）`);
    }

    const notifyKind = needAction.length > 0
      ? (needAction[0].status === "need_consent"
          ? "consent"
          : needAction[0].status === "need_login"
            ? "login"
            : needAction[0].status === "need_bind"
              ? "harmony"
              : needAction[0].status === "need_gitcode_login"
                ? "gitcode"
                : "grow")
      : "done";

    const title = summary.allDone
      ? `华为云每日积分已完成（${summary.effectiveDoneCount}/${summary.enabledCount}）`
      : needAction.length > 0
        ? "华为云积分任务需手动确认"
        : `华为云每日积分执行结果（${summary.effectiveDoneCount}/${summary.enabledCount}）`;

    const message = parts.length
      ? `${parts.join("；")}。当前总积分 ${data.account.totalPoints}。`
      : summary.hint;

    return { title, message, notifyKind, summary };
  }

  return {
    HUAWEI_DATA_KEY,
    HUAWEI_SETTINGS_KEY,
    HUAWEI_ALARM_NAME,
    HUAWEI_FOLLOWUP_ALARM_NAME,
    HUAWEI_CATCHUP_ALARM_NAME,
    HUAWEI_LEGACY_KEEPALIVE_ALARM,
    HUAWEI_NOTIFY_PREFIX,
    GROW_HOME_URL,
    GROW_LOGIN_URL,
    GROW_API_BASE,
    HARMONY_BASE,
    AIDEVBP_BASE,
    AGENT_BASE,
    DEVSPACE_TRIAL_URL,
    GITCODE_BASE,
    GITCODE_WEB_API_BASE,
    GITCODE_LOGIN_URL,
    ATOMGIT_BASE,
    ATOMGIT_WEB_API_BASE,
    DEFAULT_HARMONY_STAR_ORG,
    DAILY_TASK_DEFS,
    DAILY_TASK_TAGS,
    TASK_DEF_BY_TAG,
    CHECKIN_PROJECTS,
    DEFAULT_SETTINGS,
    PENDING_SYNC_GRACE_MS,
    todayYmd,
    randomInt,
    sanitizeTimeString,
    sanitizeSettings,
    computeNextRunTimestamp,
    computeJitteredRunTimestamp,
    passedScheduledTime,
    nextAutoRetry,
    createDefaultTaskState,
    defaultData,
    normalizeData,
    parseJwtExpiryMs,
    isJwtExpired,
    resolveAiDevBpExpiresAt,
    maskAccountName,
    translateSignInError,
    mergeGrowTasks,
    pickNextCase,
    normalizeGitCodeRepoPath,
    extractGitCodeUsername,
    pickNextUnstarredRepos,
    translateHarmonyStarError,
    isActionNeededStatus,
    summarizeDayStatus,
    buildRunSummary
  };
});
