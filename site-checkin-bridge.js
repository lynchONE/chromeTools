(() => {
  const workbuddy = location.origin === "https://www.workbuddy.cn";
  const projectId = workbuddy ? "workbuddy" : "nodeseek";
  const login = { status: "login", message: "请在 Chrome 中登录原站后重试。" };
  const verify = { status: "verify", message: "请打开原站完成站点验证后重试。" };
  const already = { status: "already", message: "今日已签到。" };
  const unavailable = { status: "error", message: "签到接口暂不可用，请稍后重试。" };

  async function post(path, extraHeaders) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(new URL(path, location.origin), {
        method: "POST",
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "manual",
        headers: { Accept: "application/json", "Content-Type": "application/json", ...extraHeaders },
        body: "{}",
        signal: controller.signal
      });
      if (response.headers.get("cf-mitigated") === "challenge") return { outcome: verify };
      if (response.status === 401 || response.type === "opaqueredirect") return { outcome: login };
      const data = await response.json().catch(() => null);
      const message = data?.message ?? data?.msg;
      if (typeof message === "string" && /未登录|(?:请|需要).{0,4}登录|登录后|登录.{0,4}(过期|失效)|invalid.token|unauthori[sz]ed|login.required|not.logged.in/i.test(message)) {
        return { outcome: login };
      }
      if (response.status === 403) return { outcome: verify };
      if (!response.ok || !data) return { outcome: unavailable };
      return { data };
    } finally {
      clearTimeout(timer);
    }
  }

  function signed(reward, unit) {
    return {
      status: "signed",
      message: Number.isFinite(reward) ? `签到成功，获得 ${reward} ${unit}。` : "签到成功。"
    };
  }

  async function checkInWorkBuddy() {
    const headers = { "X-Client-Platform": "web" };
    const activity = await post("/v2/billing/meter/checkin-activity-status", headers);
    if (activity.outcome) return activity.outcome;
    if (activity.data.code !== 0) return unavailable;
    if (activity.data.data?.today_checked_in === true) return already;
    if (activity.data.data?.active === false) {
      return { status: "error", message: "当前没有进行中的签到活动。" };
    }
    if (activity.data.data?.today_checked_in !== false) return unavailable;
    const checkin = await post("/v2/billing/meter/daily-checkin", headers);
    if (checkin.outcome) return checkin.outcome;
    if (checkin.data.code === 10001) return already;
    if (checkin.data.code === 0) return signed(checkin.data.data?.today_credit, "积分");
    return unavailable;
  }

  function waitForNodeSeek(read, timeoutMs) {
    return new Promise(resolve => {
      const observer = new MutationObserver(check);
      const timer = setTimeout(() => finish(null), timeoutMs);
      function finish(value) {
        observer.disconnect();
        clearTimeout(timer);
        resolve(value);
      }
      function check() {
        const value = read();
        if (value) finish(value);
      }
      observer.observe(document.documentElement, {
        childList: true, subtree: true, characterData: true, attributes: true
      });
      check();
    });
  }

  function nodeSeekResult(text, submitted) {
    if (/请.{0,8}(?:完成验证|人机验证)|high risk action/i.test(text)) return verify;
    if (/未登录|请.{0,6}登录|登录.{0,4}(过期|失效)|USER NOT FOUND/i.test(text)) return login;
    const reward = text.match(/(?:签到成功|(?:今日|今天|本次)已?签到)[^\n\d]{0,24}(\d+)\s*(?:个\s*)?鸡腿/) ||
      text.match(/(?:今日|今天|本次)签到获得鸡腿\s*(\d+)\s*个/);
    if (reward || /签到成功(?!后)/.test(text)) {
      return submitted ? signed(reward ? Number(reward[1]) : undefined, "鸡腿") : already;
    }
    return /已(?:经)?(?:完成)?签到|请勿重复签到|already\s+(?:signed|checked)/i.test(text) ? already : null;
  }

  function readNodeSeekBoard(submitted) {
    if (/just a moment|attention required/i.test(document.title) ||
        document.querySelector("#challenge-form, #cf-challenge-running")) return verify;
    if (/^\/(?:signin|login)(?:\/|$)/i.test(location.pathname)) return login;
    const board = document.querySelector(".board > .head-info, .board-intro");
    const notices = submitted ? Array.from(document.querySelectorAll('[role="alert"], .toast, .toastify'))
      .filter(node => node.getClientRects().length)
      .map(node => node.innerText).join("\n") : "";
    const result = nodeSeekResult(`${board?.innerText || ""}\n${notices}`, submitted);
    if (result || submitted) return result;
    const button = Array.from(board?.querySelectorAll('button, [role="button"], a.btn') || [])
      .find(node => node.getClientRects().length && !node.disabled && node.getAttribute("aria-disabled") !== "true" &&
        /固定|稳拿|保底|(?:^|\D)5\s*(?:个\s*)?鸡腿|[x×]\s*5\b/i.test(node.innerText) &&
        !/随机|手气|试试/.test(node.innerText));
    return button ? { button } : null;
  }

  async function checkInNodeSeek(statusOnly) {
    const ready = await waitForNodeSeek(() => readNodeSeekBoard(false), 4000);
    if (!ready) {
      const loginLink = Array.from(document.querySelectorAll('a[href]')).some(link =>
        /^\/(?:signin|login)(?:\/|$)/i.test(link.pathname) && link.getClientRects().length);
      return loginLink ? login : { status: "error", message: "未找到 NodeSeek 固定签到按钮，请打开签到页查看。" };
    }
    if (!ready.button) return ready;
    if (statusOnly) return { status: "pending", message: "今日待签到。" };
    ready.button.click();
    return await waitForNodeSeek(() => readNodeSeekBoard(true), 8500) ||
      { status: "error", message: "未收到 NodeSeek 的签到确认，请打开签到页查看结果。" };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("background.js") ||
        message?.type !== "quiet-play:site-checkin-execute" || message.projectId !== projectId) return;
    const operation = workbuddy ? checkInWorkBuddy() : checkInNodeSeek(message.statusOnly === true);
    operation.then(respond, () => respond(unavailable));
    return true;
  });
})();
