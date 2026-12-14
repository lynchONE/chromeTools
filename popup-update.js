/* 扩展弹窗「版本检查与一键热更新」交互控制器 */
async function setupUpdatePanel() {
  if (typeof extensionUpdateCore === "undefined") return;

  const {
    UPDATE_DATA_KEY,
    UPDATE_SETTINGS_KEY,
    summarizeUpdateState,
    installerHintForPlatform
  } = extensionUpdateCore;

  const sidebarBtn = document.querySelector("#sidebar-update-btn");
  const sidebarVerEl = document.querySelector("#sidebar-update-ver");
  const sidebarDotEl = document.querySelector("#sidebar-update-dot");

  const purifyRowVerEl = document.querySelector("#purify-update-ver");
  const purifyRowHintEl = document.querySelector("#purify-update-hint");
  const purifyCheckBtn = document.querySelector("#purify-open-update");

  const dialog = document.querySelector("#update-dialog");
  const closeBtn = document.querySelector("#update-close-btn");
  const headlineEl = document.querySelector("#update-headline");
  const sublineEl = document.querySelector("#update-subline");
  const verPillEl = document.querySelector("#update-ver-pill");
  const notesBox = document.querySelector("#update-notes-box");
  const notesEl = document.querySelector("#update-notes");
  const checkedMetaEl = document.querySelector("#update-checked-meta");

  const helperBox = document.querySelector("#update-helper-box");
  const helperDot = document.querySelector("#update-helper-dot");
  const helperTitle = document.querySelector("#update-helper-title");
  const helperDesc = document.querySelector("#update-helper-desc");
  const helperReprobeBtn = document.querySelector("#update-helper-reprobe");
  const helperGuideBox = document.querySelector("#update-helper-guide");
  const helperScriptPathEl = document.querySelector("#update-script-path");

  const primaryActionBtn = document.querySelector("#update-primary-btn");
  const checkNowBtn = document.querySelector("#update-check-btn");
  const openDownloadBtn = document.querySelector("#update-download-btn");
  const openExtPageBtn = document.querySelector("#update-open-ext-btn");
  const autoCheckToggle = document.querySelector("#update-auto-check");

  if (!sidebarBtn || !dialog) return;

  let currentVersion = extensionUpdateCore.normalizeVersion(chrome.runtime?.getManifest?.()?.version || "") || "0.0.0";
  let platformOs = "win";
  let stateData = extensionUpdateCore.defaultUpdateData();
  let stateSettings = extensionUpdateCore.sanitizeSettings();
  let busyChecking = false;
  let busyApplying = false;
  let shownJustUpdatedToast = false;

  function formatCheckTime(ts) {
    if (!ts) return "尚未检查";
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `上次检查 ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function render() {
    const summary = summarizeUpdateState(stateData, currentVersion);
    const hint = installerHintForPlatform(platformOs);
    const isBusy = busyChecking || busyApplying || stateData.checking || stateData.updating;

    // 侧栏底部紧凑版本按钮
    if (sidebarVerEl) {
      sidebarVerEl.textContent = summary.hasUpdate ? `更新 v${summary.latestVersion}` : `v${summary.currentVersion}`;
    }
    if (sidebarDotEl) {
      sidebarDotEl.hidden = !summary.hasUpdate;
    }
    sidebarBtn.classList.toggle("has-update", summary.hasUpdate);
    sidebarBtn.title = summary.hasUpdate
      ? `发现新版本 v${summary.latestVersion}（当前 v${summary.currentVersion}），点击查看并更新`
      : `当前版本 v${summary.currentVersion} · 点击检查更新`;

    // 「本站设置」页底部入口同步
    if (purifyRowVerEl) {
      purifyRowVerEl.textContent = summary.hasUpdate
        ? `v${summary.currentVersion} → v${summary.latestVersion}`
        : `v${summary.currentVersion}`;
    }
    if (purifyRowHintEl) {
      purifyRowHintEl.textContent = summary.hasUpdate
        ? (summary.helperReady ? "有新版本可用，支持一键热更新" : "有新版本可用，点击查看更新方式")
        : (summary.helperReady ? "本地热更新助手已就绪" : "可点击检查 GitHub 最新版本");
    }

    // 对话框主体状态
    if (headlineEl) headlineEl.textContent = summary.headline;
    if (sublineEl) {
      sublineEl.textContent = summary.subline;
      sublineEl.className = "upd-subline" + (
        summary.tone === "error" ? " is-error" :
        summary.tone === "available" ? " is-accent" :
        summary.tone === "just_updated" ? " is-ok" : ""
      );
    }
    if (verPillEl) {
      verPillEl.textContent = summary.hasUpdate
        ? `v${summary.currentVersion} → v${summary.latestVersion}`
        : `当前 v${summary.currentVersion}`;
      verPillEl.className = "upd-ver-pill" + (summary.hasUpdate ? " is-accent" : "");
    }
    if (checkedMetaEl) {
      const sourceLabel = stateData.source === "release"
        ? "来源：GitHub Release"
        : stateData.source === "branch"
          ? "来源：GitHub 主分支"
          : "";
      checkedMetaEl.textContent = [formatCheckTime(stateData.lastCheckedAt), sourceLabel].filter(Boolean).join(" · ");
    }

    if (notesBox && notesEl) {
      if (stateData.notes) {
        notesBox.hidden = false;
        notesEl.textContent = stateData.notes;
      } else {
        notesBox.hidden = true;
      }
    }

    // 本地热更新助手卡片
    const helper = stateData.helper || {};
    if (helperBox && helperDot && helperTitle && helperDesc) {
      helperDot.className = "hw-dot";
      if (helper.status === "ready") {
        helperDot.classList.add("is-online");
        helperTitle.textContent = `热更新助手已就绪（${helper.platform === "macos" ? "macOS" : "Windows"}）`;
        helperDesc.textContent = helper.extDir
          ? `已绑定目录：${helper.extDir}`
          : "点击「立即更新」即可自动下载并热重载扩展。";
      } else if (helper.status === "not_installed" || helper.status === "forbidden") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = helper.status === "forbidden" ? "热更新助手需重新注册" : "尚未注册本地热更新助手";
        helperDesc.textContent = `首次使用请在扩展目录双击运行一次 ${hint.scriptPath}（无需管理员权限），之后即可一键热更新。`;
      } else if (helper.status === "error") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = "热更新助手连接异常";
        helperDesc.textContent = helper.detail || "请重试检测或重新运行注册脚本。";
      } else {
        helperTitle.textContent = "本地热更新助手状态未检测";
        helperDesc.textContent = "点击「检查更新」或「重新检测」确认是否已就绪。";
      }
    }
    if (helperGuideBox && helperScriptPathEl) {
      helperGuideBox.hidden = helper.status === "ready";
      helperScriptPathEl.textContent = hint.scriptPath;
    }
    if (helperReprobeBtn) {
      helperReprobeBtn.disabled = isBusy;
    }

    // 主按钮逻辑
    if (primaryActionBtn) {
      if (busyApplying || stateData.updating) {
        primaryActionBtn.hidden = false;
        primaryActionBtn.disabled = true;
        primaryActionBtn.textContent = "正在更新并重载…";
      } else if (summary.hasUpdate && summary.helperReady) {
        primaryActionBtn.hidden = false;
        primaryActionBtn.disabled = isBusy;
        primaryActionBtn.textContent = `立即热更新至 v${summary.latestVersion}`;
      } else if (summary.hasUpdate) {
        primaryActionBtn.hidden = false;
        primaryActionBtn.disabled = isBusy;
        primaryActionBtn.textContent = "下载最新版 ZIP ↗";
      } else {
        primaryActionBtn.hidden = true;
      }
    }

    if (checkNowBtn) {
      checkNowBtn.disabled = isBusy;
      checkNowBtn.textContent = (busyChecking || stateData.checking) ? "检查中…" : "检查更新";
    }
    if (openDownloadBtn) {
      openDownloadBtn.hidden = !summary.hasUpdate || !summary.helperReady;
    }
    if (openExtPageBtn) {
      openExtPageBtn.hidden = summary.helperReady;
    }
    if (autoCheckToggle) {
      autoCheckToggle.checked = Boolean(stateSettings.autoCheck);
      autoCheckToggle.disabled = false;
    }

    // 刚刚热更新重载完成，首次打开弹窗轻提示一次
    if (!shownJustUpdatedToast && summary.recentJustUpdated && stateData.justUpdated.at && Date.now() - stateData.justUpdated.at < 5 * 60 * 1000) {
      shownJustUpdatedToast = true;
      showToolStatus(`扩展已热更新至 v${summary.currentVersion} 并生效！`);
    }
  }

  async function loadState() {
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:update-get-state" }).catch(() => null);
    if (!res?.ok) return;
    currentVersion = res.currentVersion || currentVersion;
    platformOs = res.platformOs || platformOs;
    stateData = extensionUpdateCore.normalizeUpdateData(res.data);
    stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
    render();
  }

  async function runCheck({ silentToast = false } = {}) {
    if (busyChecking || busyApplying) return;
    busyChecking = true;
    render();
    try {
      const res = await chrome.runtime.sendMessage({ type: "quiet-play:update-check" }).catch(() => null);
      if (res?.data) {
        currentVersion = res.currentVersion || currentVersion;
        platformOs = res.platformOs || platformOs;
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
      }
      if (res?.settings) {
        stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
      }
      render();
      if (!silentToast) {
        if (!res?.ok) {
          showToolStatus(res?.error || "检查更新失败，请检查网络连接。", { tone: "error" });
        } else if (res.summary?.hasUpdate) {
          showToolStatus(`发现新版本 v${res.summary.latestVersion}！`);
        } else {
          showToolStatus(`当前 v${currentVersion} 已是最新版本。`);
        }
      }
    } finally {
      busyChecking = false;
      render();
    }
  }

  async function reprobeHelper() {
    if (busyChecking || busyApplying) return;
    busyChecking = true;
    render();
    try {
      const res = await chrome.runtime.sendMessage({ type: "quiet-play:update-ping-helper" }).catch(() => null);
      if (res?.ok && res.data) {
        platformOs = res.platformOs || platformOs;
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
        render();
        showToolStatus(
          res.helper?.status === "ready"
            ? "已检测到本地热更新助手，现在可一键热更新。"
            : (res.helper?.detail || "仍未检测到本地热更新助手。"),
          { tone: res.helper?.status === "ready" ? "normal" : "error" }
        );
      }
    } finally {
      busyChecking = false;
      render();
    }
  }

  async function runApply() {
    if (busyApplying || busyChecking) return;
    const summary = summarizeUpdateState(stateData, currentVersion);
    if (summary.hasUpdate && !summary.helperReady) {
      openExternal({ target: "download", url: stateData.downloadUrl });
      return;
    }
    busyApplying = true;
    render();
    try {
      const res = await chrome.runtime.sendMessage({ type: "quiet-play:update-apply" }).catch(() => null);
      if (res?.data) {
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
      }
      render();
      if (!res?.ok) {
        showToolStatus(res?.error || "热更新失败，请重试或手动下载覆盖。", { tone: "error" });
        return;
      }
      if (res.reloading) {
        showToolStatus(`已更新至 v${res.version}，扩展正在自动重载…`);
      } else if (res.alreadyLatest) {
        showToolStatus(`当前 v${currentVersion} 已是最新版本。`);
      }
    } finally {
      busyApplying = false;
      render();
    }
  }

  function openExternal(payload) {
    chrome.runtime.sendMessage({ type: "quiet-play:update-open-url", ...payload })
      .then(res => {
        if (res?.ok) window.close();
        else showToolStatus(res?.error || "打开页面失败。", { tone: "error" });
      }, () => {
        showToolStatus("打开页面失败，请重试。", { tone: "error" });
      });
  }

  function openDialog() {
    if (!dialog.open) dialog.showModal();
    // 打开对话框时如果很久没检测过助手或版本，自动静默刷新一次
    const helperStale = !stateData.helper?.checkedAt || Date.now() - stateData.helper.checkedAt > 30 * 1000;
    const checkStale = !stateData.lastCheckedAt || Date.now() - stateData.lastCheckedAt > 30 * 60 * 1000;
    if (checkStale) {
      void runCheck({ silentToast: true });
    } else if (helperStale) {
      void chrome.runtime.sendMessage({ type: "quiet-play:update-ping-helper" })
        .then(res => {
          if (res?.ok && res.data) {
            stateData = extensionUpdateCore.normalizeUpdateData(res.data);
            render();
          }
        })
        .catch(() => {});
    }
  }

  sidebarBtn.addEventListener("click", openDialog);
  purifyCheckBtn?.addEventListener("click", openDialog);
  closeBtn?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  checkNowBtn?.addEventListener("click", () => void runCheck({ silentToast: false }));
  helperReprobeBtn?.addEventListener("click", () => void reprobeHelper());
  primaryActionBtn?.addEventListener("click", () => void runApply());
  openDownloadBtn?.addEventListener("click", () => openExternal({ target: "download", url: stateData.downloadUrl }));
  openExtPageBtn?.addEventListener("click", () => openExternal({ target: "extensions" }));

  autoCheckToggle?.addEventListener("change", async () => {
    const enabled = autoCheckToggle.checked;
    const res = await chrome.runtime.sendMessage({
      type: "quiet-play:update-save-settings",
      settings: { autoCheck: enabled }
    }).catch(() => null);
    if (res?.ok && res.settings) {
      stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
      render();
      showToolStatus(enabled ? "已开启每日自动检查更新。" : "已关闭自动检查更新。");
    } else {
      autoCheckToggle.checked = !enabled;
      showToolStatus("保存更新设置失败。", { tone: "error" });
    }
  });

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let changed = false;
      if (changes[UPDATE_DATA_KEY]?.newValue) {
        stateData = extensionUpdateCore.normalizeUpdateData(changes[UPDATE_DATA_KEY].newValue);
        changed = true;
      }
      if (changes[UPDATE_SETTINGS_KEY]?.newValue) {
        stateSettings = extensionUpdateCore.sanitizeSettings(changes[UPDATE_SETTINGS_KEY].newValue);
        changed = true;
      }
      if (changed) render();
    });
  }

  render();
  await loadState();
}
