/* 华为云开发者成长中心 · 每日签到核心逻辑与数据模型（零外部依赖，兼容扩展与 Node 单测） */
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
  const HUAWEI_LEGACY_FOLLOWUP_ALARM = "quiet-play:huawei-grow-followup";
  const HUAWEI_CATCHUP_ALARM_NAME = "quiet-play:huawei-grow-catchup";
  const HUAWEI_LEGACY_KEEPALIVE_ALARM = "quiet-play:huawei-grow-keepalive";
  const HUAWEI_NOTIFY_PREFIX = "quiet-play:huawei-grow-notify:";

  const GROW_HOME_URL = "https://grow.developer.huaweicloud.com/";
  const GROW_LOGIN_URL =
    "https://auth.huaweicloud.com/authui/login.html?service=https%3A%2F%2Fgrow.developer.huaweicloud.com%2F&locale=zh-cn#/login";
  const GROW_API_BASE = "https://grow-dataset.developer.huaweicloud.com/api";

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
      maxDailyPoints: TASK_DEF_BY_TAG.daily_login.points,
      unitLabel: "积分",
      description: "在华为云成长中心每日签到领取积分"
    })
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    runTime: "09:40",
    notifyOnComplete: true,
    notifyOnActionNeeded: true,
    autoResumeAfterLogin: true
  });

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
    // 旧版可单独取消勾选每日签到，合并为一个开关时保留用户的停用选择。
    const enabled = typeof s.enabled === "boolean" ? s.enabled : DEFAULT_SETTINGS.enabled;
    return {
      enabled: enabled && s.tasks?.daily_login !== false,
      runTime: sanitizeTimeString(s.runTime, DEFAULT_SETTINGS.runTime),
      notifyOnComplete: typeof s.notifyOnComplete === "boolean" ? s.notifyOnComplete : DEFAULT_SETTINGS.notifyOnComplete,
      notifyOnActionNeeded: typeof s.notifyOnActionNeeded === "boolean" ? s.notifyOnActionNeeded : DEFAULT_SETTINGS.notifyOnActionNeeded,
      autoResumeAfterLogin: typeof s.autoResumeAfterLogin === "boolean" ? s.autoResumeAfterLogin : DEFAULT_SETTINGS.autoResumeAfterLogin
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
  function nextAutoRetry(previous, nowMs, today) {
    const failures = (previous?.failures || 0) + 1;
    const minutes = AUTO_RETRY_MINUTES[failures - 1];
    const nextAt = minutes ? nowMs + minutes * 60000 : 0;
    return {
      failures,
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
      notifiedLoginDate: "",
      pendingResumeDate: "",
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
      if (isFinish) {
        runStatus = "done";
        if (!runDetail) runDetail = "今日已签到";
        actionUrl = "";
        actionLabel = "";
      }
      tasks[def.tag] = {
        ...createDefaultTaskState(def),
        id: typeof prev.id === "string" ? prev.id : "",
        title: typeof prev.title === "string" && prev.title ? prev.title : def.title,
        points: Number.isFinite(Number(prev.points)) && Number(prev.points) > 0 ? Number(prev.points) : def.points,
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
    const retry = raw.autoRetry;
    const autoRetry = raw.lastRunDate === currentDay &&
      Number.isInteger(retry?.failures) && retry.failures > 0 &&
      tasks.daily_login.runStatus !== "done"
      ? {
          failures: retry.failures,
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
      notifiedLoginDate: typeof raw.notifiedLoginDate === "string" ? raw.notifiedLoginDate : "",
      pendingResumeDate: typeof raw.pendingResumeDate === "string" ? raw.pendingResumeDate : "",
      history: Array.isArray(raw.history) ? raw.history.slice(-14) : []
    };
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
        detail: "当前账号不是同实名下首个自然人账号，无法领取签到积分。",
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

  /* 成长中心可能仍返回其他活动，仅读取每日签到 */
  function mergeGrowTasks(prevTasks, records, nowMs, today) {
    const currentMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    const currentDay = today || todayYmd(new Date(currentMs));
    const def = TASK_DEF_BY_TAG.daily_login;
    const prev = prevTasks?.daily_login || createDefaultTaskState(def);
    const rec = Array.isArray(records) ? records.find(item => item?.task_tag === def.tag) : null;
    const sameDay = prev.runDate === currentDay;
    const taskLimit = Number(rec?.task_limit) > 0 ? Number(rec.task_limit) : (prev.taskLimit || 1);
    const completedTimes = rec && Number.isFinite(Number(rec.completed_times))
      ? Number(rec.completed_times) : (sameDay ? prev.completedTimes : 0);
    const isFinish = rec
      ? Boolean(rec.is_finish) || completedTimes >= taskLimit
      : sameDay && Boolean(prev.isFinish);

    const task = {
      ...createDefaultTaskState(def),
      id: typeof rec?.id === "string" ? rec.id : prev.id,
      points: Number(rec?.points) > 0 ? Number(rec.points) : (prev.points || def.points),
      enable: typeof rec?.enable === "boolean" ? rec.enable : true,
      isFinish,
      completedTimes,
      taskLimit,
      runAt: sameDay ? prev.runAt : 0,
      runDate: sameDay || isFinish ? currentDay : ""
    };
    if (isFinish) {
      task.runStatus = "done";
      task.runDetail = sameDay && prev.runStatus === "done" && prev.runDetail ? prev.runDetail : "今日已签到";
    } else if (sameDay && ["error", "need_selection", "need_realname"].includes(prev.runStatus)) {
      // 能取到最新任务时已确认登录，保留仍需处理的其他签到提示。
      task.runStatus = prev.runStatus;
      task.runDetail = prev.runDetail;
      task.actionUrl = prev.actionUrl;
      task.actionLabel = prev.actionLabel;
    }
    return { daily_login: task };
  }

  function isActionNeededStatus(status) {
    return ["need_login", "need_realname", "need_selection"].includes(status);
  }

  function summarizeDayStatus(data, settings, today) {
    const prefs = sanitizeSettings(settings);
    const state = normalizeData(data, today);
    const task = state.tasks.daily_login;
    const allDone = task.isFinish || task.runStatus === "done";
    const autoRetry = prefs.enabled && !allDone ? state.autoRetry : null;
    const actionNeeded = !allDone && isActionNeededStatus(task.runStatus);
    let tone = "idle";
    let badge = "待签到";
    let hint;

    if (state.running) {
      tone = "running";
      badge = "签到中";
      hint = state.runningProgress || "正在签到…";
    } else if (allDone) {
      tone = "ok";
      badge = "已签到";
      hint = `今日已签到（+${task.points} 积分）`;
    } else if (state.loggedIn === false || task.runStatus === "need_login") {
      tone = "warm";
      badge = "未登录";
      hint = "请先登录华为云账号。";
    } else if (actionNeeded) {
      tone = "warm";
      badge = task.runStatus === "need_realname" ? "需实名" : "需选账号";
      hint = task.runDetail;
    } else if (task.runStatus === "error") {
      tone = "alert";
      badge = "需重试";
      hint = task.runDetail || "签到失败，可手动重试。";
    } else if (state.loggedIn === true) {
      tone = "pending";
      hint = `今日待签到（+${task.points} 积分）`;
    } else {
      hint = prefs.enabled ? `每日 ${prefs.runTime} 自动签到` : "点击签到检查华为云登录状态。";
    }

    return {
      enabledCount: 1,
      confirmedCount: Number(allDone),
      earnedPoints: allDone ? task.points : 0,
      targetPoints: task.points,
      allDone,
      autoRetry,
      actionNeeded: actionNeeded ? task : null,
      tone,
      badge,
      hint
    };
  }

  function buildRunSummary(data, settings, today) {
    const summary = summarizeDayStatus(data, settings, today);
    const task = data.tasks.daily_login;
    if (summary.allDone) {
      return {
        title: "华为云今日已签到",
        message: `${task.runDetail || summary.hint}，当前总积分 ${data.account.totalPoints}。`,
        notifyKind: "done",
        summary
      };
    }
    if (data.loggedIn === false || task.runStatus === "need_login") {
      return {
        title: "自动签到 · 点击登录华为云",
        message: "今日尚未签到，请点击登录华为云账号。",
        notifyKind: "login",
        summary
      };
    }
    return {
      title: isActionNeededStatus(task.runStatus) ? "华为云签到需手动确认" : "华为云签到失败",
      message: summary.hint,
      notifyKind: "grow",
      summary
    };
  }

  return {
    HUAWEI_DATA_KEY,
    HUAWEI_SETTINGS_KEY,
    HUAWEI_ALARM_NAME,
    HUAWEI_LEGACY_FOLLOWUP_ALARM,
    HUAWEI_CATCHUP_ALARM_NAME,
    HUAWEI_LEGACY_KEEPALIVE_ALARM,
    HUAWEI_NOTIFY_PREFIX,
    GROW_HOME_URL,
    GROW_LOGIN_URL,
    GROW_API_BASE,
    DAILY_TASK_DEFS,
    DAILY_TASK_TAGS,
    TASK_DEF_BY_TAG,
    CHECKIN_PROJECTS,
    DEFAULT_SETTINGS,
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
    maskAccountName,
    translateSignInError,
    mergeGrowTasks,
    isActionNeededStatus,
    summarizeDayStatus,
    buildRunSummary
  };
});
