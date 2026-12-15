/* 弹窗「Token 提取」分页交互控制器（按需最小权限、纯本地内存读取） */

function setupTokenPanel(tab) {
  const pane = document.querySelector("#pane-token");
  if (!pane || typeof tokenCore === "undefined") return;

  const siteTabsEl = document.querySelector("#tok-site-tabs");
  const heroDotEl = document.querySelector("#tok-hero-dot");
  const heroTitleEl = document.querySelector("#tok-hero-title");
  const accountPillEl = document.querySelector("#tok-account-pill");
  const heroSubEl = document.querySelector("#tok-hero-sub");
  const primaryBtn = document.querySelector("#tok-primary-btn");
  const secondaryBtn = document.querySelector("#tok-secondary-btn");
  const quickBarEl = document.querySelector("#tok-quick-bar");
  const searchWrapEl = document.querySelector("#tok-search-wrap");
  const searchInputEl = document.querySelector("#tok-search-input");
  const listHeadEl = document.querySelector("#tok-list-head");
  const listTitleEl = document.querySelector("#tok-list-title");
  const listCountEl = document.querySelector("#tok-list-count");
  const listMetaEl = document.querySelector("#tok-list-meta");
  const listEl = document.querySelector("#tok-field-list");
  const othersWrapEl = document.querySelector("#tok-others-wrap");
  const othersSummaryEl = document.querySelector("#tok-others-summary");
  const othersListEl = document.querySelector("#tok-others-list");
  const permStatusEl = document.querySelector("#tok-perm-status");
  const revokeAllBtn = document.querySelector("#tok-revoke-all");

  const currentUrl = typeof tab?.url === "string" ? tab.url : "";
  const currentParsed = tokenCore.safeParseHttpUrl(currentUrl);
  const currentHost = currentParsed ? currentParsed.hostname : "";
  const currentOriginPattern = tokenCore.originPatternFromUrl(currentUrl);
  const matchedPreset = tokenCore.matchPresetByUrl(currentUrl);

  let selectedId = loadInitialSiteId();
  let state = {
    loading: false,
    granted: false,
    hasAnyCookiesPerm: false,
    extracted: null,
    error: ""
  };
  let revealedKeys = new Set();
  let queryVersion = 0;

  function loadInitialSiteId() {
    if (matchedPreset) return matchedPreset.id;
    try {
      const saved = JSON.parse(localStorage.getItem(tokenCore.UI_PREF_KEY) || "{}");
      if (saved.siteId === "current" && currentParsed) return "current";
      if (tokenCore.getPresetById(saved.siteId)) return saved.siteId;
    } catch { /* 忽略 */ }
    return "x";
  }

  function saveSitePref(siteId) {
    try {
      localStorage.setItem(tokenCore.UI_PREF_KEY, JSON.stringify({ siteId }));
    } catch { /* 忽略 */ }
  }

  function getSelectedPreset() {
    return selectedId === "current" ? null : tokenCore.getPresetById(selectedId);
  }

  function getTargetDescriptor() {
    const preset = getSelectedPreset();
    if (preset) {
      return {
        id: preset.id,
        isCurrentMode: false,
        preset,
        name: preset.name,
        origins: preset.origins,
        queryUrls: preset.queryUrls,
        loginUrl: preset.loginUrl,
        supported: true
      };
    }
    return {
      id: "current",
      isCurrentMode: true,
      preset: null,
      name: currentHost || "当前网站",
      origins: currentOriginPattern ? [currentOriginPattern] : [],
      queryUrls: currentParsed ? [currentParsed.href] : [],
      loginUrl: currentParsed ? currentParsed.href : "",
      supported: Boolean(currentParsed && currentOriginPattern)
    };
  }

  async function copyText(text, label, feedbackBtn) {
    const value = String(text || "");
    if (!value) {
      showToolStatus("没有可复制的内容。", { tone: "error" });
      return false;
    }
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = value;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.append(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      showToolStatus("复制到剪贴板失败，请手动展开复制。", { tone: "error" });
      return false;
    }
    showToolStatus(`已复制 ${label}`);
    if (feedbackBtn) {
      const prev = feedbackBtn.dataset.origLabel || feedbackBtn.textContent;
      feedbackBtn.dataset.origLabel = prev;
      feedbackBtn.textContent = "已复制 ✓";
      clearTimeout(feedbackBtn._copyTimer);
      feedbackBtn._copyTimer = setTimeout(() => {
        if (feedbackBtn.dataset.origLabel) feedbackBtn.textContent = feedbackBtn.dataset.origLabel;
      }, 1400);
    }
    return true;
  }

  async function resolveCookieStoreId() {
    if (!chrome.cookies?.getAllCookieStores || tab?.id === undefined) return undefined;
    try {
      const stores = await chrome.cookies.getAllCookieStores();
      const matched = stores.find(store => Array.isArray(store.tabIds) && store.tabIds.includes(tab.id));
      return matched?.id;
    } catch {
      return undefined;
    }
  }

  async function hasPermissions(origins) {
    if (!chrome.permissions?.contains || !origins.length) return false;
    try {
      return await chrome.permissions.contains({ permissions: ["cookies"], origins });
    } catch {
      return false;
    }
  }

  async function hasAnyCookiesPermission() {
    if (!chrome.permissions?.contains) return false;
    try {
      return await chrome.permissions.contains({ permissions: ["cookies"] });
    } catch {
      return false;
    }
  }

  async function readSiteCookies(target) {
    if (!chrome.cookies?.getAll) {
      throw new Error("Cookie 读取接口尚未就绪，请先授予读取权限。");
    }
    const storeId = await resolveCookieStoreId();
    const results = [];
    for (const url of target.queryUrls) {
      const details = storeId ? { url, storeId } : { url };
      const list = await chrome.cookies.getAll(details).catch(() => []);
      if (Array.isArray(list)) results.push(...list);
    }
    return results;
  }

  function renderSiteTabs() {
    siteTabsEl.replaceChildren();
    const entries = [
      ...tokenCore.TOKEN_SITE_PRESETS.map(preset => ({
        id: preset.id,
        label: preset.shortName,
        isActiveSite: matchedPreset?.id === preset.id
      })),
      {
        id: "current",
        label: currentHost ? "当前网站" : "当前网页",
        isActiveSite: Boolean(currentParsed && !matchedPreset)
      }
    ];

    for (const entry of entries) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tok-site-chip";
      btn.dataset.siteId = entry.id;
      btn.setAttribute("aria-pressed", String(entry.id === selectedId));
      btn.textContent = entry.label;
      if (entry.isActiveSite) {
        const dot = document.createElement("span");
        dot.className = "tok-chip-dot";
        dot.title = "当前打开的网站";
        btn.append(dot);
      }
      btn.addEventListener("click", () => {
        if (selectedId === entry.id) return;
        selectedId = entry.id;
        revealedKeys = new Set();
        if (searchInputEl) searchInputEl.value = "";
        saveSitePref(selectedId);
        renderSiteTabs();
        void refreshTarget();
      });
      siteTabsEl.append(btn);
    }
  }

  function buildFieldRow(item) {
    const row = document.createElement("div");
    row.className = "tok-item" + (item.primary ? " is-primary" : "") + (!item.found ? " is-missing" : "");

    const top = document.createElement("div");
    top.className = "tok-item-top";

    const nameWrap = document.createElement("div");
    nameWrap.className = "tok-item-name-wrap";

    const keyEl = document.createElement("code");
    keyEl.className = "tok-item-key";
    keyEl.textContent = item.label || item.key;
    nameWrap.append(keyEl);

    if (item.role) {
      const roleEl = document.createElement("span");
      roleEl.className = "tok-item-role";
      roleEl.textContent = item.role;
      nameWrap.append(roleEl);
    }
    top.append(nameWrap);

    const badges = document.createElement("div");
    badges.className = "tok-item-badges";
    if (item.found) {
      if (item.httpOnly) {
        const tag = document.createElement("span");
        tag.className = "tok-badge";
        tag.textContent = "HttpOnly";
        badges.append(tag);
      }
      if (item.domain) {
        const dom = document.createElement("span");
        dom.className = "tok-badge is-muted";
        dom.textContent = item.domain;
        dom.title = tokenCore.formatExpiry(item.expirationDate);
        badges.append(dom);
      }
    } else {
      const miss = document.createElement("span");
      miss.className = "tok-badge is-warn";
      miss.textContent = "未找到";
      badges.append(miss);
    }
    top.append(badges);
    row.append(top);

    if (!item.found) return row;

    const valRow = document.createElement("div");
    valRow.className = "tok-item-val-row";

    const revealed = !item.sensitive || revealedKeys.has(item.key);
    const valCode = document.createElement("code");
    valCode.className = "tok-item-val" + (revealed ? " is-plain" : "");
    valCode.textContent = revealed ? item.value : tokenCore.maskSecret(item.value);
    valCode.title = revealed ? item.value : "点击右侧眼睛按钮查看明文，或直接点击复制";
    valRow.append(valCode);

    const actions = document.createElement("div");
    actions.className = "tok-item-actions";

    if (item.sensitive) {
      const eyeBtn = document.createElement("button");
      eyeBtn.type = "button";
      eyeBtn.className = "tok-icon-btn";
      eyeBtn.textContent = revealed ? "隐藏" : "显示";
      eyeBtn.title = revealed ? "隐藏明文" : "显示完整明文";
      eyeBtn.addEventListener("click", () => {
        if (revealedKeys.has(item.key)) revealedKeys.delete(item.key);
        else revealedKeys.add(item.key);
        renderContent();
      });
      actions.append(eyeBtn);
    }

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "hw-mini-btn" + (item.primary ? " is-accent" : "");
    copyBtn.textContent = "复制";
    copyBtn.addEventListener("click", () => {
      void copyText(item.value, item.label || item.key, copyBtn);
    });
    actions.append(copyBtn);

    valRow.append(actions);
    row.append(valRow);
    return row;
  }

  function renderQuickExportButtons(target, extracted) {
    quickBarEl.replaceChildren();
    const actions = [];

    if (!target.isCurrentMode && target.preset) {
      if (extracted.primaryItem?.found) {
        actions.push({ label: target.preset.fields[0].name, format: "primary", copyName: target.preset.fields[0].name });
      }
      if (target.preset.pairLabel && extracted.primaryItem?.found && extracted.secondaryItem?.found) {
        actions.push({ label: target.preset.pairLabel, format: "pair", copyName: target.preset.pairLabel });
      }
      if (extracted.foundCookies?.length) {
        actions.push({ label: "关键 Cookie 串", format: "cookie", copyName: `${target.preset.shortName} 关键 Cookie 串` });
      }
      if (extracted.allCookies?.length > (extracted.foundCookies?.length || 0)) {
        actions.push({ label: "全部 Cookie 串", format: "all-cookie", copyName: `${target.preset.shortName} 全部 Cookie 串` });
      }
      if (extracted.foundCount > 0) {
        actions.push({ label: "JSON", format: "json", copyName: `${target.preset.shortName} JSON` });
      }
    } else if (target.isCurrentMode) {
      if (extracted.tokens?.length) {
        actions.push({ label: "复制疑似 Token 串", format: "cookie", copyName: "疑似 Token 串" });
      }
      if (extracted.allCookies?.length) {
        actions.push({ label: "复制全部 Cookie", format: "all-cookie", copyName: "全部 Cookie 串" });
        actions.push({ label: "JSON", format: "json", copyName: "当前网站 Token JSON" });
      }
    }

    quickBarEl.hidden = !actions.length;
    for (const act of actions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tok-format-btn";
      btn.textContent = act.label;
      btn.addEventListener("click", () => {
        const text = tokenCore.formatExport(target.preset, extracted, act.format);
        void copyText(text, act.copyName, btn);
      });
      quickBarEl.append(btn);
    }
  }

  function renderContent() {
    const target = getTargetDescriptor();
    heroTitleEl.textContent = target.name;
    accountPillEl.hidden = true;
    accountPillEl.onclick = null;
    searchWrapEl.hidden = !target.isCurrentMode || !state.granted || !target.supported;
    othersWrapEl.hidden = true;
    quickBarEl.hidden = true;
    listEl.replaceChildren();
    othersListEl.replaceChildren();

    revokeAllBtn.hidden = !state.hasAnyCookiesPerm;
    permStatusEl.textContent = state.granted
      ? "当前站点已授权（仅弹窗内临时读取）"
      : state.hasAnyCookiesPerm
        ? "当前站点尚未授权读取 Cookie"
        : "尚未开启 Cookie 读取权限";

    if (!target.supported) {
      heroDotEl.className = "hw-dot";
      heroSubEl.textContent = "当前标签页不是普通网页，无法直接提取；可切换上方主流网站一键获取。";
      primaryBtn.textContent = "切换到 X / Twitter";
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => {
        selectedId = "x";
        saveSitePref(selectedId);
        renderSiteTabs();
        void refreshTarget();
      };
      secondaryBtn.hidden = true;
      listHeadEl.hidden = true;
      const empty = document.createElement("div");
      empty.className = "tok-empty";
      empty.textContent = "在任意网页或新标签页下，都可以直接点击上方 X / Twitter、GitHub、Bilibili 等预设一键提取已登录凭证。";
      listEl.append(empty);
      return;
    }

    if (state.loading) {
      heroDotEl.className = "hw-dot is-running";
      heroSubEl.textContent = "正在读取本地浏览器会话凭证…";
      primaryBtn.textContent = "读取中…";
      primaryBtn.disabled = true;
      secondaryBtn.hidden = true;
      listHeadEl.hidden = true;
      return;
    }

    if (!state.granted) {
      heroDotEl.className = "hw-dot is-warn";
      heroSubEl.textContent = state.error || `首次提取 ${target.name} 需要一次性授权读取该站点的本地 Cookie。`;
      primaryBtn.textContent = "授权并提取";
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => void requestAndExtract(target);
      secondaryBtn.hidden = !target.loginUrl || target.isCurrentMode;
      secondaryBtn.textContent = "打开原站 ↗";
      secondaryBtn.onclick = () => openExternal(target.loginUrl);
      listHeadEl.hidden = true;

      const guide = document.createElement("div");
      guide.className = "tok-empty";
      const domainSummary = target.isCurrentMode ? currentHost : target.preset.domains.join(" / ");
      guide.textContent = `按最小权限原则，本次仅申请读取 ${domainSummary} 的 Cookie（含 HttpOnly 凭证）。授权后仅在本地弹窗显示与复制，不上传、不持久化保存，随时可一键撤销。`;
      listEl.append(guide);
      return;
    }

    if (state.error) {
      heroDotEl.className = "hw-dot is-warn";
      heroSubEl.textContent = state.error;
      primaryBtn.textContent = "重新读取";
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => void refreshTarget();
      secondaryBtn.hidden = true;
      listHeadEl.hidden = true;
      return;
    }

    const extracted = state.extracted;
    if (!target.isCurrentMode && target.preset) {
      const hasPrimary = Boolean(extracted?.loggedIn && extracted?.primaryItem?.value);
      const hasAny = Boolean(extracted && extracted.foundCount > 0);
      heroDotEl.className = "hw-dot " + (hasPrimary ? "is-online" : "is-warn");

      if (extracted?.accountLabel) {
        accountPillEl.hidden = false;
        accountPillEl.textContent = extracted.accountLabel;
        accountPillEl.title = `点击复制 ${extracted.accountValue}`;
        accountPillEl.onclick = () => void copyText(extracted.accountValue, extracted.accountLabel);
      }

      if (hasPrimary) {
        const domainText = extracted.sourceDomain ? ` · 来自 ${extracted.sourceDomain}` : "";
        heroSubEl.textContent = `已提取 ${extracted.foundCount} 项关键凭证${domainText}`;
        primaryBtn.textContent = target.preset.primaryCopyLabel || "一键复制";
        primaryBtn.disabled = false;
        primaryBtn.onclick = () => {
          const text = tokenCore.formatExport(target.preset, extracted, "primary");
          void copyText(text, extracted.primaryItem.label, primaryBtn);
        };
        secondaryBtn.hidden = false;
        secondaryBtn.textContent = "刷新";
        secondaryBtn.onclick = () => void refreshTarget();
      } else {
        heroSubEl.textContent = hasAny
          ? `未检测到核心登录凭证（${target.preset.fields[0].name}），可能尚未登录或会话已过期。`
          : `当前浏览器配置未检测到 ${target.preset.shortName} 登录状态，请先登录后再提取。`;
        primaryBtn.textContent = "前往登录 ↗";
        primaryBtn.disabled = false;
        primaryBtn.onclick = () => openExternal(target.loginUrl);
        secondaryBtn.hidden = false;
        secondaryBtn.textContent = "重新检测";
        secondaryBtn.onclick = () => void refreshTarget();
      }

      renderQuickExportButtons(target, extracted);
      listHeadEl.hidden = false;
      listTitleEl.textContent = "关键凭证";
      listCountEl.textContent = `${extracted.foundCount} 项`;
      listMetaEl.textContent = extracted.cookieCount ? `本站共 ${extracted.cookieCount} 条 Cookie` : "";

      if (!extracted.items.length) {
        const empty = document.createElement("div");
        empty.className = "tok-empty";
        empty.textContent = "未读取到任何相关 Cookie。";
        listEl.append(empty);
      } else {
        for (const item of extracted.items) {
          listEl.append(buildFieldRow(item));
        }
      }
      return;
    }

    // 当前网站通用提取模式
    const query = searchInputEl?.value || "";
    const filtered = tokenCore.extractGenericTokens(extracted?.allCookies || [], query);
    const hasTokens = filtered.tokens.length > 0;
    const hasCookies = filtered.totalCount > 0;

    heroDotEl.className = "hw-dot " + (hasTokens ? "is-online" : hasCookies ? "" : "is-warn");
    if (hasTokens) {
      heroSubEl.textContent = `识别到 ${filtered.tokens.length} 项疑似 Token（共 ${filtered.totalCount} 条 Cookie）`;
      primaryBtn.textContent = `复制 ${filtered.primaryItem.key}`;
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => void copyText(filtered.primaryItem.value, filtered.primaryItem.key, primaryBtn);
    } else if (hasCookies) {
      heroSubEl.textContent = `共读取 ${filtered.totalCount} 条 Cookie，未匹配到常见 Token 命名`;
      primaryBtn.textContent = "复制全部 Cookie";
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => {
        const text = tokenCore.formatExport(null, filtered, "all-cookie");
        void copyText(text, "全部 Cookie 串", primaryBtn);
      };
    } else {
      heroSubEl.textContent = "当前网站没有可读取的 Cookie。";
      primaryBtn.textContent = "重新检测";
      primaryBtn.disabled = false;
      primaryBtn.onclick = () => void refreshTarget();
    }

    secondaryBtn.hidden = !hasCookies;
    secondaryBtn.textContent = "刷新";
    secondaryBtn.onclick = () => void refreshTarget();

    renderQuickExportButtons(target, filtered);

    listHeadEl.hidden = false;
    listTitleEl.textContent = hasTokens ? "疑似身份凭证" : "网站 Cookie";
    listCountEl.textContent = hasTokens ? `${filtered.tokens.length} 项` : `${filtered.others.length} 项`;
    listMetaEl.textContent = query ? `筛选：${query}` : "";

    const primaryList = hasTokens ? filtered.tokens : filtered.others;
    if (!primaryList.length) {
      const empty = document.createElement("div");
      empty.className = "tok-empty";
      empty.textContent = query ? `未找到包含「${query}」的 Cookie。` : "当前网站暂无 Cookie。";
      listEl.append(empty);
    } else {
      for (const item of primaryList) {
        listEl.append(buildFieldRow(item));
      }
    }

    if (hasTokens && filtered.others.length) {
      othersWrapEl.hidden = false;
      othersSummaryEl.textContent = `展开查看其他 Cookie（${filtered.others.length} 项）`;
      for (const item of filtered.others) {
        othersListEl.append(buildFieldRow(item));
      }
    }
  }

  function openExternal(url) {
    if (!url) return;
    chrome.tabs.create({ url }).then(() => window.close(), () => {
      showToolStatus("打开网页失败，请重试。", { tone: "error" });
    });
  }

  async function requestAndExtract(target) {
    if (!chrome.permissions?.request || !target.origins.length) {
      showToolStatus("当前浏览器不支持按需申请 Cookie 权限。", { tone: "error" });
      return;
    }
    saveSitePref(target.id);
    primaryBtn.disabled = true;
    primaryBtn.textContent = "等待授权…";
    try {
      const granted = await chrome.permissions.request({
        permissions: ["cookies"],
        origins: target.origins
      });
      if (!granted) {
        state.error = "已取消授权，未读取任何 Cookie。";
        renderContent();
        return;
      }
      state.error = "";
      await refreshTarget();
      showToolStatus(`已授权读取 ${target.name} 本地凭证`);
    } catch {
      state.error = "权限申请失败，请稍后重试。";
      renderContent();
    }
  }

  async function refreshTarget() {
    const token = ++queryVersion;
    const target = getTargetDescriptor();
    state = {
      loading: true,
      granted: false,
      hasAnyCookiesPerm: await hasAnyCookiesPermission(),
      extracted: null,
      error: ""
    };
    if (token !== queryVersion) return;

    if (!target.supported) {
      state.loading = false;
      renderContent();
      return;
    }

    const granted = await hasPermissions(target.origins);
    if (token !== queryVersion) return;
    state.granted = granted;

    if (!granted) {
      state.loading = false;
      renderContent();
      return;
    }

    renderContent();
    try {
      const rawCookies = await readSiteCookies(target);
      if (token !== queryVersion) return;
      state.extracted = target.isCurrentMode
        ? tokenCore.extractGenericTokens(rawCookies, searchInputEl?.value || "")
        : tokenCore.extractPresetTokens(target.preset, rawCookies);
      state.loading = false;
    } catch (error) {
      if (token !== queryVersion) return;
      state.loading = false;
      state.error = String(error?.message || "读取 Cookie 失败，请重试。");
    }
    renderContent();
  }

  revokeAllBtn.addEventListener("click", async () => {
    if (!chrome.permissions?.remove) return;
    try {
      const removed = await chrome.permissions.remove({ permissions: ["cookies"] });
      if (!removed) {
        showToolStatus("当前权限未能撤销，请在扩展详情页管理。", { tone: "error" });
        return;
      }
      revealedKeys = new Set();
      showToolStatus("已撤销 Cookie 读取权限");
      await refreshTarget();
    } catch {
      showToolStatus("撤销读取权限失败，请重试。", { tone: "error" });
    }
  });

  searchInputEl?.addEventListener("input", () => {
    if (selectedId === "current" && state.granted) {
      renderContent();
    }
  });

  document.addEventListener("quiet-play:tab-change", event => {
    if (event.detail === "token") {
      void refreshTarget();
    } else {
      // 离开页面时立即清空已展开的明文记录
      revealedKeys = new Set();
    }
  });

  renderSiteTabs();
  if (typeof currentTab === "function" && currentTab() === "token") {
    void refreshTarget();
  }
}
