const assert = require("node:assert/strict");
const core = require("../forum-preview-core.js");

function runUnitTests() {
  // 1. 站点配置、默认 3 图与 v1->v2 自动迁移
  const def = core.normalizeSettings(null);
  assert.equal(def.enabled, true);
  assert.equal(def.defaultMode, "list");
  assert.equal(def.maxThumbsPerRow, 3, "默认每帖应展示 3 张缩略图");
  assert.equal(def.version, core.SETTINGS_VERSION);
  assert.equal(core.isSiteEnabled(def, "www.example-forum.org"), true);
  assert.equal(core.effectiveModeForSite(def, "www.example-forum.org"), "list");

  const migratedV1 = core.normalizeSettings({ enabled: true, defaultMode: "list", maxThumbsPerRow: 5 });
  assert.equal(migratedV1.maxThumbsPerRow, 3, "v1 默认 5 张升级后应自动迁移为 3 张");
  const explicitV2 = core.normalizeSettings({ version: 2, maxThumbsPerRow: 5 });
  assert.equal(explicitV2.maxThumbsPerRow, 5, "v2 用户主动选择的 5 张应保留");

  const gridSet = core.setSiteViewMode(def, "www.example-forum.org", "grid");
  assert.equal(core.effectiveModeForSite(gridSet, "example-forum.org"), "grid", "应归一化去除 www 前缀");
  assert.equal(core.effectiveModeForSite(gridSet, "other-forum.org"), "list", "不影响其他站点默认模式");

  const disabledSet = core.setSiteEnabled(gridSet, "example-forum.org", false);
  assert.equal(core.isSiteEnabled(disabledSet, "www.example-forum.org"), false);
  assert.equal(core.effectiveModeForSite(disabledSet, "example-forum.org"), "off");

  const reEnabled = core.setSiteEnabled(disabledSet, "example-forum.org", true);
  assert.equal(core.isSiteEnabled(reEnabled, "example-forum.org"), true);
  assert.equal(core.effectiveModeForSite(reEnabled, "example-forum.org"), "grid", "重新开启应恢复站点原视图模式");

  // 2. TID 解析（兼容 tbody id、伪静态路径与动态参数）
  assert.equal(core.extractTid("normalthread_3973295", ""), "3973295");
  assert.equal(core.extractTid("", "https://bbs.example.org/thread-1933705-1-1.html"), "1933705");
  assert.equal(core.extractTid("", "https://bbs.example.org/forum.php?mod=viewthread&tid=88421&extra=page%3D1"), "88421");

  // 3. Discuz 首楼真实结构图片提取（覆盖 zoomfile / file / none.gif / hrline / user_avatar / 二楼回复隔离）
  const discuzHtml = `
    <html><body class="pg_viewthread">
      <div id="postlist">
        <div id="post_10001">
          <div class="pcb">
            <div class="t_fsz">
              <table><tr><td class="t_f" id="postmessage_10001">
                <img id="aimg_1" aid="1" src="static/image/common/none.gif"
                     zoomfile="https://img.cdn.example/forum/202612/09/pic1_full.jpg"
                     file="https://img.cdn.example/forum/202612/09/pic1_thumb.jpg"
                     class="zoom" width="600" inpost="1" />
                <img id="aimg_hr1" class="zoom" file="static/image/hrline/line6.png" border="0" alt="" />
                <img id="aimg_hr2" class="zoom" file="static/image/hrline/line6.png" border="0" alt="" />
                <img src="static/image/smiley/default/smile.gif" smilieid="1" />
                <img src="https://img.cdn.example/icons/tiny.png" width="24" height="24" />
                <img id="aimg_2" aid="2" src="static/image/common/none.gif"
                     zoomfile="https://img.cdn.example/forum/202612/09/pic2_full.jpg"
                     file="https://img.cdn.example/forum/202612/09/pic2_full.jpg"
                     class="zoom" width="667" inpost="1" />
                <img id="aimg_2_dup" aid="2" src="static/image/common/none.gif"
                     zoomfile="https://img.cdn.example/forum/202612/09/pic2_full.jpg"
                     file="https://img.cdn.example/forum/202612/09/pic2_full.jpg"
                     class="zoom" />
              </td></tr></table>
            </div>
            <div class="pattl">
              <ignore_js_op>
                <img file="data/attachment/forum/202612/09/att3.webp" src="static/image/common/none.gif" class="zoom" />
              </ignore_js_op>
            </div>
            <div class="rate">
              <table class="ratl"><tr><td>
                <img class="user_avatar" src="https://avatar.cdn.example/avatar/000/62/81/6281_avatar_small.jpg" />
              </td></tr></table>
            </div>
            <div class="sign">
              <img src="https://sig.cdn.example/banner.jpg" />
            </div>
          </div>
        </div>
        <div id="post_10002">
          <div class="pcb">
            <td id="postmessage_10002">
              <img zoomfile="https://img.cdn.example/forum/202612/09/reply_floor2.jpg" src="static/image/common/none.gif" />
            </td>
          </div>
        </div>
      </div>
    </body></html>
  `;

  const extracted = core.extractPostImagesFromHtml(discuzHtml, "https://bbs.example.org/thread-3973295-1-1.html");
  assert.equal(extracted.status, "ok");
  assert.equal(extracted.totalCount, 3, "应精确提取 3 张有效首楼图并过滤分割线、表情、小图标、重复图、头像、签名与二楼图");
  assert.equal(extracted.images[0].thumb, "https://img.cdn.example/forum/202612/09/pic1_thumb.jpg");
  assert.equal(extracted.images[0].full, "https://img.cdn.example/forum/202612/09/pic1_full.jpg");
  assert.equal(extracted.images[1].full, "https://img.cdn.example/forum/202612/09/pic2_full.jpg");
  assert.equal(extracted.images[2].full, "https://bbs.example.org/data/attachment/forum/202612/09/att3.webp", "应自动补全相对附件路径");

  // 4. 纯文字无图帖（仅包含评分头像）
  const textOnlyHtml = `
    <html><body>
      <div id="post_20001"><div class="pcb">
        <td id="postmessage_20001">这是一篇纯文字讨论帖，没有正文图片。</td>
        <img class="user_avatar" src="https://tou.cdn.example/avatar/000/62/81/head.jpg" />
      </div></div>
    </body></html>
  `;
  const emptyRes = core.extractPostImagesFromHtml(textOnlyHtml, "https://bbs.example.org/thread-1933705-1-1.html");
  assert.equal(emptyRes.status, "empty");
  assert.equal(emptyRes.images.length, 0);

  // 5. 登录拦截与 Cloudflare 校验页识别（不可缓存为 empty）
  const loginGateHtml = `<html><body><div id="messagetext"><p>抱歉，您尚未登录，没有权限访问该版块。</p></div></body></html>`.padEnd(320, " ");
  const loginRes = core.extractPostImagesFromHtml(loginGateHtml, "https://bbs.example.org/thread-999-1-1.html");
  assert.equal(loginRes.status, "blocked");
  assert.equal(loginRes.reason, "restricted");

  const cfHtml = `<html><head><title>Just a moment...</title></head><body><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></body></html>`.padEnd(320, " ");
  const cfRes = core.extractPostImagesFromHtml(cfHtml, "https://bbs.example.org/thread-998-1-1.html");
  assert.equal(cfRes.status, "blocked");
  assert.equal(cfRes.reason, "challenge");

  // 6. 超过单帖上限（24张）时保留真实总数 totalCount
  const manyImgs = Array.from({ length: 34 }, (_, i) =>
    `<img class="zoom" zoomfile="https://img.cdn.example/p/${i + 1}.jpg" src="static/image/common/none.gif" />`
  ).join("");
  const manyRes = core.extractPostImagesFromHtml(
    `<div id="post_30001"><div class="pcb"><td id="postmessage_30001">${manyImgs}</td></div></div>`,
    "https://bbs.example.org/thread-30001-1-1.html"
  );
  assert.equal(manyRes.status, "ok");
  assert.equal(manyRes.totalCount, 34);
  assert.equal(manyRes.images.length, core.MAX_STORED_IMAGES);

  // 7. 缓存过期与容量裁剪
  const now = 1_700_000_000_000;
  const pruned = core.pruneCacheEntries({
    fresh1: { status: "ok", images: [], totalCount: 1, savedAt: now - 1000 },
    fresh2: { status: "empty", images: [], totalCount: 0, savedAt: now - 2000 },
    stale: { status: "ok", images: [], totalCount: 1, savedAt: now - core.CACHE_TTL_MS - 5000 },
    badStatus: { status: "error", images: [], totalCount: 0, savedAt: now - 500 }
  }, now, core.CACHE_TTL_MS, 2);
  assert.deepEqual(Object.keys(pruned), ["fresh1", "fresh2"]);

  // 8. 危险协议与噪声图校验
  assert.equal(core.safeUrl("javascript:alert(1)", "https://bbs.example.org/"), "");
  assert.equal(core.safeUrl("data:image/gif;base64,R0lGODlhAQAB", "https://bbs.example.org/"), "");
  assert.equal(core.isNoiseImage({ url: "https://bbs.example.org/static/image/hrline/1.gif" }), true);
  assert.equal(core.isNoiseImage({ url: "https://bbs.example.org/uc_server/avatar.php?uid=12" }), true);
  assert.equal(core.isNoiseImage({ url: "https://img.cdn.example/photo/cover.jpg", width: "667", height: "720" }), false);

  // 9. 低清封面裁剪计算（横图居中裁切，竖图偏上方 25% 取景）
  const wideCrop = core.computeCoverCrop(1600, 800, 144, 102);
  assert.equal(wideCrop.sy, 0);
  assert.ok(wideCrop.sx > 0 && wideCrop.sw < 1600);
  const tallCrop = core.computeCoverCrop(600, 1200, 144, 102);
  assert.equal(tallCrop.sx, 0);
  assert.equal(Math.round(tallCrop.sh), 425);
  assert.equal(Math.round(tallCrop.sy), Math.round((1200 - tallCrop.sh) * 0.25), "竖图应偏上方取景");

  // 10. 首楼快速切片隔离二楼回复
  const sliced = core.sliceFirstPostRegion(discuzHtml);
  assert.ok(sliced.includes("post_10001") && !sliced.includes("post_10002"), "首楼切片应剔除二楼内容");

  // 11. data-thumb 属性优先作为低清缩略图
  const thumbPicked = core.pickImageUrls({
    "data-thumb": "https://img.cdn.example/small/a.jpg",
    zoomfile: "https://img.cdn.example/full/a.jpg"
  }, "https://bbs.example.org/");
  assert.equal(thumbPicked.thumbUrl, "https://img.cdn.example/small/a.jpg");
  assert.equal(thumbPicked.fullUrl, "https://img.cdn.example/full/a.jpg");

  // 12. Discuz 搜索结果页 TID、URL 与 <li class="pbw"> 元数据提取
  assert.equal(core.isDiscuzSearchUrl("https://bbs.example.org/search.php?mod=forum&searchid=abc&kw=test"), true);
  assert.equal(core.isDiscuzSearchUrl("https://bbs.example.org/forum-95-1.html"), false);
  assert.equal(core.extractTid("3973295", ""), "3973295");
  assert.equal(
    core.extractTid("", "https://bbs.example.org/forum.php?mod=viewthread&tid=3973295&highlight=%E6%B5%8B%E8%AF%95"),
    "3973295"
  );

  const mockSearchItem = {
    id: "3973295",
    querySelector(sel) {
      if (sel === "h3 a") {
        return {
          textContent: "极简混凝土 光影 合集",
          getAttribute: name => (name === "href" ? "forum.php?mod=viewthread&tid=3973295&highlight=%E5%85%89%E5%BD%B1" : "")
        };
      }
      if (sel === "p.xg1, .xg1") return { textContent: "42 个回复 - 1850 次查看" };
      if (sel.includes("forumdisplay")) return { textContent: "视觉摄影交流" };
      if (sel.includes("mod=space")) return { textContent: "林深" };
      return null;
    },
    querySelectorAll() {
      return [
        { textContent: "2026-12-11 22:15", querySelector: () => null },
        { textContent: "林深", querySelector: () => ({}) }
      ];
    }
  };
  const searchMeta = core.extractSearchItemMeta(mockSearchItem, "https://bbs.example.org/search.php?mod=forum");
  assert.equal(searchMeta.tid, "3973295");
  assert.equal(searchMeta.title, "极简混凝土 光影 合集");
  assert.equal(searchMeta.category, "视觉摄影交流");
  assert.equal(searchMeta.author, "林深");
  assert.equal(searchMeta.date, "2026-12-11");
  assert.equal(searchMeta.replies, "42");
  assert.equal(searchMeta.views, "1850");

  console.log("forum-preview 单元测试全部通过（12 组断言）");
}

runUnitTests();
