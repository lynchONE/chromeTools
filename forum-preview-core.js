/* Discuz! 论坛列表预览图核心逻辑（零外部依赖，兼容扩展脚本与 Node 单元测试） */
const forumPreviewCore = (() => {
  const SETTINGS_KEY = "quiet-play:forum-preview-settings";
  const SETTINGS_VERSION = 2;
  const CACHE_PREFIX = "quiet-play:forum-preview-cache:v1:";
  const CACHE_TTL_MS = 30 * 60 * 1000;
  const CACHE_MAX_ENTRIES = 260;
  const MAX_STORED_IMAGES = 24;

  const VIEW_MODES = ["off", "list", "grid"];
  const CARD_DENSITIES = ["compact", "standard", "large"];
  const THUMB_COUNT_CHOICES = [1, 3, 5];

  const DEFAULT_SETTINGS = {
    version: SETTINGS_VERSION,
    enabled: true,
    defaultMode: "list",
    cardDensity: "standard",
    onlyWithImages: false,
    hoverPreview: true,
    lowResThumb: true,
    maxThumbsPerRow: 3,
    siteModes: {},
    disabledSites: []
  };

  /* Discuz 常见静态界面图、分割线、表情与头像路径过滤 */
  const NOISE_PATH_PATTERN = /(?:^|\/)static\/image\/(?:hrline|smiley|common|stamp|filetype|magic|feed|post|click|admincp|mobile|seccode|editor|task|biz)\//i;
  const NOISE_FILE_PATTERN = /(?:^|\/)(?:none|spacer|blank|pixel|1x1|loading|nophoto|noavatar|error|default_avatar)\.(?:gif|png|jpe?g|webp|svg)(?:$|[?#])/i;
  const AVATAR_URL_PATTERN = /(?:\/uc_server\/avatar\.php|\/avatar\/\d{2,}\/|avatar_(?:small|middle|big)\.(?:gif|png|jpe?g|webp))/i;
  const NOISE_CLASS_PATTERN = /\b(?:user_avatar|avatar|smiley|smilies|vm|icon|badge|emoji|stamp|authicon|verifyicon)\b/i;

  function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function normalizeSite(raw) {
    const text = cleanText(raw).toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return text || "";
  }

  function safeUrl(raw, base) {
    const value = cleanText(raw);
    if (!value || /^(?:javascript|data|blob|about|mailto):/i.test(value)) return "";
    try {
      const parsed = base ? new URL(value, base) : new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return parsed.href;
    } catch {
      return "";
    }
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const srcVersion = Number(src.version) || 1;
    const defaultMode = VIEW_MODES.includes(src.defaultMode) ? src.defaultMode : DEFAULT_SETTINGS.defaultMode;
    const cardDensity = CARD_DENSITIES.includes(src.cardDensity) ? src.cardDensity : DEFAULT_SETTINGS.cardDensity;
    const maxThumbsRaw = Number(src.maxThumbsPerRow);
    // v1 版本默认值为 5，升级至 v2 时自动收敛为更轻量的 3 张
    const migratedDefault = srcVersion < SETTINGS_VERSION && maxThumbsRaw === 5;
    const maxThumbsPerRow = (!migratedDefault && Number.isFinite(maxThumbsRaw))
      ? Math.max(1, Math.min(6, Math.round(maxThumbsRaw)))
      : DEFAULT_SETTINGS.maxThumbsPerRow;

    const siteModes = {};
    if (src.siteModes && typeof src.siteModes === "object") {
      for (const [k, v] of Object.entries(src.siteModes)) {
        const site = normalizeSite(k);
        if (site && VIEW_MODES.includes(v)) {
          siteModes[site] = v;
        }
      }
    }

    const disabledSet = new Set();
    if (Array.isArray(src.disabledSites)) {
      for (const item of src.disabledSites) {
        const site = normalizeSite(item);
        if (site) disabledSet.add(site);
      }
    }

    return {
      version: SETTINGS_VERSION,
      enabled: src.enabled !== false,
      defaultMode,
      cardDensity,
      onlyWithImages: Boolean(src.onlyWithImages),
      hoverPreview: src.hoverPreview !== false,
      lowResThumb: src.lowResThumb !== false,
      maxThumbsPerRow,
      siteModes,
      disabledSites: [...disabledSet]
    };
  }

  function isSiteEnabled(settings, site) {
    const norm = normalizeSettings(settings);
    if (!norm.enabled) return false;
    const host = normalizeSite(site);
    if (!host) return true;
    return !norm.disabledSites.includes(host);
  }

  function effectiveModeForSite(settings, site) {
    const norm = normalizeSettings(settings);
    if (!isSiteEnabled(norm, site)) return "off";
    const host = normalizeSite(site);
    if (host && norm.siteModes[host]) return norm.siteModes[host];
    return norm.defaultMode;
  }

  function setSiteEnabled(settings, site, enabled) {
    const norm = normalizeSettings(settings);
    const host = normalizeSite(site);
    if (!host) return norm;
    const nextDisabled = norm.disabledSites.filter(item => item !== host);
    if (!enabled) nextDisabled.push(host);
    const nextSiteModes = { ...norm.siteModes };
    if (enabled && nextSiteModes[host] === "off") {
      nextSiteModes[host] = norm.defaultMode === "off" ? "list" : norm.defaultMode;
    }
    return {
      ...norm,
      disabledSites: nextDisabled,
      siteModes: nextSiteModes
    };
  }

  function setSiteViewMode(settings, site, mode) {
    const norm = normalizeSettings(settings);
    if (!VIEW_MODES.includes(mode)) return norm;
    const host = normalizeSite(site);
    if (!host) return { ...norm, defaultMode: mode };
    const nextDisabled = norm.disabledSites.filter(item => item !== host);
    return {
      ...norm,
      disabledSites: nextDisabled,
      siteModes: { ...norm.siteModes, [host]: mode }
    };
  }

  /* 从行元素 id 或链接中提取 Discuz 帖子 tid（兼容版块列表与搜索结果页） */
  function extractTid(rowId, href) {
    const idStr = String(rowId || "").trim();
    const idMatch = idStr.match(/(?:normalthread|stickthread)_(\d+)/i);
    if (idMatch) return idMatch[1];
    const urlStr = String(href || "");
    const rewriteMatch = urlStr.match(/thread-(\d+)(?:-\d+)+/i) || urlStr.match(/thread-(\d+)\.html/i);
    if (rewriteMatch) return rewriteMatch[1];
    const queryMatch = urlStr.match(/[?&]tid=(\d+)/i);
    if (queryMatch) return queryMatch[1];
    if (/^\d{2,}$/.test(idStr)) return idStr;
    return "";
  }

  function isDiscuzSearchUrl(urlStr) {
    return /\/search\.php(?:$|\?)/i.test(String(urlStr || ""));
  }

  function querySearchResultItems(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return [];
    const hasThreadLink = el =>
      Boolean(el.querySelector('a[href*="mod=viewthread"], a[href*="thread-"], a[href*="tid="]'));
    const pbwItems = [...doc.querySelectorAll("#threadlist .pbw, .slst .pbw, .tl .pbw, li.pbw")].filter(hasThreadLink);
    if (pbwItems.length > 0) return pbwItems;

    const isSearchContext = Boolean(
      doc.body?.classList?.contains("pg_search") ||
      isDiscuzSearchUrl(doc.location?.href || "") ||
      doc.querySelector(".slst, #scform")
    );
    if (!isSearchContext) return [];

    const liCandidates = [...doc.querySelectorAll(".slst ul > li, #threadlist ul > li, .tl ul > li")].filter(hasThreadLink);
    if (liCandidates.length > 0) return liCandidates;

    return [...doc.querySelectorAll("#threadlist table tr, .tl table tr")].filter(hasThreadLink);
  }

  /* 识别当前页面类型：forum（版块列表页）/ search（搜索结果页）/ "" */
  function detectDiscuzPageType(doc) {
    if (!doc || typeof doc.querySelector !== "function") return "";
    const forumRows = doc.querySelectorAll('tbody[id^="normalthread_"]');
    if (forumRows && forumRows.length > 0) {
      if (doc.querySelector("#threadlisttableid, #threadlist, body.pg_forumdisplay") || forumRows.length >= 3) {
        return "forum";
      }
    }
    const searchItems = querySearchResultItems(doc);
    if (searchItems.length > 0) {
      return "search";
    }
    return "";
  }

  /* 检测是否为支持的 Discuz! 帖子列表或搜索结果页 */
  function isDiscuzForumList(doc) {
    return detectDiscuzPageType(doc) !== "";
  }

  /* 从搜索结果单条 <li class="pbw"> 提取帖子元数据 */
  function extractSearchItemMeta(itemEl, baseUrl) {
    if (!itemEl || typeof itemEl.querySelector !== "function") return null;
    const titleLink =
      itemEl.querySelector("h3 a") ||
      itemEl.querySelector(".xs3 a") ||
      itemEl.querySelector('a[href*="mod=viewthread"]') ||
      itemEl.querySelector('a[href*="thread-"]');
    if (!titleLink) return null;

    const rawHref = titleLink.getAttribute("href") || titleLink.href || "";
    const url = safeUrl(rawHref, baseUrl);
    if (!url) return null;

    const tid = extractTid(itemEl.id, url);
    if (!tid) return null;

    const title = cleanText(titleLink.textContent || titleLink.getAttribute("title") || `帖子 #${tid}`);

    let replies = "";
    let views = "";
    const statText = cleanText(itemEl.querySelector("p.xg1, .xg1")?.textContent || "");
    if (statText) {
      const repM = statText.match(/(\d+)\s*个?回复/) || statText.match(/回复[:：\s]*(\d+)/);
      const viewM = statText.match(/(\d+)\s*次?(?:查看|浏览)/) || statText.match(/(?:查看|浏览)[:：\s]*(\d+)/);
      if (repM) replies = repM[1];
      if (viewM) views = viewM[1];
    }

    const forumLink =
      itemEl.querySelector('a.xi1[href*="forum"], a[href*="mod=forumdisplay"], a[href*="forum-"]');
    let category = cleanText(forumLink?.textContent || "").replace(/^\[|\]$/g, "").trim();
    if (category.length > 24) category = "";

    const authorLink =
      itemEl.querySelector('a[href*="mod=space"], a[href*="space-uid-"], a[href*="space-username-"]');
    const author = cleanText(authorLink?.textContent || "");

    let date = "";
    for (const span of itemEl.querySelectorAll("p span, span")) {
      if (span.querySelector("a")) continue;
      const txt = cleanText(span.textContent || "");
      if (/(?:\d{4}-\d{1,2}-\d{1,2}|\d+\s*(?:秒|分钟|小时|天)前|昨天|前天|半小时前)/.test(txt)) {
        date = txt.replace(/\s+\d{1,2}:\d{2}(?::\d{2})?$/, "");
        break;
      }
    }

    return {
      tid,
      url,
      title,
      category,
      author,
      date,
      replies,
      views,
      hasImageIcon: false
    };
  }

  /* 从单行 normalthread tbody 提取帖子元数据 */
  function extractThreadRowMeta(tbody, baseUrl) {
    if (!tbody || typeof tbody.querySelector !== "function") return null;
    const titleLink =
      tbody.querySelector("a.s.xst") ||
      tbody.querySelector("a.xst") ||
      tbody.querySelector('th a[href*="thread-"]') ||
      tbody.querySelector('th a[href*="mod=viewthread"]');
    if (!titleLink) return null;

    const rawHref = titleLink.getAttribute("href") || titleLink.href || "";
    const url = safeUrl(rawHref, baseUrl);
    if (!url) return null;

    const tid = extractTid(tbody.id, url);
    if (!tid) return null;

    const titleCell = titleLink.closest("th") || tbody.querySelector("th");
    const catEl = titleCell?.querySelector("em a, em");
    let category = cleanText(catEl?.textContent || "").replace(/^\[|\]$/g, "").trim();
    if (category.length > 20) category = "";

    const byCells = tbody.querySelectorAll("td.by");
    const authorCell = byCells[0] || null;
    const author = cleanText(authorCell?.querySelector("cite a, cite")?.textContent || "");
    const date = cleanText(authorCell?.querySelector("em span[title]")?.getAttribute("title") ||
      authorCell?.querySelector("em span, em")?.textContent || "");

    const numCell = tbody.querySelector("td.num");
    const replies = cleanText(numCell?.querySelector("a")?.textContent || "");
    const views = cleanText(numCell?.querySelector("em")?.textContent || "");

    const hasImageIcon = Boolean(
      tbody.querySelector('img[alt="attach_img"], img[src*="image_s"], img[title*="图片"]')
    );

    return {
      tid,
      url,
      title: cleanText(titleLink.textContent || titleLink.getAttribute("title") || `帖子 #${tid}`),
      category,
      author,
      date,
      replies,
      views,
      hasImageIcon
    };
  }

  /* 判断候选图片是否为无意义的界面图标、分割线、表情或头像 */
  function isNoiseImage(meta) {
    if (!meta) return true;
    if (meta.hasSmilieId) return true;
    const cls = String(meta.className || "");
    if (cls && NOISE_CLASS_PATTERN.test(cls)) return true;

    const url = String(meta.url || "");
    if (!url) return true;
    if (NOISE_PATH_PATTERN.test(url)) return true;
    if (NOISE_FILE_PATTERN.test(url)) return true;
    if (AVATAR_URL_PATTERN.test(url)) return true;

    const w = Number(meta.width);
    const h = Number(meta.height);
    if ((Number.isFinite(w) && w > 0 && w <= 48) || (Number.isFinite(h) && h > 0 && h <= 48)) {
      return true;
    }

    const alt = cleanText(meta.alt || "");
    if (/^(?:表情|头像|附件|图片附件|热|顶|精|锁|火|新)$/.test(alt)) return true;
    return false;
  }

  /* 解析单张 <img> 元素的真实缩略图与原图地址 */
  function pickImageUrls(attrs, baseUrl) {
    const candidates = {
      dataThumb: safeUrl(attrs["data-thumb"] || attrs.thumb, baseUrl),
      zoomfile: safeUrl(attrs.zoomfile, baseUrl),
      file: safeUrl(attrs.file, baseUrl),
      dataOriginal: safeUrl(attrs["data-original"], baseUrl),
      dataSrc: safeUrl(attrs["data-src"] || attrs["data-lazy-src"], baseUrl),
      src: safeUrl(attrs.src, baseUrl)
    };

    const usable = url => Boolean(url && !NOISE_FILE_PATTERN.test(url) && !NOISE_PATH_PATTERN.test(url));
    const fullUrl =
      (usable(candidates.zoomfile) && candidates.zoomfile) ||
      (usable(candidates.file) && candidates.file) ||
      (usable(candidates.dataOriginal) && candidates.dataOriginal) ||
      (usable(candidates.dataSrc) && candidates.dataSrc) ||
      (usable(candidates.src) && candidates.src) ||
      (usable(candidates.dataThumb) && candidates.dataThumb) ||
      "";

    if (!fullUrl) return null;

    const thumbUrl =
      (usable(candidates.dataThumb) && candidates.dataThumb) ||
      (usable(candidates.file) && candidates.file) ||
      (usable(candidates.dataSrc) && candidates.dataSrc) ||
      (usable(candidates.zoomfile) && candidates.zoomfile) ||
      fullUrl;

    return { thumbUrl, fullUrl };
  }

  /* 计算低清封面裁切区域（竖图略偏上方取景，减少裁切主体头部） */
  function computeCoverCrop(srcW, srcH, dstW, dstH) {
    const sw0 = Number(srcW) || 0;
    const sh0 = Number(srcH) || 0;
    const dw0 = Number(dstW) || 0;
    const dh0 = Number(dstH) || 0;
    if (sw0 <= 0 || sh0 <= 0 || dw0 <= 0 || dh0 <= 0) {
      return { sx: 0, sy: 0, sw: sw0, sh: sh0 };
    }
    const srcRatio = sw0 / sh0;
    const dstRatio = dw0 / dh0;
    if (srcRatio > dstRatio) {
      const sw = sh0 * dstRatio;
      return { sx: (sw0 - sw) / 2, sy: 0, sw, sh: sh0 };
    }
    const sh = sw0 / dstRatio;
    const sy = Math.max(0, (sh0 - sh) * 0.25);
    return { sx: 0, sy, sw: sw0, sh };
  }

  function decodeHtmlEntities(text) {
    return String(text || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  function parseTagAttributes(tagText) {
    const attrs = {};
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(tagText))) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? "";
      attrs[name] = decodeHtmlEntities(val);
    }
    return attrs;
  }

  /* 判定返回页面是否为登录限制、无权访问或反爬拦截页（不应缓存为空图） */
  function detectBlockedOrLoginPage(html, hasPostContainer) {
    if (hasPostContainer) return "";
    const text = String(html || "");
    if (!text || text.length < 200) return "empty_response";
    if (/(?:cf-browser-verification|challenges\.cloudflare\.com|Just a moment\.\.\.|Attention Required!\s*\|\s*Cloudflare)/i.test(text)) {
      return "challenge";
    }
    if (/(?:抱歉，您尚未登录|您需要先登录才能继续本操作|您无权进行当前操作|本版块只有特定用户组可以访问|没有找到帖子|指定的主题不存在或已被删除)/i.test(text)) {
      return "restricted";
    }
    return "";
  }

  /* DOM 方式提取首楼（一楼）有效图片列表（浏览器环境优先使用） */
  function extractPostImagesFromDocument(doc, threadUrl) {
    if (!doc || typeof doc.querySelector !== "function") {
      return { status: "error", reason: "invalid_doc", images: [], totalCount: 0 };
    }
    const firstPost = doc.querySelector('div[id^="post_"]');
    const scope =
      firstPost?.querySelector(".pcb") ||
      doc.querySelector('td[id^="postmessage_"]') ||
      firstPost?.querySelector(".t_f, .pct, .message") ||
      doc.querySelector(".t_f");

    if (!scope) {
      const blocked = detectBlockedOrLoginPage(doc.documentElement?.outerHTML || "", false);
      return {
        status: blocked ? "blocked" : "empty",
        reason: blocked || "no_post_body",
        images: [],
        totalCount: 0
      };
    }

    const excludedSelector = ".cm, .rate, .ratl, .sign, .quote, .pstatus, .avt, .avatar, .pob, .po";
    const imgNodes = [...scope.querySelectorAll("img")];
    const seen = new Set();
    const valid = [];

    for (const img of imgNodes) {
      if (img.closest && img.closest(excludedSelector)) continue;
      const attrs = {
        "data-thumb": img.getAttribute("data-thumb") || "",
        thumb: img.getAttribute("thumb") || "",
        zoomfile: img.getAttribute("zoomfile") || "",
        file: img.getAttribute("file") || "",
        "data-original": img.getAttribute("data-original") || "",
        "data-src": img.getAttribute("data-src") || "",
        "data-lazy-src": img.getAttribute("data-lazy-src") || "",
        src: img.getAttribute("src") || ""
      };
      const picked = pickImageUrls(attrs, threadUrl);
      if (!picked) continue;

      if (isNoiseImage({
        hasSmilieId: img.hasAttribute("smilieid"),
        className: img.className || img.getAttribute("class") || "",
        url: picked.fullUrl,
        width: img.getAttribute("width"),
        height: img.getAttribute("height"),
        alt: img.getAttribute("alt") || ""
      })) {
        continue;
      }

      if (seen.has(picked.fullUrl)) continue;
      seen.add(picked.fullUrl);
      valid.push({
        thumb: picked.thumbUrl,
        full: picked.fullUrl,
        alt: cleanText(img.getAttribute("alt") || "")
      });
    }

    return {
      status: valid.length > 0 ? "ok" : "empty",
      reason: valid.length > 0 ? "" : "no_images",
      images: valid.slice(0, MAX_STORED_IMAGES),
      totalCount: valid.length
    };
  }

  /* 纯字符串兜底提取（用于 Node 单测或无 DOMParser 环境） */
  function extractFirstPostHtmlChunk(html) {
    const str = String(html || "");
    const pcbStart = str.search(/<div\b[^>]*class=["'][^"']*\bpcb\b[^"']*["'][^>]*>/i);
    if (pcbStart >= 0) {
      const nextPost = str.slice(pcbStart + 1).search(/<div\b[^>]*id=["']post_\d+["'][^>]*>/i);
      const endPos = nextPost >= 0 ? pcbStart + 1 + nextPost : Math.min(str.length, pcbStart + 180000);
      let chunk = str.slice(pcbStart, endPos);
      chunk = chunk
        .replace(/<div\b[^>]*class=["'][^"']*\b(?:cm|rate|sign|pob|po)\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "")
        .replace(/<table\b[^>]*class=["'][^"']*\bratl\b[^"']*["'][^>]*>[\s\S]*?<\/table>/gi, "")
        .replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, "");
      return chunk;
    }
    const msgMatch = str.match(/<td\b[^>]*id=["']postmessage_\d+["'][^>]*>[\s\S]*?<\/td>/i);
    return msgMatch ? msgMatch[0] : "";
  }

  /* 仅切出首楼 HTML 片段供 DOMParser 快速解析，跳过页头、导航与楼下大量回复 */
  function sliceFirstPostRegion(html) {
    const str = String(html || "");
    const firstMatch = /<div\b[^>]*id=["']post_\d+["'][^>]*>/i.exec(str);
    if (!firstMatch) return "";
    const start = firstMatch.index;
    const afterStart = str.slice(start + firstMatch[0].length);
    const secondMatch = /<div\b[^>]*id=["']post_\d+["'][^>]*>/i.exec(afterStart);
    const end = secondMatch
      ? start + firstMatch[0].length + secondMatch.index
      : Math.min(str.length, start + 180000);
    return str.slice(start, end);
  }

  function extractPostImagesFromHtml(html, threadUrl) {
    const text = String(html || "");
    if (typeof DOMParser !== "undefined") {
      const sliced = sliceFirstPostRegion(text);
      if (sliced) {
        const fastDoc = new DOMParser().parseFromString(`<!doctype html><html><body>${sliced}</body></html>`, "text/html");
        const fastRes = extractPostImagesFromDocument(fastDoc, threadUrl);
        if (fastRes.status === "ok" || fastRes.reason === "no_images") {
          return fastRes;
        }
      }
      const doc = new DOMParser().parseFromString(text, "text/html");
      return extractPostImagesFromDocument(doc, threadUrl);
    }

    const chunk = extractFirstPostHtmlChunk(text);
    if (!chunk) {
      const blocked = detectBlockedOrLoginPage(text, false);
      return {
        status: blocked ? "blocked" : "empty",
        reason: blocked || "no_post_body",
        images: [],
        totalCount: 0
      };
    }

    const seen = new Set();
    const valid = [];
    const imgRe = /<img\b([^>]*)>/gi;
    let match;
    while ((match = imgRe.exec(chunk))) {
      const attrs = parseTagAttributes(match[1]);
      const picked = pickImageUrls(attrs, threadUrl);
      if (!picked) continue;
      if (isNoiseImage({
        hasSmilieId: Object.prototype.hasOwnProperty.call(attrs, "smilieid"),
        className: attrs.class || "",
        url: picked.fullUrl,
        width: attrs.width,
        height: attrs.height,
        alt: attrs.alt || ""
      })) {
        continue;
      }
      if (seen.has(picked.fullUrl)) continue;
      seen.add(picked.fullUrl);
      valid.push({
        thumb: picked.thumbUrl,
        full: picked.fullUrl,
        alt: cleanText(attrs.alt || "")
      });
    }

    return {
      status: valid.length > 0 ? "ok" : "empty",
      reason: valid.length > 0 ? "" : "no_images",
      images: valid.slice(0, MAX_STORED_IMAGES),
      totalCount: valid.length
    };
  }

  /* 缓存读写与过期淘汰（纯数据操作，便于单测） */
  function pruneCacheEntries(cacheObj, now = Date.now(), ttlMs = CACHE_TTL_MS, maxEntries = CACHE_MAX_ENTRIES) {
    const src = cacheObj && typeof cacheObj === "object" ? cacheObj : {};
    const kept = [];
    for (const [tid, entry] of Object.entries(src)) {
      if (!entry || typeof entry !== "object") continue;
      const savedAt = Number(entry.savedAt) || 0;
      if (now - savedAt > ttlMs) continue;
      if (entry.status !== "ok" && entry.status !== "empty") continue;
      kept.push([tid, entry]);
    }
    kept.sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0));
    const trimmed = kept.slice(0, maxEntries);
    const out = {};
    for (const [tid, entry] of trimmed) out[tid] = entry;
    return out;
  }

  return {
    SETTINGS_KEY,
    SETTINGS_VERSION,
    CACHE_PREFIX,
    CACHE_TTL_MS,
    CACHE_MAX_ENTRIES,
    MAX_STORED_IMAGES,
    VIEW_MODES,
    CARD_DENSITIES,
    THUMB_COUNT_CHOICES,
    DEFAULT_SETTINGS,
    cleanText,
    normalizeSite,
    safeUrl,
    normalizeSettings,
    isSiteEnabled,
    effectiveModeForSite,
    setSiteEnabled,
    setSiteViewMode,
    extractTid,
    isDiscuzSearchUrl,
    querySearchResultItems,
    detectDiscuzPageType,
    isDiscuzForumList,
    extractThreadRowMeta,
    extractSearchItemMeta,
    isNoiseImage,
    pickImageUrls,
    computeCoverCrop,
    sliceFirstPostRegion,
    detectBlockedOrLoginPage,
    extractPostImagesFromDocument,
    extractPostImagesFromHtml,
    pruneCacheEntries
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = forumPreviewCore;
}
