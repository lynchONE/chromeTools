const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const core = require("../update-core.js");
const bumper = require("../scripts/bump-version.cjs");
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));

function runCoreTests() {
  // 1. manifest.json 固定公钥与 FIXED_EXTENSION_ID 字节级一致性校验
  assert.ok(typeof manifest.key === "string" && manifest.key.length > 100, "manifest.json 应包含固定 RSA 公钥");
  const der = Buffer.from(manifest.key, "base64");
  const hex = crypto.createHash("sha256").update(der).digest("hex").slice(0, 32);
  const computedId = [...hex].map(ch => String.fromCharCode("a".charCodeAt(0) + parseInt(ch, 16))).join("");
  assert.equal(computedId, core.FIXED_EXTENSION_ID, "manifest.key 计算出的扩展 ID 必须与 FIXED_EXTENSION_ID 一致");
  assert.ok(manifest.permissions.includes("nativeMessaging"), "manifest.json 应声明 nativeMessaging 权限");

  // 2. 语义版本比较
  assert.equal(core.normalizeVersion("v1.15.0"), "1.15.0");
  assert.equal(core.compareVersions("1.15.0", "1.14.3"), 1);
  assert.equal(core.compareVersions("1.15.0", "1.15.0.0"), 0);
  assert.equal(core.compareVersions("1.14.9", "1.15.0"), -1);
  assert.equal(core.compareVersions("2.0.0", "1.99.99"), 1);

  // 3. 双源择优（高版本优先；同版本优先 Release 保留更新日志）
  const rel15 = core.parseReleaseInfo({
    tag_name: "v1.15.0",
    name: "v1.15.0 正式版",
    body: "## 更新内容\n- 支持 **热更新**\n- 修复已知问题",
    html_url: "https://github.com/lynchONE/chromeTools/releases/tag/v1.15.0"
  });
  const branch15 = core.parseBranchManifestInfo({ version: "1.15.0" });
  const branch16 = core.parseBranchManifestInfo({ version: "1.16.0" });
  assert.equal(core.selectLatestCandidate(rel15, branch15).source, "release", "同版本应优先选择带日志的 Release");
  assert.match(core.selectLatestCandidate(rel15, branch15).notes, /支持 热更新/);
  assert.equal(core.selectLatestCandidate(rel15, branch16).source, "branch", "main 分支版本更高时应优先选择 main 分支");
  assert.equal(core.selectLatestCandidate(null, branch16).version, "1.16.0");

  // 4. 更新来源校验白名单（防路径穿越或非 main 分支）
  assert.equal(core.validateUpdateRef("branch", "main"), true);
  assert.equal(core.validateUpdateRef("branch", "dev"), false);
  assert.equal(core.validateUpdateRef("tag", "v1.16.0"), true);
  assert.equal(core.validateUpdateRef("tag", "../evil"), false);
  assert.equal(core.validateUpdateRef("tag", "v1;rm -rf"), false);

  // 5. Native Messaging 错误翻译与平台路径
  assert.equal(core.translateNativeHostError("Specified native messaging host not found.").status, "not_installed");
  assert.equal(core.translateNativeHostError("Access to the specified native messaging host is forbidden.").status, "forbidden");
  assert.equal(core.translateNativeHostError("Native host has exited.").status, "error");
  assert.match(core.installerHintForPlatform("win").scriptPath, /安装更新助手-Windows\.cmd$/);
  assert.match(core.installerHintForPlatform("mac").scriptPath, /安装更新助手-macOS\.command$/);

  // 6. 摘要计算
  const avail = core.summarizeUpdateState({
    latestVersion: "1.16.0",
    helper: { status: "ready" }
  }, "1.15.0");
  assert.equal(avail.hasUpdate, true);
  assert.equal(avail.helperReady, true);
  assert.equal(avail.tone, "available");
}

