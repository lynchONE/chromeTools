/* 扩展弹窗「自动签到」分页（多项目可扩展，内置华为云成长中心）与概览快捷入口交互逻辑 */
async function setupHuaweiGrowPanel() {
  if (typeof huaweiGrowCore === "undefined") return;

  const {
    HUAWEI_DATA_KEY,
    HUAWEI_SETTINGS_KEY,
    CHECKIN_PROJECTS,
    GROW_HOME_URL,
    GROW_LOGIN_URL,
    summarizeDayStatus
  } = huaweiGrowCore;

  const navDot = document.querySelector("#nav-huawei-dot");
  const homeBar = document.querySelector("#home-huawei-bar");
  const homeHint = document.querySelector("#home-huawei-hint");
  const homeActionBtn = document.querySelector("#home-huawei-action");

  const projectCountEl = document.querySelector("#checkin-project-count");
  const projectTabsEl = document.querySelector("#checkin-project-tabs");

  const accountDot = document.querySelector("#hw-account-dot");
  const accountTitle = document.querySelector("#hw-account-title");
  const pointsPill = document.querySelector("#hw-points-pill");
  const heroSub = document.querySelector("#hw-hero-sub");
  const runNowBtn = document.querySelector("#hw-run-now");
  const openGrowBtn = document.querySelector("#hw-open-grow");
  const syncNowBtn = document.querySelector("#hw-sync-now");

  const actionBanner = document.querySelector("#hw-action-banner");
  const actionBannerText = document.querySelector("#hw-action-banner-text");
  const actionBannerBtn = document.querySelector("#hw-action-banner-btn");

  const todayCountEl = document.querySelector("#hw-today-count");
  const taskListEl = document.querySelector("#hw-task-list");
  const settingsRoot = document.querySelector("#hw-settings");
  const nextTimeEl = document.querySelector("#hw-next-time");
  const statusTipEl = document.querySelector("#hw-status");

  if (!taskListEl || !settingsRoot) return;

  const huaweiProject = CHECKIN_PROJECTS[0];
  const projects = [huaweiProject, ...siteCheckin.projects];
  let activeProjectId = huaweiProject.id;
  const huaweiPanel = document.querySelector("#checkin-huawei-panel");
  let stateData = huaweiGrowCore.defaultData();
  let stateSettings = huaweiGrowCore.sanitizeSettings();
  let nextAlarmTime = null;
  let isSyncing = false;
  let bannerActionUrl = GROW_HOME_URL;
  const sitePanel = setupSiteCheckinPanel(() => {
    renderProjectTabs(summarizeDayStatus(stateData, stateSettings));
  });


  function selectProject(id) {
    activeProjectId = id;
    document.querySelector(".panes").scrollTop = 0;
    huaweiPanel.hidden = id !== huaweiProject.id;
    sitePanel.show(id);
    renderAll();
  }

  function formatShortTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function retryHint(retry) {
    if (!retry || !huaweiGrowCore.passedScheduledTime(stateSettings.runTime)) return "";
    if (!retry.nextAt) return "今日已停止自动重试";
    if (retry.nextAt <= Date.now()) return "即将自动重试";
    const time = new Date(retry.nextAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
    return time + " 自动重试";
  }

  function describeSchedule(retryText) {
    const parts = [];
    if (!stateSettings.enabled) parts.push("已关闭每日自动签到");
    else if (retryText) parts.push(retryText);
    else if (nextAlarmTime) parts.push("下次 " + formatShortTime(nextAlarmTime));
    else parts.push(`每日 ${stateSettings.runTime} 自动签到`);
    if (stateData.lastRunAt) parts.push("上次 " + formatShortTime(stateData.lastRunAt));
    return parts.join(" · ");
  }

  function openHuaweiPage(payload) {
    chrome.runtime.sendMessage({ type: "quiet-play:huawei-open-page", ...payload })
      .then(res => {
        if (res?.ok) window.close();
        else showToolStatus(res?.error || "打开华为云页面失败。", { tone: "error" });
      }, () => {
        showToolStatus("打开华为云页面失败，请重试。", { tone: "error" });
      });
  }

  function canQuickRun(summary) {
    return !summary.allDone && stateData.loggedIn !== false && !stateData.running && !isSyncing;
  }

  function huaweiProgress(summary) {
    return {
      label: summary.badge,
      attention: ["warm", "alert"].includes(summary.tone),
      total: summary.enabledCount,
      count: summary.confirmedCount,
      done: summary.allDone
    };
  }

  // 状态刷新只更新文字，保留当前焦点和方向键导航。
  function createProjectTab(proj, index) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "project-" + proj.id;
    btn.className = "checkin-project-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", proj === huaweiProject ? "checkin-huawei-panel" : "checkin-site-panel");
    btn.title = proj.description;
    const name = document.createElement("strong");
    name.textContent = proj.name;
    const meta = document.createElement("span");
    meta.className = "checkin-project-meta";
    btn.append(name, meta);
    btn.addEventListener("click", () => {
      selectProject(proj.id);
      if (proj === huaweiProject && needsAutoSync()) void syncStatus({ silent: true });
    });
    btn.addEventListener("keydown", event => {
      const end = projects.length - 1;
      const target = { Home: 0, End: end, ArrowLeft: index ? index - 1 : end, ArrowRight: index === end ? 0 : index + 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const next = projectTabsEl.children[target];
      next.focus();
      next.click();
    });
    projectTabsEl.append(btn);
    return btn;
  }

  function renderProjectTabs(summary) {
    const progress = projects.map(proj => proj === huaweiProject
      ? huaweiProgress(summary) : sitePanel.progress(proj.id));
    const completed = progress.filter(info => info.done).length;
    const total = progress.filter(info => info.total > 0).length;
    const needsAttention = progress.some(info => info.attention);
    const counter = completed + "/" + total;
    projectCountEl.textContent = "今日完成 " + counter + " 个项目";
    const descriptions = [];
    projects.forEach((proj, index) => {
      const btn = projectTabsEl.children[index] || createProjectTab(proj, index);
      const info = progress[index];
      const selected = proj.id === activeProjectId;
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
      btn.dataset.state = info.attention ? "attention" : info.done ? "done" : "pending";
      const text = info.label + (info.total ? "  " + info.count + "/" + info.total : "");
      btn.lastElementChild.textContent = text;
      descriptions.push((proj.shortName || proj.name) + " · " + text);
    });
    const detail = descriptions.join(" / ");
    homeHint.textContent = "已完成 " + counter;
    homeBar.title = detail;
    homeBar.setAttribute("aria-label", "自动签到，查看任务。" + detail);
    navDot.hidden = completed === total && !needsAttention;
    navDot.className = "nav-dot " + (needsAttention ? "is-warm" : "is-ok");
    navDot.title = detail;
    // 快捷执行只作用于华为云，其他项目始终由各自的面板控制。
    const quickRun = canQuickRun(summary);
    homeActionBtn.classList.toggle("is-primary", quickRun);
    homeActionBtn.disabled = stateData.running;
    homeActionBtn.textContent = stateData.running ? "签到中…" : quickRun ? "华为云签到" : "查看任务";
  }

  function renderHero(summary, retryText) {
    if (accountDot) {
      accountDot.className = "hw-dot";
      if (stateData.running) accountDot.classList.add("is-running");
      else if (stateData.loggedIn === true) accountDot.classList.add("is-online");
      else if (stateData.loggedIn === false) accountDot.classList.add("is-warn");
    }

    if (accountTitle) {
      if (stateData.loggedIn === true) {
        const name = stateData.account?.displayName;
        accountTitle.textContent = name ? `已登录 · ${name}` : "已登录华为云账号";
      } else if (stateData.loggedIn === false) {
        accountTitle.textContent = "未登录华为云账号";
      } else {
        accountTitle.textContent = "华为云成长中心";
      }
    }

    if (pointsPill) {
      if (stateData.loggedIn === true) {
        pointsPill.hidden = false;
        pointsPill.textContent = `${stateData.account?.totalPoints ?? 0} 积分`;
      } else {
        pointsPill.hidden = true;
      }
    }

    if (heroSub) {
      if (stateData.running) {
        heroSub.textContent = stateData.runningProgress || "正在签到…";
      } else if (stateData.lastError) {
        heroSub.textContent = stateData.lastError;
      } else {
        heroSub.textContent = summary.hint;
      }
      if (!stateData.running && retryText) heroSub.textContent += " · " + retryText;
      heroSub.title = heroSub.textContent;
    }

    if (runNowBtn) {
      runNowBtn.disabled = stateData.running || isSyncing;
      runNowBtn.textContent = stateData.running ? "签到中…" : summary.allDone ? "重新检查"
        : stateData.loggedIn === false ? "前往登录 ↗" : summary.tone === "alert" ? "重试签到" : "立即签到";
    }

    if (syncNowBtn) {
      syncNowBtn.disabled = isSyncing || stateData.running;
      syncNowBtn.textContent = isSyncing ? "刷新中…" : "刷新状态";
    }

    // 异常前置引导横幅（未登录 / 未实名 / 需选账号）
    if (actionBanner && actionBannerText && actionBannerBtn) {
      if (!summary.allDone && stateData.loggedIn === false) {
        actionBanner.hidden = false;
        actionBannerText.textContent = "请在当前浏览器登录华为云后签到。";
        actionBannerBtn.textContent = "前往登录 ↗";
        bannerActionUrl = GROW_LOGIN_URL;
      } else if (summary.actionNeeded) {
        const task = summary.actionNeeded;
        actionBanner.hidden = false;
        actionBannerText.textContent = task.runDetail;
        actionBannerBtn.textContent = `${task.actionLabel || "去处理"} ↗`;
        bannerActionUrl = task.actionUrl || GROW_HOME_URL;
      } else if (stateData.loggedIn === true && stateData.account?.selectionRequired) {
        actionBanner.hidden = false;
        actionBannerText.textContent = "同实名下存在多个账号，请先在成长中心选定参与活动的自然人账号。";
        actionBannerBtn.textContent = "去选定 ↗";
        bannerActionUrl = GROW_HOME_URL;
      } else {
        actionBanner.hidden = true;
      }
    }
  }

  function renderSignIn(summary) {
    const task = stateData.tasks.daily_login;
    const info = huaweiProgress(summary);
    todayCountEl.textContent = info.count + "/" + info.total;
    taskListEl.querySelector(".hw-pts-tag").textContent = "+" + task.points + " 积分";
    const badge = taskListEl.querySelector(".hw-state-pill");
    badge.textContent = info.label;
    badge.className = "hw-state-pill " + (info.attention ? "is-warn" : info.done ? "is-ok" : "is-info");
    document.querySelector("#hw-sign-time").textContent = formatShortTime(task.runAt) || "暂无记录";
    document.querySelector("#hw-sign-result").textContent = stateData.running
      ? summary.hint : stateData.lastError || task.runDetail || summary.hint;
  }

  function renderSettings(retryText) {
    for (const field of settingsRoot.querySelectorAll("[data-hw]")) {
      const key = field.dataset.hw;
      if (field.type === "checkbox") {
        field.checked = Boolean(stateSettings[key]);
      } else {
        field.value = stateSettings[key] || "09:40";
      }
      field.disabled = false;
    }
    const timeField = settingsRoot.querySelector('[data-hw="runTime"]');
    if (timeField) timeField.disabled = !stateSettings.enabled;
    if (nextTimeEl) nextTimeEl.textContent = describeSchedule(retryText);
  }

  function renderAll() {
    const summary = summarizeDayStatus(stateData, stateSettings);
    const retryText = retryHint(summary.autoRetry);
    renderProjectTabs(summary);
    renderHero(summary, retryText);
    renderSignIn(summary);
    renderSettings(retryText);
  }

  async function loadState() {
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:huawei-get-state" }).catch(() => null);
    if (!res?.ok) return false;
    stateData = huaweiGrowCore.normalizeData(res.data);
    stateData.running = Boolean(res.running || res.data?.running);
    stateSettings = huaweiGrowCore.sanitizeSettings(res.settings);
    nextAlarmTime = res.nextAlarmTime || null;
    renderAll();
    return true;
  }

  async function syncStatus({ silent = false, allowBackgroundTab = true } = {}) {
    if (isSyncing || stateData.running) return;
    isSyncing = true;
    renderAll();
    try {
      const res = await chrome.runtime.sendMessage({
        type: "quiet-play:huawei-sync",
        allowBackgroundTab
      }).catch(() => null);
      if (res?.ok) {
        stateData = huaweiGrowCore.normalizeData(res.data);
        stateSettings = huaweiGrowCore.sanitizeSettings(res.settings);
        nextAlarmTime = res.nextAlarmTime || nextAlarmTime;
        if (!silent) {
          showToolStatus(res.loggedIn ? "已同步华为云成长中心最新状态。" : "当前未登录华为云账号。");
        }
      } else if (!silent) {
        showToolStatus(res?.error || "刷新华为云状态失败，请重试。", { tone: "error" });
      }
    } finally {
      isSyncing = false;
      renderAll();
    }
  }

  async function saveSettings(patch) {
    const res = await chrome.runtime.sendMessage({
      type: "quiet-play:huawei-save-settings",
      settings: patch
    }).catch(() => null);
    if (res?.ok) {
      stateSettings = huaweiGrowCore.sanitizeSettings(res.settings);
      if (res.data) stateData = huaweiGrowCore.normalizeData(res.data);
      nextAlarmTime = res.nextAlarmTime || null;
      renderAll();
      if (statusTipEl) statusTipEl.textContent = "华为云签到设置已保存。";
    } else {
      showToolStatus(res?.error || "保存自动签到设置失败，请重试。", { tone: "error" });
      await loadState();
    }
  }

  async function triggerRun() {
    if (stateData.running) return;
    stateData.running = true;
    stateData.runningProgress = "正在启动华为云签到…";
    renderAll();

    const res = await chrome.runtime.sendMessage({
      type: "quiet-play:huawei-run-now",
      // 热更新后旧后台可能仍在运行，明确限定只执行每日签到。
      onlyTaskTags: ["daily_login"]
    }).catch(() => null);

    if (res?.data) stateData = huaweiGrowCore.normalizeData(res.data);
    stateData.running = false;
    if (res?.settings) {
      stateSettings = huaweiGrowCore.sanitizeSettings(res.settings);
    }
    if (res?.nextAlarmTime !== undefined) {
      nextAlarmTime = res.nextAlarmTime;
    }
    renderAll();

    if (!res?.ok) {
      showToolStatus(res?.error || "签到失败，请稍后重试。", { tone: "error" });
      return;
    }
    if (!res.skipped && res.loggedIn === false) {
      showToolStatus("请先登录华为云，再尝试签到。", {
        action: { label: "去登录", run: () => openHuaweiPage({ target: "login" }) }
      });
      return;
    }
    if (res.summary?.message) {
      showToolStatus(res.summary.message);
    } else {
      const summary = summarizeDayStatus(stateData, stateSettings);
      showToolStatus(summary.hint);
    }
  }

  /* ===== 事件绑定 ===== */
  if (homeBar && homeActionBtn) {
    homeActionBtn.addEventListener("click", e => {
      e.stopPropagation();
      const summary = summarizeDayStatus(stateData, stateSettings);
      const quickRun = canQuickRun(summary);
      if (quickRun) {
        selectProject(huaweiProject.id);
        void triggerRun();
      }
      switchTab("checkin");
    });
    homeBar.addEventListener("click", () => switchTab("checkin"));
  }

  runNowBtn?.addEventListener("click", () => {
    const summary = summarizeDayStatus(stateData, stateSettings);
    if (summary.allDone) {
      void syncStatus({ silent: false });
      return;
    }
    if (stateData.loggedIn === false) {
      openHuaweiPage({ target: "login" });
      return;
    }
    void triggerRun();
  });

  openGrowBtn?.addEventListener("click", () => {
    openHuaweiPage({ target: "grow" });
  });

  syncNowBtn?.addEventListener("click", () => {
    void syncStatus({ silent: false });
  });

  actionBannerBtn?.addEventListener("click", () => {
    openHuaweiPage({ url: bannerActionUrl });
  });

  for (const field of settingsRoot.querySelectorAll("[data-hw]")) {
    field.addEventListener("change", () => {
      const key = field.dataset.hw;
      if (key === "runTime" && !/^\d{2}:\d{2}$/.test(field.value)) return;
      void saveSettings({ [key]: field.type === "checkbox" ? field.checked : field.value });
    });
  }

  // 实时更新签到进度和设置
  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let changed = false;
      if (changes[HUAWEI_DATA_KEY]?.newValue) {
        stateData = huaweiGrowCore.normalizeData(changes[HUAWEI_DATA_KEY].newValue);
        changed = true;
      }
      if (changes[HUAWEI_SETTINGS_KEY]?.newValue) {
        stateSettings = huaweiGrowCore.sanitizeSettings(changes[HUAWEI_SETTINGS_KEY].newValue);
        changed = true;
      }
      if (changed) renderAll();
    });
  }

  function needsAutoSync() {
    if (stateData.running || isSyncing || stateData.autoRetry) return false;
    if (!stateData.lastSyncAt) return true;
    const age = Date.now() - stateData.lastSyncAt;
    // 未登录或尚未确认状态时缩短刷新冷却至 15 秒，登录完成后点开弹窗立即识别
    if (stateData.loggedIn !== true) return age > 15 * 1000;
    return age > 3 * 60 * 1000;
  }

  // 切换到「自动签到」分页时自动静默刷新一次最新状态（允许按需后台同站核验）
  document.addEventListener("quiet-play:tab-change", event => {
    if (event.detail !== "checkin") return;
    if (activeProjectId !== huaweiProject.id) {
      sitePanel.refresh();
      return;
    }
    if (needsAutoSync()) {
      void syncStatus({ silent: true, allowBackgroundTab: true });
    }
  });

  renderAll();
  const ok = await loadState();
  if (ok && needsAutoSync()) {
    // 停留在「自动签到」页时允许按需后台同站核验；在其他分页仅零干扰复用已打开的成长中心标签页
    void syncStatus({ silent: true, allowBackgroundTab: currentTab() === "checkin" });
  }
}
