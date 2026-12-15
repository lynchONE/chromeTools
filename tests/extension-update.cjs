const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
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
  assert.equal(core.selectLatestCandidate(rel15, branch16).source, "branch", "master 分支版本更高时应优先选择 master 分支");
  assert.equal(core.selectLatestCandidate(null, branch16).version, "1.16.0");

  // 4. 更新来源校验白名单（防路径穿越或非 master 分支）
  assert.equal(core.validateUpdateRef("branch", "master"), true);
  assert.equal(core.validateUpdateRef("branch", "main"), false);
  assert.match(branch16.downloadUrl, /\/refs\/heads\/master$/);
  const migrated = core.normalizeUpdateData({
    ...branch16, ref: "main", lastCheckedAt: 123, downloadUrl: "https://github.com/lynchONE/chromeTools/archive/refs/heads/main.zip"
  });
  assert.equal(migrated.latestVersion, "");
  assert.equal(migrated.lastCheckedAt, 0);
  assert.equal(migrated.downloadUrl, core.GITHUB_MAIN_ZIP_URL);
  assert.equal(core.validateUpdateRef("branch", "dev"), false);
  assert.equal(core.validateUpdateRef("tag", "v1.16.0"), true);
  assert.equal(core.validateUpdateRef("tag", "../evil"), false);
  assert.equal(core.validateUpdateRef("tag", "v1;rm -rf"), false);

  for (const tag of ["..", "a..b", ".dev", "test.lock", "bad."]) assert.equal(core.validateUpdateRef("tag", tag), false);
  for (const version of ["1.2.3abc", "1.2.3.4.5", "1.00", "65536", "0.0"]) {
    assert.equal(core.parseBranchManifestInfo({ version }), null);
  }

  // 5. Native Messaging 错误翻译与平台路径
  assert.equal(core.translateNativeHostError("Specified native messaging host not found.").status, "not_installed");
  assert.equal(core.translateNativeHostError("Access to the specified native messaging host is forbidden.").status, "forbidden");
  assert.equal(core.translateNativeHostError("Native host has exited.").status, "error");
  assert.match(core.installerHintForPlatform("win").scriptPath, /安装更新助手-Windows\.cmd$/);
  assert.match(core.installerHintForPlatform("mac").scriptPath, /安装更新助手-macOS\.command$/);
  const linux = core.installerHintForPlatform("linux");
  assert.equal(linux.label, "Linux");
  assert.equal(linux.scriptPath, "updater/安装更新助手-Linux.sh");
  assert.equal(linux.uninstallPath, "updater/卸载更新助手-Linux.sh");

  // 6. 摘要计算
  const avail = core.summarizeUpdateState({
    latestVersion: "1.16.0",
    helper: { status: "ready" }
  }, "1.15.0");
  assert.equal(avail.hasUpdate, true);
  assert.equal(avail.helperReady, true);
  assert.equal(avail.tone, "available");
  assert.equal(core.summarizeUpdateState({ latestVersion: "1.15.1" }, "1.15.2").tone, "ahead");
  const pending = {
    latestVersion: "1.18.5",
    lastError: "更新包版本不高于本地版本，请重新检查更新。",
    helper: { status: "ready", installedVersion: "1.18.5" }
  };
  const reload = core.summarizeUpdateState(pending, "1.18.2");
  assert.equal(reload.needsReload, true);
  assert.equal(reload.hasUpdate, false);
  assert.match(reload.subline, /无需再次下载/);
  assert.equal(core.summarizeUpdateState(pending, "1.18.5").needsReload, false);
  assert.notEqual(core.summarizeUpdateState(pending, "1.18.5").tone, "error");
  assert.equal(core.summarizeUpdateState({}, "1.18.2", "1.18.6").needsReload, true);
  assert.equal(core.summarizeUpdateState(pending, "1.18.2", "1.18.2").needsReload, false);
}

