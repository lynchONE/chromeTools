/* PikPak 网页端（mypikpak.com）离线任务桥接脚本：复用当前登录会话一键提交磁力 / ed2k 离线任务，支持网页弹窗自动回退 */
(() => {
  "use strict";

  const embedded = window !== window.top;
  // 只允许扩展自己的离屏文档嵌入，普通网页的子框架不参与转存。
  if (embedded && (location.ancestorOrigins.length !== 1 ||
      location.ancestorOrigins[0] !== "chrome-extension://" + chrome.runtime.id)) return;
  if (typeof pikpakCore === "undefined") return;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function snapshotStorage() {
    const map = {};
    try {
      const store = window.localStorage;
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key) map[key] = store.getItem(key);
      }
    } catch {
      /* 隐私模式或存储受限时返回空对象 */
    }
    return pikpakCore.extractPikPakCredentials(map);
  }

  function isLoginPage() {
    const route = `${location.pathname}${location.hash}`;
    if (/\/(?:login|signin|passport)(?:\/|$|\?)/i.test(route)) return true;
    return false;
  }

  async function waitForCredentials(timeoutMs = 4500) {
    const started = Date.now();
    let creds = snapshotStorage();
    while (Date.now() - started < timeoutMs) {
      if (creds.loggedIn && creds.captchaToken) break;
      if ((creds.loggedIn || isLoginPage()) && Date.now() - started >= 1000) break;
      await sleep(250);
      creds = snapshotStorage();
    }
    return creds;
  }

  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const rects = el.getClientRects();
    if (!rects.length) return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  }

  function setNativeInputValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor?.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findLinkDialogInput() {
    // 仅填写云下载输入框，避免误将链接提交到反馈、重命名等弹窗。
    const selectors = [
      ".new-files-dialog textarea",
      '[role="dialog"] textarea[placeholder*="magnet" i]',
      '[role="dialog"] textarea[placeholder*="ed2k" i]',
      '.el-dialog textarea[placeholder*="磁力"]'
    ];
    return [...document.querySelectorAll(selectors.join(","))]
      .find(el => isVisible(el) && !el.disabled && !el.readOnly);
  }

  function pageBlocker() {
    if (isLoginPage()) {
      return { ok: false, status: "login", message: "请先登录 PikPak，再返回帖子重试。" };
    }
    const challenges = document.querySelectorAll(
      'iframe[src*="captcha" i], iframe[src*="turnstile" i], iframe[src*="geetest" i], [class*="captcha" i]'
    );
    if ([...challenges].some(isVisible)) {
      return { ok: false, status: "verify", message: "PikPak 显示了安全验证，请打开网盘完成验证。" };
    }
    return null;
  }

  function findConfirmButton(dialog) {
    const buttons = dialog.querySelectorAll('button, [role="button"]');
    return [...buttons].find(btn => {
      if (!isVisible(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true" ||
          btn.matches(".is-link, .is-disabled, .is-loading") || btn.querySelector('input[type="file"]')) return false;
      if (btn.matches(".new-files-dialog .el-dialog__footer .el-button--primary")) return true;
      return /^(?:立即创建|立即建立|立即創建|创建任务|创建|确定|确认|立即添加|开始下载|添加|保存|提交|Create Now|Create|Confirm|OK|Save|Add)$/i
        .test(pikpakCore.cleanText(btn.textContent));
    });
  }

  function webSubmissionResult(dialog, accepted, count) {
    const blocker = pageBlocker();
    if (blocker) return blocker;
    if ([...document.querySelectorAll(".el-message--error, .el-notification--error")].some(isVisible)) {
      return { ok: false, status: "web-error", message: "PikPak 网页提示创建失败，请检查网盘任务。" };
    }
    const notices = document.querySelectorAll(
      '[role="dialog"], [role="alert"], .el-dialog, .el-message, .el-notification, [class*="speed-save"]'
    );
    const success = [...notices].some(el => isVisible(el) &&
      /文件已保存至您的PikPak云盘|任务已提交|任务创建成功|创建成功|creationsuccessful|savedtoyourpikpak/i
        .test(el.textContent.replace(/\s/g, "")));
    if (accepted >= count || success || !isVisible(dialog)) {
      return { ok: true, status: "submitted" };
    }
    return null;
  }

  // 只在离屏文档中填写，资源链接不进入地址栏。
  async function submitViaWebDialog(links) {
    const deadline = Date.now() + 12000;
    let input;
    let triggered = false;
    while (Date.now() < deadline) {
      const blocker = pageBlocker();
      if (blocker) return blocker;
      input = findLinkDialogInput();
      if (input) break;

      // 旧版网盘可能忽略 action=create_task，等首屏挂载后再尝试一次明确的云下载入口。
      if (!triggered && Date.now() >= deadline - 9000) {
        const trigger = [...document.querySelectorAll('button, [role="button"], [role="menuitem"]')]
          .find(el => isVisible(el) && [el.textContent, el.title, el.getAttribute("aria-label")]
            .some(label => /^(云下载|雲端下載|Cloud Download|添加链接|Add Link)$/i.test(pikpakCore.cleanText(label))));
        if (trigger) {
          triggered = true;
          trigger.click();
        }
      }
      await sleep(200);
    }

    if (!input || input.value.trim()) {
      return {
        ok: false, status: "dialog-unavailable",
        message: input ? "PikPak 云下载框已有内容，未覆盖原有链接。" : "未能加载 PikPak 云下载输入框，请稍后重试。"
      };
    }

    const dialog = input.closest(".new-files-dialog, .el-dialog, [role='dialog']");
    const value = links.join("\n");
    setNativeInputValue(input, value);
    const confirmDeadline = Date.now() + 4500;
    let confirm;
    do {
      await sleep(150);
      const blocker = pageBlocker();
      if (blocker) return blocker;
      if (!isVisible(input) || input.value !== value) {
        return { ok: false, status: "dialog-unavailable", message: "PikPak 云下载输入框内容已变化，未自动提交。" };
      }
      confirm = findConfirmButton(dialog);
    } while (!confirm && Date.now() < confirmDeadline);

    if (!confirm) {
      return { ok: false, status: "dialog-unavailable", message: "PikPak 创建任务按钮不可用，请检查链接后重试。" };
    }

    let accepted = 0;
    const onAccepted = () => { accepted++; };
    document.addEventListener("quiet-play:pikpak-accepted", onAccepted);
    try {
      document.dispatchEvent(new Event("quiet-play:pikpak-watch"));
      confirm.click();
      const deadline = Date.now() + 8000;
      do {
        await sleep(120);
        const result = webSubmissionResult(dialog, accepted, links.length);
        if (result) return result;
      } while (Date.now() < deadline);
      return { ok: false, status: "pending", message: "已点击提交，暂未收到 PikPak 回执，请勿重复转存。" };
    } finally {
      document.removeEventListener("quiet-play:pikpak-accepted", onAccepted);
    }
  }

  async function postSingleTask(link, creds) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(pikpakCore.PIKPAK_API_FILES_URL, {
        method: "POST",
        credentials: "omit",
        headers: creds.headers,
        body: JSON.stringify(pikpakCore.buildPikPakCreateTaskBody(link)),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      return pikpakCore.interpretPikPakApiResponse(response.status, data);
    } catch (error) {
      const aborted = error?.name === "AbortError";
      return {
        ok: false,
        code: "network",
        message: aborted ? "连接 PikPak 云端超时，请检查网络后重试。" : "请求 PikPak 接口失败，请检查网络连接。"
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleSaveLinks(rawLinks, viaDialog) {
    const links = pikpakCore.sanitizeBatchLinks(rawLinks);
    if (!links.length) {
      return {
        ok: false,
        status: "invalid",
        message: "没有可提交的有效磁力或 ed2k 链接。"
      };
    }

    if (embedded && viaDialog) return submitViaWebDialog(links);
    let creds = await waitForCredentials();
    if (!creds.loggedIn) {
      return { ok: false, status: "login", message: "请先登录 PikPak，再返回帖子重试。" };
    }
    if (!creds.captchaToken) return pageBlocker() || { ok: false, status: "dialog" };

    let savedCount = 0;
    const taskNames = [];
    let lastError = "";

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      let res = await postSingleTask(link, creds);

      if (res.code === "captcha") {
        const refreshed = snapshotStorage();
        if (refreshed.loggedIn && refreshed.captchaToken && refreshed.captchaToken !== creds.captchaToken) {
          creds = refreshed;
          res = await postSingleTask(link, creds);
        }
        if (res.code === "captcha") {
          return { ...(pageBlocker() || { ok: false, status: "dialog" }), remainingFrom: i, savedCount, lastError };
        }
      }

      if (res.code === "login") {
        return { ok: false, status: "login", message: res.message, remainingFrom: i, savedCount };
      }

      if (res.ok) {
        savedCount++;
        if (res.taskName) taskNames.push(res.taskName);
      } else {
        lastError = res.message;
      }
    }

    return buildBatchSummary(savedCount, links.length, taskNames, lastError);
  }

  function buildBatchSummary(savedCount, totalCount, taskNames, lastError) {
    if (savedCount <= 0) {
      return {
        ok: false,
        status: "error",
        savedCount: 0,
        totalCount,
        message: lastError || "存入 PikPak 失败，请稍后重试。"
      };
    }
    if (savedCount < totalCount) {
      return {
        ok: true,
        partial: true,
        status: "partial",
        savedCount,
        totalCount,
        taskNames,
        message: `已提交 ${savedCount}/${totalCount} 条资源。${lastError}`
      };
    }
    const singleLabel = totalCount === 1 && taskNames[0]
      ? `PikPak 转存任务提交成功，${taskNames[0].slice(0, 38)}${taskNames[0].length > 38 ? "…" : ""}`
      : `PikPak 转存任务提交成功，共 ${savedCount} 条。`;
    return {
      ok: true,
      status: "saved",
      savedCount,
      totalCount,
      taskNames,
      message: singleLabel
    };
  }

  if (embedded) {
    const port = chrome.runtime.connect({ name: "quiet-play:pikpak-offscreen" });
    port.onMessage.addListener(async ({ links, viaDialog }) => {
      try {
        let result = await handleSaveLinks(links, viaDialog);
        if (result.status === "dialog") {
          const { remainingFrom = 0, savedCount = 0, lastError } = result;
          const ui = await handleSaveLinks(links.slice(remainingFrom), true);
          result = { ...ui, remainingFrom, savedCount, lastError };
        }
        port.postMessage(result);
      } catch {
        port.postMessage({ ok: false, status: "error", message: "PikPak 后台转存异常，请检查网盘任务。" });
      }
    });
    return;
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "quiet-play:pikpak-bridge-ping") {
      respond({ ok: true, href: location.href });
      return;
    }
    if (message?.type !== "quiet-play:pikpak-bridge-save") return;

    handleSaveLinks(message.links, message.viaDialog).then(
      result => respond(result),
      () => respond({ ok: false, status: "error", message: "PikPak 页面桥接执行异常，请重试。" })
    );
    return true;
  });

  // 主动向后台登记当前已打开的 mypikpak.com 标签页。
  chrome.runtime.sendMessage({
    type: "quiet-play:pikpak-bridge-ready",
    href: location.href
  }).catch(() => {});
})();
