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
  const helperGuideText = document.querySelector("#update-guide-text");
  const helperScriptPathEl = document.querySelector("#update-script-path");

  const primaryActionBtn = document.querySelector("#update-primary-btn");
  const checkNowBtn = document.querySelector("#update-check-btn");
  const openDownloadBtn = document.querySelector("#update-download-btn");
  const openExtPageBtn = document.querySelector("#update-open-ext-btn");
  const autoCheckToggle = document.querySelector("#update-auto-check");

  if (!sidebarBtn || !dialog) return;

  const manifest = chrome.runtime.getManifest();
  let currentVersion = extensionUpdateCore.normalizeVersion(manifest.version) || "0.0.0";
  let localVersion = "";

  // getManifest() 反映 Chrome 上次加载的版本，扩展自身的文件可能已被整包替换。
  async function readLocalVersion() {
    try {
      const response = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
      const file = await response.json();
      if (response.ok && file.key === manifest.key) return extensionUpdateCore.parseBranchManifestInfo(file)?.version || "";
    } catch {
      // 无法读取本地清单时仍可使用助手报告的版本。
    }
    return "";
  }

  function getSummary() {
    return summarizeUpdateState(stateData, currentVersion, localVersion);
  }
  // 解压目录已覆盖时，弹窗可能已是新代码，而浏览器仍在运行旧清单和旧后台。
  let reloadReason = !manifest.permissions?.includes("nativeMessaging")
    ? "当前加载的扩展缺少本地通信权限，请重新加载扩展。"
    : chrome.runtime.id !== extensionUpdateCore.FIXED_EXTENSION_ID
      ? "当前扩展 ID 与助手不匹配，请在扩展管理页核对加载的目录并重新加载。"
      : "";
  let platformOs = "win";
  let stateData = extensionUpdateCore.defaultUpdateData();
  let stateSettings = extensionUpdateCore.sanitizeSettings();
  let busyChecking = false;
  let busyProbing = false;
  let busyApplying = false;
  let shownJustUpdatedToast = false;

  async function requestUpdate(type, payload = {}) {
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:update-" + type, ...payload }).catch(() => null);
    if (typeof res?.ok === "boolean") return res;
    reloadReason = "扩展后台未响应。请重新加载扩展，再打开弹窗检查。";
    render();
    return { ok: false, error: reloadReason };
  }

  function formatCheckTime(ts) {
    if (!ts) return "尚未检查";
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `上次检查 ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function render() {
    const summary = getSummary();
    const hint = installerHintForPlatform(platformOs);
    const isBusy = busyChecking || busyProbing || busyApplying || stateData.checking || stateData.updating;

    // 两个入口共用提示，完整版本号放在悬停说明和更新详情中。
    const updateLabel = summary.needsReload ? "待重新加载" : "有新版本可更新";
    const showNotice = summary.needsReload || summary.hasUpdate;
    const targetVersion = summary.needsReload ? summary.diskVersion : summary.latestVersion;
    if (sidebarVerEl) {
      sidebarVerEl.textContent = showNotice ? updateLabel : `v${summary.currentVersion}`;
    }
    if (sidebarDotEl) {
      sidebarDotEl.hidden = !showNotice;
    }
    sidebarBtn.classList.toggle("has-update", showNotice);
    sidebarBtn.title = summary.needsReload ? summary.headline : summary.hasUpdate
      ? `发现新版本 v${summary.latestVersion}（当前 v${summary.currentVersion}），点击查看并更新`
      : `当前版本 v${summary.currentVersion} · 点击检查更新`;

    // 「本站设置」页底部入口同步
    if (purifyCheckBtn) {
      purifyCheckBtn.textContent = showNotice ? updateLabel : "检查更新";
      purifyCheckBtn.classList.toggle("has-update", showNotice);
      purifyCheckBtn.title = sidebarBtn.title;
    }
    if (purifyRowVerEl) {
      purifyRowVerEl.textContent = showNotice
        ? `v${summary.currentVersion} → v${targetVersion}`
        : `v${summary.currentVersion}`;
    }
    if (purifyRowHintEl) {
      purifyRowHintEl.textContent = summary.needsReload ? summary.headline : summary.hasUpdate
        ? (summary.helperReady ? "助手已就绪，可一键热更新" : "点击查看更新方式")
        : (summary.helperReady ? "本地热更新助手已就绪" : "可点击检查 GitHub 最新版本");
    }

    // 对话框主体状态
    if (headlineEl) headlineEl.textContent = reloadReason ? "需要重新加载扩展" : summary.headline;
    if (sublineEl) {
      sublineEl.textContent = reloadReason || summary.subline;
      sublineEl.className = "upd-subline" + (
        reloadReason || summary.tone === "error" ? " is-error" :
        summary.tone === "available" ? " is-accent" :
        summary.tone === "just_updated" ? " is-ok" : ""
      );
    }
    if (verPillEl) {
      verPillEl.textContent = showNotice
        ? `v${summary.currentVersion} → v${targetVersion}`
        : `当前 v${summary.currentVersion}`;
      verPillEl.className = "upd-ver-pill" + (showNotice ? " is-accent" : "");
    }
    if (checkedMetaEl) {
      const sourceLabel = stateData.source === "release"
        ? "来源：GitHub Release"
        : stateData.source === "branch"
          ? "来源：GitHub master"
          : "";
      checkedMetaEl.textContent = [formatCheckTime(stateData.lastCheckedAt), sourceLabel].filter(Boolean).join(" · ");
    }

    if (notesBox && notesEl) {
      if (stateData.notes && !summary.needsReload) {
        notesBox.hidden = false;
        notesEl.textContent = stateData.notes;
      } else {
        notesBox.hidden = true;
      }
    }

    // 本地热更新助手卡片
    const helper = stateData.helper || {};
    if (helperBox) helperBox.hidden = summary.needsReload;
    if (helperBox && helperDot && helperTitle && helperDesc) {
      helperDot.className = "hw-dot";
      if (reloadReason) {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = "暂时无法检测本地助手";
        helperDesc.textContent = "请先重新加载扩展，无需重复安装助手。";
      } else if (helper.status === "ready") {
        helperDot.classList.add("is-online");
        helperTitle.textContent = `热更新助手已就绪（${installerHintForPlatform(helper.platform || platformOs).label}）`;
        helperDesc.textContent = helper.extDir
          ? `${helper.hostVersion ? "助手 v" + helper.hostVersion + " · " : ""}已绑定目录：${helper.extDir}`
          : "点击「立即更新」即可自动下载并热重载扩展。";
      } else if (helper.status === "mismatch") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = "请核对助手绑定目录";
        helperDesc.textContent = helper.extDir;
      } else if (helper.status === "outdated") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = "已检测到旧版热更新助手";
        helperDesc.textContent = helper.detail;
      } else if (helper.status === "not_installed" || helper.status === "forbidden") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = helper.status === "forbidden" ? "热更新助手需重新注册" : "尚未注册本地热更新助手";
        helperDesc.textContent = "安装无需管理员权限。完成后点击「重新检测」即可。";
      } else if (helper.status === "error") {
        helperDot.classList.add("is-warn");
        helperTitle.textContent = "热更新助手连接异常";
        helperDesc.textContent = (helper.detail || "请重试检测或重新运行注册脚本。")
          + (helper.extDir ? ` 绑定目录：${helper.extDir}` : "");
      } else {
        helperTitle.textContent = "本地热更新助手状态未检测";
        helperDesc.textContent = "点击「检查更新」或「重新检测」确认是否已就绪。";
      }
    }
    if (helperGuideBox && helperGuideText && helperScriptPathEl) {
      helperGuideBox.hidden = Boolean(reloadReason) || summary.needsReload || helper.status === "ready" || helper.status === "mismatch";
      const linux = hint.platform === "linux";
      helperGuideText.textContent = linux
        ? "请在扩展根目录打开终端，运行以下命令："
        : "请在当前扩展目录中双击运行以下脚本：";
      helperScriptPathEl.textContent = linux ? `bash ${hint.scriptPath}` : hint.scriptPath;
    }
    if (helperReprobeBtn) {
      helperReprobeBtn.hidden = Boolean(reloadReason);
      helperReprobeBtn.disabled = isBusy;
      helperReprobeBtn.textContent = busyProbing ? "检测中…" : "重新检测";
    }

    // 主按钮逻辑
    if (primaryActionBtn) {
      if (reloadReason) {
        primaryActionBtn.hidden = true;
      } else if (busyApplying || stateData.updating) {
        primaryActionBtn.hidden = false;
        primaryActionBtn.disabled = true;
        primaryActionBtn.textContent = "正在更新并重载…";
      } else if (summary.needsReload || helper.status === "mismatch") {
        primaryActionBtn.hidden = false;
        primaryActionBtn.disabled = isBusy;
        primaryActionBtn.textContent = "重新加载扩展";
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
      checkNowBtn.hidden = summary.needsReload && !reloadReason;
      checkNowBtn.disabled = !reloadReason && isBusy;
      checkNowBtn.textContent = reloadReason ? "重新加载扩展" : (busyChecking || stateData.checking) ? "检查中…" : "检查更新";
    }
    if (openDownloadBtn) {
      openDownloadBtn.hidden = Boolean(reloadReason) || !summary.hasUpdate || !summary.helperReady;
    }
    if (openExtPageBtn) {
      openExtPageBtn.hidden = !reloadReason && summary.helperReady;
    }
    if (autoCheckToggle) {
      autoCheckToggle.checked = Boolean(stateSettings.autoCheck);
      autoCheckToggle.disabled = Boolean(reloadReason);
    }

    // 刚刚热更新重载完成，首次打开弹窗轻提示一次
    if (!shownJustUpdatedToast && summary.recentJustUpdated && stateData.justUpdated.at && Date.now() - stateData.justUpdated.at < 5 * 60 * 1000) {
      shownJustUpdatedToast = true;
      showToolStatus(`扩展已热更新至 v${summary.currentVersion} 并生效！`);
    }
  }

  async function loadState() {
    if (reloadReason) return;
    // 先读本地清单，避免等待文件时用旧缓存盖掉后台刚完成的检查结果。
    localVersion = await readLocalVersion();
    const res = await requestUpdate("get-state");
    if (!res?.ok) return;
    currentVersion = res.currentVersion || currentVersion;
    platformOs = res.platformOs || platformOs;
    stateData = extensionUpdateCore.normalizeUpdateData(res.data);
    stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
    render();
  }

  async function runCheck() {
    if (busyChecking || busyApplying) return;
    busyChecking = true;
    render();
    try {
      const res = await requestUpdate("check");
      if (res?.data) {
        currentVersion = res.currentVersion || currentVersion;
        platformOs = res.platformOs || platformOs;
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
      }
      if (res?.settings) {
        stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
      }
      render();
      if (!res?.ok) {
        showToolStatus(res?.error || "未能读取更新信息，请稍后重试。", { tone: "error" });
      } else if (res.summary?.hasUpdate) {
        showToolStatus(`发现新版本 v${res.summary.latestVersion}！`);
      } else if (res.summary?.tone === "ahead") {
        showToolStatus(res.summary.subline);
      } else {
        showToolStatus(`当前 v${currentVersion} 已是最新版本。`);
      }
    } finally {
      busyChecking = false;
      render();
    }
  }

  async function reprobeHelper(silent = false) {
    if (busyProbing || busyApplying) return;
    busyProbing = true;
    render();
    try {
      const res = await requestUpdate("ping-helper");
      if (res?.ok && res.data) {
        platformOs = res.platformOs || platformOs;
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
        render();
        if (!silent) showToolStatus(
          res.helper?.status === "ready"
            ? "已检测到本地热更新助手，现在可一键热更新。"
            : (res.helper?.detail || "仍未检测到本地热更新助手。"),
          { tone: res.helper?.status === "ready" ? "normal" : "error" }
        );
      } else if (!silent) {
        showToolStatus(res.error || "检测本地助手失败，请重试。", { tone: "error" });
      }
    } finally {
      busyProbing = false;
      render();
    }
  }

  async function runApply() {
    if (busyApplying || busyChecking) return;
    // 新弹窗可能连接着只保存会话资料的旧后台，必须先完成本机写入再触发重载。
    try {
      await coinReservation.migrateSession();
    } catch {
      showToolStatus("无法确认预约资料已保存，已暂停更新。请在「预约填表」中检查资料。", { tone: "error" });
      return;
    }
    const summary = getSummary();
    if (reloadReason || summary.needsReload || stateData.helper.status === "mismatch") {
      chrome.runtime.reload();
      return;
    }
    if (summary.hasUpdate && !summary.helperReady) {
      openExternal({ target: "download", url: stateData.downloadUrl });
      return;
    }
    busyApplying = true;
    render();
    try {
      localVersion = await readLocalVersion();
      if (getSummary().needsReload) {
        chrome.runtime.reload();
        return;
      }
      const res = await requestUpdate("apply");
      if (res?.data) {
        stateData = extensionUpdateCore.normalizeUpdateData(res.data);
      }
      render();
      if (!res?.ok) {
        showToolStatus(res?.error || "热更新失败，请重试或手动下载覆盖。", { tone: "error" });
        return;
      }
      if (res.needsReload) {
        chrome.runtime.reload();
      } else if (res.reloading) {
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

  async function openDialog() {
    if (!dialog.open) dialog.showModal();
    // 与打开主页共用后台的开关、缓存和检查间隔。
    await loadState();
    if (reloadReason || getSummary().needsReload) return;
    const helperStale = !stateData.helper?.checkedAt || Date.now() - stateData.helper.checkedAt > 30 * 1000;
    if ((helperStale || stateData.helper.status === "mismatch") && !stateData.updating) void reprobeHelper(true);
  }

  sidebarBtn.addEventListener("click", openDialog);
  purifyCheckBtn?.addEventListener("click", openDialog);
  closeBtn?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  checkNowBtn?.addEventListener("click", () => {
    if (reloadReason) void runApply();
    else void runCheck();
  });
  helperReprobeBtn?.addEventListener("click", () => void reprobeHelper());
  primaryActionBtn?.addEventListener("click", () => void runApply());
  openDownloadBtn?.addEventListener("click", () => openExternal({ target: "download", url: stateData.downloadUrl }));
  openExtPageBtn?.addEventListener("click", () => {
    chrome.tabs.create({ url: "chrome://extensions/" }).then(() => window.close(), () => {
      showToolStatus("请手动打开浏览器的扩展管理页。", { tone: "error" });
    });
  });

  autoCheckToggle?.addEventListener("change", async () => {
    const enabled = autoCheckToggle.checked;
    const res = await requestUpdate("save-settings", { settings: { autoCheck: enabled } });
    if (res?.ok && res.settings) {
      stateSettings = extensionUpdateCore.sanitizeSettings(res.settings);
      render();
      showToolStatus(enabled ? "已开启自动检查更新，后台每 15 分钟检查一次。" : "已关闭自动检查更新。");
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