async function runServiceTests() {
  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "update-service.js"), "utf8");

  function createSandbox({ fetchImpl, nativeImpl, currentVersion = "1.15.0" }) {
    const storageMap = new Map();
    const notifications = [];
    const alarms = new Map();
    let reloadCount = 0;

    const chrome = {
      storage: {
        local: {
          get: async keys => {
            const out = {};
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) {
              if (storageMap.has(k)) out[k] = structuredClone(storageMap.get(k));
            }
            return out;
          },
          set: async obj => {
            for (const [k, v] of Object.entries(obj)) storageMap.set(k, structuredClone(v));
          }
        }
      },
      alarms: {
        create: async (name, info) => { alarms.set(name, info); },
        clear: async name => { alarms.delete(name); },
        get: async name => alarms.get(name) || null,
        onAlarm: { addListener: () => {} }
      },
      notifications: {
        create: async (id, opt) => { notifications.push({ id, ...opt }); },
        clear: async () => {},
        onClicked: { addListener: () => {} }
      },
      tabs: { create: async () => ({ id: 1 }) },
      runtime: {
        id: core.FIXED_EXTENSION_ID,
        getManifest: () => ({ version: currentVersion }),
        getPlatformInfo: async () => ({ os: "win" }),
        getURL: p => `chrome-extension://${core.FIXED_EXTENSION_ID}/${p}`,
        sendNativeMessage: (hostName, msg, cb) => {
          assert.equal(hostName, core.NATIVE_HOST_NAME);
          Promise.resolve(nativeImpl(msg)).then(
            res => cb(res),
            err => {
              chrome.runtime.lastError = { message: err.message };
              cb(undefined);
              chrome.runtime.lastError = null;
            }
          );
        },
        reload: () => { reloadCount += 1; },
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} }
      }
    };

    const sandbox = {
      console, Date, Math, Promise, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, RegExp,
      encodeURIComponent, AbortController,
      setTimeout: fn => { fn(); return 0; },
      clearTimeout: () => {},
      fetch: fetchImpl,
      chrome,
      extensionUpdateCore: core
    };
    vm.runInNewContext(serviceCode, sandbox, { filename: "update-service.js" });
    return { sandbox, notifications, alarms, getReloadCount: () => reloadCount };
  }

  function makeResp(status, body) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  }

  // S1：无 Release 时回退 main 分支发现新版 + 静默检查推送通知且同版本去重 + 一键热更新调用 native host 并触发 reload
  {
    const nativeCalls = [];
    const { sandbox, notifications, getReloadCount } = createSandbox({
      fetchImpl: async url => {
        if (url.includes("/releases/latest")) return makeResp(404, { message: "Not Found" });
        if (url.includes("/manifest.json")) return makeResp(200, { manifest_version: 3, version: "1.16.0" });
        throw new Error("未预期请求: " + url);
      },
      nativeImpl: async msg => {
        nativeCalls.push(msg);
        if (msg.action === "ping") {
          return { ok: true, hostVersion: "1.0.0", platform: "windows", extDir: "C:\\ext", installedVersion: "1.15.0" };
        }
        if (msg.action === "update") {
          assert.equal(msg.refType, "branch");
          assert.equal(msg.ref, "main");
          return { ok: true, version: "1.16.0", previousVersion: "1.15.0", fileCount: 42 };
        }
        throw new Error("未知消息");
      }
    });

    const c1 = await sandbox.checkForExtensionUpdate({ silent: true });
    assert.equal(c1.ok, true);
    assert.equal(c1.summary.hasUpdate, true);
    assert.equal(c1.data.latestVersion, "1.16.0");
    assert.equal(c1.data.helper.status, "ready");
    assert.equal(notifications.length, 1, "后台静默检查发现新版本应推送通知");

    await sandbox.checkForExtensionUpdate({ silent: true });
    assert.equal(notifications.length, 1, "同一新版本不应重复推送通知");

    const applied = await sandbox.applyExtensionUpdate();
    assert.equal(applied.ok, true);
    assert.equal(applied.reloading, true);
    assert.equal(applied.version, "1.16.0");
    assert.equal(getReloadCount(), 1, "覆盖成功后必须调用 chrome.runtime.reload() 热重载");
    assert.equal(applied.data.justUpdated.fromVersion, "1.15.0");
    assert.equal(applied.data.justUpdated.toVersion, "1.16.0");
    assert.ok(nativeCalls.some(m => m.action === "update"));
  }

  // S2：未安装本地更新助手时优雅回报 needHelper，不触发 reload
  {
    const { sandbox, getReloadCount } = createSandbox({
      fetchImpl: async url => {
        if (url.includes("/releases/latest")) return makeResp(404, {});
        if (url.includes("/manifest.json")) return makeResp(200, { version: "1.16.0" });
        throw new Error("未预期请求: " + url);
      },
      nativeImpl: async () => {
        throw new Error("Specified native messaging host not found.");
      }
    });

    const applied = await sandbox.applyExtensionUpdate();
    assert.equal(applied.ok, false);
    assert.equal(applied.needHelper, true);
    assert.equal(applied.data.helper.status, "not_installed");
    assert.equal(getReloadCount(), 0);
  }
}

