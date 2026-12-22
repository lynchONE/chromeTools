/* 仅处理当前银行页面上可见的预约选项与网上可预约数量。 */
globalThis.coinOptions = (() => {
  "use strict";
  const clean = value => String(value || "").replace(/[\s＊*：:]/g, "");
  const writtenQuantities = new WeakMap();
  const visible = el => el && !el.closest('[hidden],[inert],[aria-hidden=true]') &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getClientRects().length > 0;
  const stockLabel = /^(?:(?:网上|线上)?(?:可预约(?:剩余)?(?:数(?:量)?|额度|余量)?|剩余(?:可预约)?(?:数(?:量)?|额度|名额|量)|余量|剩余额度))(?:[(（][枚张套][）)])?$/;
  const stockPattern = /(?:网上|线上)?(?:可预约(?:剩余)?(?:数量?|额度|余量|量)?|剩余(?:可预约)?(?:数量?|额度|名额|量)?|余量)(?:[（(][枚张套][）)])?[：:\s]*(\d{1,3}(?:[,，]\d{3})+|\d+)\s*([枚张套]?)/;

  function count(raw) {
    const text = String(raw ?? "").trim();
    if (/^(?:已约满|约满|已满|已抢完|无余量|已售罄)$/.test(text)) return 0;
    if (!/^(?:\d{1,8}|\d{1,3}(?:[,，]\d{3}){1,2})\s*[枚张套]?$/.test(text)) return null;
    return Number(text.replace(/\D/g, ""));
  }

  function remaining(raw, kind = "") {
    const text = String(raw || "").replace(/现场(?:可预约|剩余|余量)[^，；\n]*/g, "");
    if (/约满|已抢完|已售罄|无余量/.test(text)) return 0;
    const matches = [...text.matchAll(new RegExp(stockPattern, "g"))].filter(m =>
      !kind || !m[2] || (kind === "币" ? m[2] === "枚" : m[2] === "张"));
    return matches.length > 1 ? undefined : matches.length ? count(matches[0][1]) : null;
  }

  function activeProduct() {
    const selected = document.querySelector('.selectedClass[class*="coin-tab-item"], [role=tab][aria-selected=true]')?.innerText?.trim();
    return selected && selected.length < 35 && /[币钞]$/.test(selected) ? selected : "";
  }

  function inventory() {
    const rows = [];
    let level = "";
    let hasAllocation = false;
    // 工行的表头和表体分别在两张表中。只在同一组件内配对，不按固定列号取值。
    for (const table of document.querySelectorAll("table")) {
      if (!visible(table)) continue;
      const headers = table.tHead?.rows[0] || table.rows[0];
      if (!headers) continue;
      const names = Array.from(headers.cells, cell => clean(cell.innerText));
      if (names.includes("线上分配总额度")) hasAllocation = true;
      const quotas = names.map((name, i) => stockLabel.test(name) ? i : -1).filter(i => i >= 0);
      if (quotas.length !== 1) continue;
      const quota = quotas[0];
      const place = names.findIndex(name => /^(?:预约|兑换|承办)?(?:营业)?(?:网点|支行|省\/直辖市|省份|城市|地市|区县|地区)(?:名称)?$/.test(name));
      if (quota < 0 || place < 0) continue;
      const body = table.closest(".el-table")?.querySelector(".el-table__body") || table;
      level = names[place];
      for (const tr of body.rows) {
        if (tr === headers || !visible(tr)) continue;
        const name = clean(tr.cells[place]?.innerText);
        const available = count(tr.cells[quota]?.innerText);
        if (!name || /合计|小计|总计/.test(name) || name.length > 70 || available === null) continue;
        rows.push({ name, available });
      }
    }
    if (!rows.length) {
      for (const select of document.querySelectorAll("select")) {
        if (!visible(select) || identify(select) !== "outlet") continue;
        for (const option of select.options) {
          const available = remaining(option.textContent);
          const name = outletName(option.textContent);
          if (Number.isInteger(available) && name && !option.hidden) rows.push({ name, available });
        }
      }
      if (rows.length) level = "网点";
    }
    if (!rows.length) {
      const qty = findControls().quantity;
      if (qty?.length === 1) {
        const available = nearbyQuantity(qty[0], {}, "");
        if (Number.isInteger(available)) rows.push({ name: "当前表单", available });
      }
    }
    const time = document.body.innerText.match(/(?:统计截止日期|统计时间|截至时间|更新时间)[：:\s]*([\d./-]{8,10}\s+\d\d?:\d\d(?::\d\d)?)/)?.[1] || "";
    return { rows: rows.sort((a, b) => b.available - a.available).slice(0, 200), level, time,
      allocationOnly: hasAllocation && rows.length === 0, product: activeProduct() };
  }

  const rules = {
    gender: [/性别/, /^(?:cust|user|person)?(?:gender|sex)$/],
    province: [/省份|所在省|预约省|兑换省|省\/直辖市|^省$/, /^(?:province|prov)(?:name|id|code)?$/],
    city: [/城市|地市|所在市|预约市|兑换市|^市$/, /^city(?:name|id|code)?$/],
    district: [/区县|县区|区\/县|行政区|^区$|^县$/, /^(?:district|county)(?:name|id|code)?$/],
    bank: [/承办银行|预约银行|兑换银行/, /^(?:reserve|exchange)bank$/],
    outlet: [/网点|营业厅|兑换支行/, /^(?:branch|outlet|org|bankbranch)(?:name|id|code|no)?$/],
    kind: [/预约品种|纪念币品种|兑换品种|纪念币种类/, /^(?:coin|product)type$/],
    date: [/兑换日|领取日|取币日|取钞日/, /^(?:exchange|redeem|pickup)date$/],
    quantity: [/(?:预约|兑换|申请|预订)(?:数量|枚数|张数)|^数量(?:[（(][枚张套][）)])?$/, /^(?:quantity|(?:reserve|book|order|apply|appoint|coin|exchange)(?:num|count|quantity|qty|amount))$/]
  };

  function identify(el) {
    const row = el.closest(".el-form-item,.form-item,.form-group,.van-cell,tr,.ant-form-item");
    const prev = el.previousElementSibling || el.parentElement?.previousElementSibling;
    const hints = [el.placeholder, el.getAttribute("aria-label"), el.title];
    for (const label of el.labels || []) {
      for (const child of label.childNodes) {
        if (child.nodeType === 3 || child.nodeType === 1 && !child.matches("input,select,button") && !child.querySelector("input,select")) {
          hints.push(child.textContent);
        }
      }
    }
    if (row && row.querySelectorAll("select,input:not([type=hidden])").length === 1) {
      const title = row.querySelector("label,th,.label,.van-cell__title");
      if (title && !title.contains(el)) hints.push(title.textContent);
    }
    if (!hints.some(s => s && !/^请选择$|^请输入$/.test(clean(s))) && prev && !prev.matches("select,input,button") && !prev.querySelector("input,select,button") &&
        prev.textContent.length < 18 && (!prev.htmlFor || prev.htmlFor === el.id)) hints.push(prev.textContent);
    if (el.type === "radio") hints.push(el.closest("fieldset")?.querySelector("legend")?.textContent);
    const labels = hints.filter(Boolean).map(clean);
    const attrs = [el.name, el.id, el.getAttribute("formcontrolname")].map(v => clean(v).replace(/[-_.]/g, "").toLowerCase());
    if (/代办|代理|监护|验证码|密码|查询|搜索|已预约|可预约|余量|剩余|额度|金额|编号|电话|手机号|身份证|证件号|姓名|网点地址|协议|同意/.test(labels.join(" ")) ||
        /captcha|agent|proxy|verify|sms|otp|balance|remain|quota|search/.test(attrs.join(" "))) return "";
    const keys = Object.keys(rules).filter(key => {
      const [label, attr] = rules[key];
      return labels.some(v => label.test(v)) || attrs.some(v => attr.test(v));
    });
    return keys.length === 1 ? keys[0] : "";
  }

  function outletName(raw) {
    return clean(raw).split(/[（(【\[]?(?:网上|线上)?(?:剩余|余量|可预约|已约满|约满)/)[0];
  }

  function matches(field, raw, wanted) {
    const text = outletName(raw);
    const value = clean(wanted);
    if (!text || !value) return false;
    if (field === "gender") return text.replace(/性$/, "") === value;
    if (field === "kind") return value === "币" ? /币$/.test(text) : /钞$/.test(text);
    if (field === "date") return text.replace(/\D/g, "") === value.replace(/-/g, "");
    if (field === "quantity") return count(text) === Number(value);
    if (field === "bank") {
      const short = s => s.replace(/^中国/, "").replace("邮政储蓄银行", "邮储银行");
      return short(text) === short(value);
    }
    if (field === "outlet") {
      const short = s => s.replace(/^(?:中国)?(?:工商银行|农业银行|邮政储蓄银行|交通银行|工行|农行|邮储银行|邮储|交行)(?:股份有限公司)?/, "");
      return short(text) === short(value);
    }
    if (field === "city" || field === "province") return text.replace(/[省市]$/, "") === value.replace(/[省市]$/, "");
    return text === value;
  }

  function findControls() {
    const groups = {};
    for (const el of document.querySelectorAll("select,input")) {
      if (!["select-one","radio","number","text","tel","date"].includes(el.type) || !visible(el)) continue;
      if (/查询|撤销|登录|取消|修改/.test(el.form?.querySelector("h1,h2,h3")?.innerText || "")) continue;
      const field = identify(el);
      if (field) (groups[field] ||= []).push(el);
    }
    return groups;
  }

  function nearbyQuantity(input, prefs, outletText) {
    const values = [remaining(outletText, prefs.kind)];
    const block = input.closest("form,.el-form,[role=form]") || input.parentElement.parentElement;
    for (const el of block.querySelectorAll("span,small,p,div,em,strong,td,label")) {
      if (!visible(el) || el.closest("table,[role=listbox],.el-select-dropdown") || el.querySelector("input,select,table") || el.textContent.length > 52) continue;
      const value = remaining(el.innerText, prefs.kind);
      if (value !== null) values.push(value);
    }
    if (prefs.outlet && document.querySelector("table")) {
      const table = inventory();
      if (/网点|支行/.test(table.level)) {
        const exact = table.rows.filter(r => matches("outlet", r.name, prefs.outlet));
        if (exact.length === 1) values.push(exact[0].available);
      }
    }
    if (values.includes(undefined)) return undefined;
    const known = [...new Set(values.filter(v => v !== null))];
    return known.length > 1 ? undefined : known[0] ?? null;
  }

  function sendChange(el, value) {
    const radio = el.type === "radio";
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, radio ? "checked" : "value").set.call(el, radio ? true : value);
    for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  // 余量可能晚于表单返回。只调低扩展自己填入、且用户没有改过的数字。
  function lowerQuantity(el, amount) {
    const previous = writtenQuantities.get(el);
    if (!previous || el.value !== previous.value || amount >= previous.amount || el.disabled || el.readOnly) return;
    let next = amount > 0 ? String(amount) : "";
    if (el.options) {
      const candidates = Array.from(el.options).filter(option => !option.disabled && !option.hidden &&
        (amount > 0 ? matches("quantity", option.textContent, next) : option.value === ""));
      if (candidates.length !== 1) return;
      next = candidates[0].value;
    }
    sendChange(el, next);
    writtenQuantities.set(el, { value: next, amount });
  }

  const radioLabel = el => el.labels?.[0]?.innerText || el.getAttribute("aria-label") || el.value;
  const caption = el => el.selectedOptions?.[0]?.textContent || (el.type === "radio" ? radioLabel(el) : el.value);
  function dropdown(el, field, value, attempts) {
    // 仅操作与当前控件明确关联的选项列表，不点击提交、验证等操作按钮。
    const owner = el.closest(".el-select,[role=combobox]") || el;
    const id = el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || owner.getAttribute("aria-controls");
    const list = id ? document.getElementById(id) : owner.querySelector(".el-select-dropdown");
    if (!visible(list)) {
      if (attempts.has("open-" + field) || el.disabled || !id && !el.closest(".el-select")) return false;
      attempts.add("open-" + field);
      el.click();
      return false;
    }
    const options = Array.from(list.querySelectorAll('[role=option],li.el-select-dropdown__item'))
      .filter(opt => visible(opt) && matches(field, opt.innerText, value));
    if (options.length !== 1 || options[0].matches(".is-disabled,[aria-disabled=true],a,button") ||
        options[0].querySelector("a,button") || remaining(options[0].innerText) === 0) return false;
    attempts.add(field);
    options[0].click();
    return true;
  }

  function choose(group, field, value, attempts) {
    const radio = group.every(el => el.type === "radio");
    if (!radio && group.length !== 1) return false;
    const current = radio ? group.find(el => el.checked) : group[0];
    if (current && (current.value || radio) && !/^(?:请选择|选择|请先选择|--)/.test(clean(caption(current)))) {
      return matches(field, caption(current), value);
    }
    if (attempts.has(field)) return false;
    const el = group[0];
    if (el.matches("input") && el.closest(".el-select,[role=combobox]")) return dropdown(el, field, value, attempts);
    const options = radio ? group : el.options ? Array.from(el.options) : null;
    let target = el;
    let next = value;
    if (options) {
      const candidates = options.filter(opt => matches(field, radio ? radioLabel(opt) : opt.textContent, value));
      if (candidates.length !== 1 || candidates[0].matches(":disabled") || candidates[0].hidden) return false;
      if (field === "outlet" && remaining(candidates[0].textContent) === 0) return false;
      if (radio) target = candidates[0];
      else {
        if (!candidates[0].value || options.filter(opt => opt.value === candidates[0].value).length !== 1) return false;
        next = candidates[0].value;
      }
    } else if (!["date", "gender", "quantity"].includes(field) || el.getAttribute("role") === "combobox") return false;
    if (target.matches(":disabled,[readonly]") || !target.isConnected || target.value && !options) return false;
    attempts.add(field);
    sendChange(target, next);
    return true;
  }

  function fill(prefs, attempts) {
    const pending = status => ({ status, ready: false });
    const groups = findControls();
    // 通用资料跟随银行当前品种，混合余量按「枚」「张」分别读取。
    if (!prefs.kind) {
      const current = groups.kind?.find(el => el.type !== "radio" || el.checked);
      const product = current ? caption(current) : activeProduct();
      const kind = ["币", "钞"].find(key => matches("kind", product, key));
      if (groups.kind && !kind) return pending("请在银行网页点选要预约的品种。");
      if (kind) prefs = { ...prefs, kind };
    }
    if (prefs.kind && !groups.kind && activeProduct() && !matches("kind", activeProduct(), prefs.kind)) {
      return pending("当前品种与预选不符，请核对后再填写。");
    }
    let outletText = "";
    const done = [];
    for (const field of ["gender", "kind", "province", "city", "district", "bank", "outlet", "date", "quantity"]) {
      const group = groups[field];
      let value = prefs[field];
      if (!group || !value) continue;
      if (field === "quantity") {
        if (group.length !== 1) return pending("存在多个数量框，请手动选择。");
        const stock = nearbyQuantity(group[0], prefs, outletText);
        if (stock === undefined) return pending("页面有多个余量，请核对品种和网点。");
        const ceiling = count(group[0].max);
        const actual = Math.min(Number(value), prefs.limit ?? Infinity, stock ?? Infinity, ceiling ?? Infinity);
        if (!Number.isSafeInteger(actual) || actual < 1 || actual < Number(group[0].min || 0)) {
          lowerQuantity(group[0], 0);
          return pending(stock === 0 ? "当前网点余量为 0，请另选网点。" : "可约数量不足，请核对。");
        }
        lowerQuantity(group[0], actual);
        value = String(actual);
        done.push(stock === null ? "未识别余量" : "可约 " + stock);
      }
      const before = attempts.size;
      if (!choose(group, field, value, attempts)) {
        if (field === "gender" || field === "date") continue;
        return pending("请核对" + ({kind:"预约品种",province:"省份",city:"城市",district:"区县",bank:"承办银行",outlet:"兑换网点",quantity:"预约数量"})[field] + "。");
      }
      const selected = group.find(el => el.type !== "radio" || el.checked);
      if (field === "outlet" && selected) outletText = caption(selected);
      if (field === "quantity") {
        if (attempts.size !== before && selected) writtenQuantities.set(selected, { value: selected.value, amount: Number(value) });
        done.push("数量 " + value);
      }
      if (attempts.size !== before && ["kind","province","city","district","bank","outlet","date"].includes(field)) {
        return pending("正在核对联动选项。");
      }
    }
    return { status: done.join("，"), ready: true };
  }
  return { inventory, fill, identify, remaining, matches, hasControls: () => Object.keys(findControls()).length > 0,
    edited: el => writtenQuantities.delete(el) };
})();
