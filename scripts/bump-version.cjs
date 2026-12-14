#!/usr/bin/env node
/* 扩展版本号安全递增工具与 Git pre-commit 自动兜底脚本（零外部依赖） */
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT_DIR = path.resolve(__dirname, "..");

function parseSemver(raw) {
  const m = String(raw || "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    extra: m[4] !== undefined ? Number(m[4]) : null
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (const k of ["major", "minor", "patch"]) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1;
  }
  const ea = pa.extra || 0;
  const eb = pb.extra || 0;
  if (ea !== eb) return ea > eb ? 1 : -1;
  return 0;
}

function nextVersion(current, mode = "patch") {
  const cur = parseSemver(current);
  if (!cur) {
    throw new Error(`无法解析当前版本号：${current}`);
  }
  const normalized = String(mode || "patch").trim().toLowerCase();
  if (normalized === "patch") {
    return `${cur.major}.${cur.minor}.${cur.patch + 1}`;
  }
  if (normalized === "minor") {
    return `${cur.major}.${cur.minor + 1}.0`;
  }
  if (normalized === "major") {
    return `${cur.major + 1}.0.0`;
  }
  const explicit = parseSemver(mode);
  if (explicit) {
    return explicit.extra !== null
      ? `${explicit.major}.${explicit.minor}.${explicit.patch}.${explicit.extra}`
      : `${explicit.major}.${explicit.minor}.${explicit.patch}`;
  }
  throw new Error(`不支持的版本递增参数：${mode}（可选 patch / minor / major 或如 1.16.0）`);
}

/* 判断某个相对路径是否属于会影响用户端扩展运行的源码/资源文件 */
function isRuntimeExtensionFile(relPath) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!norm) return false;
  // 排除文档、测试、AI 规则、辅助脚本与编辑器目录
  if (
    /^(README\.md|AGENTS\.md|CLAUDE\.md|GEMINI\.md)$/i.test(norm) ||
    /^(doc|tests|scripts|\.git|\.githooks|\.github|\.cursor|\.agents|\.agent|\.idea|\.vscode|node_modules)\//i.test(norm)
  ) {
    return false;
  }
  if (norm === "manifest.json") return true;
  if (/^(icons|updater)\//i.test(norm)) return true;
  // 根目录运行期 JS / CSS / HTML
  if (!norm.includes("/") && /\.(js|css|html)$/i.test(norm)) return true;
  return false;
}

function replaceManifestVersion(manifestText, targetVersion) {
  const re = /("version"\s*:\s*")([^"]+)(")/;
  if (!re.test(manifestText)) {
    throw new Error("manifest.json 中未找到 version 字段。");
  }
  return manifestText.replace(re, `$1${targetVersion}$3`);
}

function syncPopupPlaceholderVersion(popupText, targetVersion) {
  let updated = popupText;
  updated = updated.replace(
    /(<span id="sidebar-update-ver" class="sidebar-update-ver">)v[^<]+(<\/span>)/,
    `$1v${targetVersion}$2`
  );
  updated = updated.replace(
    /(<strong id="purify-update-ver">)v[^<]+(<\/strong>)/,
    `$1v${targetVersion}$2`
  );
  return updated;
}

function bumpInDirectory(rootDir, mode = "patch", { syncPopup = true } = {}) {
  const manifestPath = path.join(rootDir, "manifest.json");
  const rawManifest = fs.readFileSync(manifestPath, "utf8");
  const parsed = JSON.parse(rawManifest);
  const previousVersion = String(parsed.version || "");
  const updatedVersion = nextVersion(previousVersion, mode);

  if (updatedVersion === previousVersion) {
    return { changed: false, previousVersion, updatedVersion, touchedFiles: [] };
  }

  const nextManifestText = replaceManifestVersion(rawManifest, updatedVersion);
  fs.writeFileSync(manifestPath, nextManifestText, "utf8");
  const touchedFiles = ["manifest.json"];

  if (syncPopup) {
    const popupPath = path.join(rootDir, "popup.html");
    if (fs.existsSync(popupPath)) {
      const rawPopup = fs.readFileSync(popupPath, "utf8");
      const nextPopup = syncPopupPlaceholderVersion(rawPopup, updatedVersion);
      if (nextPopup !== rawPopup) {
        fs.writeFileSync(popupPath, nextPopup, "utf8");
        touchedFiles.push("popup.html");
      }
    }
  }

  return { changed: true, previousVersion, updatedVersion, touchedFiles };
}

