/* Discuz! 论坛（含色花堂 sehuatang / 98堂）帖子资源原位增强：纯文本与 .torrent 转标准超链接唤醒官方 PikPak 插件 + 一键/批量直存 PikPak 网盘 */
(() => {
  "use strict";

  if (window !== window.top) return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (typeof pikpakCore === "undefined") return;

  const currentSite = pikpakCore.normalizeSite(location.hostname);
  if (currentSite === "mypikpak.com" || currentSite.endsWith(".mypikpak.com")) return;
  if (!pikpakCore.isDiscuzThreadPage(document, location.href)) return;

  const APPEARANCE_KEY = "quiet-play:appearance";
  const STYLE_ID = "quiet-play-pikpak-style";
  const TOAST_ID = "quiet-play-pikpak-toast";
  const CACHE_STORAGE_KEY = pikpakCore.TORRENT_CACHE_PREFIX + location.origin;
  const CACHE_LIMIT = 80;
  const AUTO_RESOLVE_MAX = 3;
  const FETCH_TIMEOUT_MS = 15000;

  let settings = pikpakCore.normalizeSettings(pikpakCore.DEFAULT_SETTINGS);
  let appearance = "auto";
  let siteEnabled = true;

  let postObserver = null;
  let rescanTimer = null;
  let torrentObserver = null;
  let autoResolvedCount = 0;
  let resolveQueue = Promise.resolve();
  const inFlightTorrents = new Map();
  let torrentCache = loadTorrentCache();

  let toastEl = null;
  let toastTimer = null;

  /* PikPak 品牌蓝矢量云图标 */
  const PIKPAK_ICON_SVG = `<svg class="qp-pk-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><path d="M12 13v5"/><path d="m9.5 15.5 2.5-2.5 2.5 2.5"/></svg>`;

  function loadTorrentCache() {
    try {
      const raw = sessionStorage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveTorrentCache() {
    try {
      const entries = Object.entries(torrentCache)
        .filter(([, v]) => v && typeof v.uri === "string")
        .sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0))
        .slice(0, CACHE_LIMIT);
      torrentCache = Object.fromEntries(entries);
      sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(torrentCache));
    } catch {
      /* 忽略存储受限 */
    }
  }

  function resolveTheme() {
    if (appearance === "dark" || appearance === "light") return appearance;
    try {
      if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
    } catch {
      /* 忽略 */
    }
    return "light";
  }

  function ensureStyles() {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = `
      html[data-qp-pikpak-off="1"] .qp-pikpak-ui {
        display: none !important;
      }
      html[data-qp-pikpak-off="1"] a.qp-pikpak-link {
        color: inherit !important;
        text-decoration: none !important;
        background: transparent !important;
        pointer-events: none;
      }
      a.qp-pikpak-link {
        color: #1d4ed8;
        text-decoration: underline;
        text-decoration-color: rgba(29, 78, 216, 0.38);
        text-underline-offset: 2px;
        word-break: break-all;
        transition: color 0.15s ease, background-color 0.15s ease;
      }
      a.qp-pikpak-link:hover {
        color: #1e40af;
        background: rgba(37, 99, 235, 0.08);
        border-radius: 3px;
      }
      .qp-pikpak-ui {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        line-height: 1.4;
        box-sizing: border-box;
      }
      .qp-pikpak-codebar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-top: 8px;
        padding: 7px 10px;
        border-radius: 8px;
        background: linear-gradient(135deg, rgba(37, 99, 235, 0.07), rgba(13, 148, 136, 0.06));
        border: 1px solid rgba(37, 99, 235, 0.2);
      }
      .qp-pikpak-inline-actions,
      .qp-pikpak-torrent-bar {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin: 3px 0 3px 8px;
        vertical-align: middle;
      }
      .qp-pikpak-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        color: #1e40af;
        background: rgba(37, 99, 235, 0.12);
        letter-spacing: 0.2px;
        user-select: none;
      }
      .qp-pikpak-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid transparent;
        font-size: 12px;
        font-weight: 600;
        line-height: 1.35;
        cursor: pointer;
        text-decoration: none !important;
        white-space: nowrap;
        transition: transform 0.12s ease, background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
      }
      .qp-pikpak-btn:active:not(:disabled) {
        transform: scale(0.97);
      }
      .qp-pikpak-btn:disabled {
        opacity: 0.68;
        cursor: wait;
      }
      .qp-pikpak-btn.is-primary {
        color: #ffffff !important;
        background: linear-gradient(135deg, #2563eb, #0284c7);
        box-shadow: 0 1px 2px rgba(37, 99, 235, 0.22);
      }
      .qp-pikpak-btn.is-primary:hover:not(:disabled) {
        background: linear-gradient(135deg, #1d4ed8, #0369a1);
      }
      .qp-pikpak-btn.is-ghost {
        color: #1e3a8a !important;
        background: rgba(255, 255, 255, 0.88);
        border-color: rgba(37, 99, 235, 0.26);
        font-weight: 500;
      }
      .qp-pikpak-btn.is-ghost:hover:not(:disabled) {
        background: rgba(239, 246, 255, 0.98);
        border-color: rgba(37, 99, 235, 0.45);
      }
      .qp-pikpak-btn.is-saved, .qp-pikpak-btn.is-saved:hover:not(:disabled) {
        color: #ffffff !important;
        background: linear-gradient(135deg, #047857, #0f766e);
      }
      .qp-pikpak-chip-list {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
      }
      .qp-pikpak-divider {
        width: 1px;
        height: 14px;
        background: rgba(37, 99, 235, 0.2);
        margin: 0 2px;
      }
      a.qp-pikpak-magnet-anchor {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 3px 9px;
        border-radius: 6px;
        border: 1px solid rgba(13, 148, 136, 0.35);
        background: rgba(240, 253, 250, 0.95);
        color: #0f766e !important;
        font-size: 12px;
        font-weight: 600;
        text-decoration: none !important;
        white-space: nowrap;
      }
      a.qp-pikpak-magnet-anchor:hover {
        background: rgba(204, 251, 241, 0.95);
        border-color: rgba(13, 148, 136, 0.55);
      }
      .qp-pk-ico {
        width: 13.5px;
        height: 13.5px;
        flex-shrink: 0;
      }
      #${TOAST_ID} {
        position: fixed;
        right: 20px;
        bottom: 22px;
        z-index: 2147483640;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: min(440px, calc(100vw - 32px));
        padding: 10px 14px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.22);
        backdrop-filter: blur(10px);
        transition: opacity 0.2s ease, transform 0.2s ease;
      }
      #${TOAST_ID}[data-theme="light"] {
        background: rgba(255, 255, 255, 0.96);
        color: #0f172a;
        border: 1px solid rgba(37, 99, 235, 0.24);
      }
      #${TOAST_ID}[data-theme="dark"] {
        background: rgba(15, 23, 42, 0.94);
        color: #f8fafc;
        border: 1px solid rgba(96, 165, 250, 0.3);
      }
      #${TOAST_ID}[data-tone="error"] {
        border-color: rgba(220, 38, 38, 0.45);
      }
      #${TOAST_ID}[data-tone="success"] {
        background: #047857;
        border-color: #059669;
        color: #fff;
      }
      #${TOAST_ID}[hidden] {
        display: none !important;
      }
      #${TOAST_ID} .qp-pk-toast-msg {
        flex: 1;
        min-width: 0;
        word-break: break-word;
      }
      #${TOAST_ID} .qp-pk-toast-act {
        appearance: none;
        padding: 4px 9px;
        border-radius: 6px;
        border: none;
        background: #2563eb;
        color: #ffffff;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      #${TOAST_ID} .qp-pk-toast-act:hover {
        background: #1d4ed8;
      }
      #${TOAST_ID} .qp-pk-toast-close {
        appearance: none;
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.6;
        font-size: 16px;
        line-height: 1;
        padding: 2px 4px;
        cursor: pointer;
      }
      #${TOAST_ID} .qp-pk-toast-close:hover {
        opacity: 1;
      }
    `;
  }

  function showToast(text, { tone = "info", showOpenDrive = false, duration = 5200 } = {}) {
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement("div");
      toastEl.id = TOAST_ID;
      toastEl.className = "qp-pikpak-ui";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");

      const msgSpan = document.createElement("span");
      msgSpan.className = "qp-pk-toast-msg";

      const actBtn = document.createElement("button");
      actBtn.type = "button";
      actBtn.className = "qp-pk-toast-act";
      actBtn.textContent = "打开 PikPak ↗";
      actBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "quiet-play:pikpak-open-drive" }).catch(() => {
          window.open(pikpakCore.PIKPAK_DRIVE_URL, "_blank", "noopener");
        });
        hideToast();
      });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "qp-pk-toast-close";
      closeBtn.setAttribute("aria-label", "关闭提示");
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", hideToast);

      toastEl.append(msgSpan, actBtn, closeBtn);
      (document.body || document.documentElement).appendChild(toastEl);
    }

    clearTimeout(toastTimer);
    toastEl.dataset.theme = resolveTheme();
    toastEl.dataset.tone = tone;
    toastEl.querySelector(".qp-pk-toast-msg").textContent = text;
    toastEl.querySelector(".qp-pk-toast-act").hidden = !showOpenDrive;
    toastEl.hidden = false;

    toastTimer = setTimeout(hideToast, duration);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    if (toastEl) toastEl.hidden = true;
  }

  async function copyToClipboard(text) {
    const str = String(text || "").trim();
    if (!str) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {
      /* 回退至 execCommand */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.setAttribute("readonly", "readonly");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  /* 调用后台服务将 1 条或多条链接直接存入 PikPak 网盘 */
  async function sendLinksToPikPak(links, buttonEl, defaultHtml) {
    const cleanLinks = pikpakCore.sanitizeBatchLinks(links);
    if (!cleanLinks.length) {
      showToast("未识别到有效的磁力或 ed2k 资源链接。", { tone: "error" });
      return false;
    }

    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.classList.remove("is-saved");
      buttonEl.innerHTML = `${PIKPAK_ICON_SVG}<span>正在提交…</span>`;
    }

    try {
      const res = await chrome.runtime.sendMessage({
        type: "quiet-play:pikpak-save",
        links: cleanLinks
      });

      if (res?.ok) {
        if (buttonEl) {
          buttonEl.disabled = false;
          buttonEl.classList.toggle("is-saved", !res.partial);
          const doneLabel = res.partial
            ? `已提交 ${res.savedCount}/${cleanLinks.length} 条`
            : "✓ 提交成功" + (cleanLinks.length > 1 ? ` (${cleanLinks.length}/${cleanLinks.length})` : "");
          buttonEl.innerHTML = `<span>${doneLabel}</span>`;
        }
        showToast(res.message || "PikPak 转存任务提交成功。", {
          tone: res.partial ? "info" : "success",
          showOpenDrive: Boolean(res.partial)
        });
        return true;
      }

      let message = res?.message || "存入 PikPak 失败，请确认已在浏览器登录 mypikpak.com。";
      if (["login", "verify", "dialog-unavailable"].includes(res?.status)) {
        const copied = await copyToClipboard(cleanLinks.slice(res.remainingFrom || 0).join("\n"));
        if (copied) message += "待转存链接已复制。";
      }

      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.innerHTML = defaultHtml;
      }
      showToast(message, {
        tone: res?.status === "pending" ? "info" : "error",
        showOpenDrive: true,
        duration: 6800
      });
      return false;
    } catch {
      const copied = await copyToClipboard(cleanLinks.join("\n"));
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.innerHTML = defaultHtml;
      }
      showToast("扩展后台连接中断，请刷新网页后重试。" + (copied ? "链接已复制。" : ""), {
        tone: "error",
        showOpenDrive: true
      });
      return false;
    }
  }

  /* 将单个文本节点中的纯文本 magnet / ed2k 原位包裹为标准 <a> 超链接（不增删任何可见字符，确保原生复制代码不受污染） */
  function linkifyTextNode(textNode) {
    const rawText = textNode.nodeValue;
    if (!rawText) return [];
    const matches = pikpakCore.extractResourceLinksFromText(rawText);
    if (!matches.length) return [];

    const frag = document.createDocumentFragment();
    const createdLinks = [];
    let lastIdx = 0;

    for (const m of matches) {
      if (m.start > lastIdx) {
        frag.appendChild(document.createTextNode(rawText.slice(lastIdx, m.start)));
      }
      const a = document.createElement("a");
      a.href = m.uri;
      a.className = "qp-pikpak-link";
      a.textContent = m.raw;
      a.dataset.qpPikpakUri = m.uri;
      a.dataset.qpPikpakProto = m.protocol;
      a.dataset.qpPikpakKey = m.key;
      a.title = `${m.protocol === "ed2k" ? "ed2k 电驴资源" : "Magnet 磁力资源"}${m.sizeText ? ` · ${m.sizeText}` : ""}（支持官方 PikPak 插件悬浮保存）`;
      frag.appendChild(a);
      createdLinks.push({ anchor: a, meta: m });
      lastIdx = m.end;
    }

    if (lastIdx < rawText.length) {
      frag.appendChild(document.createTextNode(rawText.slice(lastIdx)));
    }

    textNode.parentNode?.replaceChild(frag, textNode);
    return createdLinks;
  }

  function collectConvertibleTextNodes(rootEl, { skipBlockcode = false } = {}) {
    const nodes = [];
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const val = node.nodeValue;
        if (!val || (!/magnet:\?/i.test(val) && !/ed2k:\/\/\|file\|/i.test(val))) {
          return NodeFilter.FILTER_REJECT;
        }
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("a, script, style, textarea, input, button, .qp-pikpak-ui")) {
          return NodeFilter.FILTER_REJECT;
        }
        if (skipBlockcode && parent.closest(".blockcode")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let cur;
    while ((cur = walker.nextNode())) {
      nodes.push(cur);
    }
    return nodes;
  }

  /* 1. 增强 Discuz! <div class="blockcode"> 代码块（保持 #code_xxx 内部纯文本零污染，在块底外部提供一键直存/批量转存） */
  function enhanceBlockcodes(scopeEl) {
    const blocks = scopeEl.querySelectorAll(".blockcode");
    for (const block of blocks) {
      if (block.dataset.qpPikpakEnhanced === "1") continue;

      const textNodes = collectConvertibleTextNodes(block, { skipBlockcode: false });
      for (const tn of textNodes) {
        linkifyTextNode(tn);
      }

      // 收集代码块内全部有效资源超链接（含原本就是 <a> 的与刚转换出的 <a>）
      const seenKeys = new Set();
      const items = [];
      for (const a of block.querySelectorAll("a[href]")) {
        if (a.closest(".qp-pikpak-ui")) continue;
        const parsed = pikpakCore.parseResourceLink(a.dataset.qpPikpakUri || a.getAttribute("href") || "");
        if (!parsed) continue;
        a.dataset.qpPikpakBound = "1";
        if (seenKeys.has(parsed.key)) continue;
        seenKeys.add(parsed.key);
        items.push(parsed);
      }

      block.dataset.qpPikpakEnhanced = "1";
      if (!items.length) continue;

      const bar = document.createElement("div");
      bar.className = "qp-pikpak-ui qp-pikpak-codebar";

      const protos = [...new Set(items.map(it => (it.protocol === "ed2k" ? "ed2k" : "磁力")))];
      const badge = document.createElement("span");
      badge.className = "qp-pikpak-badge";
      badge.textContent = items.length === 1
        ? `${protos[0]}${items[0].sizeText ? ` · ${items[0].sizeText}` : ""}`
        : `${protos.join("/")} · 共 ${items.length} 条`;
      bar.appendChild(badge);

      const allUris = items.map(it => it.uri);
      const mainBtn = document.createElement("button");
      mainBtn.type = "button";
      mainBtn.className = "qp-pikpak-btn is-primary";
      const mainLabel = items.length === 1 ? "存入 PikPak" : `批量存入 PikPak（${items.length} 条）`;
      const mainDefaultHtml = `${PIKPAK_ICON_SVG}<span>${mainLabel}</span>`;
      mainBtn.innerHTML = mainDefaultHtml;
      mainBtn.title = items.length === 1
        ? `一键保存到 PikPak 云下载：${items[0].name}`
        : `一键将本代码块内全部 ${items.length} 条资源批量存入 PikPak 云下载`;
      mainBtn.addEventListener("click", () => {
        void sendLinksToPikPak(allUris, mainBtn, mainDefaultHtml);
      });
      bar.appendChild(mainBtn);

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "qp-pikpak-btn is-ghost";
      copyBtn.textContent = items.length === 1 ? "复制链接" : "复制全部";
      copyBtn.addEventListener("click", async () => {
        const ok = await copyToClipboard(allUris.join("\n"));
        showToast(ok ? `已复制 ${allUris.length} 条规范化链接到剪贴板。` : "复制失败，请手动选中复制。", {
          tone: ok ? "info" : "error",
          duration: 2800
        });
      });
      bar.appendChild(copyBtn);

      // 多条分卷（例如 01/02/03 多条 ed2k）时，额外提供单条点选按钮，方便单独补存某一个分卷
      if (items.length > 1 && items.length <= 12) {
        const divider = document.createElement("span");
        divider.className = "qp-pikpak-divider";
        bar.appendChild(divider);

        const chipList = document.createElement("span");
        chipList.className = "qp-pikpak-chip-list";
        items.forEach((item, idx) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "qp-pikpak-btn is-ghost";
          const shortSize = item.sizeText ? ` (${item.sizeText})` : "";
          const chipHtml = `<span>#${idx + 1} 存入${shortSize}</span>`;
          chip.innerHTML = chipHtml;
          chip.title = `单独存入第 ${idx + 1} 条：${item.name}`;
          chip.addEventListener("click", () => {
            void sendLinksToPikPak([item.uri], chip, chipHtml);
          });
          chipList.appendChild(chip);
        });
        bar.appendChild(chipList);
      }

      block.appendChild(bar);
    }
  }

  /* 2. 增强正文中非 blockcode 的散落纯文本 magnet/ed2k 及原有磁力超链接 */
  function enhanceInlineResourceLinks(scopeEl) {
    const textNodes = collectConvertibleTextNodes(scopeEl, { skipBlockcode: true });
    for (const tn of textNodes) {
      linkifyTextNode(tn);
    }

    for (const a of scopeEl.querySelectorAll("a[href]")) {
      if (a.dataset.qpPikpakBound === "1") continue;
      if (a.closest(".blockcode, .qp-pikpak-ui")) continue;

      const parsed = pikpakCore.parseResourceLink(a.dataset.qpPikpakUri || a.getAttribute("href") || "");
      if (!parsed) continue;

      a.dataset.qpPikpakBound = "1";
      if (!a.classList.contains("qp-pikpak-link")) {
        a.classList.add("qp-pikpak-link");
      }

      const wrap = document.createElement("span");
      wrap.className = "qp-pikpak-ui qp-pikpak-inline-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "qp-pikpak-btn is-primary";
      const defaultHtml = `${PIKPAK_ICON_SVG}<span>存入 PikPak</span>`;
      saveBtn.innerHTML = defaultHtml;
      saveBtn.title = `一键保存到 PikPak 云下载：${parsed.name}`;
      saveBtn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        void sendLinksToPikPak([parsed.uri], saveBtn, defaultHtml);
      });

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "qp-pikpak-btn is-ghost";
      copyBtn.textContent = "复制";
      copyBtn.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const ok = await copyToClipboard(parsed.uri);
        showToast(ok ? "已复制资源链接到剪贴板。" : "复制失败，请重试。", {
          tone: ok ? "info" : "error",
          duration: 2600
        });
      });

      wrap.append(saveBtn, copyBtn);
      a.insertAdjacentElement("afterend", wrap);
    }
  }

  /* 拉取并解析论坛 .torrent 种子附件，自动绕过 imc_attachad 附件广告包装页并缓存磁力结果 */
  async function fetchArrayBufferWithCredentials(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`下载种子附件失败（HTTP ${response.status}）`);
      }
      const buf = await response.arrayBuffer();
      return new Uint8Array(buf);
    } finally {
      clearTimeout(timer);
    }
  }

  async function resolveTorrentToMagnet(torrentInfo) {
    const cached = torrentCache[torrentInfo.cacheKey];
    if (cached && typeof cached.uri === "string") {
      return { ok: true, ...cached };
    }

    if (inFlightTorrents.has(torrentInfo.cacheKey)) {
      return inFlightTorrents.get(torrentInfo.cacheKey);
    }

    const task = (async () => {
      try {
        let bytes = await fetchArrayBufferWithCredentials(torrentInfo.directUrl);
        let magnetObj = await pikpakCore.torrentBytesToMagnet(bytes, torrentInfo.fileName);

        if (!magnetObj) {
          let diag = pikpakCore.classifyNonTorrentResponse(bytes, torrentInfo.directUrl);
          if (diag.type === "redirect_attachment" && diag.url) {
            bytes = await fetchArrayBufferWithCredentials(diag.url);
            magnetObj = await pikpakCore.torrentBytesToMagnet(bytes, torrentInfo.fileName);
          } else if (torrentInfo.isAdWrapper && torrentInfo.originalUrl !== torrentInfo.directUrl) {
            const wrapperBytes = await fetchArrayBufferWithCredentials(torrentInfo.originalUrl);
            diag = pikpakCore.classifyNonTorrentResponse(wrapperBytes, torrentInfo.originalUrl);
            if (diag.type === "redirect_attachment" && diag.url) {
              bytes = await fetchArrayBufferWithCredentials(diag.url);
              magnetObj = await pikpakCore.torrentBytesToMagnet(bytes, torrentInfo.fileName);
            }
          }

          if (!magnetObj) {
            const finalDiag = pikpakCore.classifyNonTorrentResponse(bytes, torrentInfo.directUrl);
            return { ok: false, message: finalDiag.message };
          }
        }

        const entry = {
          uri: magnetObj.uri,
          name: magnetObj.name,
          infoHash: magnetObj.infoHash,
          sizeText: magnetObj.sizeText || "",
          savedAt: Date.now()
        };
        torrentCache[torrentInfo.cacheKey] = entry;
        saveTorrentCache();
        return { ok: true, ...entry };
      } catch (error) {
        const msg = error?.name === "AbortError"
          ? "拉取种子附件超时，请稍后重试。"
          : (error?.message || "读取种子附件失败，请确认已登录论坛。");
        return { ok: false, message: msg };
      } finally {
        inFlightTorrents.delete(torrentInfo.cacheKey);
      }
    })();

    inFlightTorrents.set(torrentInfo.cacheKey, task);
    return task;
  }

  function ensureTorrentObserver() {
    if (torrentObserver || typeof IntersectionObserver === "undefined") return torrentObserver;
    torrentObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const bar = entry.target;
        torrentObserver.unobserve(bar);
        if (typeof bar._qpAutoResolve === "function") {
          bar._qpAutoResolve();
        }
      }
    }, { rootMargin: "260px 0px" });
    return torrentObserver;
  }

  /* 3. 增强帖子中的 .torrent 种子附件：支持一键直存 PikPak + 自动/按需转为标准磁力超链接唤醒官方 PikPak 插件 */
  function enhanceTorrentAttachments(scopeEl) {
    const firstPost = document.querySelector('#postlist > div[id^="post_"]');

    for (const a of scopeEl.querySelectorAll("a[href]")) {
      if (a.dataset.qpTorrentBound === "1") continue;
      if (a.closest(".qp-pikpak-ui, .blockcode")) continue;

      const container = a.closest("dl.tattl, ignore_js_op, p.attnm, span[id^='attach_'], .pattl") || a.parentElement;
      const info = pikpakCore.inspectTorrentAnchor({
        href: a.getAttribute("href") || "",
        text: a.textContent || "",
        title: a.getAttribute("title") || "",
        download: a.getAttribute("download") || "",
        containerText: container?.textContent || "",
        hasTorrentIcon: Boolean(container?.querySelector('img[src*="torrent.gif" i], img[alt*="torrent" i]'))
      }, location.href);

      if (!info) continue;
      a.dataset.qpTorrentBound = "1";

      const bar = document.createElement("span");
      bar.className = "qp-pikpak-ui qp-pikpak-torrent-bar";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "qp-pikpak-btn is-primary";
      const saveDefaultHtml = `${PIKPAK_ICON_SVG}<span>存入 PikPak</span>`;
      saveBtn.innerHTML = saveDefaultHtml;
      saveBtn.title = info.isPaidGate
        ? "该种子需先在论坛购买后才能解析转存"
        : `自动解析 ${info.fileName} 并一键存入 PikPak 云下载`;

      const magnetSlot = document.createElement("span");
      magnetSlot.className = "qp-pikpak-chip-list";

      /* 将磁力槽位升级为真实 <a href="magnet:..."> 标准超链接，以唤醒用户已安装的官方 PikPak 插件悬浮图标 */
      function renderResolvedMagnet(resolved) {
        magnetSlot.replaceChildren();

        const magAnchor = document.createElement("a");
        magAnchor.href = resolved.uri;
        magAnchor.className = "qp-pikpak-magnet-anchor";
        magAnchor.dataset.qpPikpakBound = "1";
        magAnchor.textContent = `🔗 磁力链接${resolved.sizeText ? ` (${resolved.sizeText})` : ""}`;
        magAnchor.title = `已从种子解析出标准磁力链接（鼠标悬停可触发官方 PikPak 插件，右键或点右侧按钮可复制）：\n${resolved.name}`;

        const copyMagBtn = document.createElement("button");
        copyMagBtn.type = "button";
        copyMagBtn.className = "qp-pikpak-btn is-ghost";
        copyMagBtn.textContent = "复制磁力";
        copyMagBtn.addEventListener("click", async event => {
          event.preventDefault();
          event.stopPropagation();
          const ok = await copyToClipboard(resolved.uri);
          showToast(ok ? "已复制由种子转换出的磁力链接。" : "复制失败，请重试。", {
            tone: ok ? "info" : "error",
            duration: 2800
          });
        });

        magnetSlot.append(magAnchor, copyMagBtn);
      }

      if (torrentCache[info.cacheKey]?.uri) {
        renderResolvedMagnet(torrentCache[info.cacheKey]);
      } else {
        const parseBtn = document.createElement("button");
        parseBtn.type = "button";
        parseBtn.className = "qp-pikpak-btn is-ghost";
        parseBtn.textContent = "🔗 转磁力链接";
        parseBtn.title = "在浏览器内直接读取该 .torrent 种子并生成标准磁力超链接";
        parseBtn.addEventListener("click", async event => {
          event.preventDefault();
          event.stopPropagation();
          if (info.isPaidGate) {
            showToast("该种子附件需要先在论坛购买后才能解析。", { tone: "error" });
            return;
          }
          parseBtn.disabled = true;
          parseBtn.textContent = "解析种子中…";
          const res = await resolveTorrentToMagnet(info);
          if (res.ok) {
            renderResolvedMagnet(res);
          } else {
            parseBtn.disabled = false;
            parseBtn.textContent = "🔗 转磁力链接";
            showToast(res.message, { tone: "error" });
          }
        });
        magnetSlot.appendChild(parseBtn);

        // 对首楼免费种子附件（最多前 3 个）在滚入视口时自动静默解析为标准磁力超链接，直接兼容官方 PikPak 插件
        const inFirstPost = !firstPost || firstPost.contains(a);
        if (settings.autoResolveTorrents && !info.isPaidGate && inFirstPost && autoResolvedCount < AUTO_RESOLVE_MAX) {
          autoResolvedCount++;
          bar._qpAutoResolve = () => {
            if (!siteEnabled || torrentCache[info.cacheKey]?.uri) return;
            resolveQueue = resolveQueue.catch(() => {}).then(async () => {
              if (!siteEnabled) return;
              if (parseBtn.isConnected) {
                parseBtn.disabled = true;
                parseBtn.textContent = "解析磁力中…";
              }
              const res = await resolveTorrentToMagnet(info);
              if (res.ok) {
                renderResolvedMagnet(res);
              } else if (parseBtn.isConnected) {
                parseBtn.disabled = false;
                parseBtn.textContent = "🔗 转磁力链接";
              }
              await new Promise(resolve => setTimeout(resolve, 250));
            });
          };
          const obs = ensureTorrentObserver();
          if (obs) obs.observe(bar);
          else bar._qpAutoResolve();
        }
      }

      saveBtn.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        if (info.isPaidGate) {
          showToast("该种子附件需要先在论坛完成购买后才能转存。", { tone: "error" });
          return;
        }
        saveBtn.disabled = true;
        saveBtn.innerHTML = `${PIKPAK_ICON_SVG}<span>解析种子中…</span>`;
        const resolved = await resolveTorrentToMagnet(info);
        if (!resolved.ok) {
          saveBtn.disabled = false;
          saveBtn.innerHTML = saveDefaultHtml;
          showToast(resolved.message, { tone: "error" });
          return;
        }
        renderResolvedMagnet(resolved);
        await sendLinksToPikPak([resolved.uri], saveBtn, saveDefaultHtml);
      });

      bar.append(saveBtn, magnetSlot);
      a.insertAdjacentElement("afterend", bar);
    }
  }

  function scanPage() {
    if (!siteEnabled) return;
    ensureStyles();
    const root = document.querySelector("#postlist") || document.body;
    if (!root) return;
    enhanceBlockcodes(root);
    enhanceInlineResourceLinks(root);
    enhanceTorrentAttachments(root);
  }

  function scheduleScan() {
    if (!siteEnabled) return;
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(scanPage, 180);
  }

  function setupMutationObserver() {
    if (postObserver) return;
    const target = document.querySelector("#postlist") || document.body;
    if (!target) return;
    postObserver = new MutationObserver(records => {
      if (!siteEnabled) return;
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.classList.contains("qp-pikpak-ui") || node.closest(".qp-pikpak-ui")) continue;
          if (node.id === STYLE_ID || node.id === TOAST_ID) continue;
          scheduleScan();
          return;
        }
      }
    });
    postObserver.observe(target, { childList: true, subtree: true });
  }

  function applyEnabledState() {
    siteEnabled = pikpakCore.isSiteEnabled(settings, currentSite);
    if (siteEnabled) {
      delete document.documentElement.dataset.qpPikpakOff;
      scanPage();
      setupMutationObserver();
    } else {
      document.documentElement.dataset.qpPikpakOff = "1";
      hideToast();
    }
  }

  function countDetectedResources() {
    const linkKeys = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      if (a.classList.contains("qp-pikpak-magnet-anchor")) continue;
      if (a.closest(".qp-pikpak-ui")) continue;
      const parsed = pikpakCore.parseResourceLink(a.dataset.qpPikpakUri || a.getAttribute("href") || "");
      if (parsed) linkKeys.add(parsed.key);
    }
    const torrentCount = document.querySelectorAll("a[data-qp-torrent-bound='1']").length;
    return {
      linkCount: linkKeys.size,
      torrentCount
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "quiet-play:forum-pikpak-status") {
      const counts = countDetectedResources();
      respond({
        isThreadPage: true,
        enabled: siteEnabled,
        linkCount: counts.linkCount,
        torrentCount: counts.torrentCount
      });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[APPEARANCE_KEY]) {
      appearance = changes[APPEARANCE_KEY].newValue || "auto";
      if (toastEl && !toastEl.hidden) {
        toastEl.dataset.theme = resolveTheme();
      }
    }
    if (changes[pikpakCore.SETTINGS_KEY]) {
      settings = pikpakCore.normalizeSettings(changes[pikpakCore.SETTINGS_KEY].newValue);
      applyEnabledState();
    }
  });

  chrome.storage.local.get([pikpakCore.SETTINGS_KEY, APPEARANCE_KEY]).then(stored => {
    settings = pikpakCore.normalizeSettings(stored[pikpakCore.SETTINGS_KEY]);
    appearance = stored[APPEARANCE_KEY] || "auto";
    applyEnabledState();
  }, () => {
    applyEnabledState();
  });
})();
