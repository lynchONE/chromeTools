/* 刷新只适用于确认过的本期等待页。进入下一步后，刷新权限不可恢复。 */
globalThis.coinWatch = (() => {
  "use strict";
  const visible = el => el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest("[hidden],[inert],[aria-hidden=true]") &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const text = el => (el.innerText || el.value || "").replace(/\s+/g, "");
  const buttons = 'button,a,input[type=button],[role=button],.btn,.basic-button,[class*="-btn"],[class*="Btn"]';
  const book = /^(?:立即预约|开始预约|我要预约|在线预约|去预约|预约申请|点击预约|预约)$/;
  const sendCode = /^(?:点击)?(?:发送|获取)(?:手机)?(?:短信)?验证码$/;
  const postal = location.hostname === "pbank.psbc.com";
  const icbc = location.hostname.endsWith(".icbc.com.cn");
  const products = {
    币: { id: "201949_coinOrder", title: "2027年贺岁普通纪念币", time: "22:00" },
    钞: { id: "201950_coinOrder", title: "2027年贺岁纪念钞", time: "22:30" }
  };

  function enabled(el) {
    return visible(el) && !el.matches(":disabled,[disabled],button[type=submit],input[type=submit]") &&
      !el.closest('[aria-disabled=true],.disabled,.is-disabled,[class*="nostart"]') &&
      !(el.tagName === "BUTTON" && el.form && el.type === "submit") &&
      getComputedStyle(el).pointerEvents !== "none";
  }

  // 邮储在产品列表之前显示本期提示。正文里的「您预约成功」是条件说明。
  // 只认可核对过的入口、两个按钮和同一弹窗内的本期文字，不能泛匹配「同意」。
  function postalNotice() {
    if (!postal || !coinReservation.isEntryPage(location.href)) return null;
    const yes = document.getElementById("yesBtn");
    const no = document.getElementById("noBtn");
    if (!yes || !no || text(yes) !== "同意并继续" || text(no) !== "不同意退出" ||
        document.querySelectorAll("#yesBtn,#noBtn").length !== 2) return null;
    for (let box = yes.parentElement; box; box = box.parentElement) {
      if (!box.contains(no)) continue;
      const info = text(box);
      if (info.includes("温馨提示") &&
          info.includes("第二代居民身份证预约兑换2027年贺岁普通纪念币和纪念钞") &&
          info.includes("预约设备的系统时间校准为北京时间") && info.includes("中国人民银行核查") &&
          !/授权扣款|确认支付|同意支付|开通服务|个人信息授权|隐私政策|验证码|确认预约|提交预约/.test(info)) {
        return { yes, no, box };
      }
      if (box === document.body || box.matches('[role=dialog],dialog')) break;
    }
    return null;
  }

  const loadingFrame = '.loading-mask > iframe[src="https://static-pbank.psbc.com/perbank/css/loadding.html"]';
  function postalLoading() {
    return postal && Array.from(document.querySelectorAll(loadingFrame)).some(visible);
  }

  function started(notice = postalNotice()) {
    const inputs = 'input:not([type=hidden]):not([type=button]),select,textarea,iframe,[role=dialog],dialog[open],[contenteditable=true]';
    if (Array.from(document.querySelectorAll(inputs)).some(el => {
      // 邮储用空白 iframe 盖住底层控件，另有固定的加载动画。其他可见框架仍然停刷。
      if (postal && el.tagName === "IFRAME" && coinReservation.isEntryPage(location.href)) {
        if (el.matches(loadingFrame)) return false;
        if (el.matches("#zhezhaoDiv > iframe:not([src]):not([srcdoc])") &&
            el.contentDocument?.URL === "about:blank" && !el.contentDocument.body?.childElementCount &&
            !el.contentDocument.body?.textContent.trim()) return false;
      }
      if (notice && (el === notice.yes || el === notice.no ||
          (el.matches('[role=dialog],dialog') && el.contains(notice.yes) && el.contains(notice.no)))) return false;
      return visible(el);
    })) return true;
    let page = text(document.body);
    // 邮储入口始终展示三个步骤，最后一个步骤的标题不是办理结果。
    if (postal) page = page.replace(/预约入口.{0,6}信息录入.{0,6}预约成功/, "");
    if (notice) page = page.replace(/如您的预约通过核查[，,]则您预约成功/g, "");
    return /排队|前方还有|等待中|请稍候|请勿刷新|请完成验证|安全验证|输入验证码|预约须知|预约信息填写|确认预约|提交预约|已受理|预约成功/.test(page);
  }

  function postalEntry(kind) {
    const product = products[kind];
    const button = document.getElementById(product.id);
    if (!visible(button) || text(button) !== "我要预约") return {};
    // 两个同名按钮可能在一个表单内。只取当前按钮之前最近的品种和预约时间。
    const range = document.createRange();
    range.setStart(document.body, 0);
    range.setEndBefore(button);
    const before = range.toString().replace(/\s/g, "");
    const start = before.lastIndexOf(product.title);
    if (start < 0 || start < before.lastIndexOf(products[kind === "币" ? "钞" : "币"].title) ||
        !before.slice(start).includes("2026/12/22" + product.time)) return {};
    return enabled(button) ? { button } : { waiting: true };
  }

  function onlyButton(candidates) {
    if (candidates.length !== 1) return {};
    const [button] = candidates;
    if (enabled(button)) return { button };
    return { waiting: Boolean(button.closest(":disabled,[disabled],[aria-disabled=true],.disabled,.is-disabled")) };
  }

  function agriculturalEntry(kind) {
    const time = kind === "币" ? "22点至" : "22点30分至";
    const cards = Array.from(document.querySelectorAll("#list .main")).filter(card => {
      const title = card.querySelector(".header-text");
      const desc = card.querySelector(".main-box-desc");
      return visible(title) && text(title) === "2027年贺岁纪念" + kind && visible(desc) &&
        text(desc).includes("2026年12月22日" + time);
    });
    if (cards.length !== 1) return {};
    const controls = cards[0].querySelectorAll(".main-box-button-group .basic-button");
    return onlyButton(Array.from(controls).filter(el => visible(el) && text(el) === "预约"));
  }

  function communicationsEntry(kind) {
    // 交行两个按钮都叫「预约」，按同一卡片的标题和开始时间配对，避开预约查询。
    const target = products[kind];
    const candidates = Array.from(document.querySelectorAll("button,input[type=button],[role=button]")).filter(el => {
      if (!visible(el) || text(el) !== "预约" || el.closest("form,nav,header,[role=navigation]")) return false;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const scope = text(node);
        const titles = scope.match(/2027年贺岁(?:普通)?纪念[币钞]预约/g);
        if (!titles) continue;
        return titles.length === 1 && titles[0] === target.title + "预约" &&
          scope.replace(/：/g, ":").includes("预约开始时间:2026年12月22日" + target.time) &&
          !/已约满|已结束|已售罄/.test(scope);
      }
      return false;
    });
    return onlyButton(candidates);
  }

  function entry(kind) {
    if (!coinReservation.isEntryPage(location.href)) return {};
    if (postal) return postalEntry(kind);
    if (location.hostname === "apply.95559.com.cn") return communicationsEntry(kind);
    if (!icbc) return agriculturalEntry(kind);
    const cards = Array.from(document.querySelectorAll(".city-item")).filter(card =>
      visible(card) && text(card).includes("2027年贺岁" + kind) &&
      text(card).includes("2026-12-22" + products[kind].time));
    if (cards.length !== 1) return {};
    const root = cards[0];
    const entries = new Set();
    const waits = new Set();
    for (const el of root.querySelectorAll(buttons + ",span,div")) {
      if (el.childElementCount > 3 || !visible(el)) continue;
      const label = text(el);
      const waiting = /^(?:未开始|尚未开始|预约未开始|暂未开始|即将开始|尚未开约)$/.test(label);
      if (!waiting && (!book.test(label) || !el.matches(buttons) || !enabled(el))) continue;
      if (el.closest("form,nav,header,[role=navigation]") || el.querySelector("button,a,input")) continue;
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const scope = parent.innerText.replace(/\s+/g, "");
        const coin = /2027年?贺岁(?:普通|生肖)?(?:纪念)?币/.test(scope);
        const note = /2027年?贺岁(?:纪念)?钞/.test(scope);
        if (!coin && !note) continue;
        if (coin !== note && (kind === "币" ? coin : note) && scope.length < 1200) {
          if (waiting) waits.add(parent);
          else entries.add(el);
        }
        break;
      }
    }
    return { button: entries.size === 1 && !waits.size ? [...entries][0] : null,
      waiting: waits.size === 1 && !entries.size };
  }

  // 提前展示的按钮不代表已经开约。通用模式只在当前可用入口唯一时自动点击。
  function findProduct(state, now = Date.now()) {
    const choices = state.kind ? [state.kind] : ["币", "钞"];
    const ready = [];
    let waiting = false;
    for (const kind of choices) {
      const result = entry(kind);
      if (result.button && now >= (kind === "钞" ? state.noteAt : state.at)) ready.push({ kind, button: result.button });
      else if (result.waiting || result.button) waiting = true;
    }
    if (ready.length > 1) return { ambiguous: true };
    return ready[0] || { waiting };
  }

  function smsButton(phone) {
    if (!visible(phone) || !phone.value) return null;
    const scope = phone.form || phone.closest(".el-form,[role=form]") || document.body;
    if (Array.from(scope.querySelectorAll("input")).some(input => {
      if (input === phone || !visible(input) || input.type === "button") return false;
      const hint = [input.placeholder, input.getAttribute("aria-label"), input.name, input.id,
        ...Array.from(input.labels || [], label => label.innerText)].join(" ");
      if (/图形验证码|图片验证码|图像验证码|captcha/i.test(hint)) return !input.value;
      return input.value && (/验证码|动态码|校验码|短信码|sms|otp/i.test(hint) || input.autocomplete === "one-time-code");
    })) return null;
    const choices = Array.from(scope.querySelectorAll(buttons)).filter(el => {
      const label = text(el);
      return enabled(el) && sendCode.test(label) && !el.querySelector("a,button,input") &&
        (/短信|手机/.test(label) || /手机|短信/.test(el.parentElement.innerText) ||
          el.parentElement.contains(phone) || scope.querySelector('input[placeholder*="短信"],input[autocomplete="one-time-code"]'));
    });
    return choices.length === 1 ? choices[0] : null;
  }

  async function attach(signal, controls, request, optionsReady, profileId) {
    const report = (action, kind, ambiguous) => chrome.runtime.sendMessage({ type: "quiet-play:coin-watch", action, profileId, kind, ambiguous,
      postalWaiting: action === "register" && postal && Boolean(postalNotice() || postalEntry("币").button || postalEntry("钞").button),
      reloaded: performance.getEntriesByType("navigation")[0]?.type === "reload" }).catch(() => null);
    const original = location.href;
    let frozen = started();
    let manualCode = false;
    let handledNotice = false;
    let state;
    let timer, dueAt = Infinity, busy = false, rerun = false;
    const events = { capture: true, signal };
    function freeze(kind, ambiguous = false) {
      if (frozen || signal.aborted) return;
      frozen = true;
      clearTimeout(timer);
      dueAt = Infinity;
      if (state) void report("lock", typeof kind === "string" ? kind : undefined, ambiguous).then(() => coinPanel.sync());
    }
    function manualEntry(target) {
      if (!state || state.kind || !coinReservation.isEntryPage(location.href)) return freeze();
      const kind = ["币", "钞"].find(key => entry(key).button?.contains(target));
      if (!frozen) freeze(kind);
      else if (kind) void report("lock", kind).then(() => coinPanel.sync());
    }
    function interaction(event) {
      if (coinPanel.owns(event)) return;
      if (postal && event.type === "click" && postalNotice()?.yes.contains(event.target)) {
        handledNotice = true;
        return;
      }
      const button = event.target.closest?.(buttons);
      if (button && sendCode.test(text(button)) && event.isTrusted) {
        manualCode = true;
        void report("manual-code");
      }
      if (button && event.type === "click" && event.isTrusted) manualEntry(event.target);
      else if (button || event.type !== "click" || started()) freeze();
    }
    for (const type of ["input", "change", "submit", "click"]) document.addEventListener(type, interaction, events);
    for (const type of ["hashchange", "popstate"]) window.addEventListener(type, freeze, events);
    function onPostalList() {
      return postal && original === location.href && !frozen && !started() &&
        (postalNotice() || postalEntry("币").button || postalEntry("钞").button);
    }
    function leave() {
      if (!onPostalList()) freeze();
    }
    window.addEventListener("pagehide", leave, events);
    function navigate(event) {
      // 银行路由初始化有时只替换当前地址的历史状态，未离开产品列表。
      if (event.destination.sameDocument && event.navigationType === "replace" && event.destination.url === original) return;
      if (event.navigationType === "reload" && event.destination.url === original && onPostalList()) return;
      freeze();
    }
    window.navigation?.addEventListener("navigate", navigate, events);
    document.addEventListener("pointerdown", e => {
      if (coinPanel.owns(e)) return;
      if (postal && postalNotice()?.yes.contains(e.target)) return;
      if (e.target.closest?.(buttons + ",input,select,textarea")) manualEntry(e.target);
    }, events);
    state = await report("register");
    if (!state || signal.aborted) return;
    if (state.locked) frozen = true;
    else if (frozen) await report("lock");

    function later(delay) {
      if (signal.aborted || Date.now() + delay >= dueAt) return;
      clearTimeout(timer);
      dueAt = Date.now() + delay;
      timer = setTimeout(() => {
        dueAt = Infinity;
        if (busy) rerun = true;
        else void check();
      }, Math.max(0, delay));
    }
    async function sms() {
      if (!state.sms || state.sent || manualCode || signal.aborted || !optionsReady()) return;
      const group = controls();
      const phone = group.get("phone");
      const button = smsButton(phone);
      if (!button) return;
      const fields = ["name", "idCard", "phone"];
      if (!fields.every(key => group.get(key)?.value)) return;
      const approved = await request(fields);
      const valid = () => {
        if (manualCode || signal.aborted || !approved || !optionsReady() || !coinReservation.bankForUrl(location.href) ||
            smsButton(phone) !== button) return false;
        const current = controls();
        return fields.every(key => current.get(key) === group.get(key) &&
          current.get(key).form === phone.form && current.get(key).value === approved.values[key]);
      };
      if (!valid()) return;
      const ticket = await report("sms");
      state.sent = true;
      if (ticket && valid()) button.click();
    }
    async function check() {
      if (signal.aborted || busy || !coinReservation.bankForUrl(location.href)) return;
      if (started() || location.href !== original) freeze();
      const now = Date.now();
      if (state.paused || (!state.manual && now > state.endAt)) return;
      const opening = coinReservation.nextOpening(state, now);
      if (opening) later(opening - now);
      busy = true;
      try {
        if (frozen) return now < state.at ? undefined : await sms();
        if (postalLoading()) return later(250);
        const notice = postalNotice();
        if (notice) {
          if (handledNotice) return;
          if (!enabled(notice.yes) || !visible(notice.no)) return later(300);
          const ticket = await report("notice");
          if (signal.aborted || frozen || !ticket || handledNotice) return;
          const current = postalNotice();
          if (current?.yes !== notice.yes || started(current) || postalLoading() || !enabled(current.yes) || !visible(current.no)) return;
          handledNotice = true;
          current.yes.click();
          later(100);
          return;
        }
        const found = findProduct(state, now);
        if (found.ambiguous) return freeze("", true);
        if (found.button) {
          if (state.manual) return freeze();
          // 点击前先持久化停刷。按钮在等待授权时消失，也不能再刷新。
          const ticket = await report("enter", found.kind);
          const safe = ticket && !frozen && !signal.aborted && original === location.href &&
            !started() && findProduct(state).button === found.button;
          freeze();
          if (safe) found.button.click();
          return;
        }
        if (!found.waiting) return;
        const due = state.next;
        if (due > now) return later(due - now);
        if (coinPanel.interacting()) return later(500);
        const ticket = await report("reload");
        if (frozen || signal.aborted || original !== location.href || started()) return freeze();
        if (!ticket) return freeze();
        state = ticket;
        // 闹钟、按钮状态和后台回复可能交错。最后一次同步检查必须紧邻刷新。
        if (coinPanel.interacting() || postalLoading() || postalNotice() || !findProduct(state).waiting) return later(0);
        // 唯一允许刷新的位置。原文档离开时不把这一次已授权刷新当作用户跳转。
        window.removeEventListener("pagehide", leave, true);
        window.navigation?.removeEventListener("navigate", navigate, true);
        frozen = true;
        location.reload();
      } finally {
        busy = false;
        if (rerun) {
          rerun = false;
          later(0);
        }
      }
    }
    const observer = new MutationObserver(() => {
      if (!frozen && (started() || location.href !== original)) freeze();
      if (!state.paused && (!frozen || state.sms && !manualCode && !state.sent)) later(60);
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ["disabled", "aria-disabled", "aria-hidden", "class", "style", "hidden", "value", "id"] });
    const wake = (message, sender) => {
      if (message?.type === "quiet-play:coin-wake" && sender.id === chrome.runtime.id) later(0);
    };
    chrome.runtime.onMessage.addListener(wake);
    document.addEventListener("input", () => {
      if (state.sms && frozen && !state.sent && !manualCode) later(150);
    }, events);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      observer.disconnect();
      chrome.runtime.onMessage.removeListener(wake);
    }, { once: true });
    later(0);
    return () => later(100);
  }
  function inspect(kind = "", plan) {
    if (started() || (kind && !Object.hasOwn(products, kind))) return "";
    if (postalNotice()) return "notice";
    const result = plan ? findProduct(plan) : kind ? entry(kind) : findProduct({ at: 0, noteAt: 0 });
    return result.ambiguous ? "multiple" : result.waiting ? "waiting" : result.button ? "ready" : "";
  }
  return { attach, inspect, started };
})();
