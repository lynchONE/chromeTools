/* 只在用户选中的银行预约页补齐空白资料，不操作按钮、验证码、网点和数量。 */
(function () {
  "use strict";
  if (window.top !== window) return;

  let filled = new WeakSet();
  let busy = false;
  let timer;
  let expires;

  function classify(input) {
    if (!["text", "tel", "number"].includes(input.type) || input.matches(":disabled, [readonly]") ||
        input.closest('[hidden], [inert], [aria-hidden="true"]') || input.autocomplete === "one-time-code" ||
        !input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return "";
    const rect = input.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom + scrollY <= 0) return "";

    const label = input.getAttribute("aria-labelledby")?.split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(" ");
    const hints = [input.placeholder, input.title, input.getAttribute("aria-label"), label,
      ...Array.from(input.labels || [], node => node.textContent)];
    const row = input.closest("tr, .form-item, .form-group, .el-form-item, .van-cell") || input.parentElement;
    if (row?.querySelectorAll("input:not([type=hidden])").length === 1 && row.textContent.length <= 80) {
      // 同行的「获取验证码」按钮不是手机号的标签。
      const copy = row.cloneNode(true);
      copy.querySelectorAll("button, a, [role=button], select").forEach(node => node.remove());
      hints.push(copy.textContent);
    }
    const previous = input.previousElementSibling || input.parentElement?.previousElementSibling;
    if (previous && !previous.matches("input,button,a") && !previous.querySelector("input,button") && previous.textContent.length <= 14) {
      hints.push(previous.textContent);
    }
    const text = hints.join("").replace(/\s/g, "");
    const attr = [input.id, input.name, input.getAttribute("formcontrolname")]
      .map(s => (s || "").replace(/[_\-.]/g, "").toLowerCase());
    if (/验证码|校验码|动态码|密码|查询码|推荐人|代理人|代办人|被代办|经办人|卡号|账号|账户|邮箱|搜索|网点|银行名称|尾号|[前后][\d一二三四五六七八九十]+位/.test(text) ||
        attr.some(s => /captcha|verify|otp|password|sms|vcode|checkcode|phonecode|mobilecode|agent|proxy|search|branch/.test(s))) return "";
    const types = new Set();
    if (/姓名/.test(text) || attr.some(s => /^(?:real|cust|customer|client|person|user|full|reserve|apply|order)?name$/.test(s))) types.add("name");
    if (/(?:身份证件?|证件|证照)(?:号|编号)|^身份证[：:*]*$/.test(text) ||
        attr.some(s => /^(?:cust|customer|person|user)?(?:idcard|cert|certif|certificate|identity|ident|id|paper|cred)(?:no|num|number|code|nbr|id)$|^idcard$/.test(s))) types.add("idCard");
    if (/手机号|联系电话|联系手机|移动电话|预留手机/.test(text) ||
        attr.some(s => /^(?:cust|customer|user|contact|reserve)?(?:mobile|mobilephone|phone|cellphone|tel|mob)(?:no|num|number|nbr)?$/.test(s))) types.add("phone");
    return types.size === 1 ? [...types][0] : "";
  }

  function candidates() {
    const unique = new Map();
    for (const input of document.querySelectorAll("input")) {
      const field = classify(input);
      if (!field) continue;
      // 多份表单或重复字段不猜测预约人。
      unique.set(field, unique.has(field) ? null : input);
    }
    return [...unique].filter(([, input]) => input && !input.value && !filled.has(input));
  }

  async function request(fields) {
    try {
      return await chrome.runtime.sendMessage({ type: "quiet-play:coin-prefill", fields });
    } catch {
      return null;
    }
  }

  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    clearTimeout(expires);
  }

  async function fill() {
    if (busy || !coinReservation.bankForUrl(location.href)) return 0;
    const controls = candidates();
    if (!controls.length) return 0;
    busy = true;
    let count = 0;
    try {
      const data = await request(controls.map(([field]) => field));
      if (!data) {
        stop();
        return 0;
      }
      if (!coinReservation.bankForUrl(location.href) || data.until <= Date.now()) return 0;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      for (const [field, input] of controls) {
        const value = data.values[field];
        if (!value || !input.isConnected || input.value || classify(input) !== field ||
            (input.maxLength >= 0 && value.length > input.maxLength)) continue;
        setter.call(input, value);
        if (input.value !== value) {
          setter.call(input, "");
          continue;
        }
        filled.add(input);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        count++;
      }
      return count;
    } finally {
      busy = false;
    }
  }

  const observer = new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      void fill();
    }, 100);
  });

  async function start() {
    if (!coinReservation.bankForUrl(location.href)) return null;
    const grant = await request([]);
    if (!grant) return null;
    stop();
    timer = null;
    expires = setTimeout(stop, Math.max(0, grant.until - Date.now()));
    observer.observe(document.body, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ["hidden", "class", "style", "readonly", "disabled", "placeholder"]
    });
    return { count: await fill() };
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "quiet-play:coin-fill-start" || sender.url !== chrome.runtime.getURL("popup.html")) return;
    // 只有主动再次点击「填入当前页」才重新检查用户自己清空的字段。
    filled = new WeakSet();
    start().then(respond, () => respond(null));
    return true;
  });
  void start();
})();