function runGit(args, cwd = ROOT_DIR) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function readGitManifestVersion(refSpec, cwd = ROOT_DIR) {
  try {
    const text = runGit(["show", refSpec], cwd);
    const parsed = JSON.parse(text);
    return String(parsed.version || "");
  } catch {
    return "";
  }
}

/* Git pre-commit 自动兜底：暂存区包含扩展运行期改动但版本号尚未大于 HEAD 时，自动补丁位 +1 并暂存 */
function runAutoStagedHook(cwd = ROOT_DIR) {
  if (process.env.SKIP_VERSION_BUMP === "1") {
    return { action: "skipped_env" };
  }

  const stagedRaw = runGit(["diff", "--cached", "--name-only", "--diff-filter=ACMRD"], cwd);
  const stagedFiles = stagedRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!stagedFiles.length) {
    return { action: "no_staged_files" };
  }

  const runtimeChanges = stagedFiles.filter(isRuntimeExtensionFile);
  if (!runtimeChanges.length) {
    return { action: "no_runtime_changes" };
  }

  const headVersion = readGitManifestVersion("HEAD:manifest.json", cwd);
  if (!headVersion) {
    // 首次提交无 HEAD，不自动改动
    return { action: "no_head" };
  }

  const stagedVersion = readGitManifestVersion(":manifest.json", cwd);
  const diskManifest = JSON.parse(fs.readFileSync(path.join(cwd, "manifest.json"), "utf8"));
  const diskVersion = String(diskManifest.version || "");

  // 只要暂存区版本已高于 HEAD，说明 AI 或开发者已经手动递增，直接放行
  if (stagedVersion && compareSemver(stagedVersion, headVersion) > 0) {
    return { action: "already_bumped", headVersion, currentVersion: stagedVersion };
  }

  // 若磁盘版本已经递增但忘了 git add manifest.json，检查是否有其它未暂存修改
  if (diskVersion && compareSemver(diskVersion, headVersion) > 0) {
    runGit(["add", "--", "manifest.json"], cwd);
    return { action: "staged_existing_bump", headVersion, currentVersion: diskVersion };
  }

  // 若工作区 manifest.json 存在未暂存修改，为避免覆盖用户手工半暂存状态，仅当无冲突时自动递增
  const unstagedManifest = runGit(["diff", "--name-only", "--", "manifest.json"], cwd).trim();
  if (unstagedManifest) {
    throw new Error(
      "检测到本次提交包含扩展运行期代码改动，但 manifest.json 版本号未递增且存在未暂存修改。请先运行 `node scripts/bump-version.cjs patch` 并重新暂存 manifest.json。"
    );
  }

  // 检查 popup.html 是否存在未暂存改动，避免部分暂存时误带入未暂存内容
  const unstagedPopup = runGit(["diff", "--name-only", "--", "popup.html"], cwd).trim();
  const res = bumpInDirectory(cwd, "patch", { syncPopup: !unstagedPopup });
  for (const rel of res.touchedFiles) {
    runGit(["add", "--", rel], cwd);
  }
  return {
    action: "auto_bumped",
    headVersion,
    previousVersion: res.previousVersion,
    updatedVersion: res.updatedVersion,
    touchedFiles: res.touchedFiles
  };
}

if (require.main === module) {
  const arg = process.argv[2] || "patch";
  try {
    if (arg === "--auto-staged") {
      const outcome = runAutoStagedHook(ROOT_DIR);
      if (outcome.action === "auto_bumped") {
        console.log(`[版本兜底] 检测到扩展代码变更且版本未更新，已自动递增：v${outcome.previousVersion} -> v${outcome.updatedVersion}`);
      } else if (outcome.action === "staged_existing_bump") {
        console.log(`[版本兜底] 已自动暂存更新后的版本号：v${outcome.currentVersion}`);
      }
      process.exit(0);
    }

    const res = bumpInDirectory(ROOT_DIR, arg, { syncPopup: true });
    if (res.changed) {
      console.log(`扩展版本已更新：v${res.previousVersion} -> v${res.updatedVersion}（同步文件：${res.touchedFiles.join(", ")}）`);
    } else {
      console.log(`扩展版本保持不变：v${res.updatedVersion}`);
    }
  } catch (error) {
    console.error(`[版本管理错误] ${error?.message || error}`);
    process.exit(1);
  }
}

module.exports = {
  parseSemver,
  compareSemver,
  nextVersion,
  isRuntimeExtensionFile,
  replaceManifestVersion,
  syncPopupPlaceholderVersion,
  bumpInDirectory,
  runAutoStagedHook
};