async function runServiceTests() {
  const serviceCode = fs.readFileSync(path.join(__dirname, "..", "update-service.js"), "utf8");

  function createSandbox({ fetchImpl, nativeImpl, currentVersion = "1.15.0", previousPeriod }) {
    const storageMap = new Map();
    const notifications = [];
    const alarms = new Map();
    if (previousPeriod) alarms.set(core.UPDATE_ALARM_NAME, { periodInMinutes: previousPeriod });
    const events = {};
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
        onAlarm: { addListener: fn => { events.alarm = fn; } }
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
        onInstalled: { addListener: fn => { events.install = fn; } },
        onStartup: { addListener: fn => { events.startup = fn; } }
      }
    };

    const sandbox = {
      console, Date, Math, Promise, Set, Map, Array, Object, Number, String, Boolean, JSON, Error, RegExp,
      encodeURIComponent, AbortController,
      setTimeout: (fn, ms) => ms === 350 ? fn() : setTimeout(fn, ms),
      clearTimeout,
      fetch: fetchImpl,
      chrome,
      extensionUpdateCore: core
    };
    vm.runInNewContext(serviceCode, sandbox, { filename: "update-service.js" });
    const message = type => new Promise(resolve => {
      assert.ok(sandbox.handleExtensionUpdateMessage({ type: "quiet-play:update-" + type }, resolve));
    });
    return { sandbox, notifications, alarms, events, message, storageMap, getReloadCount: () => reloadCount };
  }

  function makeResp(status, body) {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  }

  // 旧后台曾把已落盘的新版标成可安装。断网时也应直接返回重载提示。
  {
    let requests = 0;
    const { message, storageMap } = createSandbox({
      currentVersion: "1.18.2",
      fetchImpl: async () => { requests++; throw Error("离线"); },
      nativeImpl: async () => { requests++; throw Error("不应再次覆盖"); }
    });
    storageMap.set(core.UPDATE_DATA_KEY, {
      latestVersion: "1.18.5", helper: { status: "ready", installedVersion: "1.18.5" },
      lastError: "更新包版本不高于本地版本，请重新检查更新。"
    });
    assert.equal((await message("apply")).needsReload, true);
    assert.equal(requests, 0);
  }

  // 从每日闹钟迁移，模拟浏览器启动、打开主页、定时唤醒与网络恢复。
  {
    let checks = 0;
    let pings = 0;
    let offline = false;
    let resume;
    const pending = new Promise(resolve => { resume = resolve; });
    const { sandbox, notifications, alarms, events, message, storageMap } = createSandbox({
      previousPeriod: 1440,
      fetchImpl: async url => {
        if (url.includes("/releases/latest")) return makeResp(404, {});
        if (offline) throw new Error("离线");
        if (url !== core.GITHUB_MANIFEST_API) checks++;
        await pending;
        return makeResp(200, { version: "1.18.2" });
      },
      nativeImpl: async () => {
        pings++;
        return { ok: true, hostVersion: "1.1.2" };
      }
    });
    const idle = () => new Promise(resolve => setImmediate(resolve));
    const data = () => storageMap.get(core.UPDATE_DATA_KEY);
    const expire = () => { data().lastCheckedAt = Date.now() - 61000; };
    const alarm = () => events.alarm({ name: core.UPDATE_ALARM_NAME });
    await idle();
    const scheduled = alarms.get(core.UPDATE_ALARM_NAME);
    assert.equal(scheduled.periodInMinutes, 15);
    await sandbox.initExtensionUpdateScheduler();
    assert.equal(alarms.get(core.UPDATE_ALARM_NAME), scheduled, "后台唤醒不能推迟已有闹钟");

    const cached = await message("get-state");
    assert.equal(cached.summary.hasUpdate, false, "主页不等待网络检查");
    events.startup();
    events.install();
    alarm();
    await idle();
    assert.equal(checks, 1, "多个入口同时触发只检查一次");
    assert.equal(pings, 0, "自动检查不启动本地助手");
    const probe = message("ping-helper");
    assert.equal((await probe).helper.status, "ready", "本地检测不等待慢速的版本查询");
    resume();
    await idle();
    assert.equal(data().latestVersion, "1.18.2");
    assert.equal(data().helper.status, "ready");
    assert.equal(notifications.length, 1);
    await message("get-state");
    await idle();
    assert.equal(checks, 1, "一分钟内重复打开复用结果");
    expire();
    events.startup();
    await idle();
    assert.equal(checks, 2);
    expire();
    alarm();
    await idle();
    assert.equal(checks, 3);
    assert.equal(notifications.length, 1, "同一版本只通知一次");
    expire();
    offline = true;
    await message("get-state");
    await idle();
    assert.ok(data().lastError);
    assert.equal(data().latestVersion, "1.18.2");
    offline = false;
    expire();
    await message("get-state");
    await idle();
    assert.equal(data().lastError, "");
    assert.equal(checks, 4);
    await sandbox.saveUpdateSettings({ autoCheck: false });
    assert.equal(alarms.has(core.UPDATE_ALARM_NAME), false);
    expire();
    events.startup();
    events.install();
    alarm();
    await message("get-state");
    await idle();
    assert.equal(checks, 4, "关闭后各自动入口均不发请求");
    assert.equal((await message("check")).ok, true);
    assert.equal(checks, 5, "仍可手动检查");
    expire();
    await sandbox.saveUpdateSettings({ autoCheck: true });
    await idle();
    assert.equal(checks, 6, "重新开启时补查");
    assert.equal(alarms.get(core.UPDATE_ALARM_NAME).periodInMinutes, 15);
  }

  // 弹窗已经显示缓存中的可用更新，点击热更新时要采用补查得到的新版本。
  {
    let resume;
    const pending = new Promise(resolve => { resume = resolve; });
    const targets = [];
    const { message, storageMap } = createSandbox({
      fetchImpl: async url => {
        if (url.includes("/releases/latest")) return makeResp(404, {});
        await pending;
        return makeResp(200, { version: "1.18.2" });
      },
      nativeImpl: async msg => {
        if (msg.action === "ping") return { ok: true, hostVersion: "1.1.2" };
        targets.push(msg.expectedVersion);
        return { ok: true, version: msg.expectedVersion };
      }
    });
    storageMap.set(core.UPDATE_DATA_KEY, { latestVersion: "1.18.1", lastCheckedAt: Date.now() - 90000 });
    assert.equal((await message("get-state")).data.latestVersion, "1.18.1");
    const applying = message("apply");
    await new Promise(resolve => setImmediate(resolve));
    resume();
    assert.equal((await applying).ok, true);
    assert.deepEqual(targets, ["1.18.2"]);
  }

  // 原始清单和内容接口在发布后可能暂时不一致，下载时主分支还可能再次前进。
  {
    let apiVersion = "1.18.4";
    let rawVersion = "1.18.3";
    let packageVersion = "1.18.5";
    let diskVersion = "1.18.3";
    const calls = [];
    const { message, getReloadCount } = createSandbox({
      currentVersion: "1.18.3",
      fetchImpl: async url => url === core.GITHUB_LATEST_RELEASE_API ? makeResp(404, {})
        : makeResp(200, { version: url === core.GITHUB_MANIFEST_API ? apiVersion : rawVersion }),
      nativeImpl: async msg => {
        if (msg.action === "ping") return { ok: true, hostVersion: "1.1.2", installedVersion: diskVersion, platform: "windows" };
        calls.push(msg);
        return { ok: true, version: packageVersion };
      }
    });
    assert.equal((await message("check")).data.latestVersion, "1.18.4");
    [apiVersion, rawVersion] = [rawVersion, apiVersion];
    assert.equal((await message("check")).data.latestVersion, "1.18.4");
    diskVersion = "1.18.2";
    assert.match((await message("apply")).error, /核对目录/);
    assert.equal(calls.length, 0);
    diskVersion = "1.18.3";
    packageVersion = "1.18.3";
    const failed = await message("apply");
    assert.equal(failed.ok, false);
    assert.equal(failed.summary.tone, "error");
    assert.match(failed.summary.subline, /不一致/);
    assert.equal(getReloadCount(), 0);
    packageVersion = "1.18.5";
    const [a, b] = await Promise.all([message("apply"), message("apply")]);
    assert.equal(a.version, "1.18.5");
    assert.equal(b.data.justUpdated.toVersion, "1.18.5");
    assert.equal(calls.length, 2, "重复点击只执行一次覆盖");
    assert.equal(calls[1].expectedVersion, "1.18.4");
    assert.equal(getReloadCount(), 1);
  }

  // S1：无 Release 时回退 master 分支发现新版 + 静默检查推送通知且同版本去重 + 一键热更新调用 native host 并触发 reload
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
          return { ok: true, hostVersion: "1.1.2", platform: "windows", extDir: "C:\\ext", installedVersion: "1.15.0" };
        }
        if (msg.action === "update") {
          assert.equal(msg.refType, "branch");
          assert.equal(msg.ref, "master");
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

  // Release 限流时仍直接读取 master 的 version，旧助手升级后可再次执行热更新。
  {
    let hostVersion = "1.0.0";
    const { sandbox } = createSandbox({
      fetchImpl: async url => {
        if (url.includes("/releases/latest") || url === core.GITHUB_MANIFEST_API) return makeResp(403, {});
        assert.ok(url.startsWith("https://raw.githubusercontent.com/lynchONE/chromeTools/refs/heads/master/manifest.json?"));
        return makeResp(200, { version: "1.16.0" });
      },
      nativeImpl: async msg => msg.action === "ping" ? { ok: true, hostVersion } : { ok: true, version: "1.16.0" }
    });
    const check = await sandbox.checkForExtensionUpdate();
    assert.equal(check.data.ref, "master");
    assert.equal(check.data.helper.status, "outdated");
    assert.equal((await sandbox.applyExtensionUpdate()).needHelper, true);
    hostVersion = "1.1.2";
    assert.equal((await sandbox.applyExtensionUpdate()).reloading, true);
  }

  // 原始文件不可达时用内容接口，所有远端请求都失败时本地检测仍然有效。
  {
    let offline = false;
    const { sandbox } = createSandbox({
      fetchImpl: async (url, options) => {
        if (offline || url !== core.GITHUB_MANIFEST_API) throw new Error("网络不可达");
        assert.match(url, /\/contents\/manifest.json\?ref=master$/);
        assert.equal(options.headers.Accept, "application/vnd.github.raw+json");
        return makeResp(200, { version: "1.15.0" });
      },
      nativeImpl: async () => ({ ok: true, hostVersion: "1.1.2" })
    });
    assert.equal((await sandbox.checkForExtensionUpdate()).data.latestVersion, "1.15.0");
    offline = true;
    const failed = await sandbox.checkForExtensionUpdate();
    assert.equal(failed.ok, false);
    assert.equal(failed.data.helper.status, "ready");
    const ping = await new Promise(resolve => sandbox.handleExtensionUpdateMessage({ type: "quiet-play:update-ping-helper" }, resolve));
    assert.equal(ping.helper.status, "ready");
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
    assert.equal(pingRes.hostVersion, "1.1.2");
    assert.equal(pingRes.installedVersion, "1.15.0");
    assert.equal(fs.realpathSync.native(pingRes.extDir), fs.realpathSync.native(fakeExtDir));

    // H2：非法 refType / 非法 tag 必须被宿主拦截拒绝
    const badTag = await callHost({ action: "update", refType: "tag", ref: "../evil" });
    assert.equal(badTag.ok, false);
    assert.match(badTag.error, /不合法/);

    const badBranch = await callHost({ action: "update", refType: "branch", ref: "evil" });
    assert.equal(badBranch.ok, false);
    assert.match(badBranch.error, /主分支/);
    const oldBranch = await callHost({ action: "update", refType: "branch", ref: "main" });
    assert.equal(oldBranch.ok, false);
    assert.match(oldBranch.error, /master/);

    const badAction = await callHost({ action: "exec_shell" });
    assert.equal(badAction.ok, false);
    assert.match(badAction.error, /不支持/);

    // 模拟收到带 .git 的压缩包，保护目录内的路径超过旧版 Windows 助手的遍历上限。
    const longRef = path.join(tmpDir, "ext-sync", ".git", "refs", "codex", "turn-diffs",
      "checkpoints", "a".repeat(80), "b".repeat(80), "ref");
    assert.ok(longRef.length > 260);
    await fsp.mkdir(path.dirname(longRef), { recursive: true });
    await fsp.writeFile(longRef, "保留");
    await fsp.mkdir(path.join(tmpDir, "pkg-new", ".git"), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, "pkg-new", ".git", "HEAD"), "不得写入");
    const nested = path.join(tmpDir, "ext-sync", "nested", ".Git", "config");
    await fsp.mkdir(path.dirname(nested), { recursive: true });
    await fsp.writeFile(nested, "保留嵌套仓库");
    const obsolete = path.join(tmpDir, "ext-sync", "obsolete", "child");
    await fsp.mkdir(obsolete, { recursive: true });
    await fsp.writeFile(path.join(obsolete, "old.js"), "旧文件");

    // H3：在临时目录中验证解压、同步和安装写入，不修改本机注册表
    const psTestScript = path.join(tmpDir, "verify-sync.ps1");
    await fsp.writeFile(psTestScript, "\uFEFF" + `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$hostScript = [System.IO.File]::ReadAllText('${path.join(hostDir, "host-win.ps1").replace(/'/g, "''")}', [System.Text.Encoding]::UTF8)
# 提取宿主逻辑，截断读取标准输入的入口。
$hostScript = $hostScript.Replace([string][char]13, '')
$idx = $hostScript.LastIndexOf('try {' + [char]10 + '  $msg = Read-NativeMessage')
if ($idx -lt 0) { throw "宿主入口定位失败" }
Invoke-Expression ($hostScript.Substring(0, $idx))
$urls = Resolve-DownloadUrls -refType "branch" -ref "master"
if ($urls.Count -ne 2 -or ($urls -notmatch '/lynchONE/chromeTools/.*refs/heads/master(\.zip)?$')) {
  throw "更新地址必须限定在目标仓库的 master 分支"
}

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

# 清单最后写入。用真实读锁阻止提交，验证新增、改写及被删除的文件全部回滚。
$new = Join-Path $pkgRoot "new-feature.js"
$added = Join-Path $pkgRoot "added.js"
$removed = Join-Path $extRoot "removed.js"
[IO.File]::WriteAllText($new, "变更")
[IO.File]::WriteAllText($added, "新增")
[IO.File]::WriteAllText($removed, "原版")
$lock = [IO.File]::OpenRead((Join-Path $extRoot "manifest.json"))
try {
  Sync-ExtensionDirectory $pkgRoot $extRoot (Join-Path $PSScriptRoot "rollback")
  throw "文件占用时不应报告成功"
} catch {
  if ($_.Exception.Message -notmatch '已恢复旧版本.*占用') { throw }
} finally { $lock.Dispose() }
if ((Test-Path (Join-Path $extRoot "added.js")) -or
    [IO.File]::ReadAllText((Join-Path $extRoot "new-feature.js")) -ne 'ok' -or
    [IO.File]::ReadAllText($removed) -ne '原版') { throw "回滚不完整" }

# 用本地 ZIP 跑完整安装流程，所有目标和助手文件均在临时目录中。
$EXT_DIR_FILE = Join-Path $PSScriptRoot "ext-dir.txt"
[IO.File]::WriteAllText($EXT_DIR_FILE, $extRoot)
$key = '${manifest.key}'
$localManifest = Join-Path $extRoot "manifest.json"
[IO.File]::WriteAllText($localManifest, (@{manifest_version=3;version="1.16.0";key=$key} | ConvertTo-Json))
$message = @{action="update"; refType="branch"; ref="master"; currentVersion="1.16.0"; expectedVersion="1.17.0"}
function Download-PackageZip($urls, $destZip) {
  [IO.File]::WriteAllText((Join-Path $pkgRoot "manifest.json"), ($packageManifest | ConvertTo-Json))
  [IO.Compression.ZipFile]::CreateFromDirectory($pkgRoot, $destZip)
}
$packageManifest = @{manifest_version=3;version="1.18.0"}
function Assert-Rejected([string]$reason) {
  try {
    Invoke-HandleMessage $message
    throw "不应安装无效的更新包"
  } catch { if ($_.Exception.Message -notmatch $reason) { throw } }
  if ((Read-ManifestObj $extRoot).version -ne "1.16.0" -or (Test-Path (Join-Path $extRoot "added.js"))) {
    throw "校验失败后目录发生了变化"
  }
}
Assert-Rejected "公钥"
$packageManifest.key = $key
$packageManifest.version = "1.16.1"
Assert-Rejected "下载包"
$message.expectedVersion = $packageManifest.version = "1.16.0.0"
Assert-Rejected "不高于"
$message.expectedVersion = "1.17.0"
$packageManifest.version = "1.18.0"
$message.refType = "tag"
$message.ref = "v1.17.0"
Assert-Rejected "下载包"
$message.refType = "branch"
$message.ref = "master"
$result = Invoke-HandleMessage $message
if (-not $result.ok -or $result.version -ne "1.18.0" -or (Read-ManifestObj $extRoot).version -ne "1.18.0" -or
    (Test-Path $removed) -or -not (Test-Path (Join-Path $extRoot "added.js"))) { throw "整包覆盖失败" }

# 3) 只加载安装器的写入函数，使用真实的 Windows 文件锁。
$installer = '${path.join(__dirname, "..", "updater", "install-win.ps1").replace(/'/g, "''")}'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($installer, [ref]$null, [ref]$null)
$func = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Install-HelperFile' }, $false)
. ([scriptblock]::Create($func.Extent.Text))
$target = Join-Path $PSScriptRoot "助手清单.json"
$old = [Text.Encoding]::UTF8.GetBytes('{"version":1}')
$new = [Text.Encoding]::UTF8.GetBytes('{"version":2}')
Install-HelperFile $target $old

# 在第一次重试时释放读锁，无需依赖系统调度时序。
$script:retries = 0
function Start-Sleep([int]$Milliseconds) {
  $script:retries++
  if ($script:retries -eq 1) { $reader.Dispose() }
}
$reader = [IO.File]::OpenRead($target)
try {
  Install-HelperFile $target $old
  if ($retries -ne 0) { throw "清单未变时不应尝试覆盖" }
  Install-HelperFile $target $new
  if ($retries -ne 1 -or [IO.File]::ReadAllText($target) -ne '{"version":2}') {
    throw "读锁释放后应自动完成替换"
  }
} finally { $reader.Dispose() }

# 分别阻止替换和读取，验证重试耗尽后原文件完好且未留下临时文件。
foreach ($share in 'Read', 'None') {
  $lock = [IO.File]::Open($target, 'Open', 'Read', $share)
  try {
    Install-HelperFile $target $old
    throw "持续占用时不应报告安装成功"
  } catch {
    if ($_.Exception.Message -notmatch '仍被占用.*助手清单.json') { throw }
  } finally { $lock.Dispose() }
  if ([IO.File]::ReadAllText($target) -ne '{"version":2}') { throw "重试失败时应保留原清单" }
  if (Get-ChildItem -LiteralPath $PSScriptRoot -Filter "*.tmp") { throw "安装临时文件未清理" }
}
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
        if (code !== 0) reject(new Error(`PowerShell 安全、同步与安装测试失败 (code=${code}): ${err} ${out}`));
        else resolve(out.trim());
      });
    });
    assert.match(psOut, /SYNC_AND_ZIPSLIP_OK/);
    assert.equal(await fsp.readFile(longRef, "utf8"), "保留");
    assert.equal(await fsp.readFile(path.join(tmpDir, "ext-sync", ".git", "HEAD"), "utf8"), "ref: refs/heads/main");
    assert.ok(!fs.existsSync(path.join(tmpDir, "ext-bk", ".git")));
    assert.equal(await fsp.readFile(nested, "utf8"), "保留嵌套仓库");
    assert.ok(!fs.existsSync(path.join(tmpDir, "ext-sync", "obsolete")));
    assert.equal(await fsp.readFile(path.join(tmpDir, "ext-bk", "obsolete", "child", "old.js"), "utf8"), "旧文件");

    // H4：从实际双击入口运行，覆盖 chcp 65001 下自检消息头误带 BOM 的情况。
    // 在临时副本中禁用注册表写入，并将助手安装目录隔离到临时目录。
    const installerDir = path.join(fakeExtDir, "updater");
    const entry = "安装更新助手-Windows.cmd";
    await fsp.mkdir(installerDir);
    for (const name of [entry, "host-win.cmd", "host-win.ps1"]) {
      await fsp.copyFile(path.join(__dirname, "..", "updater", name), path.join(installerDir, name));
    }
    const installer = await fsp.readFile(path.join(__dirname, "..", "updater", "install-win.ps1"), "utf8");
    const isolated = installer.replace(/^\$REG_ROOTS = @\([\s\S]*?^\)/m, "$REG_ROOTS = @()");
    assert.doesNotMatch(isolated, /HKCU:/i, "测试副本不能包含真实注册表路径");
    await fsp.writeFile(path.join(installerDir, "install-win.ps1"), isolated);
    const output = execFileSync("cmd.exe", ["/d", "/c", entry], {
      cwd: installerDir, env: { ...process.env, LOCALAPPDATA: tmpDir },
      input: "\r\n", encoding: "utf8", windowsHide: true, timeout: 20000
    });
    assert.match(output, /自检通过！.*已绑定扩展 v1\.15\.0/);
    const nativeManifest = path.join(tmpDir, "QuietPlayChromeToolsUpdater", core.NATIVE_HOST_NAME + ".json");
    const installed = JSON.parse(await fsp.readFile(nativeManifest, "utf8"));
    assert.deepEqual(installed.allowed_origins, [`chrome-extension://${core.FIXED_EXTENSION_ID}/`]);

    // H5：直到安装和通信自检结束才释放锁。先锁原始清单，再同时锁住备用宿主。
    const installWithLocks = files => {
      const command = `
        $ErrorActionPreference = "Stop"
        $locks = @()
        try {
          foreach ($file in (ConvertFrom-Json $env:LOCK_FILES)) {
            $locks += [IO.File]::Open($file, 'Open', 'Read', 'None')
          }
          & .\\install-win.ps1
          exit $LASTEXITCODE
        } finally {
          foreach ($lock in $locks) { $lock.Dispose() }
        }`;
      const log = execFileSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command
      ], {
        cwd: installerDir, encoding: "utf8", windowsHide: true, timeout: 20000,
        env: { ...process.env, LOCALAPPDATA: tmpDir, LOCK_FILES: JSON.stringify(files) }
      });
      assert.match(log, /自动切换到备用目录/);
      assert.match(log, /自检通过！.*已绑定扩展 v1\.15\.0/);
      assert.match(log, /安装成功！/);
      const file = log.match(/助手清单：([^\r\n]+)/)[1];
      const config = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.deepEqual(config.allowed_origins, installed.allowed_origins);
      assert.equal(config.path, path.join(path.dirname(file), "host-win.cmd"));
      return path.dirname(file);
    };
    const root = path.dirname(nativeManifest);
    const standby = installWithLocks([nativeManifest]);
    assert.equal(standby, path.join(root, "standby"));
    const independent = installWithLocks([nativeManifest, path.join(standby, "host-win.ps1")]);
    assert.equal(path.dirname(independent), root);
    assert.match(path.basename(independent), /^standby-[a-f0-9]{32}$/);
    assert.deepEqual(JSON.parse(await fsp.readFile(nativeManifest, "utf8")), installed);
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
    const testHook = path.join(tmpRepo, ".githooks", "pre-commit");
    await fsp.copyFile(path.join(__dirname, "..", ".githooks", "pre-commit"), testHook);
    // 跨平台拷贝或 ZIP 解压后可能没有执行位，Linux 的 Git 会直接跳过该钩子。
    if (process.platform !== "win32") await fsp.chmod(testHook, 0o755);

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
  if (process.platform === "linux") {
    execFileSync("/usr/bin/python3", ["-I", path.join(__dirname, "linux-updater.py")], { stdio: "inherit" });
  }
  await runVersionBumpAndHookTests();
  console.log("扩展版本检查、原生热更新与自动升版钩子单元测试全部通过");
}

main().catch(err => {
  console.error("测试失败：", err);
  process.exit(1);
});