/* 在 Windows 上直接实测 updater/host-win.cmd + host-win.ps1 的二进制 Native Messaging 协议与安全防护 */
async function runWindowsHostProtocolTests() {
  if (process.platform !== "win32") return;

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "qp-updater-host-test-"));
  const hostDir = path.join(tmpDir, "host");
  const fakeExtDir = path.join(tmpDir, "ext");
  await fsp.mkdir(hostDir, { recursive: true });
  await fsp.mkdir(fakeExtDir, { recursive: true });

  try {
    await fsp.copyFile(path.join(__dirname, "..", "updater", "host-win.cmd"), path.join(hostDir, "host-win.cmd"));
    await fsp.copyFile(path.join(__dirname, "..", "updater", "host-win.ps1"), path.join(hostDir, "host-win.ps1"));
    await fsp.writeFile(path.join(hostDir, "ext-dir.txt"), fakeExtDir, "utf8");
    await fsp.writeFile(
      path.join(fakeExtDir, "manifest.json"),
      JSON.stringify({ manifest_version: 3, name: "测试扩展", version: "1.15.0", key: manifest.key }),
      "utf8"
    );

    const callHost = payload => new Promise((resolve, reject) => {
      const child = spawn("cmd.exe", ["/c", path.join(hostDir, "host-win.cmd")], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true
      });
      const chunks = [];
      let stderr = "";
      child.stdout.on("data", chunk => chunks.push(chunk));
      child.stderr.on("data", chunk => { stderr += chunk.toString("utf8"); });
      child.on("error", reject);
      child.on("close", () => {
        const buf = Buffer.concat(chunks);
        if (buf.length < 4) {
          reject(new Error("宿主未输出有效 Native Messaging 帧，stderr=" + stderr));
          return;
        }
        const len = buf.readUInt32LE(0);
        const jsonBuf = buf.subarray(4, 4 + len);
        try {
          resolve(JSON.parse(jsonBuf.toString("utf8")));
        } catch (err) {
          reject(new Error(`解析宿主 JSON 失败：${err.message}，原始：${jsonBuf.toString("utf8")}`));
        }
      });

      const body = Buffer.from(JSON.stringify(payload), "utf8");
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length, 0);
      child.stdin.write(Buffer.concat([header, body]));
      child.stdin.end();
    });

    // H1：真实二进制协议 ping 通信
    const pingRes = await callHost({ action: "ping" });
    assert.equal(pingRes.ok, true, "Windows 原生更新宿主 ping 必须成功");
    assert.equal(pingRes.platform, "windows");
    assert.equal(pingRes.installedVersion, "1.15.0");
    assert.equal(fs.realpathSync.native(pingRes.extDir), fs.realpathSync.native(fakeExtDir));

    // H2：非法 refType / 非法 tag 必须被宿主拦截拒绝
    const badTag = await callHost({ action: "update", refType: "tag", ref: "../evil" });
    assert.equal(badTag.ok, false);
    assert.match(badTag.error, /不合法/);

    const badBranch = await callHost({ action: "update", refType: "branch", ref: "evil" });
    assert.equal(badBranch.ok, false);
    assert.match(badBranch.error, /主分支/);

    const badAction = await callHost({ action: "exec_shell" });
    assert.equal(badAction.ok, false);
    assert.match(badAction.error, /不支持/);

    // H3：验证 Zip Slip 恶意压缩包防护与目录覆盖保护 .git（调用独立 PowerShell 验证核心函数）
    const psTestScript = path.join(tmpDir, "verify-sync.ps1");
    await fsp.writeFile(psTestScript, "\uFEFF" + `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$hostScript = [System.IO.File]::ReadAllText('${path.join(hostDir, "host-win.ps1").replace(/'/g, "''")}', [System.Text.Encoding]::UTF8)
# 提取核心函数部分（截断最后的入口 try 块）
$idx = $hostScript.IndexOf("function Invoke-HandleMessage")
Invoke-Expression ($hostScript.Substring(0, $idx))

# 1) 构造恶意 Zip Slip 压缩包，必须被 Expand-ZipSafely 拦截
$evilZip = '${path.join(tmpDir, "evil.zip").replace(/'/g, "''")}'
$zip = [System.IO.Compression.ZipFile]::Open($evilZip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  $e = $zip.CreateEntry("../../pwn.txt")
  $sw = New-Object System.IO.StreamWriter($e.Open())
  $sw.Write("bad")
  $sw.Dispose()
} finally { $zip.Dispose() }

$blocked = $false
try {
  Expand-ZipSafely -zipPath $evilZip -extractDir '${path.join(tmpDir, "evil-out").replace(/'/g, "''")}'
} catch {
  if ($_.Exception.Message -match '路径穿越') { $blocked = $true }
}
if (-not $blocked) { throw "Zip Slip 未被拦截" }

# 2) 验证 Sync-ExtensionDirectory 覆盖新文件、删除旧托管文件、并绝对保留 .git
$pkgRoot = '${path.join(tmpDir, "pkg-new").replace(/'/g, "''")}'
$extRoot = '${path.join(tmpDir, "ext-sync").replace(/'/g, "''")}'
$bkRoot  = '${path.join(tmpDir, "ext-bk").replace(/'/g, "''")}'
New-Item -ItemType Directory -Path (Join-Path $extRoot ".git") -Force | Out-Null
[System.IO.File]::WriteAllText((Join-Path $extRoot ".git\\HEAD"), "ref: refs/heads/main")
[System.IO.File]::WriteAllText((Join-Path $extRoot "old-removed.js"), "old")
[System.IO.File]::WriteAllText((Join-Path $extRoot "manifest.json"), '{"manifest_version":3,"version":"1.15.0"}')
New-Item -ItemType Directory -Path $pkgRoot -Force | Out-Null
[System.IO.File]::WriteAllText((Join-Path $pkgRoot "manifest.json"), '{"manifest_version":3,"version":"1.16.0"}')
[System.IO.File]::WriteAllText((Join-Path $pkgRoot "new-feature.js"), "ok")

$copied = Sync-ExtensionDirectory -pkgRoot $pkgRoot -extDir $extRoot -backupDir $bkRoot
if ($copied -ne 2) { throw "copied=$copied" }
if (-not (Test-Path (Join-Path $extRoot ".git\\HEAD"))) { throw ".git 被误删" }
if (Test-Path (Join-Path $extRoot "old-removed.js")) { throw "已移除旧文件未清理" }
if (-not (Test-Path (Join-Path $extRoot "new-feature.js"))) { throw "新文件未写入" }
$ver = (Get-Content (Join-Path $extRoot "manifest.json") -Raw | ConvertFrom-Json).version
if ($ver -ne "1.16.0") { throw "版本号未更新: $ver" }
Write-Output "SYNC_AND_ZIPSLIP_OK"
`, "utf8");

    const psOut = await new Promise((resolve, reject) => {
      const p = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psTestScript], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });
      let out = "";
      let err = "";
      p.stdout.on("data", d => { out += d.toString("utf8"); });
      p.stderr.on("data", d => { err += d.toString("utf8"); });
      p.on("close", code => {
        if (code !== 0) reject(new Error(`PowerShell 安全与同步测试失败 (code=${code}): ${err} ${out}`));
        else resolve(out.trim());
      });
    });
    assert.match(psOut, /SYNC_AND_ZIPSLIP_OK/);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

