const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const tokenCore = require(path.join(root, "token-core.js"));

function testUnitLogic() {
  // 1. 预设清单完整性检查
  assert.ok(Array.isArray(tokenCore.TOKEN_SITE_PRESETS) && tokenCore.TOKEN_SITE_PRESETS.length >= 8);
  assert.equal(tokenCore.TOKEN_SITE_PRESETS[0].id, "x");
  const ids = new Set();
  for (const preset of tokenCore.TOKEN_SITE_PRESETS) {
    assert.ok(preset.id && !ids.has(preset.id), `重复或无效预设 ID: ${preset.id}`);
    ids.add(preset.id);
    assert.ok(preset.name && preset.shortName);
    assert.ok(Array.isArray(preset.domains) && preset.domains.length > 0);
    assert.ok(Array.isArray(preset.origins) && preset.origins.length > 0);
    assert.ok(Array.isArray(preset.queryUrls) && preset.queryUrls.length > 0);
    assert.ok(preset.fields.some(f => f.primary), `预设缺少主字段: ${preset.id}`);
  }

  // 2. 网址匹配与 origin 规范化
  assert.equal(tokenCore.matchPresetByUrl("https://x.com/home")?.id, "x");
  assert.equal(tokenCore.matchPresetByUrl("https://mobile.x.com/i/flow/login")?.id, "x");
  assert.equal(tokenCore.matchPresetByUrl("https://twitter.com/elonmusk")?.id, "x");
  assert.equal(tokenCore.matchPresetByUrl("https://github.com/lynchONE/chromeTools")?.id, "github");
  assert.equal(tokenCore.matchPresetByUrl("https://www.bilibili.com/video/BV1xx")?.id, "bilibili");
  assert.equal(tokenCore.matchPresetByUrl("https://www.zhihu.com/question/1")?.id, "zhihu");
  assert.equal(tokenCore.matchPresetByUrl("https://m.weibo.cn/detail/1")?.id, "weibo");
  assert.equal(tokenCore.matchPresetByUrl("https://www.xiaohongshu.com/explore")?.id, "xiaohongshu");
  assert.equal(tokenCore.matchPresetByUrl("https://www.reddit.com/r/programming")?.id, "reddit");
  assert.equal(tokenCore.matchPresetByUrl("https://www.notion.so/workspace")?.id, "notion");
  assert.equal(tokenCore.matchPresetByUrl("https://example.com/app"), null);
  assert.equal(tokenCore.matchPresetByUrl("chrome://extensions/"), null);
  assert.equal(tokenCore.originPatternFromUrl("https://app.example.com:8443/path?a=1"), "https://app.example.com/*");
  assert.equal(tokenCore.originPatternFromUrl("chrome://newtab"), "");

  // 3. X / Twitter UID 解码
  assert.equal(tokenCore.decodeTwitterUid("u%3D1234567890123"), "1234567890123");
  assert.equal(tokenCore.decodeTwitterUid("u=987654321"), "987654321");
  assert.equal(tokenCore.decodeTwitterUid("invalid_value"), "");
  assert.equal(tokenCore.decodeTwitterUid(""), "");

  // 4. X / Twitter 择优提取（优先 x.com、剔除已过期、解码 UID、生成组合格式）
  const nowMs = Date.UTC(2026, 11, 15, 0, 0, 0);
  const futureSec = Math.floor(Date.UTC(2027, 5, 1, 0, 0, 0) / 1000);
  const expiredSec = Math.floor(Date.UTC(2025, 0, 1, 0, 0, 0) / 1000);
  const xPreset = tokenCore.getPresetById("x");

  const xCookies = [
    { name: "auth_token", value: "expired_old_value_0000000000", domain: ".x.com", path: "/", httpOnly: true, secure: true, expirationDate: expiredSec },
    { name: "auth_token", value: "legacy_twitter_auth_token_111111", domain: ".twitter.com", path: "/", httpOnly: true, secure: true, expirationDate: futureSec },
    { name: "auth_token", value: "test_x_auth_token_abcdef1234567890", domain: ".x.com", path: "/", httpOnly: true, secure: true, expirationDate: futureSec },
    { name: "ct0", value: "test_x_ct0_token_9876543210fedcba", domain: ".x.com", path: "/", httpOnly: false, secure: true, expirationDate: futureSec },
    { name: "twid", value: "u%3D1900123456789", domain: ".x.com", path: "/", httpOnly: false, secure: true, expirationDate: futureSec },
    { name: "guest_id", value: "v1%3A1700000000", domain: ".x.com", path: "/", httpOnly: false, secure: true }
  ];

  const xExtracted = tokenCore.extractPresetTokens(xPreset, xCookies, nowMs);
  assert.equal(xExtracted.loggedIn, true);
  assert.equal(xExtracted.sourceDomain, ".x.com");
  assert.equal(xExtracted.primaryItem.value, "test_x_auth_token_abcdef1234567890");
  assert.equal(xExtracted.secondaryItem.value, "test_x_ct0_token_9876543210fedcba");
  assert.equal(xExtracted.accountValue, "1900123456789");
  assert.equal(xExtracted.accountLabel, "UID: 1900123456789");
  assert.equal(xExtracted.foundCount, 4); // auth_token, ct0, twid, derived uid
  assert.equal(xExtracted.cookieCount, 4); // auth_token, ct0, twid, guest_id (deduped)

  // 导出格式验证
  assert.equal(tokenCore.formatExport(xPreset, xExtracted, "primary"), "test_x_auth_token_abcdef1234567890");
  assert.equal(
    tokenCore.formatExport(xPreset, xExtracted, "pair"),
    "test_x_auth_token_abcdef1234567890:test_x_ct0_token_9876543210fedcba"
  );
  assert.equal(
    tokenCore.formatExport(xPreset, xExtracted, "cookie"),
    "auth_token=test_x_auth_token_abcdef1234567890; ct0=test_x_ct0_token_9876543210fedcba; twid=u%3D1900123456789"
  );
  const parsedJson = JSON.parse(tokenCore.formatExport(xPreset, xExtracted, "json"));
  assert.equal(parsedJson.site, "x");
  assert.equal(parsedJson.uid, "1900123456789");
  assert.equal(parsedJson.auth_token, "test_x_auth_token_abcdef1234567890");
  assert.equal(parsedJson.ct0, "test_x_ct0_token_9876543210fedcba");

  // 回退 twitter.com 与未登录检测
  const fallbackX = tokenCore.extractPresetTokens(xPreset, [
    { name: "auth_token", value: "fallback_twitter_token_12345678", domain: ".twitter.com", path: "/", httpOnly: true, secure: true }
  ], nowMs);
  assert.equal(fallbackX.loggedIn, true);
  assert.equal(fallbackX.sourceDomain, ".twitter.com");

  const guestOnlyX = tokenCore.extractPresetTokens(xPreset, [
    { name: "ct0", value: "guest_csrf_only_123456", domain: ".x.com", path: "/" }
  ], nowMs);
  assert.equal(guestOnlyX.loggedIn, false);
  assert.equal(guestOnlyX.foundCount, 1);

  // 5. GitHub 与 Bilibili 提取测试
  const ghPreset = tokenCore.getPresetById("github");
  const ghExtracted = tokenCore.extractPresetTokens(ghPreset, [
    { name: "user_session", value: "gh_session_demo_abcdef1234567890", domain: "github.com", path: "/", httpOnly: true, secure: true },
    { name: "dotcom_user", value: "demo-octocat", domain: ".github.com", path: "/" }
  ], nowMs);
  assert.equal(ghExtracted.loggedIn, true);
  assert.equal(ghExtracted.accountLabel, "@demo-octocat");

  const biliPreset = tokenCore.getPresetById("bilibili");
  const biliExtracted = tokenCore.extractPresetTokens(biliPreset, [
    { name: "SESSDATA", value: "bili_sess_demo_1234567890", domain: ".bilibili.com", path: "/", httpOnly: true },
    { name: "bili_jct", value: "bili_csrf_demo_12345678", domain: ".bilibili.com", path: "/" },
    { name: "DedeUserID", value: "10086001", domain: ".bilibili.com", path: "/" }
  ], nowMs);
  assert.equal(biliExtracted.loggedIn, true);
  assert.equal(biliExtracted.accountLabel, "UID: 10086001");
  assert.equal(tokenCore.formatExport(biliPreset, biliExtracted, "pair"), "bili_sess_demo_1234567890:bili_csrf_demo_12345678");

  // 6. 通用网站智能 Token 识别与搜索过滤
  const genericCookies = [
    { name: "_ga", value: "GA1.1.123456789.1700000000", domain: ".example.com", path: "/" },
    { name: "theme", value: "dark", domain: "example.com", path: "/" },
    { name: "access_token", value: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePart123456", domain: "example.com", path: "/", httpOnly: true, secure: true },
    { name: "csrftoken", value: "csrf_demo_value_1234567890", domain: "example.com", path: "/" },
    { name: "pref_lang", value: "zh-CN", domain: "example.com", path: "/" }
  ];
  const generic = tokenCore.extractGenericTokens(genericCookies, "", nowMs);
  assert.equal(generic.totalCount, 5);
  assert.deepEqual(generic.tokens.map(t => t.key), ["access_token", "csrftoken"]);
  assert.equal(generic.tokens[0].role, "疑似 JWT Token");
  assert.equal(generic.tokens[0].primary, true);
  assert.equal(generic.others.length, 3);

  const filtered = tokenCore.extractGenericTokens(genericCookies, "csrf", nowMs);
  assert.deepEqual(filtered.tokens.map(t => t.key), ["csrftoken"]);
  assert.equal(filtered.others.length, 0);

  // 7. 脱敏与到期时间格式化
  assert.equal(tokenCore.maskSecret(""), "");
  assert.equal(tokenCore.maskSecret("12345678"), "••••••");
  assert.equal(tokenCore.maskSecret("123456789012"), "123••••••012");
  assert.equal(tokenCore.maskSecret("test_x_auth_token_abcdef1234567890"), "test_x••••••••7890");
  assert.ok(!tokenCore.maskSecret("test_x_auth_token_abcdef1234567890").includes("abcdef"));

  assert.equal(tokenCore.formatExpiry(undefined, nowMs), "会话有效");
  assert.equal(tokenCore.formatExpiry(expiredSec, nowMs), "已过期");
  assert.match(tokenCore.formatExpiry(futureSec, nowMs), /^2027-06-01 到期$/);

  // 8. 安全边界与清单校验
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.ok(manifest.key && manifest.key.startsWith("MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"));
  assert.ok(!manifest.permissions.includes("cookies"), "cookies 必须放在 optional_permissions 中");
  assert.ok(manifest.optional_permissions.includes("cookies"));
  assert.ok(manifest.optional_host_permissions.includes("https://*/*"));

  for (const file of ["token-core.js", "popup-token.js"]) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(src, /\bfetch\s*\(/, `${file} 不得发起任何网络请求`);
    assert.doesNotMatch(src, /\bXMLHttpRequest\b|\bsendBeacon\b/, `${file} 不得发起任何网络请求`);
    assert.doesNotMatch(src, /chrome\.storage\./, `${file} 不得持久化存储提取出的 Token`);
  }

  console.log("Token 提取核心逻辑、导出格式、脱敏及安全边界单元测试全部通过");
}

async function testBrowserIntegration() {
  let playwright;
  try {
    playwright = require(process.env.PLAYWRIGHT_MODULE || "playwright");
  } catch {
    console.log("未检测到 Playwright 模块，跳过浏览器集成测试（可设置 PLAYWRIGHT_MODULE 与 CHROMIUM_PATH 运行）");
    return;
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "qp-token-ui-"));
  let ctx;
  try {
    for (const file of await fsp.readdir(root)) {
      if (/\.(js|css|html)$/.test(file) || file === "icons") {
        await fsp.cp(path.join(root, file), path.join(tmpDir, file), { recursive: true });
      }
    }
    // 临时副本中直接模拟用户已点击「允许」授予 X / Twitter 的 cookies 读取权限
    const manifest = JSON.parse(await fsp.readFile(path.join(root, "manifest.json"), "utf8"));
    manifest.permissions = [...manifest.permissions, "cookies"];
    manifest.host_permissions = [...manifest.host_permissions, "https://*.x.com/*", "https://*.twitter.com/*"];
    delete manifest.optional_permissions;
    await fsp.writeFile(path.join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 2));

    ctx = await playwright.chromium.launchPersistentContext("", {
      headless: true,
      executablePath: process.env.CHROMIUM_PATH,
      viewport: { width: 604, height: 524 },
      args: [
        "--disable-extensions-except=" + tmpDir,
        "--load-extension=" + tmpDir,
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND"
      ]
    });
    ctx.setDefaultTimeout(8000);
    await ctx.route(/^https?:/, route => route.abort());

    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    // 仅写入测试专用虚构 Cookie
    await ctx.addCookies([
      { name: "auth_token", value: "mock_x_auth_token_1122334455667788", domain: ".x.com", path: "/", secure: true, httpOnly: true },
      { name: "ct0", value: "mock_x_ct0_token_aabbccddeeff0011", domain: ".x.com", path: "/", secure: true },
      { name: "twid", value: "u%3D998877665544", domain: ".x.com", path: "/", secure: true }
    ]);

    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));

    await page.addInitScript(() => {
      window.__copiedTexts = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async text => {
            window.__copiedTexts.push(text);
          }
        }
      });
    });

    await page.goto(new URL("/popup.html", sw.url()).href);
    await page.locator('.nav-item[data-tab="token"]').click();
    await page.locator("#pane-token").waitFor();

    // 验证侧栏不溢出、面板无横向滚动
    assert.ok(await page.locator(".sidebar").evaluate(el => el.scrollHeight <= el.clientHeight));
    assert.ok(await page.locator(".panes").evaluate(el => el.scrollWidth <= el.clientWidth));

    // 验证自动提取到 X / Twitter 虚构凭证且默认脱敏
    await page.locator("#tok-account-pill").filter({ hasText: "UID: 998877665544" }).waitFor();
    await page.locator("#tok-primary-btn").filter({ hasText: "复制 auth_token" }).waitFor();
    const maskedVal = await page.locator(".tok-item.is-primary .tok-item-val").innerText();
    assert.equal(maskedVal, "mock_x••••••••7788");

    // 点击显示明文再隐藏
    await page.locator(".tok-item.is-primary .tok-icon-btn").click();
    assert.equal(
      await page.locator(".tok-item.is-primary .tok-item-val").innerText(),
      "mock_x_auth_token_1122334455667788"
    );
    await page.locator(".tok-item.is-primary .tok-icon-btn").click();
    assert.equal(await page.locator(".tok-item.is-primary .tok-item-val").innerText(), "mock_x••••••••7788");

    // 一键复制 auth_token 与 auth_token:ct0
    await page.locator("#tok-primary-btn").click();
    await page.locator(".tok-format-btn").filter({ hasText: "auth_token:ct0" }).click();
    const copied = await page.evaluate(() => window.__copiedTexts);
    assert.deepEqual(copied, [
      "mock_x_auth_token_1122334455667788",
      "mock_x_auth_token_1122334455667788:mock_x_ct0_token_aabbccddeeff0011"
    ]);

    // 切换到未授权的 GitHub 站点应提示按需授权
    await page.locator('.tok-site-chip[data-site-id="github"]').click();
    await page.locator("#tok-primary-btn").filter({ hasText: "授权并提取" }).waitFor();

    assert.deepEqual(errors, []);
    console.log("Token 提取弹窗浏览器集成测试通过（X/Twitter 提取、脱敏显隐、一键复制与未授权引导）");
  } finally {
    await ctx?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

testUnitLogic();
testBrowserIntegration().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
