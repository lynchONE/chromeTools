/* 主流网站 Token 提取核心模块（纯逻辑，零网络请求、零持久化存储） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.tokenCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const UI_PREF_KEY = "quiet-play:token-ui-pref";
  const ALL_HOST_ORIGINS = ["http://*/*", "https://*/*"];

  function decodeTwitterUid(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    let decoded = text;
    try {
      decoded = decodeURIComponent(text);
    } catch {
      decoded = text;
    }
    const match = decoded.match(/(?:^|[^0-9])u=(\d{4,25})(?:$|[^0-9])/i) || decoded.match(/^(\d{4,25})$/);
    return match ? match[1] : "";
  }

  const TOKEN_SITE_PRESETS = Object.freeze([
    {
      id: "x",
      name: "X / Twitter",
      shortName: "X / Twitter",
      domains: ["x.com", "twitter.com"],
      origins: ["https://*.x.com/*", "https://*.twitter.com/*"],
      queryUrls: ["https://x.com/", "https://twitter.com/"],
      loginUrl: "https://x.com/i/flow/login",
      primaryCopyLabel: "复制 auth_token",
      pairLabel: "auth_token:ct0",
      accountPrefix: "UID",
      fields: [
        { name: "auth_token", label: "auth_token", role: "核心登录 Token", primary: true, sensitive: true },
        { name: "ct0", label: "ct0", role: "CSRF Token", secondary: true, sensitive: true },
        {
          name: "twid",
          label: "twid",
          role: "账号标识 Cookie",
          sensitive: false,
          derived: { key: "uid", label: "账号 UID", role: "由 twid 解码的 X 数字 ID", decode: decodeTwitterUid }
        },
        { name: "kdt", label: "kdt", role: "设备标识", optional: true, sensitive: true }
      ]
    },
    {
      id: "github",
      name: "GitHub",
      shortName: "GitHub",
      domains: ["github.com"],
      origins: ["https://*.github.com/*"],
      queryUrls: ["https://github.com/"],
      loginUrl: "https://github.com/login",
      primaryCopyLabel: "复制 user_session",
      accountPrefix: "@",
      fields: [
        { name: "user_session", label: "user_session", role: "核心会话 Token", primary: true, sensitive: true },
        { name: "__Host-user_session_same_site", label: "__Host-user_session_same_site", role: "同站会话 Token", optional: true, sensitive: true },
        { name: "dotcom_user", label: "dotcom_user", role: "当前登录账号", account: true, sensitive: false },
        { name: "logged_in", label: "logged_in", role: "登录状态标记", optional: true, sensitive: false }
      ]
    },
    {
      id: "bilibili",
      name: "Bilibili 哔哩哔哩",
      shortName: "Bilibili",
      domains: ["bilibili.com"],
      origins: ["https://*.bilibili.com/*"],
      queryUrls: ["https://www.bilibili.com/"],
      loginUrl: "https://passport.bilibili.com/login",
      primaryCopyLabel: "复制 SESSDATA",
      pairLabel: "SESSDATA:bili_jct",
      accountPrefix: "UID",
      fields: [
        { name: "SESSDATA", label: "SESSDATA", role: "核心登录凭证", primary: true, sensitive: true },
        { name: "bili_jct", label: "bili_jct", role: "CSRF Token", secondary: true, sensitive: true },
        { name: "DedeUserID", label: "DedeUserID", role: "B站用户 UID", account: true, sensitive: false },
        { name: "buvid3", label: "buvid3", role: "设备标识", optional: true, sensitive: false }
      ]
    },
    {
      id: "zhihu",
      name: "知乎",
      shortName: "知乎",
      domains: ["zhihu.com"],
      origins: ["https://*.zhihu.com/*"],
      queryUrls: ["https://www.zhihu.com/"],
      loginUrl: "https://www.zhihu.com/signin",
      primaryCopyLabel: "复制 z_c0",
      pairLabel: "z_c0:_xsrf",
      fields: [
        { name: "z_c0", label: "z_c0", role: "核心身份 Token", primary: true, sensitive: true },
        { name: "_xsrf", label: "_xsrf", role: "CSRF Token", secondary: true, sensitive: true },
        { name: "d_c0", label: "d_c0", role: "设备标识", optional: true, sensitive: false }
      ]
    },
    {
      id: "weibo",
      name: "微博",
      shortName: "微博",
      domains: ["weibo.com", "weibo.cn"],
      origins: ["https://*.weibo.com/*", "https://*.weibo.cn/*"],
      queryUrls: ["https://weibo.com/", "https://m.weibo.cn/"],
      loginUrl: "https://weibo.com/login.php",
      primaryCopyLabel: "复制 SUB",
      pairLabel: "SUB:SUBP",
      fields: [
        { name: "SUB", label: "SUB", role: "核心登录凭证", primary: true, sensitive: true },
        { name: "SUBP", label: "SUBP", role: "辅助校验凭证", secondary: true, sensitive: true },
        { name: "XSRF-TOKEN", label: "XSRF-TOKEN", role: "CSRF Token", optional: true, sensitive: true }
      ]
    },
    {
      id: "xiaohongshu",
      name: "小红书",
      shortName: "小红书",
      domains: ["xiaohongshu.com"],
      origins: ["https://*.xiaohongshu.com/*"],
      queryUrls: ["https://www.xiaohongshu.com/"],
      loginUrl: "https://www.xiaohongshu.com/",
      primaryCopyLabel: "复制 web_session",
      pairLabel: "web_session:a1",
      fields: [
        { name: "web_session", label: "web_session", role: "核心会话 Token", primary: true, sensitive: true },
        { name: "a1", label: "a1", role: "签名标识", secondary: true, sensitive: false },
        { name: "webId", label: "webId", role: "设备 ID", optional: true, sensitive: false }
      ]
    },
    {
      id: "reddit",
      name: "Reddit",
      shortName: "Reddit",
      domains: ["reddit.com"],
      origins: ["https://*.reddit.com/*"],
      queryUrls: ["https://www.reddit.com/"],
      loginUrl: "https://www.reddit.com/login/",
      primaryCopyLabel: "复制 reddit_session",
      pairLabel: "reddit_session:token_v2",
      fields: [
        { name: "reddit_session", label: "reddit_session", role: "核心会话 Token", primary: true, sensitive: true },
        { name: "token_v2", label: "token_v2", role: "访问令牌", secondary: true, sensitive: true },
        { name: "loid", label: "loid", role: "会话标识", optional: true, sensitive: false }
      ]
    },
    {
      id: "notion",
      name: "Notion",
      shortName: "Notion",
      domains: ["notion.so"],
      origins: ["https://*.notion.so/*"],
      queryUrls: ["https://www.notion.so/"],
      loginUrl: "https://www.notion.so/login",
      primaryCopyLabel: "复制 token_v2",
      accountPrefix: "ID",
      fields: [
        { name: "token_v2", label: "token_v2", role: "核心会话 Token", primary: true, sensitive: true },
        { name: "notion_user_id", label: "notion_user_id", role: "用户 ID", account: true, sensitive: false }
      ]
    }
  ]);

  const EXACT_TOKEN_NAME_RE = /^(auth_?token|access_?token|refresh_?token|id_?token|token_?v\d*|session_?id|sessionid|sessdata|web_session|user_session|reddit_session|z_c0|sub|subp|ct0|bili_jct|jwt|bearer|sid|connect\.sid|phpsessid|jsessionid|laravel_session|csrftoken|csrf_?token|xsrf-?token|_xsrf|__secure-next-auth\.session-token|next-auth\.session-token)$/i;
  const TOKEN_KEYWORD_RE = /(token|auth|sess|jwt|csrf|xsrf|ticket|secret|bearer|credential|api[_-]?key|oauth|sso|login)/i;
  const NOISE_COOKIE_RE = /^(_ga|_gid|_gat|_fbp|_fbc|_hj|_ym_|_clck|_clsk|hm_lvt_|hm_lpvt_|utm_|amplitude|intercom|ajs_|__cf_bm|cf_clearance|g_state|lang|locale|theme|timezone|tz|consent|cookie_?consent)/i;
  const JWT_VALUE_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;

  function normalizeDomain(raw) {
    return String(raw || "").trim().toLowerCase().replace(/^\.+/, "").replace(/\.+$/, "");
  }

  function domainMatches(hostname, domain) {
    const h = normalizeDomain(hostname);
    const d = normalizeDomain(domain);
    if (!h || !d) return false;
    return h === d || h.endsWith("." + d);
  }

  function safeParseHttpUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ""));
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function getPresetById(id) {
    return TOKEN_SITE_PRESETS.find(item => item.id === id) || null;
  }

  function matchPresetByUrl(rawUrl) {
    const parsed = safeParseHttpUrl(rawUrl);
    if (!parsed) return null;
    for (const preset of TOKEN_SITE_PRESETS) {
      if (preset.domains.some(domain => domainMatches(parsed.hostname, domain))) {
        return preset;
      }
    }
    return null;
  }

  function originPatternFromUrl(rawUrl) {
    const parsed = safeParseHttpUrl(rawUrl);
    if (!parsed) return "";
    return `${parsed.protocol}//${parsed.hostname}/*`;
  }

  function isCookieExpired(cookie, nowMs = Date.now()) {
    if (!cookie || typeof cookie.expirationDate !== "number") return false;
    return cookie.expirationDate * 1000 <= nowMs;
  }

  function domainPriority(cookieDomain, preferredDomains) {
    const norm = normalizeDomain(cookieDomain);
    if (!Array.isArray(preferredDomains) || !preferredDomains.length) return 0;
    for (let i = 0; i < preferredDomains.length; i++) {
      if (domainMatches(norm, preferredDomains[i])) return i;
    }
    return preferredDomains.length + 1;
  }

  function compareCookieCandidates(left, right, preferredDomains = []) {
    const leftPri = domainPriority(left.domain, preferredDomains);
    const rightPri = domainPriority(right.domain, preferredDomains);
    if (leftPri !== rightPri) return leftPri - rightPri;

    const leftRootPath = left.path === "/" ? 0 : 1;
    const rightRootPath = right.path === "/" ? 0 : 1;
    if (leftRootPath !== rightRootPath) return leftRootPath - rightRootPath;

    if (Boolean(left.httpOnly) !== Boolean(right.httpOnly)) {
      return left.httpOnly ? -1 : 1;
    }
    if (Boolean(left.secure) !== Boolean(right.secure)) {
      return left.secure ? -1 : 1;
    }
    const leftExp = typeof left.expirationDate === "number" ? left.expirationDate : Number.MAX_SAFE_INTEGER;
    const rightExp = typeof right.expirationDate === "number" ? right.expirationDate : Number.MAX_SAFE_INTEGER;
    if (leftExp !== rightExp) return rightExp - leftExp;

    return String(right.value || "").length - String(left.value || "").length;
  }

  function deduplicateCookies(cookies, preferredDomains = [], nowMs = Date.now()) {
    const grouped = new Map();
    for (const cookie of Array.isArray(cookies) ? cookies : []) {
      if (!cookie || typeof cookie.name !== "string" || !cookie.name) continue;
      if (typeof cookie.value !== "string" || !cookie.value.trim()) continue;
      if (isCookieExpired(cookie, nowMs)) continue;
      const existing = grouped.get(cookie.name);
      if (!existing || compareCookieCandidates(cookie, existing, preferredDomains) < 0) {
        grouped.set(cookie.name, cookie);
      }
    }
    return [...grouped.values()];
  }

  function selectBestCookie(cookies, fieldName, preferredDomains = [], nowMs = Date.now()) {
    const target = String(fieldName || "");
    if (!target) return null;
    const matches = (Array.isArray(cookies) ? cookies : []).filter(cookie =>
      cookie &&
      cookie.name === target &&
      typeof cookie.value === "string" &&
      cookie.value.trim() !== "" &&
      !isCookieExpired(cookie, nowMs)
    );
    if (!matches.length) return null;
    matches.sort((a, b) => compareCookieCandidates(a, b, preferredDomains));
    return matches[0];
  }

  function extractPresetTokens(preset, cookies, nowMs = Date.now()) {
    if (!preset) return null;
    const items = [];
    let primaryItem = null;
    let secondaryItem = null;
    let accountLabel = "";
    let accountValue = "";
    let sourceDomain = "";

    for (const field of preset.fields) {
      const cookie = selectBestCookie(cookies, field.name, preset.domains, nowMs);
      if (!cookie && field.optional) continue;
      const entry = {
        key: field.name,
        label: field.label || field.name,
        role: field.role || "",
        value: cookie ? cookie.value : "",
        found: Boolean(cookie),
        primary: Boolean(field.primary),
        secondary: Boolean(field.secondary),
        sensitive: field.sensitive !== false,
        httpOnly: Boolean(cookie?.httpOnly),
        secure: Boolean(cookie?.secure),
        domain: cookie?.domain || "",
        expirationDate: cookie?.expirationDate,
        derived: false
      };
      items.push(entry);

      if (cookie) {
        if (!sourceDomain && cookie.domain) sourceDomain = cookie.domain;
        if (field.primary && !primaryItem) primaryItem = entry;
        if (field.secondary && !secondaryItem) secondaryItem = entry;
        if (field.account && !accountValue) {
          accountValue = cookie.value;
          accountLabel = preset.accountPrefix === "@" ? "@" + cookie.value : `${preset.accountPrefix || "账号"}: ${cookie.value}`;
        }
        if (field.derived && typeof field.derived.decode === "function") {
          const decoded = field.derived.decode(cookie.value);
          if (decoded) {
            items.push({
              key: field.derived.key,
              label: field.derived.label,
              role: field.derived.role || "",
              value: decoded,
              found: true,
              primary: false,
              secondary: false,
              sensitive: false,
              httpOnly: false,
              secure: false,
              domain: cookie.domain || "",
              expirationDate: cookie.expirationDate,
              derived: true
            });
            if (!accountValue) {
              accountValue = decoded;
              accountLabel = preset.accountPrefix === "@" ? "@" + decoded : `${preset.accountPrefix || "ID"}: ${decoded}`;
            }
          }
        }
      }
    }

    const foundItems = items.filter(item => item.found);
    const foundCookies = foundItems.filter(item => !item.derived);
    const dedupedAll = deduplicateCookies(cookies, preset.domains, nowMs);
    const loggedIn = Boolean(primaryItem?.found);

    return {
      presetId: preset.id,
      siteName: preset.name,
      loggedIn,
      foundCount: foundItems.length,
      cookieCount: dedupedAll.length,
      sourceDomain,
      accountLabel,
      accountValue,
      primaryItem,
      secondaryItem,
      items,
      foundCookies,
      allCookies: dedupedAll
    };
  }

  function scoreCookieAsToken(cookie) {
    if (!cookie || !cookie.name || !cookie.value) return 0;
    const name = String(cookie.name);
    const value = String(cookie.value);
    if (NOISE_COOKIE_RE.test(name)) return 0;

    let score = 0;
    if (EXACT_TOKEN_NAME_RE.test(name)) score += 100;
    else if (TOKEN_KEYWORD_RE.test(name)) score += 55;

    if (JWT_VALUE_RE.test(value)) score += 45;
    if (cookie.httpOnly) score += 20;
    if (cookie.secure) score += 5;
    if (value.length >= 20 && /^[A-Za-z0-9._~+/=-]+$/.test(value)) score += 10;

    return score;
  }

  function extractGenericTokens(cookies, query = "", nowMs = Date.now()) {
    const deduped = deduplicateCookies(cookies, [], nowMs);
    const needle = String(query || "").trim().toLowerCase();
    const tokens = [];
    const others = [];

    for (const cookie of deduped) {
      if (needle && !cookie.name.toLowerCase().includes(needle) && !cookie.domain.toLowerCase().includes(needle)) {
        continue;
      }
      const score = scoreCookieAsToken(cookie);
      const isJwt = JWT_VALUE_RE.test(cookie.value);
      const entry = {
        key: cookie.name,
        label: cookie.name,
        role: isJwt ? "疑似 JWT Token" : score >= 55 ? "疑似身份凭证" : cookie.httpOnly ? "HttpOnly Cookie" : "网站 Cookie",
        value: cookie.value,
        found: true,
        primary: false,
        secondary: false,
        sensitive: score >= 35 || Boolean(cookie.httpOnly),
        httpOnly: Boolean(cookie.httpOnly),
        secure: Boolean(cookie.secure),
        domain: cookie.domain || "",
        expirationDate: cookie.expirationDate,
        score
      };
      if (score >= 45) tokens.push(entry);
      else others.push(entry);
    }

    tokens.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    others.sort((a, b) => Number(b.httpOnly) - Number(a.httpOnly) || a.key.localeCompare(b.key));
    if (tokens.length) tokens[0].primary = true;

    return {
      totalCount: deduped.length,
      tokens,
      others,
      primaryItem: tokens[0] || others[0] || null,
      allCookies: deduped
    };
  }

  function maskSecret(raw) {
    const text = String(raw || "");
    if (!text) return "";
    if (text.length <= 8) return "••••••";
    if (text.length <= 16) {
      return text.slice(0, 3) + "••••••" + text.slice(-3);
    }
    return text.slice(0, 6) + "••••••••" + text.slice(-4);
  }

  function formatCookieHeader(entries) {
    return (Array.isArray(entries) ? entries : [])
      .filter(item => item && (item.key || item.name) && item.value)
      .map(item => `${item.key || item.name}=${item.value}`)
      .join("; ");
  }

  function formatExport(preset, extracted, format) {
    if (!extracted) return "";
    if (format === "primary") {
      return extracted.primaryItem?.value || "";
    }
    if (format === "pair") {
      const p = extracted.primaryItem?.value || "";
      const s = extracted.secondaryItem?.value || "";
      if (!p || !s) return "";
      return `${p}:${s}`;
    }
    if (format === "cookie") {
      const list = extracted.foundCookies || extracted.tokens || [];
      return formatCookieHeader(list);
    }
    if (format === "all-cookie") {
      return formatCookieHeader(extracted.allCookies || []);
    }
    if (format === "json") {
      const payload = {};
      if (preset) {
        payload.site = preset.id;
        if (extracted.accountValue) payload.account = extracted.accountValue;
        for (const item of extracted.items || []) {
          if (item.found && item.value) payload[item.key] = item.value;
        }
      } else {
        const list = (extracted.tokens && extracted.tokens.length) ? extracted.tokens : (extracted.others || []);
        for (const item of list) {
          if (item.value) payload[item.key] = item.value;
        }
      }
      return JSON.stringify(payload, null, 2);
    }
    return "";
  }

  function formatExpiry(expirationDate, nowMs = Date.now()) {
    if (typeof expirationDate !== "number" || !Number.isFinite(expirationDate)) {
      return "会话有效";
    }
    const targetMs = expirationDate * 1000;
    if (targetMs <= nowMs) return "已过期";
    const d = new Date(targetMs);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 到期`;
  }

  return {
    UI_PREF_KEY,
    ALL_HOST_ORIGINS,
    TOKEN_SITE_PRESETS,
    decodeTwitterUid,
    normalizeDomain,
    domainMatches,
    safeParseHttpUrl,
    getPresetById,
    matchPresetByUrl,
    originPatternFromUrl,
    isCookieExpired,
    deduplicateCookies,
    selectBestCookie,
    extractPresetTokens,
    scoreCookieAsToken,
    extractGenericTokens,
    maskSecret,
    formatCookieHeader,
    formatExport,
    formatExpiry
  };
});
