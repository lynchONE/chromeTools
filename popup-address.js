/* 扩展弹窗「地址填表」分页与概览快捷入口交互逻辑 */
async function setupAddressPanel(tab, currentSite) {
  if (typeof addressCore === "undefined") return;

  const {
    ADDRESS_PROFILES_KEY,
    ADDRESS_SETTINGS_KEY,
    normalizeProfiles,
    normalizeSettings,
    hasLangContent,
    formatProfileSummary,
    parseAddressText,
    createEmptyProfile,
    normalizeProfile,
    FIELD_LABELS
  } = addressCore;

  const navDot = document.querySelector("#nav-address-dot");
  const homeBar = document.querySelector("#home-address-bar");
  const homeHint = document.querySelector("#home-address-hint");
  const homeBadge = document.querySelector("#home-address-badge");
  const homeActionBtn = document.querySelector("#home-address-action");

  const fillNowBtn = document.querySelector("#addr-fill-now");
  const fillNowHint = document.querySelector("#addr-fill-hint");
  const detectStatusEl = document.querySelector("#addr-detect-status");
  const detectTextEl = document.querySelector("#addr-detect-text");
  const undoBtn = document.querySelector("#addr-undo-btn");

  const profileListEl = document.querySelector("#addr-profile-list");
  const profileCountEl = document.querySelector("#addr-profile-count");
  const quickPasteWrap = document.querySelector("#addr-quick-paste");
  const quickPasteInput = document.querySelector("#addr-quick-paste-input");
  const quickPasteBtn = document.querySelector("#addr-quick-paste-btn");

  const langGroupEl = document.querySelector("#addr-lang-group");
  const optEnabledEl = document.querySelector("#addr-opt-enabled");
  const optFloatingEl = document.querySelector("#addr-opt-floating");
  const optSilentEl = document.querySelector("#addr-opt-silent");
  const optOverwriteEl = document.querySelector("#addr-opt-overwrite");
  const optIgnoreSiteEl = document.querySelector("#addr-opt-ignore-site");
  const optIgnoreSiteWrap = document.querySelector("#addr-opt-ignore-wrap");

  if (!profileListEl) return;

  // 弹窗空间有限：「姓名 / 收件人」「名 (First Name)」只取首段
  const shortLabel = type => (FIELD_LABELS[type] || type).split(/\s*[/(（]\s*/)[0];

  let profiles = [];
  let settings = normalizeSettings();
  let selectedProfileId = "";
  let fillLangOverride = "auto"; // "auto" | "zh" | "en"
  let tabSummary = { totalFields: 0, emptyFields: 0, fieldTypes: [], lang: "zh" };
  let tabReachable = false;
  let canUndo = false;

  const openBook = (profileId) => {
    chrome.runtime.sendMessage({ type: "quiet-play:address-open-book", profileId }).then(() => {
      window.close();
    }, () => {
      showToolStatus("打开智能地址簿失败，请重试。", { tone: "error" });
    });
  };

  bindAction("address-book", async () => {
    openBook();
  });

  async function loadStorage() {
    const stored = await chrome.storage.local.get([ADDRESS_PROFILES_KEY, ADDRESS_SETTINGS_KEY]).catch(() => ({}));
    profiles = normalizeProfiles(stored[ADDRESS_PROFILES_KEY]);
    settings = normalizeSettings(stored[ADDRESS_SETTINGS_KEY]);
    if (!profiles.some(p => p.id === selectedProfileId)) {
      selectedProfileId = (profiles.find(p => p.isDefault) || profiles[0])?.id || "";
    }
  }

  async function saveSettings(patch) {
    settings = normalizeSettings({ ...settings, ...patch });
    renderSettings();
    await chrome.storage.local.set({ [ADDRESS_SETTINGS_KEY]: settings }).catch(() => {
      showToolStatus("地址设置保存失败，请重试。", { tone: "error" });
    });
  }

  async function scanCurrentTab() {
    if (tab?.id === undefined || !currentSite) {
      tabReachable = false;
      tabSummary = { totalFields: 0, emptyFields: 0, fieldTypes: [], lang: "zh" };
      renderDetectionState();
      return;
    }
    const res = await chrome.runtime.sendMessage({
      type: "quiet-play:address-get-tab-state",
      tabId: tab.id,
      relaxed: false
    }).catch(() => null);
    if (res?.ok && res.reachable && res.summary) {
      tabReachable = true;
      tabSummary = res.summary;
    } else {
      tabReachable = false;
      tabSummary = { totalFields: 0, emptyFields: 0, fieldTypes: [], lang: "zh" };
    }
    renderDetectionState();
  }

  function renderDetectionState() {
    const hasForm = tabSummary.totalFields > 0;
    const langText = tabSummary.lang === "en" ? "英文" : "中文";

    if (navDot) {
      navDot.hidden = !hasForm;
      navDot.title = hasForm ? `当前页检测到 ${tabSummary.totalFields} 项${langText}地址字段` : "";
    }

    if (homeBadge) {
      homeBadge.hidden = !hasForm;
      homeBadge.textContent = hasForm ? `检测到 ${tabSummary.totalFields} 项` : "";
    }

    if (homeHint) {
      if (hasForm) {
        const names = tabSummary.fieldTypes.slice(0, 4).map(shortLabel).join("、");
        homeHint.textContent = `${langText}表单（${names}${tabSummary.fieldTypes.length > 4 ? " 等" : ""}）`;
      } else if (profiles.length) {
        homeHint.textContent = `已保存 ${profiles.length} 套中英文地址 · 自动识别网页填表`;
      } else {
        homeHint.textContent = "自动识别网页中英文地址字段 · 点击添加首套地址";
      }
    }

    if (homeActionBtn) {
      if (hasForm && profiles.length) {
        homeActionBtn.textContent = "一键补齐";
        homeActionBtn.classList.add("is-primary");
      } else if (!profiles.length) {
        homeActionBtn.textContent = "添加地址 ↗";
        homeActionBtn.classList.remove("is-primary");
      } else {
        homeActionBtn.textContent = "管理地址 →";
        homeActionBtn.classList.remove("is-primary");
      }
    }

    if (fillNowBtn) {
      fillNowBtn.disabled = !currentSite || tab?.id === undefined || !profiles.length;
    }

    if (fillNowHint) {
      if (!currentSite) {
        fillNowHint.textContent = "请在普通网页中使用自动补齐";
      } else if (!profiles.length) {
        fillNowHint.textContent = "请先在下方或地址簿保存至少一套地址";
      } else if (hasForm) {
        fillNowHint.textContent = `识别到 ${tabSummary.totalFields} 项${langText}字段 · 点击立即补齐`;
      } else {
        fillNowHint.textContent = "未自动检测到完整表单，点击仍可尝试扫描补齐";
      }
    }

    if (detectStatusEl && detectTextEl) {
      if (hasForm) {
        const names = tabSummary.fieldTypes.slice(0, 6).map(shortLabel).join("、");
        detectTextEl.textContent = `当前页识别到 ${tabSummary.totalFields} 项${langText}字段：${names}${tabSummary.fieldTypes.length > 6 ? "…" : ""}`;
        detectStatusEl.hidden = false;
      } else if (canUndo) {
        detectStatusEl.hidden = false;
      } else {
        detectStatusEl.hidden = true;
      }
      if (undoBtn) undoBtn.hidden = !canUndo;
    }
  }

  function renderProfiles() {
    profileCountEl.textContent = `${profiles.length} 套`;
    profileListEl.replaceChildren();

    if (!profiles.length) {
      quickPasteWrap.hidden = false;
      const empty = document.createElement("div");
      empty.className = "bookshelf-empty";
      empty.textContent = "暂无已保存地址，可在上方直接粘贴一段中英文地址快速创建，或打开完整地址簿管理。";
      profileListEl.append(empty);
      return;
    }

    quickPasteWrap.hidden = true;
    for (const p of profiles) {
      const row = document.createElement("div");
      row.className = "addr-item" + (p.id === selectedProfileId ? " is-selected" : "");

      const main = document.createElement("button");
      main.type = "button";
      main.className = "addr-item-main";
      main.addEventListener("click", () => {
        selectedProfileId = p.id;
        renderProfiles();
      });

      const top = document.createElement("div");
      top.className = "addr-item-top";
      const radio = document.createElement("span");
      radio.className = "addr-radio";
      radio.setAttribute("aria-hidden", "true");
      const title = document.createElement("span");
      title.className = "addr-item-name";
      title.textContent = p.label;
      top.append(radio, title);

      if (p.isDefault) {
        const tag = document.createElement("span");
        tag.className = "bookshelf-item-tag";
        tag.textContent = "默认";
        top.append(tag);
      }
      if (hasLangContent(p.zh)) {
        const tag = document.createElement("span");
        tag.className = "bookshelf-item-tag is-lang";
        tag.textContent = "中";
        top.append(tag);
      }
      if (hasLangContent(p.en)) {
        const tag = document.createElement("span");
        tag.className = "bookshelf-item-tag is-lang";
        tag.textContent = "EN";
        top.append(tag);
      }

      const sub = document.createElement("div");
      sub.className = "addr-item-sub";
      sub.textContent = formatProfileSummary(p, tabSummary.lang);

      main.append(top, sub);

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "bookshelf-remove-btn";
      editBtn.textContent = "编辑";
      editBtn.title = `编辑「${p.label}」`;
      editBtn.addEventListener("click", e => {
        e.stopPropagation();
        openBook(p.id);
      });

      row.append(main, editBtn);
      profileListEl.append(row);
    }
  }

  function renderSettings() {
    optEnabledEl.checked = settings.enabled;
    optFloatingEl.checked = settings.showFloatingBar;
    optSilentEl.checked = settings.autoFillSilent;
    optOverwriteEl.checked = settings.overwriteFilled;
    optFloatingEl.disabled = !settings.enabled;
    optSilentEl.disabled = !settings.enabled;

    if (currentSite) {
      optIgnoreSiteWrap.hidden = false;
      optIgnoreSiteEl.disabled = false;
      optIgnoreSiteEl.checked = settings.ignoredSites.includes(currentSite);
    } else {
      optIgnoreSiteWrap.hidden = true;
    }

    for (const btn of langGroupEl.querySelectorAll("button[data-fill-lang]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.fillLang === fillLangOverride));
    }
  }

  async function triggerFill({ fromHome = false } = {}) {
    if (tab?.id === undefined || !currentSite) {
      showToolStatus("请先切换到包含表单的普通网页再执行补齐。");
      return;
    }
    if (!profiles.length) {
      openBook();
      return;
    }
    if (fillNowBtn) fillNowBtn.disabled = true;
    if (homeActionBtn) homeActionBtn.disabled = true;

    try {
      const res = await chrome.runtime.sendMessage({
        type: "quiet-play:address-fill-tab",
        tabId: tab.id,
        profileId: selectedProfileId,
        langOverride: fillLangOverride === "auto" ? undefined : fillLangOverride,
        overwrite: settings.overwriteFilled,
        relaxed: true
      }).catch(() => null);

      if (!res?.ok) {
        showToolStatus(res?.error || "未能连接当前页面，请刷新网页后再试。", { tone: "error" });
        return;
      }

      canUndo = Boolean(res.canUndo);
      if (res.filled > 0) {
        const langName = res.lang === "en" ? "英文" : "中文";
        let msg = `已按${langName}补齐 ${res.filled} 项地址字段`;
        if (res.skippedOccupied > 0) msg += `（跳过 ${res.skippedOccupied} 项已有内容）`;
        showToolStatus(msg);
        if (detectTextEl && detectStatusEl) {
          detectTextEl.textContent = msg;
          detectStatusEl.hidden = false;
          if (undoBtn) undoBtn.hidden = !canUndo;
        }
        if (fromHome) {
          setTimeout(() => window.close(), 950);
        }
      } else if (res.skippedOccupied > 0) {
        showToolStatus(`检测到 ${res.skippedOccupied} 项均已有内容；如需覆写请开启「覆盖已有内容」。`);
      } else {
        showToolStatus("当前网页未检测到可填写的地址输入框（更新扩展后请先刷新网页）。");
      }
    } finally {
      if (fillNowBtn) fillNowBtn.disabled = !currentSite || !profiles.length;
      if (homeActionBtn) homeActionBtn.disabled = false;
    }
  }

  /* ===== 事件绑定 ===== */
  if (homeBar && homeActionBtn) {
    homeActionBtn.addEventListener("click", e => {
      e.stopPropagation();
      if (tabSummary.totalFields > 0 && profiles.length) {
        void triggerFill({ fromHome: true });
      } else if (!profiles.length) {
        openBook();
      } else {
        switchTab("address");
      }
    });
    homeBar.addEventListener("click", () => {
      switchTab("address");
    });
    homeBar.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        switchTab("address");
      }
    });
  }

  fillNowBtn?.addEventListener("click", () => { void triggerFill({ fromHome: false }); });

  undoBtn?.addEventListener("click", async () => {
    if (tab?.id === undefined) return;
    undoBtn.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({
        type: "quiet-play:address-undo-tab",
        tabId: tab.id
      }).catch(() => null);
      canUndo = false;
      if (res?.ok && res.restored > 0) {
        const msg = `已撤销并恢复 ${res.restored} 项原内容。`;
        detectTextEl.textContent = msg;
        showToolStatus(msg);
      } else {
        showToolStatus("没有可撤销的填写记录。");
      }
      renderDetectionState();
    } finally {
      undoBtn.disabled = false;
    }
  });

  quickPasteBtn?.addEventListener("click", async () => {
    const raw = quickPasteInput.value;
    const parsed = parseAddressText(raw);
    if (!parsed.ok) {
      showToolStatus(parsed.error || "未能识别有效地址文本", { tone: "error" });
      return;
    }
    const fresh = normalizeProfile({
      ...createEmptyProfile(parsed.detectedLang === "zh" ? "默认中文地址" : "Default Address"),
      isDefault: true,
      phone: parsed.patch.phone,
      phoneCountryCode: parsed.patch.phoneCountryCode,
      email: parsed.patch.email,
      postalCode: parsed.patch.postalCode,
      zh: parsed.patch.zh,
      en: parsed.patch.en
    });
    profiles = normalizeProfiles([fresh, ...profiles]);
    selectedProfileId = fresh.id;
    await chrome.storage.local.set({ [ADDRESS_PROFILES_KEY]: profiles }).catch(() => {});
    quickPasteInput.value = "";
    renderProfiles();
    renderDetectionState();
    showToolStatus(`已识别并保存（${parsed.summaryFields.join("、")}），现在可以一键补齐！`);
  });

  // Ctrl / ⌘ + Enter 直接解析保存
  quickPasteInput?.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      quickPasteBtn?.click();
    }
  });

  langGroupEl?.addEventListener("click", e => {
    const btn = e.target.closest("button[data-fill-lang]");
    if (!btn) return;
    fillLangOverride = btn.dataset.fillLang;
    renderSettings();
  });

  optEnabledEl?.addEventListener("change", () => void saveSettings({ enabled: optEnabledEl.checked }));
  optFloatingEl?.addEventListener("change", () => void saveSettings({ showFloatingBar: optFloatingEl.checked }));
  optSilentEl?.addEventListener("change", () => void saveSettings({ autoFillSilent: optSilentEl.checked }));
  optOverwriteEl?.addEventListener("change", () => void saveSettings({ overwriteFilled: optOverwriteEl.checked }));
  optIgnoreSiteEl?.addEventListener("change", () => {
    if (!currentSite) return;
    const next = optIgnoreSiteEl.checked
      ? [...new Set([...settings.ignoredSites, currentSite])]
      : settings.ignoredSites.filter(s => s !== currentSite);
    void saveSettings({ ignoredSites: next });
  });

  await loadStorage();
  renderProfiles();
  renderSettings();
  renderDetectionState();
  await scanCurrentTab();
}
