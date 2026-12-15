const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (process.platform !== "win32") {
  console.log("非 Windows 平台，跳过目录联接测试。");
  process.exit(0);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "quiet-play-path-"));
const root = path.join(temp, "原页播放 测试");
const scripts = path.join(root, "scripts");
const entry = path.join(temp, "QuietPlayChromeTools-FixedID");
const launcher = "修复重启后扩展消失-Windows.cmd";
function run(expected) {
  const result = spawnSync("cmd.exe", ["/d", "/c", launcher], {
    cwd: scripts, env: { ...process.env, LOCALAPPDATA: temp },
    input: "\r\n", encoding: "utf8", timeout: 15000, windowsHide: true
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stdout + result.stderr);
  if (!expected) assert.ok(result.stdout.includes(entry), result.stdout);
}

try {
  fs.mkdirSync(scripts, { recursive: true });
  for (const file of [launcher, "prepare-fixed-id.ps1"]) {
    fs.copyFileSync(path.join(__dirname, "..", "scripts", file), path.join(scripts, file));
  }
  const manifest = path.join(root, "manifest.json");
  fs.writeFileSync(manifest, '{"key":"YWJj"}');
  run(1);
  assert.ok(!fs.existsSync(entry));
  fs.copyFileSync(path.join(__dirname, "..", "manifest.json"), manifest);
  run(0);
  run(0);
  assert.ok(fs.lstatSync(entry).isSymbolicLink());
  assert.equal(fs.realpathSync.native(entry), fs.realpathSync.native(root));
  fs.unlinkSync(entry);
  fs.mkdirSync(entry);
  const marker = path.join(entry, "保留.txt");
  fs.writeFileSync(marker, "保留");
  run(1);
  assert.equal(fs.readFileSync(marker, "utf8"), "保留");
  console.log("固定 ID 加载路径的创建、重复运行、公钥校验与已有目录保护测试通过。");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
