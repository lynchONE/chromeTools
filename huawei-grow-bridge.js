/* 自动签到子站轻量桥接脚本（仅响应后台显式指令，平时零副作用；在页面同站上下文执行鉴权请求以完整携带 SameSite=Lax Cookie） */
(function () {
  "use strict";

  const HOST = location.hostname.toLowerCase();
  const IS_GROW = HOST === "grow.developer.huaweicloud.com";
  const IS_HARMONY = HOST === "harmonybp.developer.huaweicloud.com";
  const IS_AIDEVBP = HOST === "aidevbp.developer.huaweicloud.com";
  const IS_DEVSPACE = HOST === "devstation.developer.huaweicloud.com";
  const IS_GITCODE = HOST === "gitcode.com" || HOST === "www.gitcode.com";
  const IS_ATOMGIT = HOST === "atomgit.com" || HOST === "www.atomgit.com";
  const IS_GITCODE_SITE = IS_GITCODE || IS_ATOMGIT;
  const GITCODE_API_BASE = IS_ATOMGIT ? "https://web-api.atomgit.com" : "https://web-api.gitcode.com";

  let devspaceReadyAt = 0;
  let aidevbpRetryClicks = 0;
  let aidevbpManualExchangeInFlight = false;
  const aidevbpRejectedAccessTokens = new Set();
  const aidevbpFailedRefreshTokens = new Set();
  const aidevbpFailedEuiKeys = new Set();
  let aidevbpSawEui401 = false;

  if (IS_DEVSPACE) {
    // 提前监听官方 AI DevSpace 工作台就绪 postMessage，绝不修改页面 DOM 或点击任何法律协议按钮
    window.addEventListener("message", event => {
      try {
        const payload = event?.data;
        if (
          payload === "aidevspace-ready" ||
          (payload && typeof payload === "object" && (
            payload.type === "aidevspace-ready" ||
            payload.event === "aidevspace-ready" ||
            payload.action === "aidevspace-ready"
          ))
        ) {
          if (!devspaceReadyAt) devspaceReadyAt = Date.now();
        }
      } catch {
        // 忽略跨域或异常消息
      }
    });
  }

  /* 严格白名单：仅允许当前站点对应的官方签到/积分接口路径 */
  function isAllowedBridgeUrl(rawUrl, method = "GET") {
    if (typeof rawUrl !== "string") return false;
    const upperMethod = String(method || "GET").toUpperCase();
    if (IS_GROW) {
      return rawUrl.startsWith("https://grow-dataset.developer.huaweicloud.com/api/v1/hdgrowservice/");
    }
    if (IS_HARMONY) {
      return rawUrl.startsWith("https://harmonybp.developer.huaweicloud.com/api/");
    }
    if (IS_AIDEVBP) {
      return rawUrl.startsWith("https://aidevbp.developer.huaweicloud.com/api/v1/");
    }
    if (IS_GITCODE_SITE) {
      if (!rawUrl.startsWith(GITCODE_API_BASE + "/")) return false;
      const pathAndQuery = rawUrl.slice(GITCODE_API_BASE.length);
      const pathname = pathAndQuery.split("?")[0];
      // 严禁任何取消 Star 请求
      if (/\/unstar(?:\/|$)/i.test(pathname)) return false;
      if (upperMethod === "GET") {
        if (pathname === "/uc/api/v1/user/oauth/token" || pathname === "/uc/api/v1/user/oauth/userInfo") {
          return true;
        }
        if (/^\/api\/v2\/groups\/[^/?#]+\/projects$/.test(pathname)) {
          return true;
        }
        if (/^\/api\/v2\/projects\/[^/?#]+$/.test(pathname)) {
          return true;
        }
        return false;
      }
      if (upperMethod === "POST") {
        if (pathname === "/uc/api/v1/user/token/refresh") {
          return true;
        }
        if (/^\/api\/v2\/projects\/[^/?#]+\/star$/.test(pathname)) {
          return true;
        }
        return false;
      }
      return false;
    }
    return false;
  }

  function buildGitCodeHeaders(extra = {}, bearerToken = "") {
    const headers = {
      Accept: "application/json",
      "X-App-Channel": "gitcode-fe",
      "X-App-Version": "0",
      "X-Platform": "web",
      ...extra
    };
    const token = bearerToken || (() => {
      try {
        return localStorage.getItem("access_token") || "";
      } catch {
        return "";
      }
    })();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  async function executeSameSiteFetch(payload) {
    const url = payload?.url;
    const method = String(payload?.method || "GET").toUpperCase();
    if (IS_GITCODE_SITE && typeof url === "string" && /\/unstar(?:[/?#]|$)/i.test(url)) {
      return { ok: false, status: 403, json: null, text: "", error: "安全策略禁止执行取消 Star 操作。" };
    }
    if (!isAllowedBridgeUrl(url, method) || !["GET", "POST"].includes(method)) {
      return { ok: false, status: 400, json: null, text: "", error: "拒绝访问非白名单接口地址。" };
    }

    const timeoutMs = Number(payload?.timeoutMs) > 0 ? Math.min(Number(payload.timeoutMs), 25000) : 15000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      let headers = { Accept: "application/json" };
      if (typeof payload?.body === "string" && payload.body.length > 0) {
        headers["Content-Type"] = typeof payload?.contentType === "string" && payload.contentType
          ? payload.contentType
          : "application/json";
      }
      if (IS_GROW) {
        try {
          const token = localStorage.getItem("token");
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // 忽略存储读取异常
        }
      } else if (IS_AIDEVBP) {
        try {
          const token = payload?.bearerToken || localStorage.getItem("practicehub.access_token");
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // 忽略存储读取异常
        }
      } else if (IS_GITCODE_SITE) {
        headers = buildGitCodeHeaders(headers, payload?.bearerToken || "");
      }

      const response = await fetch(url, {
        method,
        credentials: "include",
        cache: "no-cache",
        headers,
        body: method === "POST" && typeof payload?.body === "string" ? payload.body : undefined,
        signal: controller.signal
      });
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { ok: response.ok, status: response.status, json, text };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        json: null,
        text: "",
        error: error?.name === "AbortError" ? "请求目标站点接口超时，请检查网络连接。" : (error?.message || "同站请求目标接口失败。")
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function isVisibleElement(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 4 && rect.height > 4;
  }

  function collectVisibleDialogTexts() {
    const selectors = [
      "[role='dialog']",
      ".el-dialog",
      ".tiny-dialog-box",
      ".ant-modal",
      ".modal",
      "[class*='dialog']",
      "[class*='modal']",
      "[class*='agreement']"
    ];
    const seen = new Set();
    const texts = [];
    for (const sel of selectors) {
      for (const node of document.querySelectorAll(sel)) {
        if (seen.has(node) || !isVisibleElement(node)) continue;
        seen.add(node);
        const text = (node.innerText || "").trim();
        if (text) texts.push(text);
      }
    }
    return texts;
  }

  function pickFirstText(obj, keys) {
    if (!obj || typeof obj !== "object") return "";
    for (const key of keys) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) return val.trim();
      if (typeof val === "number" && Number.isFinite(val)) return String(val);
    }
    return "";
  }

  function parseJwtExpiryMs(token) {
    if (typeof token !== "string") return 0;
    const parts = token.trim().split(".");
    if (parts.length !== 3 || !parts[1]) return 0;
    try {
      const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padLen = (4 - (normalized.length % 4)) % 4;
      const decoded = atob(normalized + "=".repeat(padLen));
      const payload = JSON.parse(decoded);
      const exp = Number(payload?.exp);
      if (!Number.isFinite(exp) || exp <= 0) return 0;
      return exp < 1e12 ? exp * 1000 : exp;
    } catch {
      return 0;
    }
  }

  function isTokenLikelyExpired(token, bufferMs = 120000) {
    const expMs = parseJwtExpiryMs(token);
    if (!expMs) return false;
    return expMs <= Date.now() + bufferMs;
  }

  function saveLocalAiDevBpTokens(accessToken, refreshToken) {
    try {
      if (accessToken) localStorage.setItem("practicehub.access_token", accessToken);
      if (refreshToken) localStorage.setItem("practicehub.refresh_token", refreshToken);
    } catch {
      // 忽略存储写入异常
    }
  }

  /* 对齐官方前端 fe()：清掉已失效的旧令牌，解除官方 He() 因残留旧 token 跳过 eui-session 的死锁 */
  function clearLocalAiDevBpTokens() {
    try {
      const had = Boolean(localStorage.getItem("practicehub.access_token"));
      localStorage.removeItem("practicehub.access_token");
      localStorage.removeItem("practicehub.refresh_token");
      if (had && typeof window.CustomEvent === "function") {
        window.dispatchEvent(new window.CustomEvent("practicehub:session-cleared"));
      }
    } catch {
      // 忽略存储清理异常
    }
  }

  async function fetchAiDevBpWithTimeout(url, options, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...options,
        credentials: "include",
        cache: "no-cache",
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /* 实测校验 access_token 是否真的能通过服务端鉴权（避免把 localStorage 里的过期旧 token 返回给后台） */
  async function verifyAiDevBpToken(accessToken) {
    if (!accessToken) return { state: "unauthorized", status: 401 };
    try {
      const res = await fetchAiDevBpWithTimeout(
        "https://aidevbp.developer.huaweicloud.com/api/v1/growth/points/completion",
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${accessToken}`
          }
        },
        12000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        return { state: "ok", status: res.status, json };
      }
      if (res.status === 401) {
        return { state: "unauthorized", status: 401 };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      return { state: "error", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    }
  }

  /* 对齐官方前端 _t()：优先用 refresh_token 刷新失效的 access_token */
  async function tryRefreshAiDevBpToken(refreshToken) {
    if (!refreshToken || aidevbpFailedRefreshTokens.has(refreshToken)) {
      return { state: "skip", status: 0 };
    }
    try {
      const res = await fetchAiDevBpWithTimeout(
        "https://aidevbp.developer.huaweicloud.com/api/v1/auth/refresh",
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ refresh_token: refreshToken })
        },
        12000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const accessToken = json?.data?.access_token || "";
        const nextRefreshToken = json?.data?.refresh_token || refreshToken;
        if (accessToken) {
          saveLocalAiDevBpTokens(accessToken, nextRefreshToken);
          return { state: "ok", status: res.status, accessToken, refreshToken: nextRefreshToken };
        }
        return { state: "error", status: res.status };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      aidevbpFailedRefreshTokens.add(refreshToken);
      return { state: "unauthorized", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    }
  }

  /* 若官方前端已写入 practicehub.eui_identity 但因 502/节流/旧 token 残留尚未换到有效 access_token，按官方字段规则同源补换 */
  async function tryExchangeCachedEuiIdentity() {
    if (aidevbpManualExchangeInFlight) return { state: "busy", status: 0 };
    let identityRaw = "";
    try {
      identityRaw = localStorage.getItem("practicehub.eui_identity") || "";
    } catch {
      return { state: "skip", status: 0 };
    }
    if (!identityRaw) return { state: "skip", status: 0 };
    let parsed = null;
    try {
      parsed = JSON.parse(identityRaw);
    } catch {
      return { state: "skip", status: 0 };
    }
    const info = parsed?.userInfo || parsed;
    const huaweiCloudId = pickFirstText(info, ["bbs_userID", "userId"]);
    if (!huaweiCloudId) return { state: "skip", status: 0 };

    const identityKey = `${huaweiCloudId}:${Number(parsed?.at) || 0}`;
    if (aidevbpFailedEuiKeys.has(identityKey)) {
      return { state: "already_failed", status: 401 };
    }

    const body = {
      huawei_cloud_id: huaweiCloudId,
      domain_id: pickFirstText(info, ["domainId", "domain_id", "domainID"]),
      username: pickFirstText(info, ["username", "userName", "display_name", "displayName", "name", "bbs_username"]) || "新学习者",
      email: pickFirstText(info, ["email", "mail"]),
      avatar_url: pickFirstText(info, ["avatar_url", "picture", "avatar"])
    };

    aidevbpManualExchangeInFlight = true;
    try {
      const res = await fetchAiDevBpWithTimeout(
        "https://aidevbp.developer.huaweicloud.com/api/v1/auth/huawei/eui-session",
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify(body)
        },
        15000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const accessToken = json?.data?.access_token || "";
        const refreshToken = json?.data?.refresh_token || "";
        if (accessToken) {
          saveLocalAiDevBpTokens(accessToken, refreshToken);
          return { state: "ok", status: res.status, accessToken, refreshToken };
        }
        return { state: "error", status: res.status };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      if (res.status === 401 || res.status === 403) {
        aidevbpFailedEuiKeys.add(identityKey);
        aidevbpSawEui401 = true;
        return { state: "unauthorized", status: res.status };
      }
      return { state: "error", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    } finally {
      aidevbpManualExchangeInFlight = false;
    }
  }

  async function probeAiDevBp(options) {
    const opts = typeof options === "object" && options !== null
      ? options
      : { allowRetryClick: Boolean(options) };
    const allowRetryClick = Boolean(opts.allowRetryClick);
    if (Array.isArray(opts.rejectedTokens)) {
      for (const tok of opts.rejectedTokens) {
        if (typeof tok === "string" && tok) aidevbpRejectedAccessTokens.add(tok);
      }
    }

    let accessToken = "";
    let refreshToken = "";
    let hasEuiIdentity = false;
    try {
      accessToken = localStorage.getItem("practicehub.access_token") || "";
      refreshToken = localStorage.getItem("practicehub.refresh_token") || "";
      hasEuiIdentity = Boolean(localStorage.getItem("practicehub.eui_identity"));
    } catch {
      return { status: "error", detail: "无法读取 AI 云原生页面本地会话存储。" };
    }

    // 1) 若存在看似未过期的 access_token，先真实验活；绝不把过期/401 旧令牌直接返回给后台
    let tokenConfirmedDead = false;
    if (accessToken) {
      if (aidevbpRejectedAccessTokens.has(accessToken) || isTokenLikelyExpired(accessToken, 120000)) {
        aidevbpRejectedAccessTokens.add(accessToken);
        tokenConfirmedDead = true;
      } else {
        const check = await verifyAiDevBpToken(accessToken);
        if (check.state === "ok") {
          return { status: "ok", accessToken, refreshToken, completion: check.json };
        }
        if (check.state === "transient") {
          return {
            status: "waiting",
            hasEuiIdentity,
            sawEui401: aidevbpSawEui401,
            detail: "AI 云原生网关暂时繁忙，正在重试校验会话…"
          };
        }
        if (check.state === "unauthorized") {
          aidevbpRejectedAccessTokens.add(accessToken);
          tokenConfirmedDead = true;
        } else {
          return {
            status: "waiting",
            hasEuiIdentity,
            sawEui401: aidevbpSawEui401,
            detail: `AI 云原生会话校验响应异常（HTTP ${check.status}），正在重试…`
          };
        }
      }
    }

    // 2) 旧 access_token 缺失或失效时，优先尝试官方 POST /api/v1/auth/refresh 续签
    if (refreshToken) {
      const refreshed = await tryRefreshAiDevBpToken(refreshToken);
      if (refreshed.state === "ok") {
        const check = await verifyAiDevBpToken(refreshed.accessToken);
        if (check.state === "ok") {
          return {
            status: "ok",
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            completion: check.json
          };
        }
        if (check.state === "transient") {
          return {
            status: "waiting",
            hasEuiIdentity,
            sawEui401: aidevbpSawEui401,
            detail: "已续签 AI 云原生会话，网关繁忙正在重试校验…"
          };
        }
        if (check.state === "unauthorized") {
          aidevbpRejectedAccessTokens.add(refreshed.accessToken);
          tokenConfirmedDead = true;
        }
      } else if (refreshed.state === "transient") {
        return {
          status: "waiting",
          hasEuiIdentity,
          sawEui401: aidevbpSawEui401,
          detail: "AI 云原生网关暂时繁忙，正在重试续签会话…"
        };
      }
    }

    // 3) 确认旧令牌或续签令牌已失效时，立刻清理 localStorage 中的死令牌，解除官方前端跳过 eui-session 的死锁
    if (tokenConfirmedDead || (refreshToken && aidevbpFailedRefreshTokens.has(refreshToken))) {
      clearLocalAiDevBpTokens();
    }

    // 4) 若官方前端已缓存或刚写入 EUI 身份，按官方字段同源主动调用 eui-session 换取全新令牌并验活
    if (hasEuiIdentity) {
      const exchanged = await tryExchangeCachedEuiIdentity();
      if (exchanged.state === "ok") {
        const check = await verifyAiDevBpToken(exchanged.accessToken);
        if (check.state === "ok") {
          return {
            status: "ok",
            accessToken: exchanged.accessToken,
            refreshToken: exchanged.refreshToken,
            completion: check.json
          };
        }
        if (check.state === "transient") {
          return {
            status: "waiting",
            hasEuiIdentity: true,
            sawEui401: aidevbpSawEui401,
            detail: "已重建 AI 云原生会话，网关繁忙正在重试校验…"
          };
        }
        if (check.state === "unauthorized") {
          aidevbpRejectedAccessTokens.add(exchanged.accessToken);
          clearLocalAiDevBpTokens();
        }
      } else if (exchanged.state === "transient") {
        return {
          status: "waiting",
          hasEuiIdentity: true,
          sawEui401: aidevbpSawEui401,
          detail: "AI 云原生网关繁忙，正在重试建立会话…"
        };
      }
    }

    const bodyText = (document.body?.innerText || "").slice(0, 6000);
    // 网关偶发 502 时，页面会出现“站点会话建立失败 / 重试 / 重新加载”按钮，自动辅助点击重试最多 3 次
    if (allowRetryClick && aidevbpRetryClicks < 3 && /502|会话建立失败|网络异常|加载失败|加载超时/.test(bodyText)) {
      const buttons = [...document.querySelectorAll("button, a")];
      const retryBtn = buttons.find(btn => isVisibleElement(btn) && /^重试$|^重新加载$/.test((btn.textContent || "").trim()));
      if (retryBtn) {
        aidevbpRetryClicks += 1;
        retryBtn.click();
        return {
          status: "retrying",
          hasEuiIdentity,
          sawEui401: aidevbpSawEui401,
          detail: "AI 云原生网关繁忙，已自动重试建立会话…"
        };
      }
    }

    // 注意：刚加载或后台标签页初始化 eco-login.js 期间，页面会短暂渲染“登录后参与”占位按钮，
    // 绝不可据此提前误判未登录，一律保持 waiting 耐心等待官方会话交换完成
    return {
      status: "waiting",
      hasEuiIdentity,
      sawEui401: aidevbpSawEui401,
      detail: aidevbpSawEui401
        ? "正在等待 AI 云原生站同步最新华为云登录身份…"
        : (hasEuiIdentity ? "已读取华为云身份，正在交换 AI 云原生会话…" : "正在等待 AI 云原生站同步华为云登录态…")
    };
  }

  function probeDevSpace() {
    if (/auth\.huaweicloud\.com/i.test(location.href)) {
      return { status: "need_login", detail: "AI DevSpace 要求重新登录华为云账号。" };
    }

    const dialogTexts = collectVisibleDialogTexts();
    const combinedDialog = dialogTexts.join("\n");
    const pageText = (document.body?.innerText || "").slice(0, 8000);

    // 1. 优先识别强制法律服务协议弹窗（绝不自动勾选或代为签署）
    if (
      /开发者空间开发平台服务协议|华为云开发者服务协议|我已阅读并同意.*协议|同意将临时访问凭据/.test(combinedDialog) ||
      (/开发者空间开发平台服务协议/.test(pageText) && /我已阅读并同意/.test(pageText))
    ) {
      return {
        status: "need_consent",
        detail: "首次进入需手动勾选并签署开发者空间服务协议（仅需签署一次）。"
      };
    }

    // 2. 识别实名认证阻断弹窗或提示
    if (
      /实名认证|未实名|请先完成实名/.test(combinedDialog) ||
      (/实名认证/.test(pageText) && /立即实名|前往实名|去实名/.test(pageText))
    ) {
      return {
        status: "need_realname",
        detail: "进入 AI DevSpace 前需先完成华为云账号实名认证。"
      };
    }

    // 3. 识别登录阻断
    if (/请先登录|登录华为云|账号登录/.test(combinedDialog)) {
      return {
        status: "need_login",
        detail: "AI DevSpace 未检测到华为云登录态，请重新登录。"
      };
    }

    // 4. 检测是否已就绪进入免费体验工作台（官方 postMessage 或已加载工作台 iframe）
    if (devspaceReadyAt > 0) {
      return {
        status: "ready",
        readyAt: devspaceReadyAt,
        detail: "已收到 AI DevSpace 体验工作台就绪信号。"
      };
    }

    const iframes = [...document.querySelectorAll("iframe")].filter(frame => {
      if (!isVisibleElement(frame)) return false;
      const src = (frame.getAttribute("src") || "").toLowerCase();
      const rect = frame.getBoundingClientRect();
      const isLarge = rect.width >= 300 && rect.height >= 200;
      const isAuth = /auth\.huaweicloud\.com|login/.test(src);
      return isLarge && !isAuth && /^https:\/\//.test(src);
    });

    if (iframes.length > 0) {
      if (!devspaceReadyAt) devspaceReadyAt = Date.now();
      return {
        status: "ready",
        readyAt: devspaceReadyAt,
        detail: "已检测到 AI DevSpace 免费体验工作台加载完成。"
      };
    }

    return {
      status: "waiting",
      detail: "正在等待 AI DevSpace 免费体验版加载…"
    };
  }

  /* ---------- AtomGit / GitCode 同站登录态检测与令牌自愈（对齐官方 checkIsLogin / token refresh） ---------- */
  function extractGitCodeUserNameLocal(raw) {
    if (!raw || typeof raw !== "object") return "";
    const obj = raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw;
    return pickFirstText(obj, ["username", "atomgit_username", "login", "user_name"]);
  }

  async function verifyGitCodeUserInfo(accessToken) {
    if (!accessToken) return { state: "unauthorized", status: 401 };
    try {
      const res = await fetchAiDevBpWithTimeout(
        `${GITCODE_API_BASE}/uc/api/v1/user/oauth/userInfo`,
        {
          method: "GET",
          headers: buildGitCodeHeaders({}, accessToken)
        },
        12000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const username = extractGitCodeUserNameLocal(json);
        const obj = json?.data && typeof json.data === "object" && !Array.isArray(json.data) ? json.data : json;
        if (username || obj?.id) {
          return { state: "ok", status: res.status, username, userInfo: obj };
        }
        return { state: "unauthorized", status: res.status };
      }
      if (res.status === 401 || res.status === 403 || res.status === 424) {
        return { state: "unauthorized", status: res.status };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      return { state: "error", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    }
  }

  async function tryRefreshGitCodeToken(accessToken, refreshToken) {
    if (!accessToken || !refreshToken) return { state: "skip", status: 0 };
    try {
      const res = await fetchAiDevBpWithTimeout(
        `${GITCODE_API_BASE}/uc/api/v1/user/token/refresh`,
        {
          method: "POST",
          headers: buildGitCodeHeaders({ "Content-Type": "application/x-www-form-urlencoded" }, accessToken),
          body: `refresh_token=${encodeURIComponent(refreshToken)}`
        },
        12000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const nextAccess = json?.access_token || json?.data?.access_token || "";
        const nextRefresh = json?.refresh_token || json?.data?.refresh_token || refreshToken;
        if (nextAccess) {
          try {
            localStorage.setItem("access_token", nextAccess);
            if (nextRefresh) localStorage.setItem("refresh_token", nextRefresh);
          } catch {
            // 忽略存储写入异常
          }
          return { state: "ok", status: res.status, accessToken: nextAccess, refreshToken: nextRefresh };
        }
        return { state: "unauthorized", status: res.status };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      return { state: "unauthorized", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    }
  }

  async function tryExchangeGitCodeOAuthToken() {
    try {
      const res = await fetchAiDevBpWithTimeout(
        `${GITCODE_API_BASE}/uc/api/v1/user/oauth/token`,
        {
          method: "GET",
          headers: buildGitCodeHeaders({}, "")
        },
        12000
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const nextAccess = json?.access_token || json?.data?.access_token || "";
        const nextRefresh = json?.refresh_token || json?.data?.refresh_token || "";
        if (nextAccess) {
          try {
            localStorage.setItem("access_token", nextAccess);
            if (nextRefresh) localStorage.setItem("refresh_token", nextRefresh);
          } catch {
            // 忽略存储写入异常
          }
          return { state: "ok", status: res.status, accessToken: nextAccess, refreshToken: nextRefresh };
        }
        return { state: "unauthorized", status: res.status };
      }
      if ([502, 503, 504, 429].includes(res.status)) {
        return { state: "transient", status: res.status };
      }
      return { state: "unauthorized", status: res.status };
    } catch {
      return { state: "transient", status: 0 };
    }
  }

  async function probeGitCodeSession() {
    let accessToken = "";
    let refreshToken = "";
    try {
      accessToken = localStorage.getItem("access_token") || "";
      refreshToken = localStorage.getItem("refresh_token") || "";
    } catch {
      return { status: "error", host: HOST, apiBase: GITCODE_API_BASE, detail: "无法读取 AtomGit（GitCode）本地存储。" };
    }

    let sawTransient = false;

    // 1) 已有 access_token 时先实测验活
    if (accessToken) {
      const check = await verifyGitCodeUserInfo(accessToken);
      if (check.state === "ok") {
        return {
          status: "ok",
          host: HOST,
          apiBase: GITCODE_API_BASE,
          accessToken,
          username: check.username,
          userInfo: check.userInfo
        };
      }
      if (check.state === "transient") {
        sawTransient = true;
      } else if (check.state === "unauthorized" && refreshToken) {
        // 2) access_token 失效时尝试官方 token/refresh 续签
        const refreshed = await tryRefreshGitCodeToken(accessToken, refreshToken);
        if (refreshed.state === "ok") {
          const checkRefreshed = await verifyGitCodeUserInfo(refreshed.accessToken);
          if (checkRefreshed.state === "ok") {
            return {
              status: "ok",
              host: HOST,
              apiBase: GITCODE_API_BASE,
              accessToken: refreshed.accessToken,
              username: checkRefreshed.username,
              userInfo: checkRefreshed.userInfo
            };
          }
          if (checkRefreshed.state === "transient") sawTransient = true;
        } else if (refreshed.state === "transient") {
          sawTransient = true;
        }
      }
    }

    // 3) 缺失或续签失效时，按官方 checkIsLogin() 借 SSO Cookie 换取 oauth/token 并验活
    if (!sawTransient) {
      const exchanged = await tryExchangeGitCodeOAuthToken();
      if (exchanged.state === "ok") {
        const checkExchanged = await verifyGitCodeUserInfo(exchanged.accessToken);
        if (checkExchanged.state === "ok") {
          return {
            status: "ok",
            host: HOST,
            apiBase: GITCODE_API_BASE,
            accessToken: exchanged.accessToken,
            username: checkExchanged.username,
            userInfo: checkExchanged.userInfo
          };
        }
        if (checkExchanged.state === "transient") sawTransient = true;
      } else if (exchanged.state === "transient") {
        sawTransient = true;
      }
    }

    if (sawTransient) {
      return {
        status: "transient",
        host: HOST,
        apiBase: GITCODE_API_BASE,
        detail: "AtomGit（GitCode）接口暂时繁忙，请稍后重试。"
      };
    }

    return {
      status: "need_login",
      host: HOST,
      apiBase: GITCODE_API_BASE,
      detail: "当前浏览器未登录 AtomGit（GitCode）账号。"
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "quiet-play:huawei-bridge-ping") {
      respond({ ok: true, host: HOST });
      return false;
    }

    if ((IS_GROW || IS_HARMONY || IS_AIDEVBP || IS_GITCODE_SITE) && message.type === "quiet-play:huawei-bridge-fetch") {
      executeSameSiteFetch(message).then(respond, err => {
        respond({ ok: false, status: 0, json: null, text: "", error: err?.message || "同站请求异常。" });
      });
      return true;
    }

    if (IS_GITCODE_SITE && message.type === "quiet-play:huawei-bridge-gitcode-probe") {
      probeGitCodeSession().then(respond, err => {
        respond({ status: "error", host: HOST, apiBase: GITCODE_API_BASE, detail: err?.message || "检测 GitCode 登录态失败。" });
      });
      return true;
    }

    if (IS_AIDEVBP && message.type === "quiet-play:huawei-bridge-aidevbp-probe") {
      probeAiDevBp({
        allowRetryClick: Boolean(message.allowRetryClick),
        rejectedTokens: Array.isArray(message.rejectedTokens) ? message.rejectedTokens : []
      }).then(respond, err => {
        respond({ status: "error", detail: err?.message || "读取 AI 云原生会话失败。" });
      });
      return true;
    }

    if (IS_DEVSPACE && message.type === "quiet-play:huawei-bridge-devspace-probe") {
      respond(probeDevSpace());
      return false;
    }

    return false;
  });
})();
