/* 仅在华为云成长中心页面响应扩展后台的签到请求，沿用当前登录会话。 */
(function () {
  "use strict";

  const HOST = location.hostname.toLowerCase();
  if (HOST !== "grow.developer.huaweicloud.com") return;

  const base = "https://grow-dataset.developer.huaweicloud.com/api/v1/hdgrowservice/user/";
  const allowedRequests = new Map([
    [base + "info", "GET"],
    [base + "natural-person/local", "GET"],
    [base + "tasks", "POST"],
    [base + "sign-in", "POST"]
  ]);

  async function executeSameSiteFetch(payload) {
    const url = payload?.url;
    const method = String(payload?.method || "GET").toUpperCase();
    if (allowedRequests.get(url) !== method) {
      return { ok: false, status: 400, json: null, text: "", error: "拒绝访问非白名单接口地址。" };
    }

    const timeoutMs = Number(payload?.timeoutMs) > 0 ? Math.min(Number(payload.timeoutMs), 25000) : 15000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = { Accept: "application/json" };
      if (payload.body) headers["Content-Type"] = "application/json";
      try {
        const token = localStorage.getItem("token");
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // 页面存储不可用时仍可使用浏览器会话。
      }

      const response = await fetch(url, {
        method,
        credentials: "include",
        cache: "no-cache",
        headers,
        body: method === "POST" && typeof payload?.body === "string" ? payload.body : undefined,
        signal: controller.signal
      });
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { ok: response.ok, status: response.status, json, text };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        json: null,
        text: "",
        error: error?.name === "AbortError" ? "请求目标站点接口超时，请检查网络连接。" : (error?.message || "同站请求目标接口失败。")
      };
    } finally {
      clearTimeout(timer);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (!message || typeof message.type !== "string") return false;

    if (message.type === "quiet-play:huawei-bridge-ping") {
      respond({ ok: true, host: HOST });
      return false;
    }

    if (message.type === "quiet-play:huawei-bridge-fetch") {
      executeSameSiteFetch(message).then(respond, err => {
        respond({ ok: false, status: 0, json: null, text: "", error: err?.message || "同站请求异常。" });
      });
      return true;
    }

    return false;
  });
})();
