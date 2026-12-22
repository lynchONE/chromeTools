/* 隔离银行页面的样式和脚本。面板只使用后台返回的脱敏资料。 */
globalThis.coinPanel = (() => {
  "use strict";
  let host, root, api, data, busy = false, lastUrl, revision = 0, interactionUntil = 0;
  let hideTimer;
  const get = id => root.getElementById(id);
  const call = (action, fields) => chrome.runtime.sendMessage({
    type: "quiet-play:coin-panel", action, ...fields
  }).catch(() => null);
  const owns = event => Boolean(host && event.target === host);
  const interacting = () => busy || Date.now() < interactionUntil ||
    (root?.activeElement === get("seconds") && get("seconds").valueAsNumber !== data?.seconds);
  const css = `
    :host { all:initial!important; position:fixed!important; z-index:2147483646!important;
      top:clamp(12px,12vh,126px)!important; right:16px!important; color-scheme:light!important }
    * { box-sizing:border-box } [hidden] { display:none!important }
    section { width:min(304px,calc(100vw - 32px)); max-height:82vh; overflow:auto;
      border:1px solid #d7dfea; background:#fff; border-radius:16px; color:#192c42;
      font:13px/1.55 "Microsoft YaHei",sans-serif; box-shadow:0 8px 32px #102e5026; text-align:left }
    header,.line,footer { display:flex;align-items:center; gap:8px }
    header { padding:12px 14px; color:#fff; background:#183557 }
    header b { font-size:14px; flex:1 } header i { display:grid;place-items:center;font-style:normal;
      border:2px solid #e9b056; background:#ffe7ac; color:#82490c; border-radius:50%; width:24px;height:24px; font-weight:700 }
    button,select { font:inherit; outline-offset:2px; cursor:pointer; border:0; border-radius:8px }
    button { padding:6px 10px; color:#175bb0; font-weight:600; background:#edf4ff }
    button:hover { filter:brightness(.94) } button:disabled,select:disabled { cursor:default; opacity:.7 }
    header button { color:#e2efff; background:#ffffff18; padding:3px 8px; font-size:12px }
    main { padding:14px; display:grid; gap:10px }
    select { width:100%; height:34px; padding:0 6px; border:1px solid #cbd7e4; color:#172f4d; background:#fff }
    label { display:block; font-weight:600 } .line { justify-content:space-between }
    #manage,#show { background:none; padding:0; font-size:12px } #person { margin-top:5px }
    #show { margin-left:auto } #preview { white-space:pre-line; font-variant-numeric:tabular-nums; color:#334e6e }
    #modes { display:flex;gap:10px } #modes label { display:flex;align-items:center;gap:4px;font-size:12px;font-weight:400 }
    #modes input { margin:0;accent-color:#1b60b8 }
    #interval { display:flex;align-items:center;gap:7px;font-size:12px;color:#4c6179 }
    #interval label { font-weight:400 }
    #seconds { width:72px; padding:5px 6px; border-radius:7px; border:1px solid #cbd7e4; font:inherit; background:white; color:#172f4d }
    #apply { margin-left:auto; padding:5px 10px }
    #details { color:#4c6179; font-size:12px; overflow-wrap:anywhere; line-height:1.75 }
    #state { border-radius:8px; background:#edf5ff; padding:9px 10px; color:#174e8f; font-size:12px }
    #state[data-tone=stop] { color:#8c4a03; background:#fff4de }
    #state[data-tone=go] { color:#046350; background:#e6f6f0 }
    #note { font-size:12px; color:#5b6980 } #warning { color:#a43b29; font-size:12px }
    #note:empty,#details:empty,#warning:empty { display:none }
    #kind { flex:1; min-width:0 } #refresh { flex:1.25; background:#1b60b8; color:white; white-space:nowrap }
    #refresh[data-pause=true] { color:#163d66; background:#eef3fa; border:1px solid #d9e4ef }
    section.compact { width:fit-content } .compact header { padding:8px 10px } .compact main { display:none }
  `;
  const html = `<section aria-label="纪念币预约助手">
    <header><i>币</i><b id="bank"></b><button type="button" id="collapse">收起</button></header>
    <main>
      <div><div class="line"><label for="person">预约人</label><button type="button" id="show" hidden>查看资料</button><button type="button" id="manage">管理资料 ↗</button></div>
        <select id="person"></select></div>
      <div id="preview" hidden></div>
      <div id="details"></div>
      <div id="state"></div>
      <footer><select id="kind" aria-label="预约品种"><option value="">币钞通用</option><option value="币">只约币</option><option value="钞">只约钞</option></select>
        <button type="button" id="refresh"></button></footer>
      <div id="interval"><label for="seconds">刷新间隔</label><input id="seconds" type="number" min="1" max="3600" step="1" required value="15">秒
        <button type="button" id="apply">应用</button></div>
      <div id="modes"><label><input type="checkbox" id="enter">到点自动进入</label>
        <label><input type="checkbox" id="sms" disabled>请求一次短信</label></div>
      <div id="note"></div><div id="warning" role="status"></div>
    </main>
  </section>`;

  function filled(result) {
    if (!root || !data?.selected) return;
    const labels = { name: "姓名", idCard: "证件", phone: "手机" };
    const fields = result.present.map(key => labels[key]).join("、");
    get("note").textContent = [fields && "已有内容：" + fields, result.optionStatus].filter(Boolean).join(" · ");
  }

  function conceal() {
    clearTimeout(hideTimer);
    get("preview").textContent = "";
    get("preview").hidden = true;
    get("show").textContent = "查看资料";
  }

  function update() {
    if (!data || !host.isConnected || busy) return;
    const { plan, selected, until } = data;
    const kind = get("kind").value;
    const now = Date.now();
    const expired = selected && until <= now;
    const over = plan && !plan.manual && now > plan.endAt;
    const entry = coinReservation.isEntryPage(location.href);
    const locked = plan?.locked || !entry || selected && coinWatch.started();
    const detected = !locked && selected && coinWatch.inspect(kind, plan);
    const waiting = plan && !plan.paused && !locked && !over && !expired;
    const status = get("state");
    const action = get("refresh");
    const remaining = plan && Math.max(0, Math.ceil((plan.next - now) / 1000));
    const mode = plan && (plan.manual ? "仅刷新" : (!kind ? "币钞通用" : kind === "币" ? "22:00" : "22:30") + " 自动进入");
    const label = expired ? "本页授权已到期，请重新选择预约人" :
      !selected ? (data.profiles.length ? "选择预约人后，本页将预填空白资料" : "请先在「管理资料」中添加预约人") :
      plan?.ambiguous && entry && !coinWatch.started() ? "已停刷 · 币和钞均已开放，请在银行页面点选" :
      plan?.locked && plan.manual && entry && !coinWatch.started() ? "已停刷 · 请在银行页面手动进入预约" :
      locked ? "已停刷 · 请核对资料，手动验证并提交" :
      over ? "定时已结束 · 请手动继续" :
      plan?.paused ? "已暂停刷新和自动进入" :
      detected === "notice" ? (plan ? "正在处理邮储本期入口提示，若未关闭请手动确认" : "启动刷新或定时后，自动点击本期「同意并继续」") :
      !detected ? "未识别所选品种的等待页，暂不刷新" :
      !plan ? "已启用填表 · 可开启连续刷新" :
      root.activeElement === get("seconds") && get("seconds").valueAsNumber !== data.seconds ? "正在调整间隔 · 按回车或点应用生效" :
      detected === "multiple" ? "币和钞均已开放，请手动点选" :
      detected === "ready" && now >= plan.at ? (plan.manual ? "入口已开放，请手动进入" : "正在检查预约入口") :
      mode + " · " + (remaining ? remaining + " 秒后刷新" : "正在检查等待页");
    if (status.textContent !== label) status.textContent = label;
    status.dataset.tone = waiting && detected ? "go" : locked || plan?.paused ? "stop" : "";
    get("person").disabled = !data.profiles.length || Boolean(plan?.locked && selected);
    get("kind").hidden = Boolean(plan);
    get("kind").disabled = !selected;
    action.parentElement.hidden = Boolean(locked || over || expired || !selected);
    get("interval").hidden = action.parentElement.hidden;
    get("apply").hidden = !plan;
    get("modes").hidden = Boolean(plan || action.parentElement.hidden);
    action.disabled = !plan && !detected;
    action.dataset.pause = String(Boolean(waiting));
    action.textContent = !plan ? get("enter").checked ? "启动定时" : "开始刷新" : plan.paused ? "继续" : "暂停";
  }

  function render(result) {
    if (!result) {
      get("warning").textContent = "未连接到扩展，请核对本页状态。";
      return;
    }
    const person = get("person");
    const prior = data;
    data = result;
    conceal();
    const selected = result.profiles.find(item => item.id === result.selected);
    get("show").hidden = !selected;
    const options = result.profiles.map(item => new Option(item.label, item.id));
    person.replaceChildren(new Option("选择预约人", ""), ...options);
    person.options[0].disabled = true;
    person.value = selected?.id || "";
    if (result.plan || !prior || prior.selected !== result.selected) get("kind").value = result.kind || "";
    if (root.activeElement !== get("seconds")) get("seconds").value = result.seconds || coinReservation.defaultSeconds;
    if (!prior || prior.selected !== result.selected) {
      get("enter").checked = Boolean(result.autoStart);
      get("sms").checked = false;
      get("sms").disabled = !get("enter").checked;
    }
    const info = [selected?.gender, result.kind ? "贺岁" + result.kind : "币钞通用",
      result.quantity && "目标 " + result.quantity + (result.kind === "钞" ? " 张" : result.kind === "币" ? " 枚" : " 份"),
      result.date, result.plan?.sms && "已选短信"].filter(Boolean);
    const place = [result.province,result.city,result.district,result.outlet].filter(Boolean).join(" ");
    get("details").textContent = selected ? [info.join(" · "), place].filter(Boolean).join(" ｜ ") : "";
    get("note").textContent = "";
    if (selected) filled(api.status());
    update();
  }

  async function sync() {
    if (!root || busy) return;
    const token = ++revision;
    lastUrl = location.href;
    const bank = coinReservation.bankForUrl(lastUrl);
    if (!bank) {
      conceal();
      host.remove();
      data = null;
      return;
    }
    get("bank").textContent = "预约助手 · " + bank.replace(/^中国/, "").replace("邮政储蓄", "邮储");
    if (!host.isConnected) document.documentElement.append(host);
    const result = await call("read");
    if (!busy && revision === token && lastUrl === location.href) render(result);
  }

  async function change(action, fields) {
    if (busy) return;
    busy = true;
    conceal();
    ++revision;
    get("warning").textContent = "";
    api.stop();
    try {
      const result = await call(action, fields);
      if (!result) get("warning").textContent = action === "refresh" && fields.autoStart
        ? "未启动，请核对品种与开约时间。仅支持开约前 8 小时至开约后 1 小时启用定时。"
        : "本页状态已变化，未能操作，请核对。";
      await api.restart();
    } finally {
      busy = false;
      await sync();
    }
  }

  function mount(callbacks) {
    api = callbacks;
    host = document.createElement("div");
    host.id = "quiet-play-coin-assistant";
    root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = css;
    root.innerHTML = html;
    root.prepend(style);
    for (const type of ["click", "input", "change", "pointerdown", "keydown", "keyup"]) {
      root.addEventListener(type, event => event.stopPropagation());
    }
    root.addEventListener("pointerdown", event => {
      if (event.target.matches("select,input")) interactionUntil = Date.now() + 1500;
    });
    get("collapse").onclick = event => {
      if (!event.isTrusted) return;
      conceal();
      const compact = root.querySelector("section").classList.toggle("compact");
      event.target.textContent = compact ? "展开" : "收起";
    };
    get("show").onclick = async event => {
      if (!event.isTrusted || busy || !data?.selected) return;
      if (!get("preview").hidden) return conceal();
      const token = revision;
      const result = await chrome.runtime.sendMessage({ type: "quiet-play:coin-prefill",
        fields: ["name", "idCard", "phone"] }).catch(() => null);
      if (!result || token !== revision || document.hidden || result.profileId !== data?.selected ||
          !coinReservation.bankForUrl(location.href)) return;
      const { name, idCard, phone } = result.values;
      get("preview").textContent = "姓名　" + name + "\n证件　" + idCard + "\n手机　" + phone;
      get("preview").hidden = false;
      get("show").textContent = "隐藏资料";
      hideTimer = setTimeout(conceal, 10000);
    };
    get("manage").onclick = event => { if (event.isTrusted) void call("manage"); };
    get("person").onchange = event => {
      if (!event.isTrusted || !data || busy) return;
      if (api.status().present.length) {
        event.target.value = data.selected || "";
        get("warning").textContent = "表单中已有个人资料，请先核对并清空，或另开预约页。";
        return;
      }
      void change("select", { profileId: event.target.value });
    };
    get("kind").onchange = update;
    function interval() {
      const input = get("seconds");
      if (!coinReservation.validSeconds(input.valueAsNumber)) {
        get("warning").textContent = "刷新间隔请填写 1 至 3600 之间的整数秒。";
        input.focus();
        return null;
      }
      return input.valueAsNumber;
    }
    function applyInterval(event) {
      if (!event.isTrusted || !data?.plan || data.plan.locked || coinWatch.started()) return;
      const seconds = interval();
      if (!seconds) return;
      get("seconds").blur();
      interactionUntil = 0;
      void change("interval", { seconds });
    }
    get("apply").onclick = applyInterval;
    get("seconds").onkeydown = event => {
      if (event.key === "Enter") applyInterval(event);
    };
    get("enter").onchange = () => {
      get("sms").disabled = !get("enter").checked;
      if (get("sms").disabled) get("sms").checked = false;
      update();
    };
    get("refresh").onclick = event => {
      if (!event.isTrusted || !data?.selected || coinWatch.started()) return;
      const kind = get("kind").value;
      if (!data.plan && !coinWatch.inspect(kind)) return;
      const seconds = data.plan ? data.seconds : interval();
      if (!seconds) return;
      interactionUntil = 0;
      void change(!data.plan ? "refresh" : data.plan.paused ? "resume" : "pause",
        { kind, seconds, autoStart: get("enter").checked, autoSms: get("sms").checked });
    };
    window.addEventListener("focus", () => { if (document.activeElement !== host) void sync(); });
    window.addEventListener("pageshow", sync);
    window.addEventListener("blur", conceal);
    document.addEventListener("visibilitychange", () => { if (document.hidden) conceal(); else void sync(); });
    setInterval(() => {
      if (lastUrl !== location.href) void sync();
      else if (!document.hidden) update();
    }, 1000);
    void sync();
  }
  return { mount, sync, owns, interacting, filled };
})();
