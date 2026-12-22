/* 只在用户选中的银行预约页补齐空白资料，定时进入和短信请求由单独授权控制。 */
(function () {
  "use strict";
  if (window.top !== window) return;

  let filled = new WeakMap();
  let edited = new WeakSet();
  const editedFields = new Set();
  const attempts = new Map();
  const optionAttempts = new Set();
  let optionStatus = "";
  let optionsReady = true;
  let busy = false;
  let timer;
  let expires;
  let watching;
  let afterFill;
  let recheck;
  let currentProfile;

  function labelText(node) {
    // 获取验证码的按钮可能用 span 绘制，也可能放在包裹手机号输入框的 label 内。
    if (!node || node.textContent.length > 120) return "";
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = "";
    while (walker.nextNode()) {
      const part = walker.currentNode;
      if (!part.parentElement.closest("button,a,[role=button],select,[hidden],script,style")) text += part.data;
    }
    return text.replace(/\s/g, "").replace(/(?:重新)?(?:获取|发送)(?:短信|手机)?验证码/g, "");
  }

  function classify(input) {
    if (!["text", "tel", "number"].includes(input.type) || input.matches(":disabled, [readonly]") ||
        input.closest('[hidden], [inert], [aria-hidden="true"]') ||
        /one-time-code|password|username|cc-|email/.test(input.autocomplete) ||
        !input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return "";
    const rect = input.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom + scrollY <= 0) return "";

    const hints = [input.placeholder, input.title, input.getAttribute("aria-label"),
      ...Array.from(input.labels || [], labelText)];
    for (const id of input.getAttribute("aria-labelledby")?.split(/\s+/) || []) {
      hints.push(labelText(document.getElementById(id)));
    }
    const row = input.closest("tr, .form-item, .form-group, .el-form-item, .van-cell, .ant-form-item, .layui-form-item")
      || input.parentElement;
    if (row?.querySelectorAll("input:not([type=hidden])").length === 1) hints.push(labelText(row));
    // 同一行有多组表头和输入框时，仅配对相邻单元格。
    const previous = input.closest("td")?.previousElementSibling || input.previousElementSibling ||
      input.parentElement?.previousElementSibling;
    if (previous && !previous.matches("input,button,a,select") && !previous.querySelector("input,button,select") &&
        previous.textContent.length <= 22 && (!previous.htmlFor || previous.htmlFor === input.id)) {
      hints.push(labelText(previous));
    }
    const labels = hints.filter(Boolean).map(s => s.replace(/[\s：:*＊]/g, ""));
    const text = labels.join(" ");
    const group = input.closest("fieldset")?.querySelector("legend")?.textContent || "";
    const heading = input.form?.querySelector("h1,h2,h3,[role=heading]")?.textContent || "";
    if (/查询|修改|撤销|取消|登录|预付/.test(heading)) return "";
    if (/代办|代理|代领|监护人|被监护人|经办人|推荐人|预约查询|查询预约|撤销预约|修改预约/.test(group + " " + text)) return "";
    const attr = [input.id, input.name, input.getAttribute("formcontrolname")]
      .map(s => (s || "").replace(/[_\-.]/g, "").toLowerCase());
    if (/验证码|校验码|动态码|口令|密码|查询码|卡号|账号|账户|邮箱|搜索|网点|银行名称|币种|预约数量|预约编号|兑换日期|证件类型|证件种类|拼音|尾号|[前后][\d一二三四五六七八九十]+位/.test(text) ||
        attr.some(s => /captcha|verify|otp|password|sms|vcode|checkcode|phonecode|mobilecode|agent|proxy|guardian|search|branch/.test(s))) return "";
    const keys = attr.map(s => s.replace(/^(?:appointinfo|reserveinfo|customerinfo|formdata)/, ""));
    const types = new Set();
    if (/姓名/.test(text) || input.autocomplete === "name" ||
        keys.some(s => /^(?:(?:real|cust|customer|client|person|user|full|reserve|apply|order|appoint)(?:name|nm)|name)$/.test(s))) types.add("name");
    if (/(?:身份证件?|证件|证照)(?:号|编号)/.test(text) ||
        labels.some(s => /^(?:请输入)?(?:本人|预约人)?(?:居民|二代|第二代居民)?身份证$/.test(s)) ||
        keys.some(s => /^(?:cust|customer|person|user)?(?:idcard|cert|certif|certificate|identity|ident|id|paper|cred)(?:no|num|number|code|nbr|id)$|^idcard$/.test(s))) types.add("idCard");
    if (/手机号|联系电话|联系手机|移动电话|预留手机/.test(text) || labels.includes("手机") ||
        /^(?:tel|tel-national)$/.test(input.autocomplete) ||
        keys.some(s => /^(?:cust|customer|user|contact|reserve)?(?:mobile|mobilephone|phone|cellphone|tel|mob)(?:no|num|number|nbr)?$/.test(s))) types.add("phone");
    return types.size === 1 ? [...types][0] : "";
  }

  function controls() {
    const unique = new Map();
    for (const input of document.querySelectorAll("input")) {
      const field = classify(input);
      if (!field) continue;
      // 多份表单或重复字段不猜测预约人。
      unique.set(field, unique.has(field) ? null : input);
    }
    return unique;
  }

  function canWrite(field, input) {
    // 对反复销毁再创建控件的页面也限制尝试次数，防止触发无限重绘。
    if (!input || input.value || edited.has(input) || editedFields.has(field) || attempts.get(field) >= 3) return false;
    // 首次渲染后，框架有时会用空模型重置输入框。短时间内仅允许补写一次。
    const prior = filled.get(input);
    return !prior || (prior.field === field && prior.retryUntil > Date.now());
  }

  function status() {
    const present = [];
    const written = [];
    for (const [field, input] of controls()) {
      if (!input?.value) continue;
      present.push(field);
      if (filled.get(input)?.field === field && !edited.has(input)) written.push(field);
    }
    return { present, written, optionStatus };
  }

  async function request(fields) {
    try {
      return await chrome.runtime.sendMessage({ type: "quiet-play:coin-prefill", fields });
    } catch {
      return null;
    }
  }

  function stop() {
    watching?.abort();
    watching = null;
    afterFill = null;
    observer.disconnect();
    clearTimeout(timer);
    timer = null;
    clearTimeout(recheck);
    clearTimeout(expires);
  }

  async function fill() {
    const session = watching;
    if (!session || !coinReservation.bankForUrl(location.href)) return;
    if (busy) return schedule();
    const fields = [...controls()].filter(([field, input]) => canWrite(field, input)).map(([field]) => field);
    if (coinOptions.hasControls()) fields.push("preferences");
    else {
      optionStatus = "";
      optionsReady = true;
    }
    if (!fields.length) return;
    busy = true;
    try {
      const data = await request(fields);
      if (session !== watching) return;
      if (!data || data.profileId !== currentProfile) {
        stop();
        return;
      }
      if (!coinReservation.bankForUrl(location.href) || data.until <= Date.now()) return;
      if (data.values.preferences) {
        const before = optionAttempts.size;
        const result = coinOptions.fill(data.values.preferences, optionAttempts);
        optionStatus = result.status;
        optionsReady = result.ready;
        if (before !== optionAttempts.size) schedule();
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      for (const field of fields) {
        if (field === "preferences") continue;
        if (!coinReservation.bankForUrl(location.href) || data.until <= Date.now()) return;
        // 银行页面可能在上一个字段的 input 事件中重新创建整个表单。
        const input = controls().get(field);
        const value = data.values[field];
        if (!value || !canWrite(field, input) ||
            (input.maxLength >= 0 && value.length > input.maxLength)) continue;
        setter.call(input, value);
        if (input.value !== value) {
          setter.call(input, "");
          continue;
        }
        const first = !filled.has(input);
        attempts.set(field, (attempts.get(field) || 0) + 1);
        filled.set(input, { field, retryUntil: first ? Date.now() + 1000 : 0 });
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        if (first) {
          clearTimeout(recheck);
          recheck = setTimeout(schedule, 400);
        }
      }
    } finally {
      busy = false;
      coinPanel.filled(status());
      afterFill?.();
    }
  }

  function schedule() {
    if (!watching || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void fill();
    }, 100);
  }
  const observer = new MutationObserver(schedule);

  async function start() {
    if (!coinReservation.bankForUrl(location.href)) return null;
    const grant = await request([]);
    if (!grant) return null;
    stop();
    currentProfile = grant.profileId;
    watching = new AbortController();
    const options = { signal: watching.signal, capture: true };
    expires = setTimeout(stop, Math.max(0, grant.until - Date.now()));
    observer.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, characterData: true,
      attributeFilter: ["hidden", "class", "style", "readonly", "disabled", "placeholder", "aria-hidden",
        "aria-label", "aria-labelledby", "id", "for", "name", "type", "autocomplete", "maxlength", "formcontrolname", "inert",
        "selected", "checked", "max", "min", "aria-expanded"]
    });
    for (const type of ["input", "beforeinput", "change"]) {
      document.addEventListener(type, event => {
        const input = event.target;
        if (!event.isTrusted || !(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
        const choice = coinOptions.identify(input);
        coinOptions.edited(input);
        if (choice) optionAttempts.add(choice);
        if (choice === "kind") schedule();
        if (!(input instanceof HTMLInputElement) || edited.has(input)) return;
        edited.add(input);
        // 有的表单会在用户编辑后替换控件，记住其字段，避免把旧信息写回新节点。
        const field = filled.get(input)?.field || classify(input);
        if (field) editedFields.add(field);
      }, options);
    }
    for (const type of ["animationend", "transitionend", "focusin", "pageshow", "hashchange", "visibilitychange"]) {
      window.addEventListener(type, schedule, options);
    }
    if (grant.scheduled) {
      const session = watching;
      const attached = await coinWatch.attach(session.signal, controls, request, () => !busy && optionsReady, grant.profileId);
      if (watching !== session) return null;
      afterFill = attached;
    }
    await fill();
    void coinPanel.sync();
    return status();
  }

  function restart() {
    stop();
    filled = new WeakMap();
    edited = new WeakSet();
    editedFields.clear();
    optionAttempts.clear();
    optionStatus = "";
    optionsReady = true;
    attempts.clear();
    return start();
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type === "quiet-play:coin-revoked" && sender.id === chrome.runtime.id) {
      stop();
      void coinPanel.sync();
      return;
    }
    if (sender.url !== chrome.runtime.getURL("popup.html")) return;
    if (message?.type === "quiet-play:coin-inventory") {
      if (coinReservation.bankForUrl(location.href) || coinReservation.isQuotaPage(location.href)) respond(coinOptions.inventory());
      return;
    }
    if (message?.type === "quiet-play:coin-fill-status") {
      respond(watching && coinReservation.bankForUrl(location.href) ? status() : null);
      return;
    }
    if (message?.type === "quiet-play:coin-entry") {
      respond(message.bank && coinReservation.bankForUrl(location.href) === message.bank ?
        coinWatch.inspect(message.kind) : "");
      return;
    }
    if (message?.type !== "quiet-play:coin-fill-start") return;
    // 只有主动再次点击「填入当前页」才重新检查用户自己清空的字段。
    restart().then(respond, () => respond(null));
    return true;
  });
  coinPanel.mount({ stop, restart, status });
  void start();
})();