async function runVersionBumpAndHookTests() {
  // 1. 纯逻辑校验：版本递增与运行期文件判定
  assert.equal(bumper.nextVersion("1.15.0", "patch"), "1.15.1");
  assert.equal(bumper.nextVersion("1.15.3", "minor"), "1.16.0");
  assert.equal(bumper.nextVersion("1.15.3", "major"), "2.0.0");
  assert.equal(bumper.nextVersion("1.15.0", "1.18.2"), "1.18.2");

  assert.equal(bumper.isRuntimeExtensionFile("content.js"), true);
  assert.equal(bumper.isRuntimeExtensionFile("popup.html"), true);
  assert.equal(bumper.isRuntimeExtensionFile("updater/host-win.ps1"), true);
  assert.equal(bumper.isRuntimeExtensionFile("icons/icon.svg"), true);
  assert.equal(bumper.isRuntimeExtensionFile("README.md"), false);
  assert.equal(bumper.isRuntimeExtensionFile("doc/progress.md"), false);
  assert.equal(bumper.isRuntimeExtensionFile("tests/huawei-grow.cjs"), false);
  assert.equal(bumper.isRuntimeExtensionFile("AGENTS.md"), false);
  assert.equal(bumper.isRuntimeExtensionFile("CLAUDE.md"), false);
  assert.equal(bumper.isRuntimeExtensionFile(".cursor/rules/version-bump.mdc"), false);
  assert.equal(bumper.isRuntimeExtensionFile("scripts/bump-version.cjs"), false);

  // 2. 在隔离临时 Git 仓库中端到端实测 .githooks/pre-commit 自动兜底
  const tmpRepo = await fsp.mkdtemp(path.join(os.tmpdir(), "qp-bump-hook-test-"));
  const { execFileSync } = require("node:child_process");
  const git = (args, extraEnv = {}) => execFileSync("git", args, {
    cwd: tmpRepo,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    await fsp.mkdir(path.join(tmpRepo, "scripts"), { recursive: true });
    await fsp.mkdir(path.join(tmpRepo, ".githooks"), { recursive: true });
    await fsp.mkdir(path.join(tmpRepo, "doc"), { recursive: true });
    await fsp.copyFile(path.join(__dirname, "..", "scripts", "bump-version.cjs"), path.join(tmpRepo, "scripts", "bump-version.cjs"));
    await fsp.copyFile(path.join(__dirname, "..", ".githooks", "pre-commit"), path.join(tmpRepo, ".githooks", "pre-commit"));

    await fsp.writeFile(
      path.join(tmpRepo, "manifest.json"),
      JSON.stringify({ manifest_version: 3, name: "测试扩展", version: "1.15.0", key: manifest.key }, null, 2) + "\n",
      "utf8"
    );
    await fsp.writeFile(
      path.join(tmpRepo, "popup.html"),
      '<span id="sidebar-update-ver" class="sidebar-update-ver">v1.15.0</span><strong id="purify-update-ver">v1.15.0</strong>',
      "utf8"
    );
    await fsp.writeFile(path.join(tmpRepo, "content.js"), "// v1\n", "utf8");
    await fsp.writeFile(path.join(tmpRepo, "README.md"), "# test\n", "utf8");

    git(["init"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Tester"]);
    git(["config", "core.hooksPath", ".githooks"]);
    git(["add", "."]);
    git(["commit", "-m", "init"]);

    const readCommittedVer = () => JSON.parse(git(["show", "HEAD:manifest.json"])).version;
    assert.equal(readCommittedVer(), "1.15.0");

    // 场景 A：仅修改 README.md，不应递增版本号
    await fsp.writeFile(path.join(tmpRepo, "README.md"), "# test doc only\n", "utf8");
    git(["add", "README.md"]);
    git(["commit", "-m", "docs only"]);
    assert.equal(readCommittedVer(), "1.15.0", "仅修改文档时不应递增版本号");

    // 场景 B：修改 content.js 但忘记升版 -> pre-commit 应自动升为 1.15.1 并同步 popup.html 与保持 key 不变
    await fsp.writeFile(path.join(tmpRepo, "content.js"), "// v2 fix\n", "utf8");
    git(["add", "content.js"]);
    git(["commit", "-m", "fix runtime without manual bump"]);
    const committedB = JSON.parse(git(["show", "HEAD:manifest.json"]));
    assert.equal(committedB.version, "1.15.1", "漏升版本时钩子应自动递增补丁位至 1.15.1");
    assert.equal(committedB.key, manifest.key, "自动升版绝不能破坏固定公钥 key");
    assert.match(git(["show", "HEAD:popup.html"]), /v1\.15\.1/, "popup.html 占位版本号应一并同步");

    // 场景 C：AI 已提前手动升到 1.16.0 -> 钩子绝不重复递增
    bumper.bumpInDirectory(tmpRepo, "minor", { syncPopup: true });
    await fsp.writeFile(path.join(tmpRepo, "content.js"), "// v3 feature\n", "utf8");
    git(["add", "content.js", "manifest.json", "popup.html"]);
    git(["commit", "-m", "feat with manual minor bump"]);
    assert.equal(readCommittedVer(), "1.16.0", "已手动递增的版本不应被钩子重复递增");

    // 场景 D：SKIP_VERSION_BUMP=1 临时跳过自动升版
    await fsp.writeFile(path.join(tmpRepo, "content.js"), "// v4 skip\n", "utf8");
    git(["add", "content.js"]);
    git(["commit", "-m", "skip bump"], { SKIP_VERSION_BUMP: "1" });
    assert.equal(readCommittedVer(), "1.16.0", "设置 SKIP_VERSION_BUMP=1 应允许跳过自动递增");
  } finally {
    await fsp.rm(tmpRepo, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

async function main() {
  runCoreTests();
  await runServiceTests();
  await runWindowsHostProtocolTests();
  await runVersionBumpAndHookTests();
  console.log("扩展版本检查、原生热更新与自动升版钩子单元测试全部通过");
}

main().catch(err => {
  console.error("测试失败：", err);
  process.exit(1);
});
