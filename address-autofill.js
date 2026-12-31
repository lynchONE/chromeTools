/* 网页中英文地址表单自动检测、级联填表、一键撤销与页内晴空轻浮条 */
(() => {
  if (typeof addressCore === "undefined") return;
  if (!/^https?:$/.test(location.protocol)) return;

  const isTop = window === window.top;
  const HOST_ID = "quiet-play-address-bar-host";
  const APPEARANCE_KEY = "quiet-play:appearance";

  let profiles = [];
  let settings = addressCore.normalizeSettings(addressCore.DEFAULT_ADDRESS_SETTINGS);
  let appearance = "auto";
  let currentSite = "";
  try {
    currentSite = location.hostname.replace(/^www\./, "").toLowerCase();
  } catch { /* 忽略 */ }

  let localForms = [];
  let childFramesSummary = []; // 仅顶层帧使用：来自子 iframe 的地址表单摘要
  let selectedProfileId = "";
  let chosenLang = ""; // 空字符串表示跟随表单自动检测结果或设置偏好
  let dismissedForSignature = "";
  let autoFilledSignatures = new Set();
  let lastUndoSnapshot = [];
  let lastFillInfo = null;
  let fillBusy = false;

  let barHost = null;
  let barShadow = null;
  let barRefs = null;
  let scanTimer = null;
  let observer = null;
  const observedControls = new Set();
  const formControlSelector = "input, textarea, select";

  /* ===== DOM 工具与可见性过滤 ===== */
  function isOwnOverlayNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.id === HOST_ID) return true;
    if (node.id && node.id.startsWith("quiet-play-")) return true;
    return false;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled || el.readOnly) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" && el.type && el.type.toLowerCase() === "hidden") return false;
    let style;
    try {
      style = window.getComputedStyle(el);
    } catch {
      return false;
    }
    if (!style || style.display === "none" || style.visibility === "hidden") return false;
    if (tag !== "select" && Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 18 || rect.height < 12) return false;
    return true;
  }

  function collectFormControls(rootNode, out = new Set(), observeShadow, depth = 0) {
    if (!rootNode || depth > 8 || isOwnOverlayNode(rootNode)) return out;
    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (isOwnOverlayNode(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node = walker.currentNode;
    while (node) {
      if (node.nodeType === 1) {
        const tag = node.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") out.add(node);
        if (node.shadowRoot && depth < 8) {
          observeShadow?.(node.shadowRoot);
          collectFormControls(node.shadowRoot, out, observeShadow, depth + 1);
        }
      }
      node = walker.nextNode();
    }
    return out;
  }

  /* 提取元素纯标签文本，跳过内部表单控件与下拉选项 */
  function getPureLabelText(node) {
    if (!node) return "";
    const parts = [];
    const walk = (n) => {
      if (!n) return;
      if (n.nodeType === 3) {
        const t = n.nodeValue?.trim();
        if (t) parts.push(t);
        return;
      }
      if (n.nodeType !== 1) return;
      const tag = n.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "OPTION" || tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "BUTTON") {
        return;
      }
      for (const child of n.childNodes) walk(child);
    };
    walk(node);
    return addressCore.cleanStr(parts.join(" ")).slice(0, 80);
  }

  function extractLabelText(el) {
    const pieces = [];
    if (el.labels && el.labels.length) {
      for (const lb of el.labels) {
        const t = getPureLabelText(lb);
        if (t) pieces.push(t);
      }
    }
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const root = el.getRootNode();
      for (const id of labelledBy.split(/\s+/)) {
        const ref = root.getElementById ? root.getElementById(id) : document.getElementById(id);
        if (ref) {
          const t = getPureLabelText(ref);
          if (t) pieces.push(t);
        }
      }
    }
    if (!pieces.length) {
      const parentLabel = el.closest("label");
      if (parentLabel) {
        const t = getPureLabelText(parentLabel);
        if (t) pieces.push(t);
      }
    }
    return addressCore.cleanStr(pieces.join(" "));
  }

  function extractNearbyText(el) {
    // 1. 前置同级元素文本（如 <span>邮编：</span><input>）
    let prev = el.previousElementSibling;
    let steps = 0;
    while (prev && steps < 2) {
      if (!/^(INPUT|SELECT|TEXTAREA|SCRIPT|STYLE|BUTTON)$/.test(prev.tagName)) {
        const t = getPureLabelText(prev);
        if (t && t.length <= 45) return t;
      }
      prev = prev.previousElementSibling;
      steps++;
    }

    // 2. 表格单元格结构（<td>详细地址</td><td><input></td>）
    const td = el.closest("td");
    if (td && td.previousElementSibling) {
      const t = getPureLabelText(td.previousElementSibling);
      if (t && t.length <= 45) return t;
    }

    // 3. 表单行容器内首标签（.form-item / .field / .form-group / li / dd）
    let parent = el.parentElement;
    for (let i = 0; i < 3 && parent; i++) {
      if (parent.tagName === "FORM" || parent.tagName === "BODY") break;
      if (parent.tagName === "DD" && parent.previousElementSibling?.tagName === "DT") {
        const t = getPureLabelText(parent.previousElementSibling);
        if (t && t.length <= 45) return t;
      }
      const controlsInParent = parent.querySelectorAll("input:not([type='hidden']), select, textarea").length;
      if (controlsInParent <= 2) {
        const cand = parent.querySelector("label, .label, .form-label, .field-label, .el-form-item__label, .ant-form-item-label, legend, dt, th");
        if (cand && !cand.contains(el)) {
          const t = getPureLabelText(cand);
          if (t && t.length <= 45) return t;
        }
        const firstPrev = parent.previousElementSibling;
        if (firstPrev && !firstPrev.querySelector("input, select, textarea")) {
          const t = getPureLabelText(firstPrev);
          if (t && t.length <= 36) return t;
        }
      }
      parent = parent.parentElement;
    }
    return "";
  }

  function extractDescriptor(el) {
    const tag = el.tagName.toLowerCase();
    const dataAttrs = [
      el.getAttribute("title"),
      el.getAttribute("data-testid"),
      el.getAttribute("data-field"),
      el.getAttribute("data-name"),
      el.getAttribute("data-type"),
      el.getAttribute("data-autocomplete"),
      el.getAttribute("data-qa")
    ].filter(Boolean).join(" ");

    let selectSample = [];
    if (tag === "select" && el.options) {
      const limit = Math.min(el.options.length, 60);
      for (let i = 0; i < limit; i++) {
        selectSample.push({
          value: el.options[i].value || "",
          text: el.options[i].textContent || ""
        });
      }
    }

    return {
      tagName: tag,
      type: tag === "input" ? (el.getAttribute("type") || "text").toLowerCase() : tag,
      autocomplete: el.getAttribute("autocomplete") || "",
      name: el.getAttribute("name") || "",
      id: el.id || "",
      placeholder: el.getAttribute("placeholder") || "",
      label: extractLabelText(el),
      ariaLabel: el.getAttribute("aria-label") || "",
      nearbyText: extractNearbyText(el),
      dataAttrs,
      className: typeof el.className === "string" ? el.className : "",
      selectSample
    };
  }

  function getGroupContainer(el) {
    if (el.form) return el.form;
    return (
      el.closest("form, [role='form'], dialog, [role='dialog'], .modal, [class*='address'], [id*='address'], section, main") ||
      document.body
    );
  }

  function isFieldEmpty(el) {
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "select") {
      const idx = el.selectedIndex;
      if (idx < 0) return true;
      const opt = el.options[idx];
      if (!opt) return true;
      const val = addressCore.cleanStr(opt.value);
      const txt = addressCore.cleanStr(opt.textContent);
      if (!val) return true;
      if (idx === 0 && /^(?:请选择|請選擇|选择|選擇|選択|select|choose|--|—)/i.test(txt)) return true;
      return false;
    }
    return addressCore.cleanStr(el.value) === "";
  }

  /* ===== 扫描当前文档地址表单 ===== */
  function scanLocalAddressForms(relaxed = false, controls = collectFormControls(document.body || document.documentElement)) {
    const groups = new Map();
    for (const el of controls) {
      if (!isElementVisible(el)) continue;
      const container = getGroupContainer(el);
      if (!groups.has(container)) groups.set(container, []);
      groups.get(container).push(el);
    }

    const forms = [];
    for (const [container, elements] of groups.entries()) {
      const classified = [];
      for (const el of elements) {
        const desc = extractDescriptor(el);
        const cls = addressCore.classifyFieldDescriptor(desc);
        if (cls) {
          classified.push({ ...cls, el, desc });
        }
      }
      if (!classified.length) continue;

      const refined = addressCore.refineFormFields(classified);
      const accepted = refined.isAddressForm || (relaxed && refined.coreCount >= 1);
      if (!accepted) continue;

      const lang = addressCore.detectFormLanguage(
        refined.fields.map(f => f.desc),
        { docLang: document.documentElement?.lang || "", title: document.title || "" }
      );

      forms.push({
        container,
        fields: refined.fields,
        fieldTypes: refined.fieldTypes,
        coreCount: refined.coreCount,
        lang
      });
    }

    return forms;
  }

  function summarizeForms(forms) {
    let totalFields = 0;
    let emptyFields = 0;
    let emptyCoreFields = 0;
    const types = [];
    const seenTypes = new Set();
    let zhVotes = 0;
    let enVotes = 0;

    for (const form of forms) {
      if (form.lang === "zh") zhVotes += form.fields.length;
      else enVotes += form.fields.length;
      for (const f of form.fields) {
        totalFields++;
        const empty = isFieldEmpty(f.el);
        if (empty) {
          emptyFields++;
          if (addressCore.CORE_ADDRESS_FIELDS.has(f.fieldType)) emptyCoreFields++;
        }
        if (!seenTypes.has(f.fieldType)) {
          seenTypes.add(f.fieldType);
          types.push(f.fieldType);
        }
      }
    }

    return {
      totalFields,
      emptyFields,
      emptyCoreFields,
      fieldTypes: types,
      lang: zhVotes >= enVotes && zhVotes > 0 ? "zh" : (enVotes > 0 ? "en" : "zh"),
      signature: `${forms.length}:${totalFields}:${types.join(",")}`
    };
  }

  function getMergedSummary() {
    const local = summarizeForms(localForms);
    if (!isTop || !childFramesSummary.length) return local;

    let totalFields = local.totalFields;
    let emptyFields = local.emptyFields;
    let emptyCoreFields = local.emptyCoreFields;
    const types = [...local.fieldTypes];
    const seen = new Set(types);
    let zhVotes = local.totalFields > 0 && local.lang === "zh" ? local.totalFields : 0;
    let enVotes = local.totalFields > 0 && local.lang === "en" ? local.totalFields : 0;

    for (const child of childFramesSummary) {
      if (!child || !child.totalFields) continue;
      totalFields += child.totalFields;
      emptyFields += child.emptyFields || 0;
      emptyCoreFields += child.emptyCoreFields || 0;
      if (child.lang === "zh") zhVotes += child.totalFields;
      else enVotes += child.totalFields;
      for (const t of child.fieldTypes || []) {
        if (!seen.has(t)) {
          seen.add(t);
          types.push(t);
        }
      }
    }

    return {
      totalFields,
      emptyFields,
      emptyCoreFields,
      fieldTypes: types,
      lang: zhVotes >= enVotes && zhVotes > 0 ? "zh" : (enVotes > 0 ? "en" : "zh"),
      signature: `${totalFields}:${types.join(",")}:${childFramesSummary.length}`
    };
  }

  /* ===== 框架兼容填值与级联下拉支持 ===== */
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function highlightElement(el) {
    if (!el || !el.style) return;
    const prevShadow = el.style.boxShadow;
    const prevTransition = el.style.transition;
    el.style.transition = "box-shadow 0.22s ease";
    el.style.boxShadow = "0 0 0 2.5px rgba(37, 99, 235, 0.36)";
    setTimeout(() => {
      if (!el.isConnected) return;
      el.style.boxShadow = prevShadow;
      setTimeout(() => {
        if (el.isConnected) el.style.transition = prevTransition;
      }, 240);
    }, 1500);
  }

  function setNativeValue(el, nextValue) {
    const tag = el.tagName.toLowerCase();
    const proto = tag === "textarea"
      ? HTMLTextAreaElement.prototype
      : tag === "select"
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    el.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    if (setter) setter.call(el, nextValue);
    else el.value = nextValue;

    try {
      el.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: String(nextValue)
      }));
    } catch {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }

  function fillSingleControl(field, profile, lang, formFieldTypes, overwrite, snapshot) {
    const el = field.el;
    if (!el || !el.isConnected || el.disabled || el.readOnly) return { status: "skip" };
    if (!overwrite && !isFieldEmpty(el)) return { status: "occupied" };

    const resolved = addressCore.resolveFieldValue(field.fieldType, profile, lang, formFieldTypes);
    if (!resolved.value) return { status: "empty-data" };

    const tag = el.tagName.toLowerCase();
    if (tag === "select") {
      const opts = [...el.options].map(o => ({
        value: o.value,
        text: o.textContent || "",
        disabled: o.disabled
      }));
      const matchedIdx = addressCore.matchSelectOption(opts, field.fieldType, resolved.value, profile);
      if (matchedIdx < 0) return { status: "unmatched-select" };

      const prevValue = el.value;
      const prevSelectedIndex = el.selectedIndex;
      const targetValue = el.options[matchedIdx].value;
      if (prevSelectedIndex === matchedIdx && prevValue === targetValue) {
        return { status: "unchanged" };
      }

      snapshot.push({ el, tag, prevValue, prevSelectedIndex });
      el.selectedIndex = matchedIdx;
      setNativeValue(el, targetValue);
      highlightElement(el);
      return { status: "filled", usedFallback: resolved.usedFallback, changedSelect: true };
    }

    const prevValue = el.value;
    if (prevValue === resolved.value) return { status: "unchanged" };

    snapshot.push({ el, tag, prevValue, prevSelectedIndex: -1 });
    setNativeValue(el, resolved.value);
    highlightElement(el);
    return { status: "filled", usedFallback: resolved.usedFallback, changedSelect: false };
  }

  function resolveEffectiveLang(detectedLang, overrideLang) {
    if (overrideLang === "zh" || overrideLang === "en") return overrideLang;
    if (settings.languageMode === "zh" || settings.languageMode === "en") return settings.languageMode;
    return detectedLang === "en" ? "en" : "zh";
  }

  function pickProfileById(profileId) {
    if (!profiles.length) return null;
    if (profileId) {
      const hit = profiles.find(p => p.id === profileId);
      if (hit) return hit;
    }
    return profiles.find(p => p.isDefault) || profiles[0];
  }

  async function fillLocalForms({ profileId, langOverride, overwrite, relaxed = false } = {}) {
    if (fillBusy) return { ok: false, error: "正在填写中，请稍候。" };
    const profile = pickProfileById(profileId || selectedProfileId);
    if (!profile) {
      return { ok: false, error: "尚未保存任何地址档案，请先在地址簿中添加地址。" };
    }

    localForms = scanLocalAddressForms(relaxed);
    if (!localForms.length) {
      return { ok: true, filled: 0, skippedOccupied: 0, total: 0, usedFallback: false, lang: langOverride || "zh" };
    }

    fillBusy = true;
    const snapshot = [];
    let filled = 0;
    let skippedOccupied = 0;
    let usedFallback = false;
    let total = 0;
    let finalLang = "zh";
    const useOverwrite = typeof overwrite === "boolean" ? overwrite : settings.overwriteFilled;

    try {
      for (const form of localForms) {
        const lang = resolveEffectiveLang(form.lang, langOverride);
        finalLang = lang;
        total += form.fields.length;

        const retrySelects = [];
        const runStage = async (predicate, waitIfSelectChanged) => {
          let changedSelect = false;
          for (const f of form.fields) {
            if (!predicate(f)) continue;
            const res = fillSingleControl(f, profile, lang, form.fieldTypes, useOverwrite, snapshot);
            if (res.status === "filled") {
              filled++;
              if (res.usedFallback) usedFallback = true;
              if (res.changedSelect) changedSelect = true;
            } else if (res.status === "occupied") {
              skippedOccupied++;
            } else if (res.status === "unmatched-select") {
              retrySelects.push(f);
            }
          }
          if (changedSelect && waitIfSelectChanged) {
            await sleep(240);
          }
        };

        // 级联顺序：国家 -> 省/州 -> 市 -> 区/县 -> 其余字段
        await runStage(f => f.fieldType === "country", true);
        await runStage(f => f.fieldType === "province", true);
        await runStage(f => f.fieldType === "city", true);
        await runStage(f => f.fieldType === "district" || f.fieldType === "regionCombined", false);
        await runStage(f => !["country", "province", "city", "district", "regionCombined"].includes(f.fieldType), false);

        // 对异步加载较慢的级联下拉框再重试一轮
        if (retrySelects.length) {
          await sleep(220);
          for (const f of retrySelects) {
            const res = fillSingleControl(f, profile, lang, form.fieldTypes, useOverwrite, snapshot);
            if (res.status === "filled") {
              filled++;
              if (res.usedFallback) usedFallback = true;
            }
          }
        }
      }

      if (snapshot.length) {
        lastUndoSnapshot = snapshot;
      }

      return {
        ok: true,
        filled,
        skippedOccupied,
        total,
        usedFallback,
        lang: finalLang,
        profileLabel: profile.label,
        canUndo: snapshot.length > 0
      };
    } finally {
      fillBusy = false;
    }
  }

  function undoLocalFill() {
    if (!lastUndoSnapshot.length) return { ok: true, restored: 0 };
    let restored = 0;
    for (let i = lastUndoSnapshot.length - 1; i >= 0; i--) {
      const item = lastUndoSnapshot[i];
      if (!item.el || !item.el.isConnected) continue;
      if (item.tag === "select" && item.prevSelectedIndex >= 0 && item.prevSelectedIndex < item.el.options.length) {
        item.el.selectedIndex = item.prevSelectedIndex;
      }
      setNativeValue(item.el, item.prevValue);
      restored++;
    }
    lastUndoSnapshot = [];
    return { ok: true, restored };
  }

  /* ===== 顶层页内晴空轻浮条（Shadow DOM 完全隔离） ===== */
  const BAR_STYLE = `
    :host {
      all: initial;
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483645;
      font-family: "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .card {
      --bg: #ffffff;
      --bg-subtle: #f4f7fc;
      --bg-hover: #eaf1fc;
      --ink: #17243f;
      --ink-2: #425470;
      --muted: #5e708b;
      --line: #e0e7f2;
      --line-strong: #c6d3e5;
      --primary: #2462df;
      --primary-hover: #184fc6;
      --primary-fg: #ffffff;
      --accent: #2969ed;
      --accent-soft: rgb(37 99 235 / 0.1);
      --accent-border: rgb(37 99 235 / 0.28);
      --ok: #15803d;
      --ok-soft: rgb(21 128 61 / 0.1);
      --shadow: 0 14px 34px rgb(24 24 27 / 0.14), 0 2px 6px rgb(24 24 27 / 0.06);
      width: 318px;
      padding: 12px 13px 11px;
      border-radius: 12px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
      box-shadow: var(--shadow);
      font-size: 12.5px;
      line-height: 1.45;
      display: flex;
      flex-direction: column;
      gap: 9px;
      animation: qp-bar-in 0.2s cubic-bezier(0.2, 0.9, 0.3, 1);
    }
    @media (prefers-color-scheme: dark) {
      .card[data-appearance="auto"] {
        --bg: #1d2534;
        --bg-subtle: #242e40;
        --bg-hover: #2b3750;
        --ink: #eef3ff;
        --ink-2: #d0dcf2;
        --muted: #adbed7;
        --line: rgb(255 255 255 / 0.1);
        --line-strong: rgb(255 255 255 / 0.2);
        --primary: #316be2;
        --primary-hover: #3b76ed;
        --primary-fg: #ffffff;
        --accent: #90b9ff;
        --accent-soft: rgb(96 165 250 / 0.16);
        --accent-border: rgb(96 165 250 / 0.36);
        --ok: #4ade80;
        --ok-soft: rgb(74 222 128 / 0.16);
        --shadow: 0 18px 42px rgb(0 0 0 / 0.56);
      }
    }
    .card[data-appearance="dark"] {
      --bg: #1d2534;
      --bg-subtle: #242e40;
      --bg-hover: #2b3750;
      --ink: #eef3ff;
      --ink-2: #d0dcf2;
      --muted: #adbed7;
      --line: rgb(255 255 255 / 0.1);
      --line-strong: rgb(255 255 255 / 0.2);
      --primary: #316be2;
      --primary-hover: #3b76ed;
      --primary-fg: #ffffff;
      --accent: #90b9ff;
      --accent-soft: rgb(96 165 250 / 0.16);
      --accent-border: rgb(96 165 250 / 0.36);
      --ok: #4ade80;
      --ok-soft: rgb(74 222 128 / 0.16);
      --shadow: 0 18px 42px rgb(0 0 0 / 0.56);
    }
    @keyframes qp-bar-in {
      from { opacity: 0; transform: translateY(10px) scale(0.98); }
      to { opacity: 1; transform: none; }
    }
    .head {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .pin {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      background: var(--accent-soft);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
    }
    .pin svg { width: 14px; height: 14px; }
    .title {
      font-weight: 650;
      font-size: 13px;
      color: var(--ink);
      margin-right: auto;
      white-space: nowrap;
    }
    .lang-pill {
      border: 1px solid var(--accent-border);
      background: var(--accent-soft);
      color: var(--accent);
      border-radius: 999px;
      padding: 1.5px 8px;
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.14s ease;
    }
    .lang-pill:hover { opacity: 0.82; }
    .close-btn {
      border: 0;
      background: transparent;
      color: var(--muted);
      width: 22px;
      height: 22px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      line-height: 1;
      cursor: pointer;
    }
    .close-btn:hover { background: var(--bg-hover); color: var(--ink); }
    .meta {
      margin: 0;
      font-size: 11.5px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .profile-select {
      flex: 1;
      min-width: 0;
      height: 32px;
      padding: 0 8px;
      border-radius: 8px;
      border: 1px solid var(--line-strong);
      background: var(--bg-subtle);
      color: var(--ink);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
      outline: none;
    }
    .profile-select:focus { border-color: var(--accent); }
    .btn {
      height: 32px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--line-strong);
      background: var(--bg);
      color: var(--ink);
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
    }
    .btn:hover:not(:disabled) { background: var(--bg-hover); }
    .btn:disabled { opacity: 0.48; cursor: not-allowed; }
    .btn-primary {
      border-color: var(--primary);
      background: var(--primary);
      color: var(--primary-fg);
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--primary-hover);
      border-color: var(--primary-hover);
    }
    .btn-full { width: 100%; }
    .status-banner {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 8px;
      background: var(--ok-soft);
      color: var(--ok);
      font-size: 11.5px;
      font-weight: 550;
    }
    .status-text {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .undo-btn {
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 11.5px;
      font-weight: 650;
      text-decoration: underline;
      cursor: pointer;
      padding: 0 2px;
      flex: none;
    }
    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 2px;
      border-top: 1px solid var(--line);
    }
    .link-btn {
      border: 0;
      background: transparent;
      color: var(--muted);
      font: inherit;
      font-size: 11px;
      padding: 2px 0;
      cursor: pointer;
    }
    .link-btn:hover { color: var(--ink); }
    .link-accent { color: var(--accent); font-weight: 550; }
    .link-accent:hover { color: var(--accent); text-decoration: underline; }
  `;

  function ensureFloatingBar() {
    if (!isTop || barHost) return;
    barHost = document.createElement("div");
    barHost.id = HOST_ID;
    barShadow = barHost.attachShadow({ mode: "open" });

    const styleEl = document.createElement("style");
    styleEl.textContent = BAR_STYLE;

    const card = document.createElement("div");
    card.className = "card";
    card.dataset.appearance = appearance;
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", "中英文地址自动补齐");

    card.innerHTML = `
      <div class="head">
        <span class="pin" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6-5.4-6-10a6 6 0 1 1 12 0c0 4.6-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/></svg>
        </span>
        <span class="title" data-ref="title">检测到地址表单</span>
        <button type="button" class="lang-pill" data-ref="lang" title="点击切换按中文或英文补齐">中文</button>
        <button type="button" class="close-btn" data-ref="close" title="本次收起提示" aria-label="关闭">×</button>
      </div>
      <p class="meta" data-ref="meta"></p>
      <div class="controls" data-ref="hasProfilesRow">
        <select class="profile-select" data-ref="select" aria-label="选择地址档案"></select>
        <button type="button" class="btn btn-primary" data-ref="fill">一键补齐</button>
      </div>
      <div class="controls" data-ref="emptyProfilesRow" hidden>
        <button type="button" class="btn btn-primary btn-full" data-ref="addFirst">尚未保存地址 · 去添加 ↗</button>
      </div>
      <div class="status-banner" data-ref="statusBanner" hidden>
        <span class="status-text" data-ref="statusText"></span>
        <button type="button" class="undo-btn" data-ref="overwriteBtn" hidden>覆盖全部</button>
        <button type="button" class="undo-btn" data-ref="undoBtn" hidden>撤销</button>
      </div>
      <div class="foot">
        <button type="button" class="link-btn link-accent" data-ref="manage">管理地址簿 ↗</button>
        <button type="button" class="link-btn" data-ref="ignoreSite">本站不再提示</button>
      </div>
    `;

    barShadow.append(styleEl, card);
    (document.documentElement || document.body).append(barHost);

    const q = name => card.querySelector(`[data-ref="${name}"]`);
    barRefs = {
      card,
      title: q("title"),
      lang: q("lang"),
      close: q("close"),
      meta: q("meta"),
      hasProfilesRow: q("hasProfilesRow"),
      emptyProfilesRow: q("emptyProfilesRow"),
      select: q("select"),
      fill: q("fill"),
      addFirst: q("addFirst"),
      statusBanner: q("statusBanner"),
      statusText: q("statusText"),
      overwriteBtn: q("overwriteBtn"),
      undoBtn: q("undoBtn"),
      manage: q("manage"),
      ignoreSite: q("ignoreSite")
    };

    barRefs.close.addEventListener("click", () => {
      dismissedForSignature = getMergedSummary().signature;
      hideFloatingBar();
    });

    barRefs.lang.addEventListener("click", () => {
      const summary = getMergedSummary();
      const cur = resolveEffectiveLang(summary.lang, chosenLang);
      chosenLang = cur === "zh" ? "en" : "zh";
      updateFloatingBar();
    });

    barRefs.select.addEventListener("change", () => {
      selectedProfileId = barRefs.select.value;
    });

    barRefs.fill.addEventListener("click", () => {
      void executeTabFill({ overwrite: settings.overwriteFilled });
    });

    barRefs.overwriteBtn.addEventListener("click", () => {
      void executeTabFill({ overwrite: true });
    });

    barRefs.undoBtn.addEventListener("click", () => {
      void executeTabUndo();
    });

    const openBook = () => {
      chrome.runtime.sendMessage({ type: "quiet-play:address-open-book" }).catch(() => {});
    };
    barRefs.addFirst.addEventListener("click", openBook);
    barRefs.manage.addEventListener("click", openBook);

    barRefs.ignoreSite.addEventListener("click", async () => {
      if (!currentSite) {
        hideFloatingBar();
        return;
      }
      const nextIgnored = [...new Set([...(settings.ignoredSites || []), currentSite])];
      settings = addressCore.normalizeSettings({ ...settings, ignoredSites: nextIgnored });
      await chrome.storage.local.set({ [addressCore.ADDRESS_SETTINGS_KEY]: settings }).catch(() => {});
      hideFloatingBar();
    });
  }

  function hideFloatingBar() {
    if (barHost) {
      barHost.remove();
      barHost = null;
      barShadow = null;
      barRefs = null;
    }
  }

  function updateFloatingBar() {
    if (!isTop) return;
    const summary = getMergedSummary();
    if (!summary.totalFields) {
      hideFloatingBar();
      return;
    }
    const isIgnored = currentSite && settings.ignoredSites.includes(currentSite);
    if (!settings.enabled || (!settings.showFloatingBar && !lastFillInfo) || isIgnored) {
      hideFloatingBar();
      return;
    }
    if (dismissedForSignature && dismissedForSignature === summary.signature && !lastFillInfo) {
      hideFloatingBar();
      return;
    }

    ensureFloatingBar();
    if (!barRefs) return;

    barRefs.card.dataset.appearance = appearance;
    const effLang = resolveEffectiveLang(summary.lang, chosenLang);
    barRefs.lang.textContent = effLang === "en" ? "English" : "中文";
    barRefs.lang.title = effLang === "en"
      ? "当前按英文补齐（点击切换为中文）"
      : "当前按中文补齐（点击切换为英文）";

    const names = summary.fieldTypes
      .map(t => addressCore.FIELD_LABELS[t] || t)
      .slice(0, 6);
    const more = summary.fieldTypes.length > 6 ? ` 等 ${summary.totalFields} 项` : `（共 ${summary.totalFields} 项）`;
    const metaText = `识别：${names.join("、")}${more}`;
    barRefs.meta.textContent = metaText;
    barRefs.meta.title = metaText;

    if (!profiles.length) {
      barRefs.hasProfilesRow.hidden = true;
      barRefs.emptyProfilesRow.hidden = false;
    } else {
      barRefs.hasProfilesRow.hidden = false;
      barRefs.emptyProfilesRow.hidden = true;

      const curProfile = pickProfileById(selectedProfileId);
      selectedProfileId = curProfile?.id || "";

      const prevSel = barRefs.select.value;
      const sig = profiles.map(p => `${p.id}:${p.label}:${p.isDefault}`).join("|");
      if (barRefs.select.dataset.sig !== sig) {
        barRefs.select.replaceChildren();
        for (const p of profiles) {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.isDefault ? `${p.label}（默认）` : p.label;
          barRefs.select.append(opt);
        }
        barRefs.select.dataset.sig = sig;
      }
      barRefs.select.value = selectedProfileId || prevSel;
    }

    if (lastFillInfo) {
      barRefs.statusBanner.hidden = false;
      barRefs.statusText.textContent = lastFillInfo.message;
      barRefs.statusText.title = lastFillInfo.message;
      barRefs.undoBtn.hidden = !lastFillInfo.canUndo;
      barRefs.overwriteBtn.hidden = !(lastFillInfo.skippedOccupied > 0);
    } else {
      barRefs.statusBanner.hidden = true;
    }
  }

  /* ===== 顶层触发整页（含子 iframe）补齐与撤销 ===== */
  async function executeTabFill({ profileId, langOverride, overwrite, relaxed = false } = {}) {
    if (barRefs?.fill) barRefs.fill.disabled = true;
    const summary = getMergedSummary();
    const effLang = resolveEffectiveLang(summary.lang, langOverride ?? chosenLang);
    const chosenId = profileId || selectedProfileId || pickProfileById()?.id || "";

    try {
      const localRes = await fillLocalForms({
        profileId: chosenId,
        langOverride: effLang,
        overwrite,
        relaxed
      });

      let totalFilled = localRes.ok ? (localRes.filled || 0) : 0;
      let totalSkipped = localRes.ok ? (localRes.skippedOccupied || 0) : 0;
      let usedFallback = Boolean(localRes.usedFallback);
      let canUndo = Boolean(localRes.canUndo);

      if (isTop && childFramesSummary.length) {
        const remoteRes = await chrome.runtime.sendMessage({
          type: "quiet-play:address-fill-children",
          profileId: chosenId,
          langOverride: effLang,
          overwrite,
          relaxed
        }).catch(() => null);
        if (remoteRes?.ok) {
          totalFilled += remoteRes.filled || 0;
          totalSkipped += remoteRes.skippedOccupied || 0;
          if (remoteRes.usedFallback) usedFallback = true;
          if (remoteRes.canUndo) canUndo = true;
        }
      }

      if (!localRes.ok && totalFilled === 0) {
        lastFillInfo = { message: localRes.error || "地址补齐失败", canUndo: false, skippedOccupied: 0 };
      } else if (totalFilled > 0) {
        let msg = `已按${effLang === "en" ? "英文" : "中文"}补齐 ${totalFilled} 项`;
        if (totalSkipped > 0) msg += `（跳过 ${totalSkipped} 项已有内容）`;
        else if (usedFallback) msg += "（部分字段已自动回退补充）";
        lastFillInfo = { message: msg, canUndo, skippedOccupied: totalSkipped };
      } else if (totalSkipped > 0) {
        lastFillInfo = {
          message: `全部 ${totalSkipped} 项已有内容，未覆盖`,
          canUndo: false,
          skippedOccupied: totalSkipped
        };
      } else {
        lastFillInfo = {
          message: "当前档案未匹配到可填入的新字段，请检查地址簿字段",
          canUndo: false,
          skippedOccupied: 0
        };
      }

      updateFloatingBar();
      return {
        ok: true,
        filled: totalFilled,
        skippedOccupied: totalSkipped,
        lang: effLang,
        usedFallback,
        canUndo,
        message: lastFillInfo.message
      };
    } finally {
      if (barRefs?.fill) barRefs.fill.disabled = false;
    }
  }

  async function executeTabUndo() {
    const localRes = undoLocalFill();
    let restored = localRes.restored || 0;
    if (isTop && childFramesSummary.length) {
      const remoteRes = await chrome.runtime.sendMessage({
        type: "quiet-play:address-undo-children"
      }).catch(() => null);
      if (remoteRes?.ok) restored += remoteRes.restored || 0;
    }
    lastFillInfo = restored > 0
      ? { message: `已撤销并恢复 ${restored} 项原内容`, canUndo: false, skippedOccupied: 0 }
      : null;
    updateFloatingBar();
    return { ok: true, restored };
  }

  /* ===== 自动扫描、子帧上报与静默补齐 ===== */
  function reportStatusAndRender() {
    localForms = scanLocalAddressForms(false, observedControls);
    const localSummary = summarizeForms(localForms);

    chrome.runtime.sendMessage({
      type: "quiet-play:address-frame-status",
      isTop,
      summary: localSummary
    }).catch(() => {});

    if (isTop) {
      const merged = getMergedSummary();
      const isIgnored = currentSite && settings.ignoredSites.includes(currentSite);

      // 若开启静默自动补齐且出现新的空白地址表单，自动仅补空白字段
      if (
        settings.enabled &&
        settings.autoFillSilent &&
        !isIgnored &&
        profiles.length > 0 &&
        merged.totalFields > 0 &&
        merged.emptyCoreFields > 0 &&
        !autoFilledSignatures.has(merged.signature)
      ) {
        autoFilledSignatures.add(merged.signature);
        void executeTabFill({ overwrite: false });
        return;
      }

      updateFloatingBar();
    }
  }

  function scheduleScan(delay = 420) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      if (!settings.enabled) {
        if (isTop) hideFloatingBar();
        return;
      }
      reportStatusAndRender();
    }, delay);
  }

  function updateFormObserver() {
    if (!settings.enabled) {
      observer?.disconnect();
      observer = null;
      observedControls.clear();
      return;
    }
    if (observer) return;

    const options = { childList: true, subtree: true };
    const observeShadow = root => observer.observe(root, options);
    observer = new MutationObserver(records => {
      const addedControls = new Set();
      let removedNodes = false;
      for (const record of records) {
        if (isOwnOverlayNode(record.target)) continue;
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected || isOwnOverlayNode(node)) continue;
          if (node.shadowRoot || node.matches(formControlSelector) || node.querySelector(formControlSelector)) {
            collectFormControls(node, addedControls, observeShadow);
          }
        }
        removedNodes ||= record.removedNodes.length > 0;
      }
      let removedControls = false;
      if (removedNodes) {
        for (const control of observedControls) {
          if (control.isConnected) continue;
          observedControls.delete(control);
          removedControls = true;
        }
      }
      for (const control of addedControls) observedControls.add(control);
      if (addedControls.size || removedControls) scheduleScan(480);
    });
    observer.observe(document.documentElement, options);
    collectFormControls(document.body || document.documentElement, observedControls, observeShadow);
  }

  /* ===== 扩展消息监听（弹窗 / 后台协同） ===== */
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!message || typeof message.type !== "string" || !message.type.startsWith("quiet-play:address-")) {
      return;
    }

    if (message.type === "quiet-play:address-frames-updated" && isTop) {
      childFramesSummary = Array.isArray(message.children) ? message.children : [];
      const merged = getMergedSummary();
      const isIgnored = currentSite && settings.ignoredSites.includes(currentSite);
      if (
        settings.enabled &&
        settings.autoFillSilent &&
        !isIgnored &&
        profiles.length > 0 &&
        merged.totalFields > 0 &&
        merged.emptyCoreFields > 0 &&
        !autoFilledSignatures.has(merged.signature)
      ) {
        autoFilledSignatures.add(merged.signature);
        void executeTabFill({ overwrite: false });
      } else {
        updateFloatingBar();
      }
      respond({ ok: true });
      return;
    }

    if (message.type === "quiet-play:address-scan") {
      localForms = scanLocalAddressForms(Boolean(message.relaxed));
      const summary = summarizeForms(localForms);
      if (isTop && summary.totalFields > 0 && message.showBar) {
        dismissedForSignature = "";
        updateFloatingBar();
      }
      respond({ ok: true, isTop, summary });
      return;
    }

    if (message.type === "quiet-play:address-fill") {
      fillLocalForms({
        profileId: message.profileId,
        langOverride: message.langOverride,
        overwrite: message.overwrite,
        relaxed: Boolean(message.relaxed)
      }).then(res => {
        if (isTop && res.ok && res.filled > 0) {
          lastFillInfo = {
            message: `已按${res.lang === "en" ? "英文" : "中文"}补齐 ${res.filled} 项`,
            canUndo: Boolean(res.canUndo),
            skippedOccupied: res.skippedOccupied || 0
          };
          dismissedForSignature = "";
          updateFloatingBar();
        }
        respond(res);
      }, err => respond({ ok: false, error: err?.message || "补齐失败" }));
      return true;
    }

    if (message.type === "quiet-play:address-undo") {
      const res = undoLocalFill();
      if (isTop && res.restored > 0) {
        lastFillInfo = { message: `已撤销并恢复 ${res.restored} 项原内容`, canUndo: false, skippedOccupied: 0 };
        updateFloatingBar();
      }
      respond(res);
      return;
    }
  });

  /* ===== 初始化与存储实时同步 ===== */
  async function init() {
    try {
      const stored = await chrome.storage.local.get([
        addressCore.ADDRESS_PROFILES_KEY,
        addressCore.ADDRESS_SETTINGS_KEY,
        APPEARANCE_KEY
      ]);
      profiles = addressCore.normalizeProfiles(stored[addressCore.ADDRESS_PROFILES_KEY]);
      settings = addressCore.normalizeSettings(stored[addressCore.ADDRESS_SETTINGS_KEY]);
      if (typeof stored[APPEARANCE_KEY] === "string") {
        appearance = stored[APPEARANCE_KEY];
      }
      const def = pickProfileById();
      selectedProfileId = def?.id || "";
    } catch { /* 忽略 */ }

    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      let changed = false;
      if (changes[addressCore.ADDRESS_PROFILES_KEY]) {
        profiles = addressCore.normalizeProfiles(changes[addressCore.ADDRESS_PROFILES_KEY].newValue);
        if (!profiles.some(p => p.id === selectedProfileId)) {
          selectedProfileId = pickProfileById()?.id || "";
        }
        changed = true;
      }
      if (changes[addressCore.ADDRESS_SETTINGS_KEY]) {
        settings = addressCore.normalizeSettings(changes[addressCore.ADDRESS_SETTINGS_KEY].newValue);
        updateFormObserver();
        changed = true;
      }
      if (changes[APPEARANCE_KEY] && typeof changes[APPEARANCE_KEY].newValue === "string") {
        appearance = changes[APPEARANCE_KEY].newValue;
        changed = true;
      }
      if (changed) {
        if (!settings.enabled) {
          if (isTop) hideFloatingBar();
        } else {
          scheduleScan(120);
        }
      }
    });

    updateFormObserver();
    if (settings.enabled) scheduleScan(260);
  }

  void init();
})();
