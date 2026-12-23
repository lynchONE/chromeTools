const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const https = require("node:https");
const { execFileSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const core = require("../pikpak-core.js");

/* 构造标准 Bencode 二进制字节流，用于精确验证 .torrent 解析与 SHA-1 InfoHash 计算 */
function bencode(val) {
  if (typeof val === "number") {
    return Buffer.from(`i${Math.trunc(val)}e`, "utf8");
  }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    const buf = Buffer.from(val);
    return Buffer.concat([Buffer.from(`${buf.length}:`, "utf8"), buf]);
  }
  if (typeof val === "string") {
    const buf = Buffer.from(val, "utf8");
    return Buffer.concat([Buffer.from(`${buf.length}:`, "utf8"), buf]);
  }
  if (Array.isArray(val)) {
    return Buffer.concat([Buffer.from("l"), ...val.map(bencode), Buffer.from("e")]);
  }
  if (val && typeof val === "object") {
    const keys = Object.keys(val).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    const parts = [Buffer.from("d")];
    for (const k of keys) {
      parts.push(bencode(k), bencode(val[k]));
    }
    parts.push(Buffer.from("e"));
    return Buffer.concat(parts);
  }
  throw new Error("不支持的 Bencode 测试类型");
}

async function runCoreUnitTests() {
  // 1. 站点开关设置
  const def = core.normalizeSettings(null);
  assert.equal(def.enabled, true);
  assert.equal(def.autoResolveTorrents, true);
  assert.equal(core.isSiteEnabled(def, "www.sehuatang.net"), true);

  const disabled = core.setSiteEnabled(def, "www.sehuatang.net", false);
  assert.equal(core.isSiteEnabled(disabled, "sehuatang.net"), false);
  assert.equal(core.isSiteEnabled(disabled, "98t.tv"), true);

  const reEnabled = core.setSiteEnabled(disabled, "sehuatang.net", true);
  assert.equal(core.isSiteEnabled(reEnabled, "www.sehuatang.net"), true);

  // 2. 复现色花堂真实截图中的带空格、中文、Emoji 与 # 的 ed2k 与 magnet 代码块文本
  const blockEd2kSample = [
    "01. ed2k://|file|www.98t.la@❤️几位合法极品萝莉 青春气息拉满 淫语骚话张口就来 自慰潮喷小母狗精选视频合集四❤️露脸双排篇-1.zip|20951677513|9DA074EEB740CE7E43FEA1D450071810|/",
    "02. ed2k://|file|www.98t.la@#拜托了请和我交往 3-2.zip|20102680177|2452173ADDAC656CA5F47F398C46F063|/ | 备注不应吞入",
    "03. ed2k://|file|www.98t.la@露脸篇.zip|19354132946|4446446217BB5E97348F832A9DF02E7B|h=ABCDEF1234567890ABCDEF1234567890|/"
  ].join("\n");

  const ed2kMatches = core.extractResourceLinksFromText(blockEd2kSample);
  assert.equal(ed2kMatches.length, 3, "应精确提取全部 3 条带空格与特殊字符的 ed2k 链接");
  assert.equal(ed2kMatches[0].hash, "9DA074EEB740CE7E43FEA1D450071810");
  assert.ok(!/\s/.test(ed2kMatches[0].uri), "规范化后的 ed2k URI 不应包含原始空格");
  assert.ok(ed2kMatches[0].name.includes("露脸双排篇-1.zip"));
  assert.equal(ed2kMatches[0].sizeText, "19.5 GB");
  assert.ok(ed2kMatches[1].uri.includes("%23"), "文件名中的 # 应安全编码为 %23 防止截断");
  assert.ok(!ed2kMatches[1].raw.includes("备注不应吞入"), "ed2k 闭合 |/ 后的同行备注不应被吞入");
  assert.ok(ed2kMatches[2].uri.endsWith("|h=ABCDEF1234567890ABCDEF1234567890|/"));

  const magnetLine = "01. magnet:?xt=urn:btih:1b5680002960f82296d774b97cb6ca1a079028c7&dn=www.98t.la@❤️几位合法极品萝莉 青春气息拉满 淫语骚话张口就来 自慰潮喷小母狗精选视频合集四❤️ 复制代码";
  const magMatches = core.extractResourceLinksFromText(magnetLine);
  assert.equal(magMatches.length, 1);
  assert.equal(magMatches[0].hash, "1B5680002960F82296D774B97CB6CA1A079028C7");
  assert.ok(!/\s/.test(magMatches[0].uri), "规范化后的 magnet URI 不应含空格");
  assert.ok(magMatches[0].name.includes("自慰潮喷小母狗精选视频合集四❤️"));
  assert.ok(!magMatches[0].name.includes("复制代码"), "应剔除末尾粘连的复制代码字样");

  // 3. 无 & 参数的裸哈希磁力与同行提取码隔离 + Base32 磁力归一化去重
  const bareMagWithNote = "资源地址：magnet:?xt=urn:btih:1B5680002960F82296D774B97CB6CA1A079028C7 解压密码：98tang";
  const bareExtracted = core.extractResourceLinksFromText(bareMagWithNote);
  assert.equal(bareExtracted.length, 1);
  assert.equal(bareExtracted[0].uri, "magnet:?xt=urn:btih:1B5680002960F82296D774B97CB6CA1A079028C7");

  // Base32 编码同一 20 字节哈希，验证与 Hex 版本去重
  const hexBuf = Buffer.from("1B5680002960F82296D774B97CB6CA1A079028C7", "hex");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let val = 0;
  let b32 = "";
  for (const byte of hexBuf) {
    val = (val << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      b32 += alphabet[(val >>> bits) & 31];
    }
  }
  const b32Magnet = `magnet:?xt=urn:btih:${b32}`;
  assert.equal(core.parseMagnetLink(b32Magnet).hash, "1B5680002960F82296D774B97CB6CA1A079028C7");
  assert.equal(core.sanitizeBatchLinks([b32Magnet, bareExtracted[0].uri]).length, 1, "同一特征码的 Base32 与 Hex 磁力应自动去重");

  // 4. 色花堂 imc_attachad 附件广告页还原与收费附件保护
  const adWrapped = core.inspectTorrentAnchor({
    href: "imc_attachad-ad.html?aid=MTIzNDU2fGNkZWZ8MTcwMDAwMDAwMHw5OHRhbmc%3D",
    text: "SONE-888-C.torrent",
    containerText: "SONE-888-C.torrent (64.2 KB, 下载次数: 2410)"
  }, "https://www.sehuatang.net/thread-1888999-1-1.html");
  assert.ok(adWrapped);
  assert.equal(adWrapped.isAdWrapper, true);
  assert.equal(adWrapped.isPaidGate, false);
  assert.equal(
    adWrapped.directUrl,
    "https://www.sehuatang.net/forum.php?mod=attachment&aid=MTIzNDU2fGNkZWZ8MTcwMDAwMDAwMHw5OHRhbmc%3D"
  );

  const paidAttach = core.inspectTorrentAnchor({
    href: "forum.php?mod=misc&action=attachpay&aid=998877&tid=123",
    text: "VIP-Secret.torrent",
    containerText: "售价: 2 色币"
  }, "https://www.sehuatang.net/thread-123-1-1.html");
  assert.ok(paidAttach);
  assert.equal(paidAttach.isPaidGate, true, "收费种子应标记为付费拦截，禁止静默自动拉取");

  // 5. 二进制 .torrent 精确 SHA-1 InfoHash 解析（含非 UTF-8 原始 pieces 二进制块与多文件列表）
  const rawPieces = crypto.randomBytes(40); // 2 个 20 字节随机二进制分片摘要
  const infoDict = {
    files: [
      { length: 3_000_000_000, path: ["SONE-888-C.mp4"] },
      { length: 1_509_715_660, path: ["宣传图.jpg"] }
    ],
    name: "98tang_SONE-888_fallback",
    "name.utf-8": "www.98t.la@SONE-888 高清中字合集",
    "piece length": 262144,
    pieces: rawPieces
  };
  const expectedInfoHash = crypto.createHash("sha1").update(bencode(infoDict)).digest("hex").toUpperCase();
  const torrentBuffer = bencode({
    announce: "udp://tracker.opentrackr.org:1337/announce",
    "announce-list": [
      ["udp://tracker.opentrackr.org:1337/announce"],
      ["http://tracker.openbittorrent.com:80/announce"]
    ],
    "creation date": 1700000000,
    info: infoDict
  });

  const converted = await core.torrentBytesToMagnet(torrentBuffer, "SONE-888.torrent");
  assert.ok(converted);
  assert.equal(converted.infoHash, expectedInfoHash, "计算出的 InfoHash 必须与原始 info 字典字节 SHA-1 完全一致");
  assert.equal(converted.name, "www.98t.la@SONE-888 高清中字合集");
  assert.equal(converted.fileCount, 2);
  assert.equal(converted.sizeText, "4.20 GB");
  assert.equal(converted.trackers.length, 2, "重复 Tracker 应自动去重");
  assert.ok(converted.uri.startsWith(`magnet:?xt=urn:btih:${expectedInfoHash}&dn=`));

  // 非种子 HTML 响应分类（包装页跳转提取 vs 未登录）
  const wrapperHtml = Buffer.from(
    `<html><body><a href="forum.php?mod=attachment&amp;aid=REAL_AID_999">点击下载种子</a></body></html>`,
    "utf8"
  );
  const redirDiag = core.classifyNonTorrentResponse(wrapperHtml, "https://www.sehuatang.net/imc_attachad-ad.html?aid=OLD");
  assert.equal(redirDiag.type, "redirect_attachment");
  assert.equal(redirDiag.url, "https://www.sehuatang.net/forum.php?mod=attachment&aid=REAL_AID_999");

  const loginHtml = Buffer.from("<html><body>抱歉，您尚未登录，无法下载本附件</body></html>", "utf8");
  assert.equal(core.classifyNonTorrentResponse(loginHtml, "https://www.sehuatang.net/").type, "login");

  // 6. PikPak localStorage 凭证解析与 API 协议校验
  const creds = core.extractPikPakCredentials({
    credentials_YNxT9w7GMdWvEOKa: JSON.stringify({ access_token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test_token", token_type: "Bearer" }),
    captcha_YNxT9w7GMdWvEOKa: JSON.stringify({ captcha_token: "cap_tok_12345" }),
    deviceid: "w1.1234567890abcdef1234567890abcdef999999"
  });
  assert.equal(creds.loggedIn, true);
  assert.equal(creds.clientId, "YNxT9w7GMdWvEOKa");
  assert.equal(creds.captchaToken, "cap_tok_12345");
  assert.equal(creds.deviceId, "w1.1234567890abcdef1234567890abcdef");
  assert.equal(creds.headers["x-captcha-token"], "cap_tok_12345");

  const body = core.buildPikPakCreateTaskBody(converted.uri);
  assert.equal(body.upload_type, "UPLOAD_TYPE_URL");
  assert.equal(body.folder_type, "DOWNLOAD");
  assert.equal(body.url.url, converted.uri);

  assert.equal(core.interpretPikPakApiResponse(200, { upload_type: "UPLOAD_TYPE_URL", task: { id: "t1", name: "SONE-888" } }).ok, true);
  assert.equal(core.interpretPikPakApiResponse(401, { error_code: 16, error: "unauthenticated" }).code, "login");
  assert.equal(core.interpretPikPakApiResponse(400, { error_code: 9, error: "captcha_invalid" }).code, "captcha");
  assert.equal(core.interpretPikPakApiResponse(401, { error: "captcha_token_expired" }).code, "captcha");
  assert.equal(core.interpretPikPakApiResponse(200, { task: { id: "t2", phase: "PHASE_TYPE_ERROR" } }).ok, false);
  assert.equal(core.interpretPikPakApiResponse(200, { upload_type: "UPLOAD_TYPE_URL" }).ok, false);
  assert.equal(core.interpretPikPakApiResponse(202, {}).ok, true);
  assert.equal(core.interpretPikPakApiResponse(200, { task: { id: "waiting", phase: "PHASE_TYPE_RUNNING" } }).ok, true);

  console.log("pikpak-core 纯逻辑单元测试全部通过。");
  return { torrentBuffer, expectedInfoHash };
}

async function runBrowserIntegrationTests({ torrentBuffer, expectedInfoHash }) {
  const root = path.resolve(__dirname, "..");
  // 离屏文档请求不经过 Playwright 的标签页路由。将两个域名仅映射到本地 HTTPS 替身。
  const gitOpenSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
  const pem = execFileSync(existsSync(gitOpenSSL) ? gitOpenSSL : "openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
    "-subj", "/CN=mypikpak.com", "-days", "1", "-keyout", "-", "-out", "-"
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const spki = crypto.createPublicKey(pem).export({ format: "der", type: "spki" });
  const server = https.createServer({ key: pem, cert: pem });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  const target = "127.0.0.1:" + server.address().port;
  const context = await chromium.launchPersistentContext("", {
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    viewport: { width: 1280, height: 820 },
    args: [
      "--disable-extensions-except=" + root,
      "--load-extension=" + root,
      "--no-proxy-server",
      "--ignore-certificate-errors-spki-list=" + crypto.createHash("sha256").update(spki).digest("base64"),
      "--host-resolver-rules=MAP mypikpak.com " + target + ", MAP api-drive.mypikpak.com " + target + ", MAP * ~NOTFOUND"
    ]
  });

  try {
    context.setDefaultTimeout(20000);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");

    const submittedPayloads = [];
    let expireAfter = -1;
    let showChallenge = false;
    let omitCaptchaToken = false;
    let omitDialog = false;
    let simulateLoginExpired = false;
    let webMode = "success-dialog";
    const driveUrls = [];

    const mockThreadHtml = `<!doctype html>
      <html>
      <head><meta charset="utf-8"><title>色花堂测试帖 - 资源转存</title></head>
      <body class="pg_viewthread">
        <div id="postlist">
          <div id="post_88001">
            <div class="pcb">
              <td class="t_f" id="postmessage_88001">
                <div>【资源链接】：</div>
                <div class="blockcode">
                  <div id="code_ed2k">
                    <ol>
                      <li>ed2k://|file|www.98t.la@❤️测试合集 露脸双排篇-1.zip|20951677513|9DA074EEB740CE7E43FEA1D450071810|/</li>
                      <li>ed2k://|file|www.98t.la@❤️测试合集 露脸双排篇-2.zip|20102680177|2452173ADDAC656CA5F47F398C46F063|/</li>
                      <li>ed2k://|file|www.98t.la@❤️测试合集 露脸篇.zip|19354132946|4446446217BB5E97348F832A9DF02E7B|/</li>
                    </ol>
                  </div>
                  <em id="native-copy">复制代码</em>
                </div>
                <p>下面这个可以省2配额</p>
                <div class="blockcode">
                  <div id="code_mag">
                    <ol>
                      <li>magnet:?xt=urn:btih:1B5680002960F82296D774B97CB6CA1A079028C7&amp;dn=www.98t.la@❤️测试磁力合集四❤️</li>
                    </ol>
                  </div>
                  <em>复制代码</em>
                </div>
                <div class="pattl">
                  <ignore_js_op>
                    <dl class="tattl">
                      <dt><img src="/static/image/filetype/torrent.gif" /></dt>
                      <dd>
                        <p class="attnm">
                          <a id="tor-link" href="imc_attachad-ad.html?aid=TEST_AID_888">SONE-888.torrent</a>
                        </p>
                        <p>64.2 KB, 下载次数: 1200</p>
                      </dd>
                    </dl>
                  </ignore_js_op>
                </div>
              </td>
            </div>
          </div>
        </div>
      </body>
      </html>`;

    const mockPikPakHtml = `<!doctype html>
      <html>
      <head><meta charset="utf-8"><title>PikPak My Pack</title></head>
      <body>
        <div role="dialog"><textarea id="feedback">反馈草稿</textarea><button>确定</button></div>
        <div id="cloud-dialog" class="el-dialog new-files-dialog" role="dialog" style="display:none;">
          <div class="cloud-download-textarea"><textarea id="cloud-textarea"></textarea></div>
          <div class="el-dialog__footer">
            <button class="el-button--primary is-link"><input type="file" hidden>通过种子创建</button>
            <button id="cloud-confirm" class="el-button--primary" type="button" disabled>Create Now</button>
          </div>
        </div>
        <script>
          if (window === top) localStorage.setItem("credentials_YNxT9w7GMdWvEOKa", JSON.stringify({
            access_token: "mock_pikpak_access_token_123456",
            token_type: "Bearer"
          }));
          localStorage.setItem("captcha_YNxT9w7GMdWvEOKa", JSON.stringify({
            captcha_token: "mock_captcha_token_abc"
          }));
          localStorage.setItem("deviceid", "w1.abcdef1234567890abcdef1234567890zzzz");

          if (location.search === "?action=create_task") {
            setTimeout(() => document.getElementById("cloud-dialog").style.display = "block", 3000);
          }
          document.getElementById("cloud-textarea").addEventListener("input", () => {
            setTimeout(() => document.getElementById("cloud-confirm").disabled = false, 1050);
          });
          document.getElementById("cloud-confirm").addEventListener("click", async () => {
            if (document.getElementById("feedback").value !== "反馈草稿") throw Error("误填了反馈表单");
            const val = document.getElementById("cloud-textarea").value;
            window.__uiDialogSubmitted = val.split("\\n").filter(Boolean);
            if ("WEB_MODE" === "error") {
              document.body.insertAdjacentHTML("beforeend", '<div class="el-message--error">创建失败</div>');
              document.getElementById("cloud-dialog").style.display = "none";
              return;
            }
            if ("WEB_MODE" === "xhr") {
              const xhr = new XMLHttpRequest();
              xhr.open("POST", "https://api-drive.mypikpak.com/drive/v1/files");
              xhr.responseType = "json";
              xhr.send(JSON.stringify({ url: { url: val } }));
              return;
            }
            if ("WEB_MODE" === "receipt") {
              await fetch("https://api-drive.mypikpak.com/drive/v1/files?from=web", {
                method: "POST", body: JSON.stringify({ url: { url: val } })
              });
              return; // 模拟排队，网页一直不关闭弹窗
            }
            await fetch("https://api-drive.mypikpak.com/drive/v1/ui-submitted", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ links: window.__uiDialogSubmitted })
            });
            if ("WEB_MODE" === "success-dialog") {
              document.body.insertAdjacentHTML("beforeend", '<div role="dialog">文件已保存至您的 PikPak 云盘！<button>立即打开</button></div>');
            } else {
              document.getElementById("cloud-dialog").style.display = "none";
            }
          });
        </script>
      </body>
      </html>`;

    await context.route(/^https:\/\/www\.98t\.example\//, async route => {
      const req = route.request();
      const u = new URL(req.url());

      if (u.hostname === "www.98t.example" && u.pathname.startsWith("/thread-")) {
        await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: mockThreadHtml });
        return;
      }

      if (u.hostname === "www.98t.example" && u.pathname === "/forum.php" && u.searchParams.get("mod") === "attachment") {
        await route.fulfill({
          status: 200,
          contentType: "application/x-bittorrent",
          body: torrentBuffer
        });
        return;
      }

      await route.fulfill({ status: 204 });
    });

    server.on("request", async (req, res) => {
      const u = new URL(req.url, "https://" + req.headers.host);
      if (u.hostname === "mypikpak.com") {
        driveUrls.push(u.href);
        const challenge = showChallenge && u.search ? '<div class="captcha-dialog">安全验证</div>' : "";
        let body = mockPikPakHtml.replaceAll("WEB_MODE", webMode) + challenge;
        if (webMode !== "success-dialog") {
          body = body.replace(", 3000);", ", 20);").replace(", 1050);", ", 10);");
        }
        if (omitCaptchaToken) body = body.replace("mock_captcha_token_abc", "");
        if (omitDialog) body = body.replace('location.search === "?action=create_task"', "false");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
        return;
      }

      const corsHeaders = {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "authorization, content-type, x-client-id, x-device-id, x-captcha-token",
        "content-type": "application/json"
      };

      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders).end();
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;

      if (u.hostname === "api-drive.mypikpak.com" && u.pathname === "/drive/v1/files") {
        const payload = JSON.parse(body);
        if (simulateLoginExpired) {
          res.writeHead(401, corsHeaders).end(JSON.stringify({ error: "unauthenticated" }));
          return;
        }
        if (expireAfter === 0) {
          expireAfter = -1;
          res.writeHead(400, corsHeaders).end(JSON.stringify({ error: "captcha_invalid", error_code: 9 }));
          return;
        }
        if (expireAfter > 0) expireAfter--;
        submittedPayloads.push({
          headers: req.headers,
          body: payload
        });
        res.writeHead(200, corsHeaders).end(JSON.stringify({
            upload_type: "UPLOAD_TYPE_URL",
            task: { id: "task_" + submittedPayloads.length, phase: "PHASE_TYPE_RUNNING", name: "测试离线资源_" + submittedPayloads.length }
          }));
        return;
      }

      if (u.hostname === "api-drive.mypikpak.com" && u.pathname === "/drive/v1/ui-submitted") {
        const data = JSON.parse(body);
        for (const link of data.links || []) {
          submittedPayloads.push({ viaUiDialog: true, body: { url: { url: link } } });
        }
        res.writeHead(200, corsHeaders).end("{}");
        return;
      }

      res.writeHead(204).end();
    });

    // 模拟先前正常登录后关掉所有网盘标签页，离屏框架只能读取已有会话。
    const loginPage = await context.newPage();
    await loginPage.goto(core.PIKPAK_DRIVE_URL);
    await loginPage.close();
    driveUrls.length = 0;

    const threadPage = await context.newPage();
    await threadPage.goto("https://www.98t.example/thread-88001-1-1.html");

    // 1. 验证两个代码块均已原位增强，且 #code_ed2k 内部纯文本未被按钮文案污染
    await threadPage.locator(".qp-pikpak-codebar").first().waitFor();
    assert.equal(await threadPage.locator("#code_ed2k a.qp-pikpak-link").count(), 3, "3 条纯文本 ed2k 应全部转换为标准 <a> 超链接供官方插件识别");
    const pureCodeText = await threadPage.locator("#code_ed2k").innerText();
    assert.doesNotMatch(pureCodeText, /存入 PikPak|批量存入|复制全部/, "原代码块内部文本不得混入任何按钮字样以免污染原生复制代码");

    // 2. 验证首楼 .torrent 种子附件已自动绕过 imc_attachad 并解析生成标准 <a href="magnet:..."> 超链接
    const resolvedMagnetLink = threadPage.locator("a.qp-pikpak-magnet-anchor");
    await resolvedMagnetLink.waitFor();
    const resolvedHref = await resolvedMagnetLink.getAttribute("href");
    assert.ok(
      resolvedHref.startsWith(`magnet:?xt=urn:btih:${expectedInfoHash}`),
      "种子附件应自动解析出精确匹配的磁力超链接"
    );
    assert.match(await resolvedMagnetLink.innerText(), /4\.20 GB/);

    // 3. 测试点击「批量存入 PikPak（3 条）」后台静默直存
    await worker.evaluate(() => {
      globalThis.activatedTabs = [];
      globalThis.createdTabs = [];
      chrome.tabs.onCreated.addListener(tab => globalThis.createdTabs.push(tab.id));
      chrome.tabs.onActivated.addListener(({ tabId }) => globalThis.activatedTabs.push(tabId));
    });
    const toast = threadPage.locator(".qp-pk-toast-msg");
    const batchBtn = threadPage.locator(".qp-pikpak-codebar").first().locator(".qp-pikpak-btn.is-primary");
    assert.match(await batchBtn.innerText(), /批量存入 PikPak（3 条）/);
    await batchBtn.click();
    await batchBtn.filter({ hasText: "✓ 提交成功 (3/3)" }).waitFor();
    assert.equal(submittedPayloads.length, 3, "后台应通过 mypikpak.com 会话提交全部 3 条 ed2k 离线任务");
    assert.equal(submittedPayloads[0].headers["authorization"], "Bearer mock_pikpak_access_token_123456");
    assert.equal(submittedPayloads[0].headers["x-captcha-token"], "mock_captcha_token_abc");
    assert.equal(submittedPayloads[0].body.folder_type, "DOWNLOAD");
    assert.equal(await threadPage.locator(".qp-pk-toast-act").isVisible(), false);
    assert.equal(context.pages().some(page => page.url().startsWith("https://mypikpak.com/")), false);

    // 4. 测试点击 .torrent 旁的「存入 PikPak」按钮（并模拟一次 x-captcha-token 过期触发网页原生弹窗自动回退提交）
    expireAfter = 0;
    const torrentSaveBtn = threadPage.locator(".qp-pikpak-torrent-bar .qp-pikpak-btn.is-primary");
    await torrentSaveBtn.click();
    await torrentSaveBtn.filter({ hasText: "✓ 提交成功" }).waitFor();
    assert.equal(await torrentSaveBtn.evaluate(el => el.classList.contains("is-saved")), true);
    assert.equal(await threadPage.locator("#quiet-play-pikpak-toast").getAttribute("data-tone"), "success");
    assert.match(await toast.innerText(), /提交成功/);
    assert.equal(await threadPage.locator(".qp-pk-toast-act").isVisible(), false);
    assert.equal(driveUrls.at(-1), core.PIKPAK_CREATE_TASK_URL);
    assert.equal(submittedPayloads.length, 4);
    assert.equal(submittedPayloads[3].viaUiDialog, true, "当 captcha_token 过期时应自动通过 PikPak 网页弹窗完成回退提交");
    assert.ok(submittedPayloads[3].body.url.url.startsWith(`magnet:?xt=urn:btih:${expectedInfoHash}`));

    // 5. 批量中途令牌过期时，仅将未提交的两条交给网页，不得重复创建第一条。
    expireAfter = 1;
    webMode = "close";
    await batchBtn.click();
    await batchBtn.filter({ hasText: "✓ 提交成功 (3/3)" }).waitFor();
    assert.equal(submittedPayloads.length, 7);
    assert.deepEqual(submittedPayloads.slice(4).map(item => item.body.url.url),
      submittedPayloads.slice(0, 3).map(item => item.body.url.url));
    assert.ok(submittedPayloads.slice(5).every(item => item.viaUiDialog));
    assert.match(await toast.innerText(), /提交成功，共 3 条/);

    // 6. 缺少令牌且网盘没有加载弹窗时，应准确提示加载失败，不误报验证或成功。
    omitCaptchaToken = true;
    omitDialog = true;
    await batchBtn.click();
    await toast.filter({ hasText: "未能加载 PikPak 云下载输入框" }).waitFor();
    assert.doesNotMatch(await toast.innerText(), /安全验证|已存入/);
    assert.equal(submittedPayloads.length, 7);
    assert.equal(await batchBtn.evaluate(el => el.classList.contains("is-saved")), false);
    omitCaptchaToken = false;
    omitDialog = false;

    // 网页已收到创建回执，任务仍在运行且原弹窗一直不消失。
    webMode = "receipt";
    expireAfter = 0;
    await torrentSaveBtn.click();
    await torrentSaveBtn.filter({ hasText: "✓ 提交成功" }).waitFor({ timeout: 8500 });
    assert.equal(submittedPayloads.length, 8);

    webMode = "error";
    expireAfter = 0;
    await torrentSaveBtn.click();
    await toast.filter({ hasText: "创建失败" }).waitFor();
    assert.equal(await torrentSaveBtn.evaluate(el => el.classList.contains("is-saved")), false);
    webMode = "xhr";
    expireAfter = 0;
    await torrentSaveBtn.click();
    await torrentSaveBtn.filter({ hasText: "✓ 提交成功" }).waitFor({ timeout: 6000 });
    assert.equal(submittedPayloads.length, 9);

    // 7. 登录失效或出现验证时也不得新建标签页或抢焦点。
    simulateLoginExpired = true;
    await batchBtn.click();
    await toast.filter({ hasText: "登录已过期" }).waitFor();
    simulateLoginExpired = false;
    showChallenge = true;
    expireAfter = 0;
    await torrentSaveBtn.click();
    await toast.filter({ hasText: "显示了安全验证" }).waitFor();
    assert.equal(submittedPayloads.length, 9);
    assert.deepEqual(await worker.evaluate(() => globalThis.activatedTabs), [], "转存期间不允许自动切页");
    assert.deepEqual(await worker.evaluate(() => globalThis.createdTabs), [], "即使未登录或遇到验证也不新建标签页");
    assert.equal(await worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length), 0);
    showChallenge = false;
    const manualOpen = context.waitForEvent("page");
    await threadPage.locator(".qp-pk-toast-act").click();
    const drivePage = await manualOpen;
    await drivePage.waitForURL(core.PIKPAK_DRIVE_URL);
    assert.equal(await worker.evaluate(() => globalThis.activatedTabs.length), 1, "主动打开网盘才切页");
    await threadPage.bringToFront();
    const before = driveUrls.length;
    await batchBtn.click();
    await batchBtn.filter({ hasText: "✓ 提交成功 (3/3)" }).waitFor();
    assert.equal(driveUrls.length, before, "已有网盘页时直接复用，不再加载新页面");
    assert.equal(submittedPayloads.length, 12);
    await drivePage.close();

    // 8. 验证真实弹窗「本站设置」可实时识别帖子资源数并支持动态开关
    await threadPage.bringToFront();
    const activeTabId = await worker.evaluate(async () => {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      return t.id;
    });
    const popupPage = await context.newPage();
    await popupPage.addInitScript(tab => {
      chrome.tabs.query = async () => [tab];
    }, { id: activeTabId, url: threadPage.url() });
    await popupPage.goto(new URL("/popup.html", worker.url()).href);
    await popupPage.click('.nav-item[data-tab="purify"]');
    await popupPage.locator("#forum-pikpak-desc").filter({ hasText: "4 条磁力/ed2k、1 个种子附件" }).waitFor();
    assert.equal(await popupPage.locator("#forum-pikpak-enabled").isChecked(), true);

    await popupPage.locator("#forum-pikpak-enabled").click();
    await threadPage.waitForFunction(() => document.documentElement.dataset.qpPikpakOff === "1");
    assert.equal(await threadPage.locator(".qp-pikpak-codebar").first().isVisible(), false, "关闭本站开关后应立即隐藏原位按钮栏");
    await popupPage.close();

    console.log("隔离 Chromium 论坛资源识别、无标签页转存、回执与成功弹窗识别、登录和验证提示测试全部通过。");
  } finally {
    await context.close();
    server.close();
  }
}

runCoreUnitTests()
  .then(runBrowserIntegrationTests)
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
