# 浏览器回归验证

浏览器测试需要 Playwright 和已安装的 Chromium。可用 `PLAYWRIGHT_MODULE` 指定现有 Playwright 模块路径，用 `CHROMIUM_PATH` 指定 Chromium 可执行文件。

`node tests/latency.cjs` 验证关键词、定时、价格、线路分批和评分。`node tests/latency-service.cjs` 用模拟消息验证 38 台机器的四路队列、去重、启动重试、故障隔离和限流停止。`node tests/latency-ui.cjs` 在隔离浏览器中使用模拟部署页，验证延迟榜入口、全量预览、进度、并发测速、分批合并、部分超时、误测拦截、起价及 23 条线路的宽窄屏展示。

`node tests/site-checkin.cjs` 使用相同的 Playwright 和 Chromium 配置，验证 WorkBuddy 和 NodeSeek 的弹窗入口、独立设置、已签到识别、登录和验证提示、当日定时补跑以及临时标签页清理。两个站点使用本地响应替身。

`node tests/github-repos.cjs` 使用相同的 Playwright 和 Chromium 配置，验证 GitHub 仓库列表勾选、确认与取消、网页登录状态、身份验证暂停与继续、部分失败和删除后刷新。所有仓库与 GitHub 页面均由本地响应替身提供。

`node tests/popup-ui.cjs` 使用相同的 Playwright 和 Chromium 配置，在独立的临时配置中检查首页排序迁移与持久化、搞鸡的榜单摘要、已移除的权限、键盘切换、三个签到项目的进度、任务详情刷新后的展开状态，以及窄屏布局。测试使用本地示例并阻断外部站点请求。

`node tests/pikpak-save.cjs` 验证论坛资源提取、种子转磁力、附件保护及 PikPak 提交。测试使用 OpenSSL 在内存中生成临时证书（Windows 优先使用 Git 自带的 OpenSSL），将隔离 Chromium 内的网盘域名映射到本机 HTTPS 服务。模拟登录并关闭网盘页后，验证离屏会话复用、批量中途回退、任务运行中的回执、成功弹窗持续显示、创建失败、登录失效与人工验证，并检查转存全程无标签页创建或激活。不会请求真实网盘。
