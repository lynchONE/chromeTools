/* 扩展版本检查与本地 Native Messaging 热更新核心模型（零外部依赖，兼容扩展与 Node 单测） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.extensionUpdateCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const UPDATE_DATA_KEY = "quiet-play:extension-update:data";
  const UPDATE_SETTINGS_KEY = "quiet-play:extension-update:settings";
  const UPDATE_ALARM_NAME = "quiet-play:extension-update-check";
  const UPDATE_NOTIFY_PREFIX = "quiet-play:extension-update-notify:";

  const NATIVE_HOST_NAME = "com.quietplay.chrometools.updater";
  const FIXED_EXTENSION_ID = "didapcllkbckpgjeogbhnibhkfhaphdp";

  const GITHUB_OWNER = "lynchONE";
  const GITHUB_REPO = "chromeTools";
  const GITHUB_BRANCH = "master";
  const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`;
  const GITHUB_RELEASES_PAGE_URL = `${GITHUB_REPO_URL}/releases`;
  const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
  const GITHUB_MANIFEST_RAW_URL = `https://raw.githubusercontent.com/${GITHUB_REPO_SLUG}/refs/heads/${GITHUB_BRANCH}/manifest.json`;
  const GITHUB_MANIFEST_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/contents/manifest.json?ref=${GITHUB_BRANCH}`;
  const GITHUB_MAIN_ZIP_URL = `https://codeload.github.com/${GITHUB_REPO_SLUG}/zip/refs/heads/${GITHUB_BRANCH}`;

  const DEFAULT_SETTINGS = Object.freeze({
    autoCheck: true,
    notifyOnUpdate: true
  });

  function sanitizeSettings(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    return {
      autoCheck: typeof s.autoCheck === "boolean" ? s.autoCheck : DEFAULT_SETTINGS.autoCheck,
      notifyOnUpdate: typeof s.notifyOnUpdate === "boolean" ? s.notifyOnUpdate : DEFAULT_SETTINGS.notifyOnUpdate
    };
  }

  function normalizeVersion(raw) {
    if (typeof raw !== "string" && typeof raw !== "number") return "";
    const text = String(raw).trim().replace(/^v/i, "");
    const match = text.match(/^(\d+(?:\.\d+){0,3})/);
    return match ? match[1] : "";
  }

  function parseVersionParts(raw) {
    const clean = normalizeVersion(raw);
    if (!clean) return [];
    return clean.split(".").map(n => Number.parseInt(n, 10) || 0);
  }

  /* 语义版本号比较：a > b 返回 1，a < b 返回 -1，相等返回 0 */
  function compareVersions(a, b) {
    const pa = parseVersionParts(a);
    const pb = parseVersionParts(b);
    if (!pa.length && !pb.length) return 0;
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = pa[i] || 0;
      const vb = pb[i] || 0;
      if (va > vb) return 1;
      if (va < vb) return -1;
    }
    return 0;
  }

  function validateUpdateRef(refType, ref) {
    if (refType === "branch") {
      return ref === GITHUB_BRANCH;
    }
    if (refType === "tag") {
      return typeof ref === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(ref)
        && !ref.includes("..") && !ref.startsWith(".") && !ref.endsWith(".") && !ref.endsWith(".lock");
    }
    return false;
  }

  function buildDownloadUrl(refType, ref) {
    if (refType === "tag" && validateUpdateRef("tag", ref)) {
      return `https://codeload.github.com/${GITHUB_REPO_SLUG}/zip/refs/tags/${encodeURIComponent(ref)}`;
    }
    return GITHUB_MAIN_ZIP_URL;
  }

  function summarizeReleaseNotes(rawBody, maxLen = 360) {
    if (typeof rawBody !== "string") return "";
    const cleaned = rawBody
      .replace(/\r\n/g, "\n")
      .replace(/^#+\s*/gm, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!cleaned) return "";
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trim()}…` : cleaned;
  }

  function parseReleaseInfo(releaseJson) {
    if (!releaseJson || typeof releaseJson !== "object" || releaseJson.draft || releaseJson.prerelease) return null;
    const tagName = typeof releaseJson.tag_name === "string" ? releaseJson.tag_name.trim() : "";
    const version = normalizeVersion(tagName) || normalizeVersion(releaseJson.name);
    if (!version || !validateUpdateRef("tag", tagName)) return null;
    return {
      version,
      tagName,
      refType: "tag",
      ref: tagName,
      title: typeof releaseJson.name === "string" && releaseJson.name.trim() ? releaseJson.name.trim() : `v${version}`,
      notes: summarizeReleaseNotes(releaseJson.body || ""),
      publishedAt: typeof releaseJson.published_at === "string" ? releaseJson.published_at : "",
      pageUrl: typeof releaseJson.html_url === "string" && /^https:\/\/github\.com\//i.test(releaseJson.html_url)
        ? releaseJson.html_url
        : GITHUB_RELEASES_PAGE_URL,
      downloadUrl: buildDownloadUrl("tag", tagName),
      source: "release"
    };
  }

  function parseBranchManifestInfo(manifestJson) {
    if (!manifestJson || typeof manifestJson !== "object") return null;
    const version = manifestJson.version;
    if (typeof version !== "string" || !/^\d+(?:\.\d+){0,3}$/.test(version)
      || version.split(".").some(n => Number(n) > 65535 || String(Number(n)) !== n)
      || compareVersions(version, "0") <= 0) return null;
    return {
      version,
      tagName: "",
      refType: "branch",
      ref: GITHUB_BRANCH,
      title: `主分支最新代码（v${version}）`,
      notes: "",
      publishedAt: "",
      pageUrl: GITHUB_REPO_URL,
      downloadUrl: GITHUB_MAIN_ZIP_URL,
      source: "branch"
    };
  }

  /* 同时对比 GitHub Release 与 master 分支 manifest.json，取更高版本；同版本优先 Release（含更新说明） */
  function selectLatestCandidate(releaseCandidate, branchCandidate) {
    if (releaseCandidate && !branchCandidate) return releaseCandidate;
    if (!releaseCandidate && branchCandidate) return branchCandidate;
    if (!releaseCandidate && !branchCandidate) return null;
    const cmp = compareVersions(branchCandidate.version, releaseCandidate.version);
    if (cmp > 0) return branchCandidate;
    return releaseCandidate;
  }

  function defaultUpdateData() {
    return {
      latestVersion: "",
      source: "",
      refType: "branch",
      ref: GITHUB_BRANCH,
      title: "",
      notes: "",
      publishedAt: "",
      pageUrl: GITHUB_REPO_URL,
      downloadUrl: GITHUB_MAIN_ZIP_URL,
      lastCheckedAt: 0,
      lastError: "",
      checking: false,
      updating: false,
      updateProgress: "",
      notifiedVersion: "",
      helper: {
        status: "unknown", // unknown | ready | outdated | mismatch | not_installed | forbidden | error
        hostVersion: "",
        platform: "",
        extDir: "",
        installedVersion: "",
        detail: "",
        checkedAt: 0
      },
      justUpdated: {
        fromVersion: "",
        toVersion: "",
        at: 0
      }
    };
  }

  function normalizeUpdateData(raw) {
    const base = defaultUpdateData();
    if (!raw || typeof raw !== "object") return base;
    // 切换发布分支后不能沿用旧分支的版本、检查时间和 ZIP 地址。
    if ((raw.refType === "branch" && raw.ref && raw.ref !== GITHUB_BRANCH)
      || (raw.refType === "tag" && !validateUpdateRef("tag", raw.ref))) {
      raw = { helper: raw.helper, justUpdated: raw.justUpdated };
    }
    const h = raw.helper && typeof raw.helper === "object" ? raw.helper : {};
    const j = raw.justUpdated && typeof raw.justUpdated === "object" ? raw.justUpdated : {};
    const refType = raw.refType === "tag" ? "tag" : "branch";
    const ref = validateUpdateRef(refType, raw.ref) ? raw.ref : (refType === "branch" ? GITHUB_BRANCH : "");

    return {
      ...base,
      latestVersion: normalizeVersion(raw.latestVersion),
      source: raw.source === "release" || raw.source === "branch" ? raw.source : "",
      refType: ref ? refType : "branch",
      ref: ref || GITHUB_BRANCH,
      title: typeof raw.title === "string" ? raw.title : "",
      notes: typeof raw.notes === "string" ? raw.notes : "",
      publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : "",
      pageUrl: typeof raw.pageUrl === "string" && /^https:\/\/github\.com\//i.test(raw.pageUrl) ? raw.pageUrl : GITHUB_REPO_URL,
      downloadUrl: buildDownloadUrl(refType, ref),
      lastCheckedAt: Number.isFinite(Number(raw.lastCheckedAt)) ? Number(raw.lastCheckedAt) : 0,
      lastError: typeof raw.lastError === "string" ? raw.lastError : "",
      checking: Boolean(raw.checking),
      updating: Boolean(raw.updating),
      updateProgress: typeof raw.updateProgress === "string" ? raw.updateProgress : "",
      notifiedVersion: normalizeVersion(raw.notifiedVersion),
      helper: {
        status: ["unknown", "ready", "outdated", "mismatch", "not_installed", "forbidden", "error"].includes(h.status) ? h.status : "unknown",
        hostVersion: typeof h.hostVersion === "string" ? h.hostVersion : "",
        platform: typeof h.platform === "string" ? h.platform : "",
        extDir: typeof h.extDir === "string" ? h.extDir : "",
        installedVersion: normalizeVersion(h.installedVersion),
        detail: typeof h.detail === "string" ? h.detail : "",
        checkedAt: Number.isFinite(Number(h.checkedAt)) ? Number(h.checkedAt) : 0
      },
      justUpdated: {
        fromVersion: normalizeVersion(j.fromVersion),
        toVersion: normalizeVersion(j.toVersion),
        at: Number.isFinite(Number(j.at)) ? Number(j.at) : 0
      }
    };
  }

  function translateNativeHostError(rawMessage) {
    const msg = String(rawMessage || "").trim();
    if (/not found|cannot find|no such file/i.test(msg)) {
      return {
        status: "not_installed",
        detail: "尚未注册本地热更新助手，请运行插件目录内的注册脚本（仅需一次）。"
      };
    }
    if (/forbidden|not allowed|origin/i.test(msg)) {
      return {
        status: "forbidden",
        detail: "扩展 ID 与更新助手注册配置不一致，请重新运行一次注册脚本。"
      };
    }
    if (/exited|disconnected/i.test(msg)) {
      return {
        status: "error",
        detail: "本地更新助手进程异常退出，请重试或重新运行注册脚本。"
      };
    }
    return {
      status: "error",
      detail: msg || "连接本地更新助手失败，请检查注册状态。"
    };
  }

  function installerHintForPlatform(osName) {
    const os = String(osName || "").toLowerCase();
    if (os === "linux") {
      return {
        platform: "linux",
        label: "Linux",
        scriptPath: "updater/安装更新助手-Linux.sh",
        uninstallPath: "updater/卸载更新助手-Linux.sh"
      };
    }
    if (os.includes("mac")) {
      return {
        platform: "macos",
        label: "macOS",
        scriptPath: "updater/安装更新助手-macOS.command",
        uninstallPath: "updater/卸载更新助手-macOS.command"
      };
    }
    return {
      platform: "windows",
      label: "Windows",
      scriptPath: "updater\\安装更新助手-Windows.cmd",
      uninstallPath: "updater\\卸载更新助手-Windows.cmd"
    };
  }

  function summarizeUpdateState(data, currentVersion, localVersion = "") {
    const safe = normalizeUpdateData(data);
    const curVer = normalizeVersion(currentVersion) || "0.0.0";
    // 旧后台会把磁盘版本更高的助手也标为 ready。优先使用当前扩展自身的清单。
    const diskVersion = normalizeVersion(localVersion) || safe.helper.installedVersion;
    const needsReload = compareVersions(diskVersion, curVer) > 0;
    const hasUpdate = !needsReload && compareVersions(safe.latestVersion, curVer) > 0;
    const helperReady = !needsReload && safe.helper.status === "ready";
    const obsoleteError = safe.latestVersion && compareVersions(curVer, safe.latestVersion) >= 0
      && safe.lastError.startsWith("更新包版本不高于本地版本");
    const recentJustUpdated = Boolean(
      safe.justUpdated.toVersion &&
      compareVersions(safe.justUpdated.toVersion, curVer) === 0 &&
      safe.justUpdated.at &&
      Date.now() - safe.justUpdated.at < 24 * 60 * 60 * 1000
    );

    let tone = "idle";
    let badge = "";
    let headline = `当前版本 v${curVer}`;
    let subline = "点击「检查更新」查看 GitHub 最新版本";

    if (safe.updating) {
      tone = "updating";
      badge = "更新中";
      headline = `正在更新至 v${safe.latestVersion || "最新版"}…`;
      subline = safe.updateProgress || "正在下载最新代码包并校验，请稍候…";
    } else if (needsReload) {
      tone = "reload";
      headline = `本地已有 v${diskVersion}，等待重载`;
      subline = `浏览器仍在运行 v${curVer}。点击「重新加载扩展」即可生效，无需再次下载。`;
    } else if (safe.checking) {
      tone = "checking";
      badge = "检查中";
      headline = "正在检查最新版本…";
      subline = `正在连接 GitHub（${GITHUB_REPO_SLUG}）`;
    } else if (safe.lastError && !obsoleteError) {
      tone = "error";
      headline = hasUpdate ? "上次发现新版本 v" + safe.latestVersion : headline;
      subline = safe.lastError;
    } else if (safe.helper.status === "mismatch") {
      tone = "error";
      headline = "浏览器和绑定目录的版本不一致";
      subline = safe.helper.detail;
    } else if (hasUpdate) {
      tone = "available";
      badge = `v${safe.latestVersion}`;
      headline = `发现新版本 v${safe.latestVersion}`;
      subline = helperReady
        ? `当前 v${curVer}，已连接本地热更新助手，点击即可一键热更新并重载。`
        : `当前 v${curVer}，安装一次本地助手即可一键热更新，也可直接下载覆盖。`;
    } else if (safe.latestVersion && compareVersions(curVer, safe.latestVersion) > 0) {
      tone = "ahead";
      headline = `本地版本 v${curVer} 领先`;
      subline = `GitHub 最新版本为 v${safe.latestVersion}，无需更新。`;
    } else if (recentJustUpdated) {
      tone = "just_updated";
      badge = "已更新";
      headline = `已热更新至最新版本 v${curVer}`;
      subline = safe.justUpdated.fromVersion
        ? `刚刚从 v${safe.justUpdated.fromVersion} 平滑升级完成`
        : "扩展已成功热重载并生效";
    } else if (safe.lastCheckedAt > 0) {
      tone = "latest";
      badge = "";
      headline = `已是最新版本 v${curVer}`;
      subline = helperReady
        ? "本地热更新助手已就绪，发现新版本后可一键升级。"
        : "如需日后一键热更新，可先运行一次本地注册脚本。";
    }

    return {
      currentVersion: curVer,
      needsReload,
      diskVersion,
      latestVersion: safe.latestVersion,
      hasUpdate,
      helperReady,
      recentJustUpdated,
      tone,
      badge,
      headline,
      subline
    };
  }

  return {
    UPDATE_DATA_KEY,
    UPDATE_SETTINGS_KEY,
    UPDATE_ALARM_NAME,
    UPDATE_NOTIFY_PREFIX,
    NATIVE_HOST_NAME,
    FIXED_EXTENSION_ID,
    GITHUB_OWNER,
    GITHUB_REPO,
    GITHUB_BRANCH,
    GITHUB_REPO_SLUG,
    GITHUB_REPO_URL,
    GITHUB_RELEASES_PAGE_URL,
    GITHUB_LATEST_RELEASE_API,
    GITHUB_MANIFEST_RAW_URL,
    GITHUB_MANIFEST_API,
    GITHUB_MAIN_ZIP_URL,
    DEFAULT_SETTINGS,
    sanitizeSettings,
    normalizeVersion,
    parseVersionParts,
    compareVersions,
    validateUpdateRef,
    buildDownloadUrl,
    summarizeReleaseNotes,
    parseReleaseInfo,
    parseBranchManifestInfo,
    selectLatestCandidate,
    defaultUpdateData,
    normalizeUpdateData,
    translateNativeHostError,
    installerHintForPlatform,
    summarizeUpdateState
  };
});
