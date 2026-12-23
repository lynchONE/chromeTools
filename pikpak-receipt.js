/* 仅在扩展离屏页观察网盘自身的创建任务回执。只传递受理信号，不传链接、请求头或响应内容。 */
(() => {
  "use strict";
  if (window === top || location.ancestorOrigins.length !== 1 ||
      !location.ancestorOrigins[0].startsWith("chrome-extension://") ||
      location.search !== "?action=create_task") return;

  const isCreate = (method, url) => /^POST$/i.test(method) &&
    /^https:\/\/api-drive\.mypikpak\.com\/drive\/v1\/files(?:\?|$)/.test(url);

  function receipt(status, data) {
    if (status < 200 || status >= 300 || data?.error || Number(data?.error_code)) return;
    const task = data?.task || data?.file;
    if ((!task?.id && !data?.task_id && status !== 202) || /(?:ERROR|FAILED)$/i.test(task?.phase)) return;
    document.dispatchEvent(new Event("quiet-play:pikpak-accepted"));
  }

  // 由隔离脚本在点击创建按钮前启用，离屏文档随此次转存销毁。
  document.addEventListener("quiet-play:pikpak-watch", () => {
    const originalFetch = window.fetch;
    window.fetch = function (input, init) {
      const result = originalFetch.apply(this, arguments);
      if (isCreate(init?.method || input?.method, input?.url || input)) {
        result.then(async response => {
          if (response.ok) receipt(response.status, await response.clone().json().catch(() => null));
        }).catch(() => {});
      }
      return result;
    };
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      const result = originalOpen.apply(this, arguments);
      if (isCreate(method, url)) {
        this.addEventListener("load", () => {
          try {
            const data = this.responseType === "json" ? this.response : JSON.parse(this.responseText || "null");
            receipt(this.status, data);
          } catch { /* 网页未返回可识别的任务，交由弹窗状态判断。 */ }
        }, { once: true });
      }
      return result;
    };
  }, { once: true });
})();
