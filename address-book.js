/* 智能地址簿工作台交互逻辑（多档案管理、中英文粘贴智能拆分、备份导入导出、行为设置同步） */
(() => {
  const {
    ADDRESS_PROFILES_KEY,
    ADDRESS_SETTINGS_KEY,
    ADDRESS_PRESETS_SEEDED_KEY,
    createEmptyProfile,
    normalizeProfile,
    normalizeProfiles,
    getPresetTemplates,
    createProfileFromPreset,
    seedPresetProfiles,
    normalizeSettings,
    hasLangContent,
    formatProfileSummary,
    parseAddressText,
    translateCountry,
    translateRegion,
    findCountry,
    splitChineseName,
    splitEnglishName
  } = addressCore;

  let profiles = [];
  let settings = normalizeSettings();
  let activeId = "";
  let draftProfile = null;
  let toastTimer = null;

  const el = id => document.getElementById(id);

  const profileListEl = el("profile-list");
  const profileCountEl = el("profile-count");
  const presetListEl = el("preset-list");
  const editorHeadingEl = el("editor-heading");
  const formEl = el("profile-form");
  const toastEl = el("toast");
  const parseInputEl = el("parse-input");
  const parseStatusEl = el("parse-status");
  const deleteBtn = el("delete-profile-btn");
  const duplicateBtn = el("duplicate-profile-btn");

  const setEnabledEl = el("set-enabled");
  const setFloatingEl = el("set-floating");
  const setSilentEl = el("set-silent");
  const setOverwriteEl = el("set-overwrite");
  const setLangGroupEl = el("set-lang-group");
  const ignoredCountEl = el("ignored-count");
  const ignoredInputEl = el("ignored-input");
  const ignoredListEl = el("ignored-list");

  const FIELD_MAP = {
    label: "f-label",
    dial: "f-dial",
    phone: "f-phone",
    postal: "f-postal",
    email: "f-email",
    isDefault: "f-default",
    zhFullName: "zh-fullName",
    zhLastName: "zh-lastName",
    zhFirstName: "zh-firstName",
    zhCountry: "zh-country",
    zhProvince: "zh-province",
    zhCity: "zh-city",
    zhDistrict: "zh-district",
    zhStreet1: "zh-street1",
    zhStreet2: "zh-street2",
    zhCompany: "zh-company",
    enFullName: "en-fullName",
    enFirstName: "en-firstName",
    enLastName: "en-lastName",
    enCountry: "en-country",
    enProvince: "en-province",
    enCity: "en-city",
    enDistrict: "en-district",
    enStreet1: "en-street1",
    enStreet2: "en-street2",
    enCompany: "en-company"
  };

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }

  function setParseStatus(text, tone = "") {
    parseStatusEl.textContent = text;
    parseStatusEl.className = "parse-status" + (tone ? " is-" + tone : "");
  }

  /* ===== 持久化 ===== */
  async function saveProfilesToStorage(nextProfiles) {
    profiles = normalizeProfiles(nextProfiles);
    await chrome.storage.local.set({ [ADDRESS_PROFILES_KEY]: profiles });
  }

  async function saveSettingsToStorage(patch) {
    settings = normalizeSettings({ ...settings, ...patch });
    renderSettings();
    await chrome.storage.local.set({ [ADDRESS_SETTINGS_KEY]: settings });
  }

  /* ===== 渲染左侧档案列表与预设模板 ===== */
  function renderPresetButtons() {
    if (!presetListEl) return;
    const templates = getPresetTemplates();
    const existingPresetIds = new Set(profiles.map(p => p.presetId).filter(Boolean));
    const existingIds = new Set(profiles.map(p => p.id));
    presetListEl.replaceChildren();

    for (const tpl of templates) {
      const exists = existingPresetIds.has(tpl.presetId) || existingIds.has(tpl.fixedProfileId);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-chip" + (exists ? " is-added" : "");
      btn.dataset.presetId = tpl.presetId;
      btn.title = exists
        ? `${tpl.description}（列表已有此模板，点击可新建副本）`
        : `点击添加「${tpl.shortTitle}」模板：${tpl.description}`;

      const mark = document.createElement("span");
      mark.className = "preset-chip-mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = exists ? "✓" : "＋";

      const txt = document.createElement("span");
      txt.textContent = tpl.shortTitle;

      btn.append(mark, txt);
      btn.addEventListener("click", () => { void addPresetProfile(tpl.presetId); });
      presetListEl.append(btn);
    }
  }

  async function addPresetProfile(presetId) {
    const tpl = getPresetTemplates().find(item => item.presetId === presetId);
    if (!tpl) return;
    const hasExact = profiles.some(p => p.id === tpl.fixedProfileId || p.presetId === presetId);
    const created = createProfileFromPreset(presetId, {
      useFixedId: !hasExact,
      isDefault: profiles.length === 0,
      existingProfiles: profiles
    });
    if (!created) return;
    const nextList = [...profiles, created];
    try {
      await saveProfilesToStorage(nextList);
      selectProfile(created.id);
      showToast(hasExact ? `已基于预设模板新建「${created.label}」` : `已添加预设模板「${created.label}」`);
    } catch {
      showToast("添加预设模板失败，请检查浏览器存储权限后重试");
    }
  }

  async function restoreAllPresets() {
    const templates = getPresetTemplates();
    const nextList = [...profiles];
    const existingIds = new Set(nextList.map(p => p.id));
    const existingPresetIds = new Set(nextList.map(p => p.presetId).filter(Boolean));
    let firstAdded = null;
    let added = 0;

    for (const tpl of templates) {
      if (existingIds.has(tpl.fixedProfileId) || existingPresetIds.has(tpl.presetId)) continue;
      const created = createProfileFromPreset(tpl.presetId, {
        useFixedId: true,
        isDefault: nextList.length === 0 && added === 0
      });
      if (created) {
        nextList.push(created);
        existingIds.add(created.id);
        existingPresetIds.add(created.presetId);
        if (!firstAdded) firstAdded = created;
        added++;
      }
    }

    if (!added) {
      showToast("日本、台湾、美国免税 3 套预设模板均已在列表中");
      return;
    }

    try {
      await saveProfilesToStorage(nextList);
      if (firstAdded) selectProfile(firstAdded.id);
      showToast(`已恢复 ${added} 套地区预设模板`);
    } catch {
      showToast("恢复预设模板失败，请检查浏览器存储权限后重试");
    }
  }

  function renderProfileList() {
    profileCountEl.textContent = `${profiles.length} 套`;
    profileListEl.replaceChildren();
    renderPresetButtons();

    if (!profiles.length) {
      const empty = document.createElement("div");
      empty.className = "profile-empty";
      const note = document.createElement("p");
      note.className = "profile-empty-text";
      note.textContent = "暂无地址。填写表单、粘贴整段地址或载入下方地区预设模板即可使用。";
      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "text-link";
      restoreBtn.textContent = "一键恢复日本 / 台湾 / 美国免税模板";
      restoreBtn.addEventListener("click", () => { void restoreAllPresets(); });
      empty.append(note, restoreBtn);
      profileListEl.append(empty);
      return;
    }

    for (const p of profiles) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "profile-item" + (p.id === activeId ? " is-active" : "");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(p.id === activeId));

      const top = document.createElement("div");
      top.className = "profile-item-top";

      const name = document.createElement("span");
      name.className = "profile-item-name";
      name.textContent = p.label || "未命名地址";
      top.append(name);

      if (p.isDefault) {
        const def = document.createElement("span");
        def.className = "mini-pill is-default";
        def.textContent = "默认";
        top.append(def);
      }
      if (hasLangContent(p.zh)) {
        const zhTag = document.createElement("span");
        zhTag.className = "mini-pill is-lang";
        zhTag.textContent = "中";
        top.append(zhTag);
      }
      if (hasLangContent(p.en)) {
        const enTag = document.createElement("span");
        enTag.className = "mini-pill is-lang";
        enTag.textContent = "EN";
        top.append(enTag);
      }

      const sub = document.createElement("div");
      sub.className = "profile-item-sub";
      sub.textContent = formatProfileSummary(p);

      btn.append(top, sub);
      btn.addEventListener("click", () => {
        selectProfile(p.id);
        if (matchMedia("(max-width: 1080px)").matches) el("f-label").scrollIntoView({ block: "center" });
      });
      profileListEl.append(btn);
    }
  }

  /* ===== 渲染右侧编辑表单 ===== */
  function fillFormFromProfile(p, isNew = false) {
    const profile = normalizeProfile(p);
    editorHeadingEl.textContent = isNew ? "新建地址档案" : `编辑地址：${profile.label}`;
    el(FIELD_MAP.label).value = profile.label;
    el(FIELD_MAP.dial).value = profile.phoneCountryCode;
    el(FIELD_MAP.phone).value = profile.phone;
    el(FIELD_MAP.postal).value = profile.postalCode;
    el(FIELD_MAP.email).value = profile.email;
    el(FIELD_MAP.isDefault).checked = Boolean(profile.isDefault);

    el(FIELD_MAP.zhFullName).value = profile.zh.fullName;
    el(FIELD_MAP.zhLastName).value = profile.zh.lastName;
    el(FIELD_MAP.zhFirstName).value = profile.zh.firstName;
    el(FIELD_MAP.zhCountry).value = profile.zh.country;
    el(FIELD_MAP.zhProvince).value = profile.zh.province;
    el(FIELD_MAP.zhCity).value = profile.zh.city;
    el(FIELD_MAP.zhDistrict).value = profile.zh.district;
    el(FIELD_MAP.zhStreet1).value = profile.zh.street1;
    el(FIELD_MAP.zhStreet2).value = profile.zh.street2;
    el(FIELD_MAP.zhCompany).value = profile.zh.company;

    el(FIELD_MAP.enFullName).value = profile.en.fullName;
    el(FIELD_MAP.enFirstName).value = profile.en.firstName;
    el(FIELD_MAP.enLastName).value = profile.en.lastName;
    el(FIELD_MAP.enCountry).value = profile.en.country;
    el(FIELD_MAP.enProvince).value = profile.en.province;
    el(FIELD_MAP.enCity).value = profile.en.city;
    el(FIELD_MAP.enDistrict).value = profile.en.district;
    el(FIELD_MAP.enStreet1).value = profile.en.street1;
    el(FIELD_MAP.enStreet2).value = profile.en.street2;
    el(FIELD_MAP.enCompany).value = profile.en.company;

    const exists = profiles.some(item => item.id === profile.id);
    deleteBtn.disabled = !exists;
    duplicateBtn.disabled = !exists;
  }

  function readProfileFromForm() {
    const existing = profiles.find(item => item.id === activeId);
    const baseId = draftProfile?.id || activeId || createEmptyProfile().id;
    return normalizeProfile({
      id: baseId,
      presetId: draftProfile?.presetId || existing?.presetId || "",
      label: el(FIELD_MAP.label).value.trim() || "常用地址",
      isDefault: el(FIELD_MAP.isDefault).checked,
      updatedAt: Date.now(),
      phoneCountryCode: el(FIELD_MAP.dial).value.trim(),
      phone: el(FIELD_MAP.phone).value.trim(),
      postalCode: el(FIELD_MAP.postal).value.trim(),
      email: el(FIELD_MAP.email).value.trim(),
      zh: {
        fullName: el(FIELD_MAP.zhFullName).value.trim(),
        lastName: el(FIELD_MAP.zhLastName).value.trim(),
        firstName: el(FIELD_MAP.zhFirstName).value.trim(),
        country: el(FIELD_MAP.zhCountry).value.trim(),
        province: el(FIELD_MAP.zhProvince).value.trim(),
        city: el(FIELD_MAP.zhCity).value.trim(),
        district: el(FIELD_MAP.zhDistrict).value.trim(),
        street1: el(FIELD_MAP.zhStreet1).value.trim(),
        street2: el(FIELD_MAP.zhStreet2).value.trim(),
        company: el(FIELD_MAP.zhCompany).value.trim()
      },
      en: {
        fullName: el(FIELD_MAP.enFullName).value.trim(),
        firstName: el(FIELD_MAP.enFirstName).value.trim(),
        lastName: el(FIELD_MAP.enLastName).value.trim(),
        country: el(FIELD_MAP.enCountry).value.trim(),
        province: el(FIELD_MAP.enProvince).value.trim(),
        city: el(FIELD_MAP.enCity).value.trim(),
        district: el(FIELD_MAP.enDistrict).value.trim(),
        street1: el(FIELD_MAP.enStreet1).value.trim(),
        street2: el(FIELD_MAP.enStreet2).value.trim(),
        company: el(FIELD_MAP.enCompany).value.trim()
      }
    });
  }

  function selectProfile(id) {
    const hit = profiles.find(p => p.id === id);
    if (!hit) return;
    activeId = hit.id;
    draftProfile = null;
    renderProfileList();
    fillFormFromProfile(hit, false);
  }

  function startNewProfile() {
    const fresh = createEmptyProfile(profiles.length ? `常用地址 ${profiles.length + 1}` : "默认地址");
    fresh.isDefault = profiles.length === 0;
    draftProfile = fresh;
    activeId = "";
    renderProfileList();
    fillFormFromProfile(fresh, true);
    el(FIELD_MAP.label).focus();
  }

  /* ===== 渲染设置项 ===== */
  function renderSettings() {
    setEnabledEl.checked = settings.enabled;
    setFloatingEl.checked = settings.showFloatingBar;
    setSilentEl.checked = settings.autoFillSilent;
    setOverwriteEl.checked = settings.overwriteFilled;
    setFloatingEl.disabled = !settings.enabled;
    setSilentEl.disabled = !settings.enabled;

    for (const btn of setLangGroupEl.querySelectorAll("button[data-lang-mode]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.langMode === settings.languageMode));
    }

    ignoredCountEl.textContent = `${settings.ignoredSites.length} 个`;
    ignoredListEl.replaceChildren();
    if (!settings.ignoredSites.length) {
      const none = document.createElement("span");
      none.className = "muted-mini";
      none.textContent = "暂无忽略站点";
      ignoredListEl.append(none);
      return;
    }
    for (const site of settings.ignoredSites) {
      const chip = document.createElement("span");
      chip.className = "ignored-tag";
      const txt = document.createElement("span");
      txt.textContent = site;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.title = `恢复 ${site} 的地址提示`;
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        const next = settings.ignoredSites.filter(s => s !== site);
        void saveSettingsToStorage({ ignoredSites: next }).then(() => showToast(`已恢复 ${site} 的自动检测`));
      });
      chip.append(txt, rm);
      ignoredListEl.append(chip);
    }
  }

  /* ===== 智能粘贴识别 ===== */
  function applySmartParse() {
    const raw = parseInputEl.value;
    const res = parseAddressText(raw);
    if (!res.ok) {
      setParseStatus(res.error || "未能识别地址文本", "error");
      return;
    }

    const { detectedLang, patch, summaryFields } = res;
    if (patch.phone) el(FIELD_MAP.phone).value = patch.phone;
    if (patch.phoneCountryCode) el(FIELD_MAP.dial).value = patch.phoneCountryCode;
    if (patch.email) el(FIELD_MAP.email).value = patch.email;
    if (patch.postalCode) el(FIELD_MAP.postal).value = patch.postalCode;

    const applyLangBlock = (prefix, block, onlyIfEmpty) => {
      if (!block) return;
      const setVal = (key, val) => {
        if (!val) return;
        const input = el(`${prefix}-${key}`);
        if (!input) return;
        if (onlyIfEmpty && input.value.trim()) return;
        input.value = val;
      };
      setVal("fullName", block.fullName);
      setVal("firstName", block.firstName);
      setVal("lastName", block.lastName);
      setVal("country", block.country);
      setVal("province", block.province);
      setVal("city", block.city);
      setVal("district", block.district);
      setVal("street1", block.street1);
      setVal("street2", block.street2);
      setVal("company", block.company);
    };

    applyLangBlock("zh", patch.zh, detectedLang !== "zh");
    applyLangBlock("en", patch.en, detectedLang !== "en");

    if (!el(FIELD_MAP.label).value.trim()) {
      el(FIELD_MAP.label).value = detectedLang === "zh" ? "中文常用地址" : "English Address";
    }

    const langName = detectedLang === "zh" ? "中文" : "英文";
    setParseStatus(`已识别${langName}地址：${summaryFields.join("、")}（请核对后点击「保存地址档案」）`, "ok");
    showToast(`已智能拆解 ${summaryFields.length} 项${langName}字段`);
  }

  /* ===== 绑定全部事件 ===== */
  function bindEvents() {
    el("new-profile-btn").addEventListener("click", () => {
      startNewProfile();
      el("f-label").select();
      el("f-label").scrollIntoView({ block: "center" });
    });
    formEl.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && !event.isComposing) {
        event.preventDefault();
        formEl.requestSubmit();
      }
    });
    parseInputEl.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        el("parse-apply-btn").click();
      }
    });

    el("sample-zh-btn").addEventListener("click", () => {
      parseInputEl.value = "收货人：张三\n手机号：13800138000\n地址：北京市朝阳区建国路88号院1号楼101室\n邮编：100022\n邮箱：zhangsan@example.com";
      applySmartParse();
    });

    el("sample-en-btn").addEventListener("click", () => {
      parseInputEl.value = "John Doe\n123 Main St Apt 4B\nSan Francisco, CA 94105\nUnited States\n+1 415-555-0199\njohn.doe@example.com";
      applySmartParse();
    });

    el("parse-apply-btn").addEventListener("click", applySmartParse);

    // 中文/英文全名失焦时自动补全空的姓/名
    el(FIELD_MAP.zhFullName).addEventListener("blur", () => {
      const full = el(FIELD_MAP.zhFullName).value.trim();
      if (full && !el(FIELD_MAP.zhLastName).value.trim() && !el(FIELD_MAP.zhFirstName).value.trim()) {
        const sp = splitChineseName(full);
        if (sp.lastName) el(FIELD_MAP.zhLastName).value = sp.lastName;
        if (sp.firstName) el(FIELD_MAP.zhFirstName).value = sp.firstName;
      }
    });
    el(FIELD_MAP.enFullName).addEventListener("blur", () => {
      const full = el(FIELD_MAP.enFullName).value.trim();
      if (full && !el(FIELD_MAP.enFirstName).value.trim() && !el(FIELD_MAP.enLastName).value.trim()) {
        const sp = splitEnglishName(full);
        if (sp.firstName) el(FIELD_MAP.enFirstName).value = sp.firstName;
        if (sp.lastName) el(FIELD_MAP.enLastName).value = sp.lastName;
      }
    });

    // 一键双向映射国家与省州
    el("sync-geo-btn").addEventListener("click", () => {
      let mapped = 0;
      const zhCountry = el(FIELD_MAP.zhCountry).value.trim();
      const zhProv = el(FIELD_MAP.zhProvince).value.trim();
      const enCountry = el(FIELD_MAP.enCountry).value.trim();
      const enProv = el(FIELD_MAP.enProvince).value.trim();

      if (zhCountry) {
        const t = translateCountry(zhCountry, "en");
        if (t) { el(FIELD_MAP.enCountry).value = t; mapped++; }
      } else if (enCountry) {
        const t = translateCountry(enCountry, "zh");
        if (t) { el(FIELD_MAP.zhCountry).value = t; mapped++; }
      }

      const cObj = findCountry(el(FIELD_MAP.enCountry).value || el(FIELD_MAP.zhCountry).value);
      if (zhProv) {
        const t = translateRegion(zhProv, "en", cObj?.code);
        if (t) { el(FIELD_MAP.enProvince).value = t; mapped++; }
      } else if (enProv) {
        const t = translateRegion(enProv, "zh", cObj?.code);
        if (t) { el(FIELD_MAP.zhProvince).value = t; mapped++; }
      }

      if (cObj?.dial && !el(FIELD_MAP.dial).value.trim()) {
        el(FIELD_MAP.dial).value = cObj.dial;
      }

      showToast(mapped ? `已自动转换 ${mapped} 项国家/省州名称` : "未找到可映射的国家或省州，请先填写国家或省/州");
    });

    // 保存档案
    formEl.addEventListener("submit", async event => {
      event.preventDefault();
      const next = readProfileFromForm();
      if (!hasLangContent(next.zh) && !hasLangContent(next.en) && !next.phone && !next.postalCode) {
        showToast("请至少填写中文或英文地址中的任意信息后再保存");
        return;
      }
      const nextList = profiles.map(p => ({ ...p }));
      if (next.isDefault) {
        for (const item of nextList) item.isDefault = false;
      }
      const idx = nextList.findIndex(p => p.id === next.id);
      if (idx >= 0) {
        nextList[idx] = next;
      } else {
        nextList.unshift(next);
      }
      try {
        await saveProfilesToStorage(nextList);
        activeId = next.id;
        draftProfile = null;
        renderProfileList();
        const saved = profiles.find(p => p.id === activeId) || next;
        fillFormFromProfile(saved, false);
        showToast(`已保存地址档案「${saved.label}」`);
      } catch {
        showToast("保存地址失败，请检查浏览器存储权限后重试");
      }
    });

    // 复制档案
    duplicateBtn.addEventListener("click", async () => {
      const cur = profiles.find(p => p.id === activeId);
      if (!cur) return;
      const copy = normalizeProfile({
        ...cur,
        id: createEmptyProfile().id,
        label: `${cur.label} 副本`,
        isDefault: false,
        updatedAt: Date.now()
      });
      await saveProfilesToStorage([...profiles, copy]);
      selectProfile(copy.id);
      showToast(`已复制为「${copy.label}」`);
    });

    // 删除档案
    deleteBtn.addEventListener("click", async () => {
      const idx = profiles.findIndex(p => p.id === activeId);
      if (idx < 0) return;
      const removedLabel = profiles[idx].label;
      const nextList = profiles.filter((_, i) => i !== idx);
      await saveProfilesToStorage(nextList);
      if (profiles.length) {
        selectProfile(profiles[0].id);
      } else {
        startNewProfile();
      }
      showToast(`已删除地址档案「${removedLabel}」`);
    });

    // 导出 / 导入 JSON 备份
    el("export-json-btn").addEventListener("click", () => {
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        profiles,
        settings
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `address-book-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`已导出 ${profiles.length} 套地址备份`);
    });

    const importFileEl = el("import-json-file");
    el("import-json-btn").addEventListener("click", () => importFileEl.click());
    importFileEl.addEventListener("change", async () => {
      const file = importFileEl.files?.[0];
      importFileEl.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const importedList = Array.isArray(parsed) ? parsed : parsed?.profiles;
        if (!Array.isArray(importedList) || !importedList.length) {
          throw new Error("备份文件中未找到有效地址数据");
        }
        const merged = [...profiles];
        const existingIds = new Set(merged.map(p => p.id));
        let added = 0;
        for (const item of importedList) {
          const norm = normalizeProfile(item);
          if (existingIds.has(norm.id)) {
            norm.id = createEmptyProfile().id;
            norm.isDefault = false;
          }
          merged.push(norm);
          existingIds.add(norm.id);
          added++;
        }
        await saveProfilesToStorage(merged);
        if (parsed?.settings && typeof parsed.settings === "object") {
          await saveSettingsToStorage(parsed.settings);
        }
        if (profiles.length) selectProfile(profiles[profiles.length - 1].id);
        showToast(`已成功导入 ${added} 套地址档案`);
      } catch (err) {
        showToast(err?.message || "导入失败：JSON 文件格式无效");
      }
    });

    // 设置项保存
    setEnabledEl.addEventListener("change", () => {
      void saveSettingsToStorage({ enabled: setEnabledEl.checked }).then(() => showToast("自动检测开关已更新"));
    });
    setFloatingEl.addEventListener("change", () => {
      void saveSettingsToStorage({ showFloatingBar: setFloatingEl.checked }).then(() => showToast("轻浮条提示设置已保存"));
    });
    setSilentEl.addEventListener("change", () => {
      void saveSettingsToStorage({ autoFillSilent: setSilentEl.checked }).then(() => showToast(
        setSilentEl.checked ? "已开启空白地址表单自动静默补齐" : "已切换为浮条手动确认补齐"
      ));
    });
    setOverwriteEl.addEventListener("change", () => {
      void saveSettingsToStorage({ overwriteFilled: setOverwriteEl.checked }).then(() => showToast("覆盖模式已保存"));
    });
    setLangGroupEl.addEventListener("click", event => {
      const btn = event.target.closest("button[data-lang-mode]");
      if (!btn) return;
      void saveSettingsToStorage({ languageMode: btn.dataset.langMode }).then(() => showToast("填表语言偏好已保存"));
    });

    const addIgnored = () => {
      const raw = ignoredInputEl.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
      if (!raw || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(raw)) {
        showToast("请输入有效的网站域名，例如 example.com");
        return;
      }
      ignoredInputEl.value = "";
      const next = [...new Set([...settings.ignoredSites, raw])];
      void saveSettingsToStorage({ ignoredSites: next }).then(() => showToast(`已将 ${raw} 加入忽略列表`));
    };
    el("ignored-add-btn").addEventListener("click", addIgnored);
    ignoredInputEl.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        addIgnored();
      }
    });
  }

  /* ===== 初始化 ===== */
  async function init() {
    bindEvents();
    try {
      await chrome.runtime.sendMessage({ type: "quiet-play:address-ensure-presets" }).catch(() => null);
      const stored = await chrome.storage.local.get([
        ADDRESS_PROFILES_KEY,
        ADDRESS_SETTINGS_KEY,
        ADDRESS_PRESETS_SEEDED_KEY
      ]);
      const seeded = seedPresetProfiles(stored[ADDRESS_PROFILES_KEY], stored[ADDRESS_PRESETS_SEEDED_KEY]);
      if (seeded.changed) {
        const patch = { [ADDRESS_PRESETS_SEEDED_KEY]: seeded.seededPresetIds };
        if (seeded.profilesChanged) patch[ADDRESS_PROFILES_KEY] = seeded.profiles;
        await chrome.storage.local.set(patch).catch(() => {});
      }
      profiles = seeded.profiles;
      settings = normalizeSettings(stored[ADDRESS_SETTINGS_KEY]);
    } catch {
      profiles = [];
      settings = normalizeSettings();
    }

    renderSettings();
    renderProfileList();

    const hashMatch = location.hash.match(/#id=([^&]+)/);
    const hashId = hashMatch ? decodeURIComponent(hashMatch[1]) : "";
    if (hashId && profiles.some(p => p.id === hashId)) {
      selectProfile(hashId);
    } else if (profiles.length) {
      selectProfile((profiles.find(p => p.isDefault) || profiles[0]).id);
    } else {
      startNewProfile();
    }

    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[ADDRESS_SETTINGS_KEY]) {
        settings = normalizeSettings(changes[ADDRESS_SETTINGS_KEY].newValue);
        renderSettings();
      }
      if (changes[ADDRESS_PROFILES_KEY]) {
        profiles = normalizeProfiles(changes[ADDRESS_PROFILES_KEY].newValue);
        renderProfileList();
      }
    });
  }

  void init();
})();
