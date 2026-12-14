/* Discuz! 论坛桌面端帖子列表与搜索结果页预览图增强（原列表缩略图 + 悬停大图 / 卡片网格双模式切换） */
(() => {
  if (window !== window.top) return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (typeof forumPreviewCore === "undefined") return;
  const pageType = forumPreviewCore.detectDiscuzPageType(document);
  if (!pageType) return;

  const APPEARANCE_KEY = "quiet-play:appearance";
  const STYLE_ID = "quiet-play-fp-style";
  const TOOLBAR_ID = "quiet-play-fp-toolbar";
  const GRID_ID = "quiet-play-fp-grid";
  const OVERLAY_HOST_ID = "quiet-play-fp-overlay-host";

  /* 页面 HTML 拉取与图片解码双级并发控制（避免一次性并发过多拖慢渲染） */
  const MAX_HTML_CONCURRENCY = 2;
  const DISPATCH_STAGGER_MS = 100;
  const FETCH_TIMEOUT_MS = 15000;
  const MAX_IMG_CONCURRENCY = 4;
  const THUMB_CANVAS_CACHE_LIMIT = 180;

  /* 低清缩略图画布像素尺寸（体积小、解码快、滚动不卡顿） */
  const THUMB_SPEC_LIST = { width: 144, height: 102, bucket: "sm" };
  const THUMB_SPEC_GRID = { width: 320, height: 200, bucket: "md" };
  const THUMB_SPEC_FILM = { width: 120, height: 86, bucket: "sm" };

  const currentSite = forumPreviewCore.normalizeSite(location.hostname);
  const cacheStorageKey = forumPreviewCore.CACHE_PREFIX + location.origin;

  let settings = forumPreviewCore.normalizeSettings(forumPreviewCore.DEFAULT_SETTINGS);
  let appearance = "auto";
  let currentMode = "list";
  let siteEnabled = true;

  let threadListRoot = null;
  let originalListEl = null;
  let searchBoxEl = null;
  let toolbarEl = null;
  let gridEl = null;
  let overlayHost = null;
  let overlayShadow = null;
  let hoverBoxEl = null;
  let lightboxEl = null;

  const threads = new Map(); // tid -> state
  const threadOrder = []; // [tid, ...]
  const pendingQueue = []; // [tid, ...]
  const activeControllers = new Map(); // tid -> AbortController
  let inFlightCount = 0;
  let dispatchTimer = null;
  let backoffUntil = 0;
  let rateLimitNotice = "";

  /* 低清缩略图队列与离屏画布缓存（切换视图与来回滚屏零重复解码） */
  const imageJobs = [];
  let imageInFlight = 0;
  const thumbCanvasCache = new Map(); // `${bucket}:${url}` -> HTMLCanvasElement

  let sessionCache = {};
  let cacheSaveTimer = null;
  let intersectionObserver = null;
  let tableObserver = null;
  let scanRowsTimer = null;
  let scrollReprioritizeTimer = null;

  let hoverState = { tid: "", index: 0, anchorRect: null, hideTimer: null };
  let lightboxState = { open: false, tid: "", index: 0 };

  /* ---------- 本地会话缓存（返回或刷新页面秒出图） ---------- */
  function loadSessionCache() {
    try {
      const raw = sessionStorage.getItem(cacheStorageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return forumPreviewCore.pruneCacheEntries(parsed);
    } catch {
      return {};
    }
  }

  function scheduleSaveSessionCache() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(() => {
      try {
        sessionCache = forumPreviewCore.pruneCacheEntries(sessionCache);
        sessionStorage.setItem(cacheStorageKey, JSON.stringify(sessionCache));
      } catch {
        /* 空间满或受限时忽略 */
      }
    }, 400);
  }

  function resolveEffectiveTheme() {
    if (appearance === "dark" || appearance === "light") return appearance;
    try {
      if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
    } catch { /* 忽略 */ }
    return "light";
  }

  /* ---------- 低清画布缓存与首图优先分批加载 ---------- */
  function getCachedThumbCanvas(url, bucket) {
    const exactKey = `${bucket}:${url}`;
    if (thumbCanvasCache.has(exactKey)) {
      const hit = thumbCanvasCache.get(exactKey);
      thumbCanvasCache.delete(exactKey);
      thumbCanvasCache.set(exactKey, hit);
      return hit;
    }
    // 小尺寸缩略图可直接复用已缓存的中尺寸卡片画布，零网络请求
    if (bucket === "sm") {
      const mdKey = `md:${url}`;
      if (thumbCanvasCache.has(mdKey)) {
        return thumbCanvasCache.get(mdKey);
      }
    }
    return null;
  }

  function putCachedThumbCanvas(url, bucket, offscreenCanvas) {
    const key = `${bucket}:${url}`;
    if (thumbCanvasCache.has(key)) thumbCanvasCache.delete(key);
    thumbCanvasCache.set(key, offscreenCanvas);
    while (thumbCanvasCache.size > THUMB_CANVAS_CACHE_LIMIT) {
      const oldestKey = thumbCanvasCache.keys().next().value;
      thumbCanvasCache.delete(oldestKey);
    }
  }

  function blitToTargetCanvas(sourceCanvas, targetCanvas) {
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return false;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    const crop = forumPreviewCore.computeCoverCrop(
      sourceCanvas.width,
      sourceCanvas.height,
      targetCanvas.width,
      targetCanvas.height
    );
    ctx.drawImage(
      sourceCanvas,
      crop.sx, crop.sy, crop.sw, crop.sh,
      0, 0, targetCanvas.width, targetCanvas.height
    );
    return true;
  }

  function clearImageQueue() {
    imageJobs.length = 0;
  }

  function loadImageWithFallback(imgEntry, preferFull) {
    return new Promise((resolve, reject) => {
      const primary = preferFull ? (imgEntry.full || imgEntry.thumb) : (imgEntry.thumb || imgEntry.full);
      const secondary = preferFull ? imgEntry.thumb : imgEntry.full;
      if (!primary) {
        reject(new Error("empty_url"));
        return;
      }

      const img = new Image();
      img.decoding = "async";
      let stage = 0;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        img.onload = img.onerror = null;
        img.src = "";
        reject(new Error("timeout"));
      }, FETCH_TIMEOUT_MS);

      const finish = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.onload = img.onerror = null;
        if (ok) resolve(img);
        else {
          img.src = "";
          reject(err || new Error("load_error"));
        }
      };

      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) finish(true);
        else finish(false, new Error("zero_size"));
      };

      img.onerror = () => {
        if (stage === 0 && secondary && secondary !== primary) {
          stage = 1;
          img.src = secondary;
          return;
        }
        if (stage <= 1 && img.referrerPolicy !== "no-referrer") {
          stage = 2;
          img.referrerPolicy = "no-referrer";
          img.src = primary;
          return;
        }
        finish(false, new Error("error"));
      };

      img.src = primary;
    });
  }

  function enqueueThumbCanvas(job) {
    const cacheUrl = job.imgEntry.thumb || job.imgEntry.full;
    const cached = cacheUrl ? getCachedThumbCanvas(cacheUrl, job.spec.bucket) : null;
    if (cached && blitToTargetCanvas(cached, job.canvas)) {
      job.onDone?.();
      return;
    }

    const existing = imageJobs.findIndex(item => item.canvas === job.canvas);
    if (existing >= 0) imageJobs.splice(existing, 1);
    imageJobs.push(job);
    pumpImageQueue();
  }

  function computeJobPriority(job) {
    if (!job.canvas.isConnected) return Number.POSITIVE_INFINITY;
    const rect = job.container.getBoundingClientRect();
    const hasBox = rect.width > 0 && rect.height > 0;
    const inView = hasBox && rect.bottom >= -100 && rect.top <= window.innerHeight + 160;
    const viewPenalty = inView ? 0 : 1_000_000;
    // 先把可视区内每个帖子的第 1 张缩略图渲染出来，再补齐第 2、3 张
    const slotPenalty = (job.slotIndex || 0) * 10_000;
    const topScore = hasBox ? Math.max(0, Math.round(rect.top + 500)) : 5000;
    return viewPenalty + slotPenalty + topScore;
  }

  function pumpImageQueue() {
    while (imageInFlight < MAX_IMG_CONCURRENCY && imageJobs.length > 0) {
      // 清理已从 DOM 移除的过期任务
      for (let i = imageJobs.length - 1; i >= 0; i--) {
        if (!imageJobs[i].canvas.isConnected) imageJobs.splice(i, 1);
      }
      if (!imageJobs.length) return;

      let bestIdx = 0;
      let bestScore = computeJobPriority(imageJobs[0]);
      for (let i = 1; i < imageJobs.length; i++) {
        const score = computeJobPriority(imageJobs[i]);
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      const [job] = imageJobs.splice(bestIdx, 1);
      if (!job || !job.canvas.isConnected) continue;
      void runThumbCanvasJob(job);
    }
  }

  async function runThumbCanvasJob(job) {
    const cacheUrl = job.imgEntry.thumb || job.imgEntry.full;
    const cached = cacheUrl ? getCachedThumbCanvas(cacheUrl, job.spec.bucket) : null;
    if (cached && job.canvas.isConnected && blitToTargetCanvas(cached, job.canvas)) {
      job.onDone?.();
      pumpImageQueue();
      return;
    }

    imageInFlight++;
    let tempImg = null;
    try {
      tempImg = await loadImageWithFallback(job.imgEntry, false);
      if (typeof tempImg.decode === "function") {
        await tempImg.decode().catch(() => {});
      }
      const offscreen = document.createElement("canvas");
      offscreen.width = job.spec.width;
      offscreen.height = job.spec.height;
      const ctx = offscreen.getContext("2d");
      if (!ctx) throw new Error("no_2d_context");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "low";
      const crop = forumPreviewCore.computeCoverCrop(
        tempImg.naturalWidth,
        tempImg.naturalHeight,
        offscreen.width,
        offscreen.height
      );
      ctx.drawImage(
        tempImg,
        crop.sx, crop.sy, crop.sw, crop.sh,
        0, 0, offscreen.width, offscreen.height
      );
      if (cacheUrl) putCachedThumbCanvas(cacheUrl, job.spec.bucket, offscreen);

      if (job.canvas.isConnected) {
        blitToTargetCanvas(offscreen, job.canvas);
        job.onDone?.();
      }
    } catch {
      if (job.canvas.isConnected) {
        job.onError?.();
      }
    } finally {
      // 绘完低清缩略图后立刻释放高清原图引用，大幅降低内存与滚动卡顿
      if (tempImg) {
        tempImg.onload = tempImg.onerror = null;
        tempImg.src = "";
        tempImg = null;
      }
      imageInFlight = Math.max(0, imageInFlight - 1);
      if (imageJobs.length > 0) pumpImageQueue();
    }
  }

  /* ---------- 注入页面内样式（严格 .qp-fp-* 作用域，遵循晴空侧栏配色） ---------- */
  function ensurePageStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .qp-fp-scope {
        --qp-bg: #f5f7fc;
        --qp-surface: #ffffff;
        --qp-subtle: #f4f7fc;
        --qp-hover: #eaf1fc;
        --qp-ink: #17243f;
        --qp-ink-2: #425470;
        --qp-muted: #5e708b;
        --qp-line: #e0e7f2;
        --qp-line-strong: #c6d3e5;
        --qp-primary: #2462df;
        --qp-primary-fg: #ffffff;
        --qp-accent: #2969ed;
        --qp-accent-soft: rgb(37 99 235 / 0.1);
        --qp-warm: #b45309;
        --qp-warm-soft: rgb(180 83 9 / 0.1);
        --qp-danger: #dc2626;
        --qp-shadow-sm: 0 1px 2px rgb(24 24 27 / 0.05), 0 4px 12px rgb(24 24 27 / 0.04);
        --qp-shadow-md: 0 10px 26px rgb(24 24 27 / 0.1), 0 2px 6px rgb(24 24 27 / 0.05);
        --qp-font: "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
        font-family: var(--qp-font);
        box-sizing: border-box;
      }
      .qp-fp-scope *, .qp-fp-scope *::before, .qp-fp-scope *::after {
        box-sizing: border-box;
      }
      .qp-fp-scope[data-qp-theme="dark"] {
        --qp-bg: #141823;
        --qp-surface: #1d2534;
        --qp-subtle: #242e40;
        --qp-hover: #2b3750;
        --qp-ink: #eef3ff;
        --qp-ink-2: #d0dcf2;
        --qp-muted: #adbed7;
        --qp-line: rgb(255 255 255 / 0.1);
        --qp-line-strong: rgb(255 255 255 / 0.18);
        --qp-primary: #316be2;
        --qp-primary-fg: #ffffff;
        --qp-accent: #90b9ff;
        --qp-accent-soft: rgb(96 165 250 / 0.16);
        --qp-warm: #fbbf24;
        --qp-warm-soft: rgb(251 191 36 / 0.14);
        --qp-danger: #f87171;
        --qp-shadow-sm: 0 2px 8px rgb(0 0 0 / 0.34);
        --qp-shadow-md: 0 12px 28px rgb(0 0 0 / 0.5);
      }

      /* 顶部工具条 */
      #${TOOLBAR_ID} {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px 14px;
        margin: 8px 0 10px;
        padding: 9px 14px;
        border: 1px solid var(--qp-line);
        border-radius: 10px;
        background: var(--qp-surface);
        color: var(--qp-ink);
        box-shadow: var(--qp-shadow-sm);
        font-size: 13px;
        line-height: 1.4;
        text-align: left;
        white-space: normal;
      }
      #${TOOLBAR_ID}.is-off {
        padding: 7px 14px;
        background: var(--qp-bg);
      }
      .qp-fp-bar-left, .qp-fp-bar-right {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 10px;
      }
      .qp-fp-brand {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-weight: 600;
        color: var(--qp-ink);
        white-space: nowrap;
      }
      .qp-fp-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: var(--qp-accent);
        flex: none;
      }
      #${TOOLBAR_ID}.is-off .qp-fp-dot {
        background: var(--qp-muted);
      }
      .qp-fp-stats {
        font-size: 12px;
        color: var(--qp-muted);
        white-space: nowrap;
      }
      .qp-fp-stats.is-warn {
        color: var(--qp-warm);
      }

      /* 分段切换器 */
      .qp-fp-seg {
        display: inline-flex;
        align-items: center;
        padding: 2px;
        border-radius: 8px;
        background: var(--qp-subtle);
        border: 1px solid var(--qp-line);
        gap: 2px;
      }
      .qp-fp-seg button {
        appearance: none;
        border: 0;
        background: transparent;
        color: var(--qp-muted);
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        padding: 4px 10px;
        border-radius: 6px;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
      }
      .qp-fp-seg.is-compact button {
        padding: 4px 8px;
      }
      .qp-fp-seg button:hover {
        color: var(--qp-ink);
      }
      .qp-fp-seg button[aria-pressed="true"] {
        background: var(--qp-primary);
        color: var(--qp-primary-fg);
        box-shadow: 0 1px 2px rgb(0 0 0 / 0.14);
      }

      /* 轻量胶囊开关与操作按钮 */
      .qp-fp-pill {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 28px;
        padding: 0 10px;
        border-radius: 7px;
        border: 1px solid var(--qp-line);
        background: var(--qp-surface);
        color: var(--qp-ink-2);
        font-family: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .qp-fp-pill:hover {
        background: var(--qp-hover);
        border-color: var(--qp-line-strong);
        color: var(--qp-ink);
      }
      .qp-fp-pill[aria-pressed="true"] {
        background: var(--qp-accent-soft);
        border-color: var(--qp-accent);
        color: var(--qp-accent);
      }
      .qp-fp-pill.is-warn {
        border-color: var(--qp-warm);
        background: var(--qp-warm-soft);
        color: var(--qp-warm);
      }
      .qp-fp-pill[hidden], .qp-fp-seg[hidden] {
        display: none !important;
      }

      /* 隐藏原列表（切换到卡片网格时）、仅看有图筛选与搜索页宽度自适应 */
      .qp-fp-list-hidden {
        display: none !important;
      }
      .qp-fp-row-filtered {
        display: none !important;
      }
      .qp-fp-search-expanded {
        width: auto !important;
        max-width: 100% !important;
      }

      /* ===== 模式 1：原列表内嵌低清缩略图条 ===== */
      .qp-fp-strip {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px;
        margin: 6px 0 4px;
        padding: 0;
        min-height: 0;
        line-height: 1.4;
        text-align: left;
        white-space: normal;
        content-visibility: auto;
        contain-intrinsic-size: auto 70px;
      }
      .qp-fp-strip[hidden] {
        display: none !important;
      }
      .qp-fp-strip-loading {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 2px 8px;
        border-radius: 6px;
        background: var(--qp-subtle);
        color: var(--qp-muted);
        font-size: 11.5px;
      }
      .qp-fp-shimmer-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: var(--qp-accent);
        animation: qpFpPulse 1.1s ease-in-out infinite;
      }
      @keyframes qpFpPulse {
        0%, 100% { opacity: 0.35; transform: scale(0.85); }
        50% { opacity: 1; transform: scale(1.15); }
      }
      .qp-fp-thumb-btn {
        appearance: none;
        position: relative;
        width: 88px;
        height: 62px;
        padding: 0;
        border: 1px solid var(--qp-line);
        border-radius: 7px;
        overflow: hidden;
        background: var(--qp-subtle);
        cursor: zoom-in;
        flex: none;
        contain: layout paint;
        transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
      }
      .qp-fp-thumb-btn.is-pending {
        background: linear-gradient(90deg, var(--qp-subtle) 25%, var(--qp-hover) 50%, var(--qp-subtle) 75%);
        background-size: 200% 100%;
        animation: qpFpShimmer 1.35s ease infinite;
      }
      .qp-fp-thumb-btn:hover {
        transform: translateY(-1px);
        border-color: var(--qp-accent);
        box-shadow: 0 4px 12px rgb(0 0 0 / 0.14);
      }
      .qp-fp-thumb-btn canvas,
      .qp-fp-thumb-btn img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .qp-fp-thumb-btn.is-pending canvas {
        opacity: 0;
      }
      .qp-fp-thumb-btn.is-broken {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--qp-muted);
        font-size: 11px;
        animation: none;
      }
      .qp-fp-more-btn {
        appearance: none;
        height: 62px;
        min-width: 50px;
        padding: 0 10px;
        border: 1px dashed var(--qp-line-strong);
        border-radius: 7px;
        background: var(--qp-subtle);
        color: var(--qp-ink-2);
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .qp-fp-more-btn:hover {
        background: var(--qp-accent-soft);
        border-color: var(--qp-accent);
        color: var(--qp-accent);
      }
      .qp-fp-err-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 2px 8px;
        border-radius: 6px;
        background: var(--qp-warm-soft);
        color: var(--qp-warm);
        font-size: 11.5px;
      }
      .qp-fp-err-chip button {
        appearance: none;
        border: 0;
        background: transparent;
        color: var(--qp-accent);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        padding: 0 2px;
        text-decoration: underline;
      }

      /* ===== 模式 2：卡片网格视图 ===== */
      #${GRID_ID} {
        --qp-card-min: 268px;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(var(--qp-card-min), 1fr));
        gap: 14px;
        margin: 10px 0 16px;
        padding: 2px 0;
      }
      #${GRID_ID}[hidden] {
        display: none !important;
      }
      #${GRID_ID}[data-density="compact"] {
        --qp-card-min: 212px;
        gap: 11px;
      }
      #${GRID_ID}[data-density="standard"] {
        --qp-card-min: 268px;
        gap: 14px;
      }
      #${GRID_ID}[data-density="large"] {
        --qp-card-min: 344px;
        gap: 16px;
      }
      .qp-fp-grid-empty {
        grid-column: 1 / -1;
        padding: 36px 20px;
        text-align: center;
        border: 1px dashed var(--qp-line-strong);
        border-radius: 12px;
        background: var(--qp-surface);
        color: var(--qp-muted);
        font-size: 13px;
      }
      .qp-fp-grid-empty button {
        margin-left: 10px;
      }

      .qp-fp-card {
        display: flex;
        flex-direction: column;
        border: 1px solid var(--qp-line);
        border-radius: 11px;
        background: var(--qp-surface);
        overflow: hidden;
        box-shadow: var(--qp-shadow-sm);
        content-visibility: auto;
        contain-intrinsic-size: auto 256px;
        transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
      }
      .qp-fp-card[hidden] {
        display: none !important;
      }
      .qp-fp-card:hover {
        transform: translateY(-2px);
        border-color: var(--qp-line-strong);
        box-shadow: var(--qp-shadow-md);
      }
      .qp-fp-card-media {
        position: relative;
        aspect-ratio: 16 / 10;
        background: var(--qp-subtle);
        overflow: hidden;
        cursor: zoom-in;
        user-select: none;
        contain: layout paint;
      }
      .qp-fp-card-media.is-pending {
        background: linear-gradient(90deg, var(--qp-subtle) 25%, var(--qp-hover) 50%, var(--qp-subtle) 75%);
        background-size: 200% 100%;
        animation: qpFpShimmer 1.35s ease infinite;
      }
      .qp-fp-card-media.is-no-img {
        cursor: pointer;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 6px;
        color: var(--qp-muted);
        font-size: 12px;
        padding: 14px;
        text-align: center;
        animation: none;
      }
      .qp-fp-card-media canvas,
      .qp-fp-card-media img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
        transition: transform 0.25s ease;
      }
      .qp-fp-card-media.is-pending canvas {
        opacity: 0;
      }
      .qp-fp-card:hover .qp-fp-card-media canvas,
      .qp-fp-card:hover .qp-fp-card-media img {
        transform: scale(1.03);
      }
      .qp-fp-card-skeleton {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        color: var(--qp-muted);
        font-size: 12px;
        background: linear-gradient(90deg, var(--qp-subtle) 25%, var(--qp-hover) 50%, var(--qp-subtle) 75%);
        background-size: 200% 100%;
        animation: qpFpShimmer 1.4s ease infinite;
      }
      @keyframes qpFpShimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }
      .qp-fp-card-badge-cat,
      .qp-fp-card-badge-cnt {
        position: absolute;
        top: 8px;
        padding: 2px 7px;
        border-radius: 6px;
        background: rgb(16 16 18 / 0.74);
        color: #f4f4f5;
        font-size: 11px;
        font-weight: 500;
        backdrop-filter: blur(6px);
        max-width: 58%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        pointer-events: none;
      }
      .qp-fp-card-badge-cat { left: 8px; }
      .qp-fp-card-badge-cnt { right: 8px; }

      /* 卡片内切图箭头与进度条 */
      .qp-fp-card-nav {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        width: 28px;
        height: 28px;
        border-radius: 999px;
        border: 0;
        background: rgb(16 16 18 / 0.68);
        color: #ffffff;
        font-size: 16px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        transition: opacity 0.15s ease, background-color 0.15s ease;
      }
      .qp-fp-card-media:hover .qp-fp-card-nav {
        opacity: 1;
      }
      .qp-fp-card-nav:hover {
        background: rgb(16 16 18 / 0.9);
      }
      .qp-fp-card-nav.is-prev { left: 8px; }
      .qp-fp-card-nav.is-next { right: 8px; }

      .qp-fp-card-bars {
        position: absolute;
        left: 8px;
        right: 8px;
        bottom: 7px;
        display: flex;
        gap: 3px;
        pointer-events: auto;
      }
      .qp-fp-card-bars span {
        flex: 1;
        height: 4px;
        border-radius: 999px;
        background: rgb(255 255 255 / 0.42);
        cursor: pointer;
        transition: background-color 0.15s ease, transform 0.15s ease;
      }
      .qp-fp-card-bars span:hover {
        background: rgb(255 255 255 / 0.78);
        transform: scaleY(1.3);
      }
      .qp-fp-card-bars span.is-active {
        background: #ffffff;
      }

      .qp-fp-card-body {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 10px 12px 11px;
        flex: 1;
      }
      .qp-fp-card-title {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        color: var(--qp-ink) !important;
        font-size: 13.5px;
        font-weight: 550;
        line-height: 1.42;
        text-decoration: none !important;
        word-break: break-word;
      }
      .qp-fp-card-title:hover {
        color: var(--qp-accent) !important;
      }
      .qp-fp-card-title:visited {
        color: var(--qp-muted) !important;
      }
      .qp-fp-card-meta {
        margin-top: auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11.5px;
        color: var(--qp-muted);
      }
      .qp-fp-card-author {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .qp-fp-card-nums {
        flex: none;
        white-space: nowrap;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ---------- Shadow DOM 浮层（悬停大图 + 全屏多图灯箱） ---------- */
  function ensureOverlayHost() {
    if (overlayHost && overlayHost.isConnected) return;
    overlayHost = document.createElement("div");
    overlayHost.id = OVERLAY_HOST_ID;
    overlayHost.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483645;";
    overlayShadow = overlayHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host {
        font-family: "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
        color: #f4f4f5;
      }
      *, *::before, *::after { box-sizing: border-box; }
      [hidden] { display: none !important; }

      /* 悬停大图预览卡片 */
      .hover-box {
        position: fixed;
        pointer-events: none;
        display: flex;
        flex-direction: column;
        width: min(460px, 46vw);
        max-height: 82vh;
        border-radius: 12px;
        overflow: hidden;
        background: #141417;
        border: 1px solid rgb(255 255 255 / 0.14);
        box-shadow: 0 20px 50px rgb(0 0 0 / 0.45);
        z-index: 10;
      }
      .hover-stage {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #0b0b0d;
        min-height: 200px;
        max-height: 68vh;
        overflow: hidden;
      }
      .hover-stage img {
        display: block;
        max-width: 100%;
        max-height: 68vh;
        width: auto;
        height: auto;
        object-fit: contain;
        transition: opacity 0.14s ease;
      }
      .hover-loading {
        position: absolute;
        padding: 5px 10px;
        border-radius: 6px;
        background: rgb(24 24 28 / 0.84);
        color: #d4d4d8;
        font-size: 12px;
      }
      .hover-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 12px;
        background: #18181c;
        border-top: 1px solid rgb(255 255 255 / 0.08);
        font-size: 12px;
      }
      .hover-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: #f4f4f5;
        font-weight: 500;
      }
      .hover-meta {
        flex: none;
        color: #a1a1aa;
        font-size: 11.5px;
      }

      /* 全屏多图灯箱 */
      .lightbox {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        background: rgb(12 12 15 / 0.93);
        backdrop-filter: blur(10px);
        z-index: 20;
      }
      .lb-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        padding: 12px 18px;
        border-bottom: 1px solid rgb(255 255 255 / 0.1);
        background: rgb(18 18 22 / 0.85);
      }
      .lb-head-left {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }
      .lb-counter {
        flex: none;
        padding: 2px 8px;
        border-radius: 999px;
        background: rgb(255 255 255 / 0.12);
        color: #f4f4f5;
        font-size: 12px;
        font-weight: 600;
      }
      .lb-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 14px;
        font-weight: 500;
        color: #f4f4f5;
      }
      .lb-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: none;
      }
      .lb-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 32px;
        padding: 0 12px;
        border-radius: 8px;
        border: 1px solid rgb(255 255 255 / 0.16);
        background: rgb(255 255 255 / 0.08);
        color: #f4f4f5;
        font: inherit;
        font-size: 12.5px;
        font-weight: 500;
        text-decoration: none;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }
      .lb-btn:hover {
        background: rgb(255 255 255 / 0.16);
        border-color: rgb(255 255 255 / 0.28);
      }
      .lb-stage {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 18px 64px;
        overflow: hidden;
      }
      .lb-stage img {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        border-radius: 6px;
        box-shadow: 0 16px 48px rgb(0 0 0 / 0.55);
      }
      .lb-status {
        position: absolute;
        padding: 8px 14px;
        border-radius: 8px;
        background: rgb(24 24 28 / 0.85);
        color: #d4d4d8;
        font-size: 13px;
      }
      .lb-arrow {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        width: 44px;
        height: 44px;
        border-radius: 999px;
        border: 1px solid rgb(255 255 255 / 0.16);
        background: rgb(24 24 28 / 0.72);
        color: #ffffff;
        font-size: 24px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.15s ease, transform 0.15s ease;
      }
      .lb-arrow:hover {
        background: rgb(255 255 255 / 0.2);
        transform: translateY(-50%) scale(1.06);
      }
      .lb-arrow:disabled {
        opacity: 0.3;
        cursor: not-allowed;
      }
      .lb-arrow.is-prev { left: 16px; }
      .lb-arrow.is-next { right: 16px; }

      .lb-filmstrip {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 18px 14px;
        overflow-x: auto;
        border-top: 1px solid rgb(255 255 255 / 0.1);
        background: rgb(18 18 22 / 0.88);
      }
      .lb-thumb {
        appearance: none;
        width: 72px;
        height: 52px;
        padding: 0;
        border-radius: 6px;
        border: 2px solid transparent;
        overflow: hidden;
        background: #27272a;
        flex: none;
        cursor: pointer;
        opacity: 0.65;
        transition: opacity 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
      }
      .lb-thumb:hover {
        opacity: 0.92;
      }
      .lb-thumb.is-active {
        opacity: 1;
        border-color: #60a5fa;
        transform: translateY(-1px);
      }
      .lb-thumb canvas,
      .lb-thumb img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
    `;

    hoverBoxEl = document.createElement("div");
    hoverBoxEl.className = "hover-box";
    hoverBoxEl.hidden = true;
    hoverBoxEl.innerHTML = `
      <div class="hover-stage"><img alt=""><div class="hover-loading" hidden>正在加载预览…</div></div>
      <div class="hover-foot">
        <span class="hover-title"></span>
        <span class="hover-meta"></span>
      </div>
    `;

    lightboxEl = document.createElement("div");
    lightboxEl.className = "lightbox";
    lightboxEl.hidden = true;
    lightboxEl.innerHTML = `
      <div class="lb-head">
        <div class="lb-head-left">
          <span class="lb-counter"></span>
          <span class="lb-title"></span>
        </div>
        <div class="lb-actions">
          <a class="lb-btn lb-open-thread" target="_blank" rel="noopener noreferrer">打开原帖 ↗</a>
          <button type="button" class="lb-btn lb-close">关闭 (Esc)</button>
        </div>
      </div>
      <div class="lb-stage">
        <button type="button" class="lb-arrow is-prev" aria-label="上一张">‹</button>
        <img class="lb-main-img" alt="">
        <div class="lb-status" hidden></div>
        <button type="button" class="lb-arrow is-next" aria-label="下一张">›</button>
      </div>
      <div class="lb-filmstrip"></div>
    `;

    lightboxEl.querySelector(".lb-close").addEventListener("click", closeLightbox);
    lightboxEl.querySelector(".lb-arrow.is-prev").addEventListener("click", () => stepLightbox(-1));
    lightboxEl.querySelector(".lb-arrow.is-next").addEventListener("click", () => stepLightbox(1));
    lightboxEl.querySelector(".lb-stage").addEventListener("click", event => {
      if (event.target === event.currentTarget) closeLightbox();
    });

    overlayShadow.append(style, hoverBoxEl, lightboxEl);
    document.documentElement.appendChild(overlayHost);
  }

  /* 悬停大图与灯箱原图防破图兜底：依次尝试 full -> thumb -> no-referrer */
  function attachImageFallback(imgEl, imgEntry, preferFull, onFatal) {
    const primary = preferFull ? (imgEntry.full || imgEntry.thumb) : (imgEntry.thumb || imgEntry.full);
    const secondary = preferFull ? imgEntry.thumb : imgEntry.full;
    let stage = 0;

    imgEl.onerror = () => {
      if (stage === 0 && secondary && secondary !== primary) {
        stage = 1;
        imgEl.src = secondary;
        return;
      }
      if (stage <= 1 && imgEl.referrerPolicy !== "no-referrer") {
        stage = 2;
        imgEl.referrerPolicy = "no-referrer";
        imgEl.src = primary;
        return;
      }
      imgEl.onerror = null;
      onFatal?.();
    };
    imgEl.src = primary;
  }

  /* ---------- 悬停大图预览 ---------- */
  function positionHoverBox(rect) {
    if (!hoverBoxEl || !rect) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const boxW = Math.min(460, vw * 0.46);
    const estH = Math.min(440, vh * 0.72);
    const margin = 16;

    let left = rect.right + 14;
    if (left + boxW > vw - margin) {
      left = rect.left - boxW - 14;
    }
    if (left < margin) {
      left = Math.max(margin, vw - boxW - margin);
    }

    let top = rect.top - 40;
    if (top + estH > vh - margin) {
      top = vh - estH - margin;
    }
    if (top < margin) top = margin;

    hoverBoxEl.style.left = `${Math.round(left)}px`;
    hoverBoxEl.style.top = `${Math.round(top)}px`;
  }

  function showHoverPreview(tid, index, anchorEl) {
    if (!settings.hoverPreview || lightboxState.open) return;
    const item = threads.get(tid);
    if (!item || !item.images.length) return;
    ensureOverlayHost();
    clearTimeout(hoverState.hideTimer);

    const safeIdx = ((index % item.images.length) + item.images.length) % item.images.length;
    hoverState.tid = tid;
    hoverState.index = safeIdx;
    hoverState.anchorRect = anchorEl ? anchorEl.getBoundingClientRect() : hoverState.anchorRect;

    const imgEl = hoverBoxEl.querySelector(".hover-stage img");
    const loadingEl = hoverBoxEl.querySelector(".hover-loading");
    const titleEl = hoverBoxEl.querySelector(".hover-title");
    const metaEl = hoverBoxEl.querySelector(".hover-meta");

    const imgEntry = item.images[safeIdx];
    const targetSrc = imgEntry.full || imgEntry.thumb;
    if (imgEl.getAttribute("src") !== targetSrc) {
      imgEl.removeAttribute("src");
      imgEl.style.opacity = "0";
      loadingEl.textContent = "正在加载预览…";
      loadingEl.hidden = false;
    }
    imgEl.onload = () => {
      loadingEl.hidden = true;
      imgEl.style.opacity = "1";
    };
    attachImageFallback(imgEl, imgEntry, true, () => {
      loadingEl.textContent = "预览图加载失败";
      loadingEl.hidden = false;
    });
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      loadingEl.hidden = true;
      imgEl.style.opacity = "1";
    }
    titleEl.textContent = item.title;
    const total = Math.max(item.totalCount, item.images.length);
    const wheelHint = item.images.length > 1 ? " · 滚轮切图" : "";
    metaEl.textContent = `${safeIdx + 1} / ${total}${wheelHint}`;

    positionHoverBox(hoverState.anchorRect);
    hoverBoxEl.hidden = false;
  }

  function hideHoverPreview(delayMs = 80) {
    clearTimeout(hoverState.hideTimer);
    if (!hoverBoxEl) return;
    hoverState.hideTimer = setTimeout(() => {
      hoverBoxEl.hidden = true;
      hoverState.tid = "";
    }, delayMs);
  }

  /* ---------- 全屏多图灯箱 ---------- */
  function openLightbox(tid, index = 0) {
    const item = threads.get(tid);
    if (!item || !item.images.length) return;
    ensureOverlayHost();
    hideHoverPreview(0);

    lightboxState = {
      open: true,
      tid,
      index: Math.max(0, Math.min(item.images.length - 1, index))
    };

    const filmstrip = lightboxEl.querySelector(".lb-filmstrip");
    filmstrip.replaceChildren();
    item.images.forEach((imgEntry, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lb-thumb";
      btn.dataset.idx = String(idx);
      const cv = document.createElement("canvas");
      cv.width = THUMB_SPEC_FILM.width;
      cv.height = THUMB_SPEC_FILM.height;
      btn.appendChild(cv);
      btn.addEventListener("click", () => {
        lightboxState.index = idx;
        renderLightboxFrame();
      });
      filmstrip.appendChild(btn);
      enqueueThumbCanvas({
        canvas: cv,
        container: btn,
        imgEntry,
        spec: THUMB_SPEC_FILM,
        slotIndex: idx
      });
    });

    const openLink = lightboxEl.querySelector(".lb-open-thread");
    openLink.href = item.url;
    lightboxEl.querySelector(".lb-title").textContent = item.title;

    renderLightboxFrame();
    lightboxEl.hidden = false;
  }

  function renderLightboxFrame() {
    if (!lightboxState.open || !lightboxEl) return;
    const item = threads.get(lightboxState.tid);
    if (!item || !item.images.length) {
      closeLightbox();
      return;
    }
    const idx = lightboxState.index;
    const total = Math.max(item.totalCount, item.images.length);
    lightboxEl.querySelector(".lb-counter").textContent = `${idx + 1} / ${total}`;

    const prevBtn = lightboxEl.querySelector(".lb-arrow.is-prev");
    const nextBtn = lightboxEl.querySelector(".lb-arrow.is-next");
    prevBtn.disabled = item.images.length <= 1;
    nextBtn.disabled = item.images.length <= 1;

    const imgEl = lightboxEl.querySelector(".lb-main-img");
    const statusEl = lightboxEl.querySelector(".lb-status");
    statusEl.hidden = false;
    statusEl.textContent = "正在加载原图…";
    imgEl.style.opacity = "0.25";

    imgEl.onload = () => {
      statusEl.hidden = true;
      imgEl.style.opacity = "1";
    };
    attachImageFallback(imgEl, item.images[idx], true, () => {
      statusEl.hidden = false;
      statusEl.textContent = "原图加载失败，可点右上角打开原帖查看。";
      imgEl.style.opacity = "0";
    });
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      statusEl.hidden = true;
      imgEl.style.opacity = "1";
    }

    const thumbs = lightboxEl.querySelectorAll(".lb-thumb");
    thumbs.forEach((btn, i) => {
      const active = i === idx;
      btn.classList.toggle("is-active", active);
      if (active) btn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    });
  }

  function stepLightbox(delta) {
    if (!lightboxState.open) return;
    const item = threads.get(lightboxState.tid);
    if (!item || item.images.length <= 1) return;
    lightboxState.index = (lightboxState.index + delta + item.images.length) % item.images.length;
    renderLightboxFrame();
  }

  function closeLightbox() {
    lightboxState.open = false;
    if (lightboxEl) lightboxEl.hidden = true;
  }

  document.addEventListener("keydown", event => {
    if (!lightboxState.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeLightbox();
    } else if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") {
      event.preventDefault();
      stepLightbox(-1);
    } else if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") {
      event.preventDefault();
      stepLightbox(1);
    }
  });

  window.addEventListener("scroll", () => {
    if (hoverBoxEl && !hoverBoxEl.hidden) hideHoverPreview(0);
    if (imageJobs.length > 0) {
      clearTimeout(scrollReprioritizeTimer);
      scrollReprioritizeTimer = setTimeout(pumpImageQueue, 120);
    }
  }, { passive: true });

  /* ---------- 设置持久化 ---------- */
  async function persistSettings(nextSettings) {
    settings = forumPreviewCore.normalizeSettings(nextSettings);
    siteEnabled = forumPreviewCore.isSiteEnabled(settings, currentSite);
    currentMode = forumPreviewCore.effectiveModeForSite(settings, currentSite);
    try {
      await chrome.storage.local.set({ [forumPreviewCore.SETTINGS_KEY]: settings });
    } catch {
      /* 忽略存储失败 */
    }
  }

  /* ---------- 渲染单个帖子的列表低清缩略图条 ---------- */
  function ensureStripElement(item) {
    if (item.stripEl && item.stripEl.isConnected) return item.stripEl;
    const strip = document.createElement("div");
    strip.className = "qp-fp-strip qp-fp-scope";
    strip.dataset.qpTheme = resolveEffectiveTheme();
    strip.dataset.tid = item.tid;

    if (pageType === "search" && item.rowEl.tagName !== "TR") {
      const heading = item.rowEl.querySelector("h3, .xs3");
      if (heading) {
        heading.insertAdjacentElement("afterend", strip);
      } else {
        item.rowEl.appendChild(strip);
      }
    } else {
      const titleCell =
        item.rowEl.querySelector("th.common, th.new, th.lock, th") ||
        item.rowEl.querySelector("td");
      if (!titleCell) return null;
      titleCell.appendChild(strip);
    }
    item.stripEl = strip;
    return strip;
  }

  function renderItemStrip(item, force = false) {
    const strip = ensureStripElement(item);
    if (!strip) return;
    strip.dataset.qpTheme = resolveEffectiveTheme();

    if (!siteEnabled || currentMode !== "list") {
      strip.hidden = true;
      return;
    }

    const sig = `${item.status}|${item.images.length}|${item.totalCount}|${settings.maxThumbsPerRow}|${item.errorMsg}`;
    if (!force && strip.dataset.renderSig === sig && !strip.querySelector(".is-pending")) {
      strip.hidden = item.status === "idle" || (item.status === "empty" || (item.status === "ok" && !item.images.length));
      return;
    }
    strip.dataset.renderSig = sig;
    strip.replaceChildren();

    if (item.status === "idle") {
      strip.hidden = true;
      return;
    }
    if (item.status === "queued" || item.status === "loading") {
      strip.hidden = false;
      const chip = document.createElement("span");
      chip.className = "qp-fp-strip-loading";
      chip.innerHTML = '<span class="qp-fp-shimmer-dot"></span>正在读取预览图…';
      strip.appendChild(chip);
      return;
    }
    if (item.status === "error") {
      strip.hidden = false;
      const chip = document.createElement("span");
      chip.className = "qp-fp-err-chip";
      const txt = document.createElement("span");
      txt.textContent = item.errorMsg || "预览图加载失败";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.textContent = "重试";
      retryBtn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        retrySingleThread(item.tid);
      });
      chip.append(txt, retryBtn);
      strip.appendChild(chip);
      return;
    }
    if (item.status === "empty" || !item.images.length) {
      strip.hidden = true;
      return;
    }

    strip.hidden = false;
    const limit = settings.maxThumbsPerRow;
    const visibleImgs = item.images.slice(0, limit);
    visibleImgs.forEach((imgEntry, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "qp-fp-thumb-btn is-pending";
      btn.title = "点击打开多图灯箱预览";
      btn.dataset.thumbUrl = imgEntry.thumb || imgEntry.full;

      const cv = document.createElement("canvas");
      cv.width = THUMB_SPEC_LIST.width;
      cv.height = THUMB_SPEC_LIST.height;
      btn.appendChild(cv);

      btn.addEventListener("mouseenter", () => showHoverPreview(item.tid, idx, btn));
      btn.addEventListener("mouseleave", () => hideHoverPreview(80));
      btn.addEventListener("wheel", event => {
        if (!settings.hoverPreview || hoverState.tid !== item.tid || item.images.length <= 1) return;
        event.preventDefault();
        const nextIdx = hoverState.index + (event.deltaY > 0 ? 1 : -1);
        showHoverPreview(item.tid, nextIdx, btn);
      }, { passive: false });
      btn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        openLightbox(item.tid, idx);
      });

      strip.appendChild(btn);
      enqueueThumbCanvas({
        canvas: cv,
        container: btn,
        imgEntry,
        spec: THUMB_SPEC_LIST,
        slotIndex: idx,
        onDone: () => btn.classList.remove("is-pending"),
        onError: () => {
          btn.classList.remove("is-pending");
          btn.classList.add("is-broken");
          btn.replaceChildren("图裂");
        }
      });
    });

    const total = Math.max(item.totalCount, item.images.length);
    const remaining = total - visibleImgs.length;
    if (remaining > 0) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "qp-fp-more-btn";
      moreBtn.textContent = `+${remaining}`;
      moreBtn.title = `共 ${total} 张图片，点击在灯箱中查看全部`;
      moreBtn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        openLightbox(item.tid, visibleImgs.length < item.images.length ? visibleImgs.length : 0);
      });
      strip.appendChild(moreBtn);
    }
  }

  /* ---------- 渲染单个帖子的低清卡片网格项 ---------- */
  function ensureCardElement(item) {
    if (item.cardEl && item.cardEl.isConnected) return item.cardEl;
    if (!gridEl) return null;
    const card = document.createElement("article");
    card.className = "qp-fp-card";
    card.dataset.tid = item.tid;

    const media = document.createElement("div");
    media.className = "qp-fp-card-media";

    const body = document.createElement("div");
    body.className = "qp-fp-card-body";

    const titleLink = document.createElement("a");
    titleLink.className = "qp-fp-card-title";
    titleLink.href = item.url;
    titleLink.target = "_blank";
    titleLink.rel = "noopener noreferrer";
    titleLink.textContent = item.title;
    titleLink.title = item.title;

    const meta = document.createElement("div");
    meta.className = "qp-fp-card-meta";
    const authorSpan = document.createElement("span");
    authorSpan.className = "qp-fp-card-author";
    authorSpan.textContent = [item.author, item.date].filter(Boolean).join(" · ") || "匿名";
    const numSpan = document.createElement("span");
    numSpan.className = "qp-fp-card-nums";
    const numParts = [];
    if (item.replies) numParts.push(`${item.replies} 回`);
    if (item.views) numParts.push(`${item.views} 阅`);
    numSpan.textContent = numParts.join(" · ");
    meta.append(authorSpan, numSpan);

    body.append(titleLink, meta);
    card.append(media, body);
    gridEl.appendChild(card);
    item.cardEl = card;
    return card;
  }

  function renderItemCard(item, force = false) {
    const card = ensureCardElement(item);
    if (!card) return;
    const sig = `${item.status}|${item.activeIndex || 0}|${item.images.length}|${item.totalCount}|${item.errorMsg}`;
    if (!force && card.dataset.renderSig === sig && !card.querySelector(".qp-fp-card-media.is-pending")) return;
    card.dataset.renderSig = sig;

    const media = card.querySelector(".qp-fp-card-media");
    media.classList.remove("is-no-img", "is-pending");
    media.replaceChildren();
    media.onclick = null;

    if (item.category) {
      const catBadge = document.createElement("span");
      catBadge.className = "qp-fp-card-badge-cat";
      catBadge.textContent = item.category;
      media.appendChild(catBadge);
    }

    if (item.status === "idle" || item.status === "queued" || item.status === "loading") {
      const skel = document.createElement("div");
      skel.className = "qp-fp-card-skeleton";
      skel.innerHTML = item.status === "loading"
        ? '<span class="qp-fp-shimmer-dot"></span>加载预览中…'
        : "等待加载预览…";
      media.appendChild(skel);
      media.onclick = () => {
        if (item.status === "idle") enqueueThread(item.tid, true);
      };
      return;
    }

    if (item.status === "error") {
      media.classList.add("is-no-img");
      const msg = document.createElement("div");
      msg.textContent = item.errorMsg || "预览图加载失败";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "qp-fp-pill is-warn";
      retry.textContent = "重新加载";
      retry.addEventListener("click", event => {
        event.stopPropagation();
        retrySingleThread(item.tid);
      });
      media.append(msg, retry);
      return;
    }

    if (item.status === "empty" || !item.images.length) {
      media.classList.add("is-no-img");
      const emptyLabel = document.createElement("span");
      emptyLabel.textContent = "纯文字帖（无正文图片）";
      media.appendChild(emptyLabel);
      media.onclick = () => window.open(item.url, "_blank", "noopener,noreferrer");
      return;
    }

    const activeIdx = Math.max(0, Math.min(item.images.length - 1, item.activeIndex || 0));
    item.activeIndex = activeIdx;

    media.classList.add("is-pending");
    const cv = document.createElement("canvas");
    cv.width = THUMB_SPEC_GRID.width;
    cv.height = THUMB_SPEC_GRID.height;
    media.appendChild(cv);

    const total = Math.max(item.totalCount, item.images.length);
    const cntBadge = document.createElement("span");
    cntBadge.className = "qp-fp-card-badge-cnt";
    cntBadge.textContent = item.images.length > 1 ? `${activeIdx + 1}/${total} 图` : `${total} 图`;
    media.appendChild(cntBadge);

    if (item.images.length > 1) {
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "qp-fp-card-nav is-prev";
      prevBtn.textContent = "‹";
      prevBtn.title = "上一张预览图";
      prevBtn.addEventListener("click", event => {
        event.stopPropagation();
        item.activeIndex = (item.activeIndex - 1 + item.images.length) % item.images.length;
        renderItemCard(item, true);
      });

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "qp-fp-card-nav is-next";
      nextBtn.textContent = "›";
      nextBtn.title = "下一张预览图";
      nextBtn.addEventListener("click", event => {
        event.stopPropagation();
        item.activeIndex = (item.activeIndex + 1) % item.images.length;
        renderItemCard(item, true);
      });

      const bars = document.createElement("div");
      bars.className = "qp-fp-card-bars";
      const barCount = Math.min(item.images.length, 6);
      for (let i = 0; i < barCount; i++) {
        const seg = document.createElement("span");
        if (i === activeIdx) seg.classList.add("is-active");
        seg.addEventListener("mouseenter", () => {
          if (item.activeIndex !== i) {
            item.activeIndex = i;
            renderItemCard(item, true);
          }
        });
        seg.addEventListener("click", event => {
          event.stopPropagation();
          item.activeIndex = i;
          renderItemCard(item, true);
        });
        bars.appendChild(seg);
      }

      media.append(prevBtn, nextBtn, bars);
    }

    media.onclick = () => openLightbox(item.tid, item.activeIndex || 0);

    enqueueThumbCanvas({
      canvas: cv,
      container: media,
      imgEntry: item.images[activeIdx],
      spec: THUMB_SPEC_GRID,
      slotIndex: 0,
      onDone: () => media.classList.remove("is-pending"),
      onError: () => {
        media.classList.remove("is-pending");
        media.classList.add("is-no-img");
        cv.remove();
        const errSpan = document.createElement("span");
        errSpan.textContent = "封面加载失败，点击看灯箱或原帖";
        media.appendChild(errSpan);
      }
    });
  }

  /* ---------- 应用筛选与整体布局 ---------- */
  function applyFilterAndVisibility() {
    let hiddenByFilter = 0;
    let visibleCards = 0;

    for (const tid of threadOrder) {
      const item = threads.get(tid);
      if (!item) continue;
      const shouldHide =
        siteEnabled &&
        currentMode !== "off" &&
        settings.onlyWithImages &&
        item.status === "empty";

      if (shouldHide) hiddenByFilter++;
      item.rowEl.classList.toggle("qp-fp-row-filtered", shouldHide && currentMode === "list");
      if (item.cardEl) {
        item.cardEl.hidden = shouldHide;
        if (!shouldHide) visibleCards++;
      }
    }

    if (gridEl) {
      const oldEmpty = gridEl.querySelector(".qp-fp-grid-empty");
      if (oldEmpty) oldEmpty.remove();
      if (siteEnabled && currentMode === "grid" && visibleCards === 0 && threadOrder.length > 0) {
        const emptyBox = document.createElement("div");
        emptyBox.className = "qp-fp-grid-empty";
        emptyBox.textContent = `当前页已筛选隐藏 ${hiddenByFilter} 条无图帖子。`;
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "qp-fp-pill";
        resetBtn.textContent = "显示全部帖子";
        resetBtn.addEventListener("click", () => {
          void persistSettings({ ...settings, onlyWithImages: false }).then(applyAllUI);
        });
        emptyBox.appendChild(resetBtn);
        gridEl.appendChild(emptyBox);
      }
    }
    return hiddenByFilter;
  }

  function updateToolbarStatus() {
    if (!toolbarEl) return;
    const total = threadOrder.length;
    let loaded = 0;
    let withImages = 0;
    let failed = 0;
    let idle = 0;

    for (const tid of threadOrder) {
      const item = threads.get(tid);
      if (!item) continue;
      if (item.status === "ok") {
        loaded++;
        withImages++;
      } else if (item.status === "empty") {
        loaded++;
      } else if (item.status === "error") {
        failed++;
      } else if (item.status === "idle") {
        idle++;
      }
    }

    const statsEl = toolbarEl.querySelector(".qp-fp-stats");
    const retryBtn = toolbarEl.querySelector('[data-fp-act="retry"]');
    const loadAllBtn = toolbarEl.querySelector('[data-fp-act="load-all"]');

    if (currentMode === "off") {
      statsEl.className = "qp-fp-stats";
      statsEl.textContent = `已识别 ${total} 条帖子 · 点击右侧切回预览模式`;
    } else if (rateLimitNotice) {
      statsEl.className = "qp-fp-stats is-warn";
      statsEl.textContent = rateLimitNotice;
    } else {
      statsEl.className = "qp-fp-stats";
      const suffix = failed > 0 ? ` · 失败 ${failed}` : "";
      const busy = inFlightCount > 0 ? "（加载中…）" : "";
      statsEl.textContent = `已加载 ${loaded}/${total} · 有图 ${withImages}${suffix}${busy}`;
    }

    retryBtn.hidden = currentMode === "off" || failed === 0;
    if (failed > 0) retryBtn.textContent = `重试失败 (${failed})`;

    loadAllBtn.hidden = currentMode === "off" || idle === 0;
    if (idle > 0) loadAllBtn.textContent = `加载本页全部 (${idle})`;
  }

  /* ---------- 构建顶部极简工具条与卡片容器 ---------- */
  function ensureToolbarAndGrid() {
    ensurePageStyles();
    let anchorParent = null;
    let insertBeforeNode = null;

    if (pageType === "search") {
      if (!originalListEl || !originalListEl.isConnected) {
        const firstItem = forumPreviewCore.querySearchResultItems(document)[0];
        originalListEl = firstItem?.closest("ul, ol, table") || firstItem?.parentElement || document.querySelector(".slst ul, #threadlist ul");
      }
      if (!originalListEl) return;
      searchBoxEl = originalListEl.closest(".slst");
      threadListRoot = searchBoxEl || originalListEl.parentElement;
      anchorParent = originalListEl.parentElement;
      insertBeforeNode = originalListEl;
    } else {
      if (!originalListEl || !originalListEl.isConnected) {
        originalListEl = document.querySelector("#threadlisttableid") ||
          document.querySelector('tbody[id^="normalthread_"]')?.closest("table");
      }
      if (!threadListRoot || !threadListRoot.isConnected) {
        threadListRoot = document.querySelector("#threadlist") || originalListEl?.parentElement;
      }
      if (!originalListEl || !threadListRoot) return;
      anchorParent = originalListEl.closest("form")?.parentElement || originalListEl.parentElement;
      insertBeforeNode = originalListEl.closest("form") || originalListEl;
    }
    if (!anchorParent || !insertBeforeNode) return;

    if (!toolbarEl || !toolbarEl.isConnected) {
      toolbarEl = document.createElement("div");
      toolbarEl.id = TOOLBAR_ID;
      toolbarEl.className = "qp-fp-scope";
      toolbarEl.innerHTML = `
        <div class="qp-fp-bar-left">
          <span class="qp-fp-brand"><span class="qp-fp-dot" aria-hidden="true"></span>帖子预览</span>
          <div class="qp-fp-seg" role="group" aria-label="预览视图模式" data-fp-group="mode">
            <button type="button" data-fp-mode="off">原版列表</button>
            <button type="button" data-fp-mode="list">列表缩略图</button>
            <button type="button" data-fp-mode="grid">卡片网格</button>
          </div>
          <span class="qp-fp-stats">正在初始化…</span>
        </div>
        <div class="qp-fp-bar-right">
          <div class="qp-fp-seg is-compact" role="group" aria-label="每帖预览数量" data-fp-group="thumbs" title="列表模式下每帖展示的低清缩略图数量">
            <button type="button" data-fp-thumbs="1">1图</button>
            <button type="button" data-fp-thumbs="3">3图</button>
            <button type="button" data-fp-thumbs="5">5图</button>
          </div>
          <div class="qp-fp-seg is-compact" role="group" aria-label="卡片尺寸" data-fp-group="density">
            <button type="button" data-fp-density="compact">紧凑</button>
            <button type="button" data-fp-density="standard">标准</button>
            <button type="button" data-fp-density="large">大图</button>
          </div>
          <button type="button" class="qp-fp-pill" data-fp-toggle="onlyWithImages">仅看有图</button>
          <button type="button" class="qp-fp-pill" data-fp-toggle="hoverPreview">悬停大图</button>
          <button type="button" class="qp-fp-pill" data-fp-act="load-all" hidden>加载本页全部</button>
          <button type="button" class="qp-fp-pill is-warn" data-fp-act="retry" hidden>重试失败</button>
          <button type="button" class="qp-fp-pill" data-fp-act="refresh" title="清除本页预览缓存并重新拉取">刷新预览</button>
        </div>
      `;

      toolbarEl.addEventListener("click", event => {
        const modeBtn = event.target.closest("button[data-fp-mode]");
        if (modeBtn) {
          const nextMode = modeBtn.dataset.fpMode;
          const next = forumPreviewCore.setSiteViewMode(settings, currentSite, nextMode);
          clearImageQueue();
          void persistSettings(next).then(() => {
            applyAllUI();
            if (currentMode !== "off") observeAllTargets();
          });
          return;
        }

        const thumbsBtn = event.target.closest("button[data-fp-thumbs]");
        if (thumbsBtn) {
          const count = Number(thumbsBtn.dataset.fpThumbs);
          clearImageQueue();
          void persistSettings({ ...settings, maxThumbsPerRow: count }).then(applyAllUI);
          return;
        }

        const densityBtn = event.target.closest("button[data-fp-density]");
        if (densityBtn) {
          void persistSettings({ ...settings, cardDensity: densityBtn.dataset.fpDensity }).then(applyAllUI);
          return;
        }

        const toggleBtn = event.target.closest("button[data-fp-toggle]");
        if (toggleBtn) {
          const field = toggleBtn.dataset.fpToggle;
          void persistSettings({ ...settings, [field]: !settings[field] }).then(applyAllUI);
          return;
        }

        const actBtn = event.target.closest("button[data-fp-act]");
        if (!actBtn) return;
        const act = actBtn.dataset.fpAct;
        if (act === "load-all") {
          for (const tid of threadOrder) {
            const item = threads.get(tid);
            if (item && item.status === "idle") enqueueThread(tid, false);
          }
          updateToolbarStatus();
        } else if (act === "retry") {
          for (const tid of threadOrder) {
            const item = threads.get(tid);
            if (item && item.status === "error") retrySingleThread(tid);
          }
        } else if (act === "refresh") {
          refreshCurrentPage();
        }
      });

      anchorParent.insertBefore(toolbarEl, insertBeforeNode);
    }

    if (!gridEl || !gridEl.isConnected) {
      gridEl = document.createElement("div");
      gridEl.id = GRID_ID;
      gridEl.className = "qp-fp-scope";
      gridEl.hidden = true;
      toolbarEl.insertAdjacentElement("afterend", gridEl);
    }
  }

  function applyAllUI() {
    ensureToolbarAndGrid();
    if (!toolbarEl || !gridEl || !originalListEl) return;
    const theme = resolveEffectiveTheme();
    toolbarEl.dataset.qpTheme = theme;
    gridEl.dataset.qpTheme = theme;

    if (!siteEnabled) {
      cancelAllPending();
      clearImageQueue();
      hideHoverPreview(0);
      closeLightbox();
      toolbarEl.hidden = true;
      gridEl.hidden = true;
      originalListEl.classList.remove("qp-fp-list-hidden");
      searchBoxEl?.classList.remove("qp-fp-search-expanded");
      for (const tid of threadOrder) {
        const item = threads.get(tid);
        if (!item) continue;
        if (item.stripEl) item.stripEl.hidden = true;
        item.rowEl.classList.remove("qp-fp-row-filtered");
      }
      return;
    }

    toolbarEl.hidden = false;
    toolbarEl.classList.toggle("is-off", currentMode === "off");
    searchBoxEl?.classList.toggle("qp-fp-search-expanded", currentMode !== "off");

    for (const btn of toolbarEl.querySelectorAll("button[data-fp-mode]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.fpMode === currentMode));
    }
    for (const btn of toolbarEl.querySelectorAll("button[data-fp-thumbs]")) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.fpThumbs) === settings.maxThumbsPerRow));
    }
    for (const btn of toolbarEl.querySelectorAll("button[data-fp-density]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.fpDensity === settings.cardDensity));
    }

    const thumbsGroup = toolbarEl.querySelector('[data-fp-group="thumbs"]');
    thumbsGroup.hidden = currentMode !== "list";

    const densityGroup = toolbarEl.querySelector('[data-fp-group="density"]');
    densityGroup.hidden = currentMode !== "grid";

    const onlyBtn = toolbarEl.querySelector('[data-fp-toggle="onlyWithImages"]');
    onlyBtn.hidden = currentMode === "off";
    onlyBtn.setAttribute("aria-pressed", String(Boolean(settings.onlyWithImages)));

    const hoverBtn = toolbarEl.querySelector('[data-fp-toggle="hoverPreview"]');
    hoverBtn.hidden = currentMode !== "list";
    hoverBtn.setAttribute("aria-pressed", String(Boolean(settings.hoverPreview)));

    const refreshBtn = toolbarEl.querySelector('[data-fp-act="refresh"]');
    refreshBtn.hidden = currentMode === "off";

    if (currentMode === "off") {
      cancelAllPending();
      clearImageQueue();
      hideHoverPreview(0);
      gridEl.hidden = true;
      originalListEl.classList.remove("qp-fp-list-hidden");
      for (const tid of threadOrder) {
        const item = threads.get(tid);
        if (!item) continue;
        if (item.stripEl) item.stripEl.hidden = true;
        item.rowEl.classList.remove("qp-fp-row-filtered");
      }
    } else if (currentMode === "list") {
      gridEl.hidden = true;
      originalListEl.classList.remove("qp-fp-list-hidden");
      for (const tid of threadOrder) {
        const item = threads.get(tid);
        if (item) renderItemStrip(item);
      }
    } else if (currentMode === "grid") {
      hideHoverPreview(0);
      gridEl.hidden = false;
      gridEl.dataset.density = settings.cardDensity;
      originalListEl.classList.add("qp-fp-list-hidden");
      for (const tid of threadOrder) {
        const item = threads.get(tid);
        if (item) {
          if (item.stripEl) item.stripEl.hidden = true;
          renderItemCard(item);
        }
      }
    }

    applyFilterAndVisibility();
    updateToolbarStatus();
  }

  /* ---------- 请求队列、可视区优先与限流退避 ---------- */
  function enqueueThread(tid, prioritize = false) {
    if (!siteEnabled || currentMode === "off") return;
    const item = threads.get(tid);
    if (!item) return;
    if (item.status === "ok" || item.status === "empty" || item.status === "loading") return;

    const existingIdx = pendingQueue.indexOf(tid);
    if (existingIdx >= 0) {
      if (prioritize && existingIdx > 0) {
        pendingQueue.splice(existingIdx, 1);
        pendingQueue.unshift(tid);
      }
      return;
    }

    item.status = "queued";
    if (prioritize) pendingQueue.unshift(tid);
    else pendingQueue.push(tid);

    if (currentMode === "list") renderItemStrip(item);
    else if (currentMode === "grid") renderItemCard(item);
    scheduleDispatch();
  }

  function retrySingleThread(tid) {
    const item = threads.get(tid);
    if (!item) return;
    delete sessionCache[tid];
    item.status = "idle";
    item.errorMsg = "";
    rateLimitNotice = "";
    enqueueThread(tid, true);
    updateToolbarStatus();
  }

  function cancelAllPending() {
    pendingQueue.length = 0;
    clearTimeout(dispatchTimer);
    dispatchTimer = null;
    for (const [tid, ctrl] of activeControllers.entries()) {
      ctrl.abort();
      const item = threads.get(tid);
      if (item && item.status === "loading") item.status = "idle";
    }
    activeControllers.clear();
    inFlightCount = 0;
    for (const tid of threadOrder) {
      const item = threads.get(tid);
      if (item && item.status === "queued") item.status = "idle";
    }
  }

  function refreshCurrentPage() {
    cancelAllPending();
    clearImageQueue();
    thumbCanvasCache.clear();
    rateLimitNotice = "";
    backoffUntil = 0;
    for (const tid of threadOrder) {
      delete sessionCache[tid];
      const item = threads.get(tid);
      if (!item) continue;
      item.status = "idle";
      item.images = [];
      item.totalCount = 0;
      item.errorMsg = "";
      item.activeIndex = 0;
      if (item.stripEl) delete item.stripEl.dataset.renderSig;
      if (item.cardEl) delete item.cardEl.dataset.renderSig;
    }
    scheduleSaveSessionCache();
    applyAllUI();
    observeAllTargets();
  }

  function scheduleDispatch(extraDelay = 0) {
    if (dispatchTimer) return;
    const now = Date.now();
    const waitMs = Math.max(extraDelay, backoffUntil - now);
    dispatchTimer = setTimeout(() => {
      dispatchTimer = null;
      pumpQueue();
    }, Math.max(0, waitMs));
  }

  function pumpQueue() {
    if (!siteEnabled || currentMode === "off") return;
    const now = Date.now();
    if (now < backoffUntil) {
      scheduleDispatch(backoffUntil - now);
      return;
    }
    if (inFlightCount >= MAX_HTML_CONCURRENCY || pendingQueue.length === 0) {
      updateToolbarStatus();
      return;
    }

    const tid = pendingQueue.shift();
    const item = threads.get(tid);
    if (!item || (item.status !== "queued" && item.status !== "idle")) {
      pumpQueue();
      return;
    }

    void fetchThreadPreview(item);
    if (inFlightCount < MAX_HTML_CONCURRENCY && pendingQueue.length > 0) {
      scheduleDispatch(DISPATCH_STAGGER_MS);
    }
  }

  async function fetchThreadPreview(item) {
    const controller = new AbortController();
    activeControllers.set(item.tid, controller);
    inFlightCount++;
    item.status = "loading";
    item.errorMsg = "";
    if (currentMode === "list") renderItemStrip(item);
    else if (currentMode === "grid") renderItemCard(item);
    updateToolbarStatus();

    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(item.url, {
        credentials: "include",
        signal: controller.signal
      });

      if (res.status === 429 || res.status === 503) {
        backoffUntil = Date.now() + 5000;
        rateLimitNotice = `站点请求较频繁（HTTP ${res.status}），已自动放缓`;
        item.status = "error";
        item.errorMsg = `请求受限（HTTP ${res.status}）`;
        return;
      }
      if (!res.ok) {
        item.status = "error";
        item.errorMsg = `加载失败（HTTP ${res.status}）`;
        return;
      }

      const html = await res.text();
      const parsed = forumPreviewCore.extractPostImagesFromHtml(html, item.url);

      if (parsed.status === "blocked") {
        if (parsed.reason === "challenge") {
          backoffUntil = Date.now() + 6000;
          rateLimitNotice = "触发站点安全校验，已暂缓拉取";
          item.errorMsg = "触发站点校验";
        } else {
          item.errorMsg = "需要登录或暂无权限";
        }
        item.status = "error";
        return;
      }

      rateLimitNotice = "";
      item.status = parsed.status; // "ok" or "empty"
      item.images = parsed.images;
      item.totalCount = parsed.totalCount;
      item.activeIndex = 0;

      sessionCache[item.tid] = {
        status: item.status,
        images: item.images,
        totalCount: item.totalCount,
        savedAt: Date.now()
      };
      scheduleSaveSessionCache();
    } catch (error) {
      if (error?.name === "AbortError") {
        if (!siteEnabled || currentMode === "off") return;
        item.status = "error";
        item.errorMsg = "请求超时";
      } else {
        item.status = "error";
        item.errorMsg = "网络异常";
      }
    } finally {
      clearTimeout(timeoutId);
      activeControllers.delete(item.tid);
      inFlightCount = Math.max(0, inFlightCount - 1);

      if (siteEnabled && currentMode !== "off") {
        if (currentMode === "list") renderItemStrip(item);
        else if (currentMode === "grid") renderItemCard(item);
        applyFilterAndVisibility();
        updateToolbarStatus();
        if (pendingQueue.length > 0) scheduleDispatch(DISPATCH_STAGGER_MS);
      }
    }
  }

  /* ---------- 扫描帖子行与可视区域观察 ---------- */
  function scanThreadRows() {
    const rows = pageType === "search"
      ? forumPreviewCore.querySearchResultItems(document)
      : [...document.querySelectorAll('tbody[id^="normalthread_"]')];
    let added = false;
    for (const rowEl of rows) {
      const meta = pageType === "search"
        ? forumPreviewCore.extractSearchItemMeta(rowEl, location.href)
        : forumPreviewCore.extractThreadRowMeta(rowEl, location.href);
      if (!meta) continue;
      if (threads.has(meta.tid)) {
        threads.get(meta.tid).rowEl = rowEl;
        continue;
      }

      const cached = sessionCache[meta.tid];
      const item = {
        ...meta,
        rowEl,
        stripEl: null,
        cardEl: null,
        status: cached ? cached.status : "idle",
        images: cached && Array.isArray(cached.images) ? cached.images : [],
        totalCount: cached ? Number(cached.totalCount) || 0 : 0,
        errorMsg: "",
        activeIndex: 0
      };
      threads.set(meta.tid, item);
      threadOrder.push(meta.tid);
      added = true;
    }
    return added;
  }

  function observeAllTargets() {
    if (intersectionObserver) intersectionObserver.disconnect();
    if (!siteEnabled || currentMode === "off") return;

    intersectionObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const tid = entry.target.dataset.qpObserveTid;
        if (!tid) continue;
        const item = threads.get(tid);
        if (item && item.status === "idle") {
          enqueueThread(tid, true);
        }
      }
    }, { rootMargin: "160px 0px 220px 0px", threshold: 0.01 });

    for (const tid of threadOrder) {
      const item = threads.get(tid);
      if (!item || item.status === "ok" || item.status === "empty") continue;
      const target = currentMode === "grid" ? item.cardEl : item.rowEl;
      if (!target) continue;
      target.dataset.qpObserveTid = tid;
      intersectionObserver.observe(target);
    }
  }

  function setupDynamicRowObserver() {
    if (tableObserver || !originalListEl) return;
    tableObserver = new MutationObserver(() => {
      clearTimeout(scanRowsTimer);
      scanRowsTimer = setTimeout(() => {
        if (scanThreadRows()) {
          applyAllUI();
          observeAllTargets();
        }
      }, 220);
    });
    tableObserver.observe(originalListEl, { childList: true });
  }

  /* ---------- 与弹窗和存储双向同步 ---------- */
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let shouldRefreshUI = false;
    let modeChanged = false;

    if (changes[APPEARANCE_KEY]) {
      appearance = changes[APPEARANCE_KEY].newValue || "auto";
      shouldRefreshUI = true;
    }
    if (changes[forumPreviewCore.SETTINGS_KEY]) {
      const prevMode = currentMode;
      const prevEnabled = siteEnabled;
      settings = forumPreviewCore.normalizeSettings(changes[forumPreviewCore.SETTINGS_KEY].newValue);
      siteEnabled = forumPreviewCore.isSiteEnabled(settings, currentSite);
      currentMode = forumPreviewCore.effectiveModeForSite(settings, currentSite);
      shouldRefreshUI = true;
      modeChanged = prevMode !== currentMode || prevEnabled !== siteEnabled;
    }

    if (shouldRefreshUI) {
      applyAllUI();
      if (modeChanged && siteEnabled && currentMode !== "off") {
        observeAllTargets();
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === "quiet-play:forum-preview-status") {
      respond({
        ok: true,
        isForumList: true,
        pageType,
        site: currentSite,
        enabled: siteEnabled,
        mode: currentMode,
        totalRows: threadOrder.length
      });
    }
  });

  /* ---------- 启动入口 ---------- */
  async function init() {
    sessionCache = loadSessionCache();
    try {
      const stored = await chrome.storage.local.get([forumPreviewCore.SETTINGS_KEY, APPEARANCE_KEY]);
      const rawSettings = stored[forumPreviewCore.SETTINGS_KEY];
      settings = forumPreviewCore.normalizeSettings(rawSettings);
      appearance = stored[APPEARANCE_KEY] || "auto";
      // 若存储为 v1 旧结构，自动回写迁移后的 v2 配置
      if (rawSettings && Number(rawSettings.version) !== forumPreviewCore.SETTINGS_VERSION) {
        void chrome.storage.local.set({ [forumPreviewCore.SETTINGS_KEY]: settings }).catch(() => {});
      }
    } catch {
      settings = forumPreviewCore.normalizeSettings(forumPreviewCore.DEFAULT_SETTINGS);
    }

    siteEnabled = forumPreviewCore.isSiteEnabled(settings, currentSite);
    currentMode = forumPreviewCore.effectiveModeForSite(settings, currentSite);

    scanThreadRows();
    if (!threadOrder.length) return;

    applyAllUI();
    setupDynamicRowObserver();
    if (siteEnabled && currentMode !== "off") {
      observeAllTargets();
    }
  }

  init().catch(() => {});
})();
