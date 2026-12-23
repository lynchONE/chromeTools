/* 论坛资源链接提取、BitTorrent 种子转磁力与 PikPak 接口协议核心模块（零外部依赖，兼容扩展与 Node 单测） */
const pikpakCore = (() => {
  "use strict";

  const SETTINGS_KEY = "quiet-play:forum-pikpak-settings";
  const SETTINGS_VERSION = 1;
  const TORRENT_CACHE_PREFIX = "quiet-play:forum-pikpak-torrent:v1:";
  const DEFAULT_CLIENT_ID = "YNxT9w7GMdWvEOKa";
  const PIKPAK_DRIVE_URL = "https://mypikpak.com/drive/all";
  const PIKPAK_CREATE_TASK_URL = PIKPAK_DRIVE_URL + "?action=create_task";
  const PIKPAK_API_FILES_URL = "https://api-drive.mypikpak.com/drive/v1/files";
  const MAX_BATCH_LINKS = 50;
  const MAX_MAGNET_TRACKERS = 10;

  const DEFAULT_SETTINGS = Object.freeze({
    version: SETTINGS_VERSION,
    enabled: true,
    autoResolveTorrents: true,
    disabledSites: []
  });

  function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function normalizeSite(raw) {
    return cleanText(raw).toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const disabledSet = new Set();
    if (Array.isArray(src.disabledSites)) {
      for (const item of src.disabledSites) {
        const host = normalizeSite(item);
        if (host) disabledSet.add(host);
      }
    }
    return {
      version: SETTINGS_VERSION,
      enabled: src.enabled !== false,
      autoResolveTorrents: src.autoResolveTorrents !== false,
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

  function setSiteEnabled(settings, site, enabled) {
    const norm = normalizeSettings(settings);
    const host = normalizeSite(site);
    if (!host) {
      return { ...norm, enabled: Boolean(enabled) };
    }
    const nextDisabled = norm.disabledSites.filter(item => item !== host);
    if (!enabled) nextDisabled.push(host);
    return {
      ...norm,
      enabled: enabled ? true : norm.enabled,
      disabledSites: nextDisabled
    };
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let val = n;
    let idx = 0;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx++;
    }
    return idx === 0 ? `${Math.round(val)} B` : `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
  }

  function safeDecodeURIComponent(raw) {
    const str = String(raw ?? "");
    if (!str) return "";
    try {
      return decodeURIComponent(str.replace(/\+/g, "%20"));
    } catch {
      return str;
    }
  }

  /* RFC 4648 Base32（32 位磁力特征码）转 40 位大写十六进制 */
  function base32ToHex(base32Str) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const clean = String(base32Str || "").trim().toUpperCase();
    if (clean.length !== 32) return "";
    let bits = 0;
    let value = 0;
    let hex = "";
    for (let i = 0; i < clean.length; i++) {
      const idx = alphabet.indexOf(clean[i]);
      if (idx === -1) return "";
      value = (value << 5) | idx;
      bits += 5;
      while (bits >= 8) {
        bits -= 8;
        const byte = (value >>> bits) & 0xff;
        hex += byte.toString(16).padStart(2, "0");
      }
    }
    return hex.length === 40 ? hex.toUpperCase() : "";
  }

  function normalizeBtihHash(rawHash) {
    const clean = String(rawHash || "").trim();
    if (/^[0-9a-fA-F]{40}$/.test(clean)) return clean.toUpperCase();
    if (/^[a-zA-Z2-7]{32}$/.test(clean)) return base32ToHex(clean);
    return "";
  }

  /* 对 ed2k 文件名做安全 URI 编码：消除原始空格与 #，保留 | 分隔符结构 */
  function encodeEd2kFileName(rawName) {
    return String(rawName || "")
      .trim()
      .replace(/\s+/g, "%20")
      .replace(/#/g, "%23")
      .replace(/"/g, "%22")
      .replace(/</g, "%3C")
      .replace(/>/g, "%3E");
  }

  const ED2K_OPTIONAL_TAIL_SOURCE = "(?:(?:h=[0-9a-zA-Z]+|p=[0-9a-fA-F:]+|s=https?:\\/\\/[^|\\s]+)\\||\\/\\|sources,[^|\\s]+\\|)*";

  /* 规范化单条 ed2k:// 链接 */
  function parseEd2kLink(raw) {
    const text = String(raw || "").trim();
    const re = new RegExp(`^ed2k:\\/\\/\\|file\\|([^|\\r\\n]+)\\|(\\d+)\\|([0-9a-fA-F]{32})\\|(${ED2K_OPTIONAL_TAIL_SOURCE})\\/?$`, "i");
    const m = re.exec(text);
    if (!m) return null;
    const rawFileName = m[1];
    const sizeBytes = Number(m[2]);
    const hash = m[3].toUpperCase();
    const extraTail = m[4] ? m[4].replace(/\s+/g, "%20") : "";
    const decodedName = cleanText(safeDecodeURIComponent(rawFileName)) || rawFileName.trim();
    const safeName = encodeEd2kFileName(rawFileName);
    const uri = `ed2k://|file|${safeName}|${m[2]}|${hash}|${extraTail}/`;
    return {
      protocol: "ed2k",
      key: `ed2k:${hash}`,
      hash,
      uri,
      name: decodedName,
      sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
      sizeText: formatBytes(sizeBytes)
    };
  }

  /* 清洗磁力链接尾部粘连的论坛按钮文案或全角括号备注 */
  function trimMagnetTailNoise(tail) {
    return String(tail || "")
      .replace(/\s*(?:复制代码|点击复制|复制磁力|复制链接)\s*$/u, "")
      .replace(/\s+(?:提取码|解压密码|解压码|密码)[:：\s][^\r\n]*$/u, "")
      .trimEnd();
  }

  /* 规范化单条 magnet:? 链接（支持 dn 参数中包含空格、中文、Emoji 与 #） */
  function parseMagnetLink(raw) {
    const text = trimMagnetTailNoise(String(raw || "").trim());
    const prefixMatch = /^magnet:\?([^\r\n]+)$/i.exec(text);
    if (!prefixMatch) return null;

    const queryRaw = prefixMatch[1];
    const xtMatch = /(?:^|&)xt=urn:btih:([0-9a-fA-F]{40}|[a-zA-Z2-7]{32})(?=$|&|\s)/i.exec(queryRaw);
    if (!xtMatch) return null;

    const rawHash = xtMatch[1];
    const normHash = normalizeBtihHash(rawHash);
    if (!normHash) return null;

    // 按已知磁力参数键切分，保证 dn= 中的空格与特殊符号不会被截断或丢失
    const paramKeyRe = /(?:^|&)(xt(?:\.\d+)?|dn|tr(?:\.\d+)?|xl|as|xs|kt|mt|so|ws|x\.pe)=/gi;
    const positions = [];
    let km;
    while ((km = paramKeyRe.exec(queryRaw))) {
      const keyStart = km.index + (km[0].startsWith("&") ? 1 : 0);
      positions.push({
        key: km[1].toLowerCase(),
        keyStart,
        valStart: paramKeyRe.lastIndex
      });
    }

    if (!positions.length) return null;

    let displayName = "";
    let sizeBytes = 0;
    const trackers = [];
    const extraParts = [];

    for (let i = 0; i < positions.length; i++) {
      const cur = positions[i];
      const valEnd = i + 1 < positions.length ? positions[i + 1].keyStart - 1 : queryRaw.length;
      let val = queryRaw.slice(cur.valStart, Math.max(cur.valStart, valEnd));

      if (cur.key === "xt" || cur.key.startsWith("xt.")) {
        // 如果哈希后面紧跟空白说明（无 & 参数），只取哈希本身
        val = val.trim().split(/\s+/)[0];
        continue;
      }

      if (cur.key === "dn") {
        const cleanedDn = trimMagnetTailNoise(val).trim();
        if (cleanedDn) {
          displayName = cleanText(safeDecodeURIComponent(cleanedDn)) || cleanedDn;
        }
        continue;
      }

      // 非 dn 参数若尾部混入空格备注，在首个空白处截断
      val = val.trim().split(/\s+/)[0];
      if (!val) continue;

      if (cur.key === "xl") {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) sizeBytes = n;
        extraParts.push(`xl=${encodeURIComponent(safeDecodeURIComponent(val))}`);
      } else if (cur.key === "tr" || cur.key.startsWith("tr.")) {
        const decodedTr = safeDecodeURIComponent(val).trim();
        if (decodedTr && !trackers.includes(decodedTr) && trackers.length < MAX_MAGNET_TRACKERS) {
          trackers.push(decodedTr);
        }
      } else {
        extraParts.push(`${cur.key}=${val.replace(/#/g, "%23")}`);
      }
    }

    const parts = [`xt=urn:btih:${rawHash.length === 40 ? normHash : rawHash}`];
    if (displayName) {
      parts.push(`dn=${encodeURIComponent(displayName)}`);
    }
    for (const tr of trackers) {
      parts.push(`tr=${encodeURIComponent(tr)}`);
    }
    for (const ep of extraParts) {
      parts.push(ep);
    }

    const uri = `magnet:?${parts.join("&")}`;
    return {
      protocol: "magnet",
      key: `btih:${normHash}`,
      hash: normHash,
      uri,
      name: displayName || `磁力资源 ${normHash.slice(0, 8)}…`,
      sizeBytes,
      sizeText: formatBytes(sizeBytes)
    };
  }

  function parseResourceLink(raw) {
    const str = String(raw || "").trim();
    if (/^magnet:\?/i.test(str)) return parseMagnetLink(str);
    if (/^ed2k:\/\/\|file\|/i.test(str)) return parseEd2kLink(str);
    return null;
  }

  function isSupportedResourceLink(raw) {
    return Boolean(parseResourceLink(raw));
  }

  /* 从一段文本（如 blockcode 行或正文文本节点）中定位所有 magnet / ed2k 链接及其精确起止偏移 */
  function extractResourceLinksFromText(text) {
    const src = String(text ?? "");
    if (!src || (!/magnet:\?/i.test(src) && !/ed2k:\/\/\|file\|/i.test(src))) {
      return [];
    }

    const candidates = [];

    // 1. 扫描 ed2k://|file|...|大小|32位MD4|.../
    const ed2kRe = new RegExp(`ed2k:\\/\\/\\|file\\|[^|\\r\\n]+\\|\\d+\\|[0-9a-fA-F]{32}\\|${ED2K_OPTIONAL_TAIL_SOURCE}\\/?`, "gi");
    let m;
    while ((m = ed2kRe.exec(src))) {
      const parsed = parseEd2kLink(m[0]);
      if (parsed) {
        candidates.push({
          start: m.index,
          end: m.index + m[0].length,
          raw: m[0],
          ...parsed
        });
      }
    }

    // 2. 扫描 magnet:?xt=urn:btih:...
    const magnetStartRe = /magnet:\?(?=[^\r\n]*xt=urn:btih:(?:[0-9a-fA-F]{40}|[a-zA-Z2-7]{32}))/gi;
    while ((m = magnetStartRe.exec(src))) {
      const start = m.index;
      // 限制在当前行内，且若同一行后续还有另一条 magnet:/ed2k:// 则提前截断
      let lineEnd = src.length;
      for (let i = start; i < src.length; i++) {
        const ch = src[i];
        if (ch === "\r" || ch === "\n" || ch === "<" || ch === ">" || ch === '"') {
          lineEnd = i;
          break;
        }
      }
      const lineSlice = src.slice(start, lineEnd);
      const nextProto = lineSlice.slice(8).search(/(?:magnet:\?|ed2k:\/\/\|file\|)/i);
      const maxSlice = nextProto >= 0 ? lineSlice.slice(0, 8 + nextProto) : lineSlice;

      // 判断哈希之后是否紧跟 & 参数；若没有 & 参数，在空白/全角符号处结束
      const btihMatch = /xt=urn:btih:(?:[0-9a-fA-F]{40}|[a-zA-Z2-7]{32})/i.exec(maxSlice);
      if (!btihMatch) continue;
      const afterBtihIdx = btihMatch.index + btihMatch[0].length;
      let effectiveSlice = maxSlice;

      if (afterBtihIdx < maxSlice.length && maxSlice[afterBtihIdx] !== "&") {
        // 仅含 xt 参数（或 xt 在末尾），截断后续无关说明文字
        effectiveSlice = maxSlice.slice(0, afterBtihIdx);
      } else {
        effectiveSlice = trimMagnetTailNoise(maxSlice);
      }

      const parsed = parseMagnetLink(effectiveSlice);
      if (parsed) {
        candidates.push({
          start,
          end: start + effectiveSlice.length,
          raw: effectiveSlice,
          ...parsed
        });
      }
    }

    // 按出现位置排序并去除重叠区间
    candidates.sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    let cursor = 0;
    for (const item of candidates) {
      if (item.start < cursor) continue;
      out.push(item);
      cursor = item.end;
    }
    return out;
  }

  /* 检测当前文档是否为 Discuz! 帖子阅读页（覆盖色花堂 sehuatang / 98堂所有域名镜像） */
  function isDiscuzThreadPage(doc, urlStr) {
    const href = String(urlStr || doc?.location?.href || "");
    if (!doc || typeof doc.querySelector !== "function") return false;
    if (doc.body?.classList?.contains("pg_viewthread")) return true;
    const hasPostDom = Boolean(
      doc.querySelector('#postlist div[id^="post_"], td[id^="postmessage_"], #postlist .pcb .t_f')
    );
    if (hasPostDom) return true;
    if (/(?:[?&]mod=viewthread\b|\/thread-\d+(?:-\d+)*\.html)/i.test(href)) {
      return Boolean(doc.querySelector(".t_f, .blockcode, .tattl, .attnm"));
    }
    return false;
  }

  /* 识别 Discuz! / 色花堂帖子中的 .torrent 种子附件链接并还原真实下载地址（自动绕过 imc_attachad 附件广告页） */
  function inspectTorrentAnchor(anchorMeta, baseUrl) {
    if (!anchorMeta) return null;
    const rawHref = String(anchorMeta.href || "").trim();
    if (!rawHref || /^(?:javascript|mailto|magnet|ed2k|#):?/i.test(rawHref)) return null;

    let resolvedHref = "";
    try {
      const parsed = baseUrl ? new URL(rawHref, baseUrl) : new URL(rawHref);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      resolvedHref = parsed.href;
    } catch {
      return null;
    }

    const text = cleanText(anchorMeta.text || "");
    const title = cleanText(anchorMeta.title || "");
    const download = cleanText(anchorMeta.download || "");
    const containerText = cleanText(anchorMeta.containerText || "");
    const hasTorrentIcon = Boolean(anchorMeta.hasTorrentIcon);

    const nameFromAttr = [text, download, title].find(s => /\.torrent(?:$|\s|\)|\]|】)/i.test(s)) || "";
    let urlLooksTorrent = false;
    let parsedUrl = null;
    try {
      parsedUrl = new URL(resolvedHref);
      urlLooksTorrent = /\.torrent$/i.test(parsedUrl.pathname);
    } catch {
      return null;
    }

    const isDiscuzAttach = Boolean(
      /(?:mod=attachment|imc_attachad|action=attachpay|[?&]aid=)/i.test(resolvedHref)
    );
    const isTorrent = Boolean(
      nameFromAttr ||
      urlLooksTorrent ||
      (isDiscuzAttach && hasTorrentIcon)
    );
    if (!isTorrent) return null;

    const isPaidGate = Boolean(
      /action=attachpay/i.test(resolvedHref) ||
      /(?:购买附件|售价[:：\s]*\d+\s*(?:金钱|色币|金币|积分|威望))/i.test(containerText)
    );

    const aidMatch = /[?&]aid=([^&#]+)/i.exec(resolvedHref);
    const aid = aidMatch ? aidMatch[1] : "";
    const isAdWrapper = /(?:imc_attachad-ad\.html|plugin\.php\?id=imc_attachad)/i.test(resolvedHref);

    let directUrl = resolvedHref;
    if (isAdWrapper && aid) {
      try {
        directUrl = new URL(`forum.php?mod=attachment&aid=${aid}`, parsedUrl.origin + "/").href;
      } catch {
        directUrl = resolvedHref;
      }
    }

    const fileName = nameFromAttr ||
      (urlLooksTorrent ? safeDecodeURIComponent(parsedUrl.pathname.split("/").pop() || "") : "") ||
      "种子附件.torrent";

    return {
      fileName,
      aid,
      originalUrl: resolvedHref,
      directUrl,
      isAdWrapper,
      isPaidGate,
      cacheKey: aid ? `aid:${aid}` : `url:${directUrl}`
    };
  }

  /* 从 imc_attachad 等附件中间页 HTML 中提取真实的 forum.php?mod=attachment&aid=... 下载地址 */
  function extractAttachmentUrlFromHtml(html, baseUrl) {
    const text = String(html || "");
    const re = /href\s*=\s*["']([^"']*forum\.php\?mod=attachment&(?:amp;)?aid=[^"']+)["']/gi;
    let m;
    while ((m = re.exec(text))) {
      const raw = m[1].replace(/&amp;/gi, "&").trim();
      try {
        const u = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
        if (u.protocol === "http:" || u.protocol === "https:") return u.href;
      } catch {
        /* 忽略非法 URL */
      }
    }
    return "";
  }

  /* 判定下载种子时收到非种子响应（如未登录提示页、附件广告包装页、收费页或 Cloudflare 拦截页）的原因 */
  function classifyNonTorrentResponse(bytes, baseUrl) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (!u8.length) {
      return { type: "empty", message: "种子附件内容为空，请刷新页面后重试。" };
    }
    const sample = new TextDecoder("utf-8", { fatal: false }).decode(u8.subarray(0, Math.min(u8.length, 32768)));
    const redirectUrl = extractAttachmentUrlFromHtml(sample, baseUrl);
    if (redirectUrl) {
      return { type: "redirect_attachment", url: redirectUrl };
    }
    if (/(?:cf-browser-verification|challenges\.cloudflare\.com|Just a moment\.\.\.|Attention Required!)/i.test(sample)) {
      return { type: "challenge", message: "站点触发了安全验证，请刷新当前帖子页面后再试。" };
    }
    if (/(?:抱歉，您尚未登录|您需要先登录才能继续|请先登录|无权进行当前操作|只有特定用户组可以下载)/i.test(sample)) {
      return { type: "login", message: "请先登录论坛账号后再转存该种子附件。" };
    }
    if (/(?:购买附件|售价|积分不足|金钱不足|色币不足|下载需要消耗)/i.test(sample)) {
      return { type: "paid", message: "该种子附件需要先在论坛购买或满足积分条件后才能下载。" };
    }
    return { type: "invalid", message: "未能读取到有效的 .torrent 种子文件，请确认附件可正常下载。" };
  }

  /* 零依赖精确字节级 Bencode 解码器（保留顶层 info 字典原始字节切片以计算 100% 准确的 SHA-1 InfoHash） */
  function parseBencodeTorrent(inputBytes) {
    const bytes = inputBytes instanceof Uint8Array
      ? inputBytes
      : inputBytes instanceof ArrayBuffer
        ? new Uint8Array(inputBytes)
        : ArrayBuffer.isView(inputBytes)
          ? new Uint8Array(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength)
          : null;

    if (!bytes || bytes.length < 16 || bytes[0] !== 0x64 /* 'd' */) {
      return null;
    }

    const utf8 = new TextDecoder("utf-8", { fatal: false });
    let pos = 0;
    let infoSlice = null;

    function readAsciiDigits(stopByte) {
      let sign = 1;
      if (bytes[pos] === 0x2d /* '-' */) {
        sign = -1;
        pos++;
      }
      let num = 0;
      let digits = 0;
      while (pos < bytes.length && bytes[pos] !== stopByte) {
        const b = bytes[pos];
        if (b < 0x30 || b > 0x39) {
          throw new Error("无效的 Bencode 数字格式");
        }
        num = num * 10 + (b - 0x30);
        digits++;
        pos++;
      }
      if (digits === 0 || pos >= bytes.length || bytes[pos] !== stopByte) {
        throw new Error("Bencode 数字未正常闭合");
      }
      pos++; // skip stopByte
      return sign * num;
    }

    function parseBytes() {
      const len = readAsciiDigits(0x3a /* ':' */);
      if (len < 0 || pos + len > bytes.length) {
        throw new Error("Bencode 字符串长度越界");
      }
      const slice = bytes.subarray(pos, pos + len);
      pos += len;
      return slice;
    }

    function parseNode(depth, skipBinary) {
      if (pos >= bytes.length) throw new Error("Bencode 数据意外结束");
      const tag = bytes[pos];

      if (tag === 0x69 /* 'i' */) {
        pos++;
        return readAsciiDigits(0x65 /* 'e' */);
      }

      if (tag >= 0x30 && tag <= 0x39) {
        const raw = parseBytes();
        return skipBinary ? null : raw;
      }

      if (tag === 0x6c /* 'l' */) {
        pos++;
        const list = [];
        while (pos < bytes.length && bytes[pos] !== 0x65 /* 'e' */) {
          list.push(parseNode(depth + 1, skipBinary));
        }
        if (pos >= bytes.length) throw new Error("Bencode 列表缺少结束符");
        pos++;
        return list;
      }

      if (tag === 0x64 /* 'd' */) {
        pos++;
        const dict = Object.create(null);
        while (pos < bytes.length && bytes[pos] !== 0x65 /* 'e' */) {
          const keyBytes = parseBytes();
          const key = utf8.decode(keyBytes);
          const valStart = pos;
          // pieces 字段体积大且无需转字符串，直接跳过二进制拷贝
          const isLargePieces = key === "pieces" || key === "ed2k" || key === "filehash";
          const val = parseNode(depth + 1, skipBinary || isLargePieces);
          const valEnd = pos;
          if (depth === 0 && key === "info") {
            infoSlice = bytes.subarray(valStart, valEnd);
          }
          dict[key] = val;
        }
        if (pos >= bytes.length) throw new Error("Bencode 字典缺少结束符");
        pos++;
        return dict;
      }

      throw new Error("未知的 Bencode 类型标记");
    }

    let root;
    try {
      root = parseNode(0, false);
    } catch {
      return null;
    }

    if (!root || !infoSlice || !root.info || typeof root.info !== "object") {
      return null;
    }

    const decodeStr = u8 => (u8 instanceof Uint8Array ? cleanText(utf8.decode(u8)) : "");
    const info = root.info;
    const name = decodeStr(info["name.utf-8"]) || decodeStr(info.name) || "";

    let sizeBytes = 0;
    let fileCount = 1;
    if (typeof info.length === "number" && info.length > 0) {
      sizeBytes = info.length;
    } else if (Array.isArray(info.files)) {
      fileCount = info.files.length;
      for (const f of info.files) {
        if (f && typeof f.length === "number" && f.length > 0) {
          sizeBytes += f.length;
        }
      }
    }

    const trackers = [];
    const addTracker = rawU8 => {
      const tr = decodeStr(rawU8);
      if (tr && /^(?:https?|udp|wss?):\/\//i.test(tr) && !trackers.includes(tr) && trackers.length < MAX_MAGNET_TRACKERS) {
        trackers.push(tr);
      }
    };
    if (root.announce) addTracker(root.announce);
    if (Array.isArray(root["announce-list"])) {
      for (const tier of root["announce-list"]) {
        if (Array.isArray(tier)) {
          for (const item of tier) addTracker(item);
        } else {
          addTracker(tier);
        }
      }
    }

    return {
      infoSlice,
      name,
      sizeBytes,
      sizeText: formatBytes(sizeBytes),
      fileCount,
      trackers
    };
  }

  /* 计算字节切片的 40 位大写 SHA-1 十六进制摘要（兼容浏览器 WebCrypto 与 Node crypto） */
  async function sha1Hex(uint8Slice) {
    const u8 = uint8Slice instanceof Uint8Array ? uint8Slice : new Uint8Array(uint8Slice);
    if (globalThis.crypto?.subtle?.digest) {
      // 复制到独立 ArrayBuffer 避免带偏移 subarray 在部分环境中摘要整个底层 buffer
      const copy = new Uint8Array(u8.byteLength);
      copy.set(u8);
      const buf = await globalThis.crypto.subtle.digest("SHA-1", copy.buffer);
      return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    if (typeof require === "function") {
      const nodeCrypto = require("node:crypto");
      return nodeCrypto.createHash("sha1").update(u8).digest("hex").toUpperCase();
    }
    throw new Error("当前环境不支持 SHA-1 摘要计算");
  }

  /* 将 .torrent 二进制字节流转换为标准磁力链接（保留名称与 Tracker 列表） */
  async function torrentBytesToMagnet(inputBytes, fallbackName = "") {
    const parsed = parseBencodeTorrent(inputBytes);
    if (!parsed) return null;

    const infoHash = await sha1Hex(parsed.infoSlice);
    const cleanFallback = cleanText(String(fallbackName || "").replace(/\.torrent$/i, ""));
    const displayName = parsed.name || cleanFallback || `种子资源 ${infoHash.slice(0, 8)}`;

    const parts = [`xt=urn:btih:${infoHash}`];
    if (displayName) {
      parts.push(`dn=${encodeURIComponent(displayName)}`);
    }
    for (const tr of parsed.trackers) {
      parts.push(`tr=${encodeURIComponent(tr)}`);
    }

    return {
      protocol: "magnet",
      key: `btih:${infoHash}`,
      infoHash,
      hash: infoHash,
      uri: `magnet:?${parts.join("&")}`,
      name: displayName,
      sizeBytes: parsed.sizeBytes,
      sizeText: parsed.sizeText,
      fileCount: parsed.fileCount,
      trackers: parsed.trackers
    };
  }

  /* 从 mypikpak.com 的 localStorage 键值快照提取认证与校验请求头 */
  function extractPikPakCredentials(storageMap) {
    const entries = storageMap && typeof storageMap === "object" ? Object.entries(storageMap) : [];
    let accessToken = "";
    let tokenType = "Bearer";
    let clientIdFromCreds = "";
    let captchaToken = "";
    let clientIdFromCaptcha = "";
    let rawDeviceId = "";

    for (const [key, rawVal] of entries) {
      if (rawVal == null) continue;
      const valStr = String(rawVal);

      if (key === "deviceid" || key === "device_id") {
        rawDeviceId = valStr.trim().replace(/^"|"$/g, "");
        continue;
      }

      if (/^captcha_/i.test(key)) {
        try {
          const obj = JSON.parse(valStr);
          if (obj && typeof obj.captcha_token === "string" && obj.captcha_token.trim()) {
            captchaToken = obj.captcha_token.trim();
            clientIdFromCaptcha = key.slice("captcha_".length).trim();
          }
        } catch {
          /* 忽略非 JSON 项 */
        }
        continue;
      }

      if (/(?:^credentials_|token|auth)/i.test(key) && !/captcha/i.test(key)) {
        try {
          const obj = JSON.parse(valStr);
          if (obj && typeof obj.access_token === "string" && obj.access_token.trim().length > 10) {
            accessToken = obj.access_token.trim();
            tokenType = (typeof obj.token_type === "string" && obj.token_type.trim()) || "Bearer";
            const cm = /^credentials_([A-Za-z0-9_-]+)$/i.exec(key);
            if (cm) clientIdFromCreds = cm[1];
          }
        } catch {
          /* 忽略非 JSON 项 */
        }
      }
    }

    const clientId = clientIdFromCaptcha || clientIdFromCreds || DEFAULT_CLIENT_ID;
    let deviceId = rawDeviceId;
    if (rawDeviceId.includes(".")) {
      const parts = rawDeviceId.split(".");
      const tail = parts[parts.length - 1] || "";
      deviceId = tail.length > 32 ? `${parts[0]}.${tail.slice(0, 32)}` : rawDeviceId;
    }

    const authorization = accessToken ? `${tokenType} ${accessToken}` : "";
    const headers = {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json"
    };
    if (authorization) headers.Authorization = authorization;
    if (clientId) headers["x-client-id"] = clientId;
    if (deviceId) headers["x-device-id"] = deviceId;
    if (captchaToken) headers["x-captcha-token"] = captchaToken;

    return {
      loggedIn: Boolean(accessToken),
      accessToken,
      tokenType,
      authorization,
      captchaToken,
      clientId,
      deviceId,
      headers
    };
  }

  /* 构建 PikPak 云下载（离线任务）API 请求体，默认存入官方「云下载 (My Pack)」目录 */
  function buildPikPakCreateTaskBody(resourceUrl, parentId = "") {
    const cleanParent = cleanText(parentId);
    const body = {
      kind: "drive#file",
      name: "",
      upload_type: "UPLOAD_TYPE_URL",
      url: { url: String(resourceUrl || "").trim() },
      params: { from: "file" }
    };
    if (cleanParent) {
      body.parent_id = cleanParent;
    } else {
      body.parent_id = "";
      body.folder_type = "DOWNLOAD";
    }
    return body;
  }

  /* 统一解析 PikPak 创建离线任务的 HTTP 状态码与返回体，输出清晰的中文状态 */
  function interpretPikPakApiResponse(httpStatus, data) {
    const payload = data && typeof data === "object" ? data : {};
    const phase = String(payload.task?.phase || payload.file?.phase || "");
    if (httpStatus >= 200 && httpStatus < 300 && !payload.error && !Number(payload.error_code) &&
        !/(?:^|_)(?:ERROR|FAILED)$/i.test(phase) &&
        (payload.task?.id || payload.file?.id || payload.task_id || httpStatus === 202)) {
      const task = payload.task || {};
      const file = payload.file || {};
      return {
        ok: true,
        code: "ok",
        taskId: String(task.id || file.id || payload.task_id || ""),
        taskName: cleanText(task.name || task.file_name || file.name || ""),
        phase
      };
    }

    const errCode = Number(payload.error_code);
    const errStr = String(payload.error || "");
    const errDesc = cleanText(payload.error_description || payload.message || "");

    // captcha_token 过期也可能带有 401 或 token expired，不能误判为账号退出。
    if (errCode === 9 || /captcha/i.test(errStr + " " + errDesc)) {
      return {
        ok: false,
        code: "captcha",
        message: "PikPak 需要刷新网页安全令牌或完成验证。"
      };
    }

    if (httpStatus === 401 || errCode === 16 || /unauthenticated|invalid.*token|token.*expired|login/i.test(errStr + " " + errDesc)) {
      return {
        ok: false,
        code: "login",
        message: "PikPak 登录已过期或尚未登录，请先登录网盘再重试。"
      };
    }

    if (/space|quota|storage.*full|limit.*exceed|daily.*limit/i.test(errStr + " " + errDesc)) {
      return {
        ok: false,
        code: "quota",
        message: errDesc && /[\u4e00-\u9fa5]/.test(errDesc)
          ? `PikPak 配额或空间受限：${errDesc}`
          : "PikPak 云存储空间或今日离线下载配额已满，请清理网盘后重试。"
      };
    }

    if (/invalid.*url|unsupported|parse.*fail/i.test(errStr + " " + errDesc)) {
      return {
        ok: false,
        code: "invalid",
        message: "PikPak 无法识别该资源链接，请检查链接是否完整。"
      };
    }

    if (httpStatus >= 200 && httpStatus < 300) {
      return { ok: false, code: "error", message: "PikPak 未确认任务创建成功，请查看网盘任务列表。" };
    }

    return {
      ok: false,
      code: "error",
      message: errDesc && /[\u4e00-\u9fa5]/.test(errDesc)
        ? `存入 PikPak 失败：${errDesc}`
        : `存入 PikPak 失败（状态码 ${httpStatus || "未知"}），请稍后重试。`
    };
  }

  /* 对待提交的资源链接数组进行校验、规范化与按特征码去重 */
  function sanitizeBatchLinks(rawLinks, maxCount = MAX_BATCH_LINKS) {
    if (!Array.isArray(rawLinks)) return [];
    const seen = new Set();
    const valid = [];
    for (const item of rawLinks) {
      const parsed = parseResourceLink(item);
      if (!parsed) continue;
      if (seen.has(parsed.key)) continue;
      seen.add(parsed.key);
      valid.push(parsed.uri);
      if (valid.length >= maxCount) break;
    }
    return valid;
  }

  return {
    SETTINGS_KEY,
    SETTINGS_VERSION,
    TORRENT_CACHE_PREFIX,
    DEFAULT_CLIENT_ID,
    PIKPAK_DRIVE_URL,
    PIKPAK_CREATE_TASK_URL,
    PIKPAK_API_FILES_URL,
    MAX_BATCH_LINKS,
    DEFAULT_SETTINGS,
    cleanText,
    normalizeSite,
    normalizeSettings,
    isSiteEnabled,
    setSiteEnabled,
    formatBytes,
    base32ToHex,
    normalizeBtihHash,
    parseEd2kLink,
    parseMagnetLink,
    parseResourceLink,
    isSupportedResourceLink,
    extractResourceLinksFromText,
    isDiscuzThreadPage,
    inspectTorrentAnchor,
    extractAttachmentUrlFromHtml,
    classifyNonTorrentResponse,
    parseBencodeTorrent,
    sha1Hex,
    torrentBytesToMagnet,
    extractPikPakCredentials,
    buildPikPakCreateTaskBody,
    interpretPikPakApiResponse,
    sanitizeBatchLinks
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = pikpakCore;
}
