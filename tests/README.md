# 浏览器回归验证

`image-search.cjs` 需要 Playwright 和已安装的 Chromium。运行 `node tests/image-search.cjs`。也可以用 `PLAYWRIGHT_MODULE` 指定现有 Playwright 模块路径，用 `CHROMIUM_PATH` 指定 Chromium 可执行文件。

测试会创建独立的临时浏览器配置，加载工作目录中的扩展，通过真实扩展图标动作获取 activeTab 授权并截图。覆盖高 DPI 裁剪、反向框选、移动、PNG 保存、多渠道传图、页内结果去重与筛选、无额外标签页、Google 脚本验证识别、危险链接过滤、会话清理、取消和过期处理。搜图网站使用本地响应替身，不会把测试截图发送到外部服务。

各平台的真实上传入口需要在修改渠道适配后另外验证；替身测试不能证明第三方网站当前可用。

`node tests/site-checkin.cjs` 使用相同的 Playwright 和 Chromium 配置，验证 WorkBuddy 和 NodeSeek 的弹窗入口、独立设置、已签到识别、登录和验证提示、当日定时补跑以及临时标签页清理。两个站点使用本地响应替身。

`node tests/github-repos.cjs` 使用相同的 Playwright 和 Chromium 配置，验证 GitHub 仓库列表勾选、确认与取消、网页登录状态、身份验证暂停与继续、部分失败和删除后刷新。所有仓库与 GitHub 页面均由本地响应替身提供。

`node tests/popup-ui.cjs` 使用相同的 Playwright 和 Chromium 配置，在独立的临时配置中检查首页排序持久化、键盘切换、三个签到项目的进度、任务详情刷新后的展开状态，以及窄屏布局。测试使用本地示例并阻断外部站点请求。
