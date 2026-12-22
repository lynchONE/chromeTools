/* 预约资料只在扩展页面录入。普通官网链接与授权预填入口相互独立。 */
function setupReservationDialog() {
  const dialog = document.querySelector("#reservation");
  const form = dialog.querySelector("form");
  const schedule = dialog.querySelector("#reservation-schedule");
  const saved = dialog.querySelector("#reservation-saved");
  const people = dialog.querySelector("#reservation-mask");
  const remove = dialog.querySelector("#reservation-remove");
  const fields = dialog.querySelector("#reservation-fields");
  const bank = dialog.querySelector("#reserve-bank");
  const route = dialog.querySelector("#reservation-route");
  const status = dialog.querySelector("#reservation-status");
  const save = dialog.querySelector("#reservation-save");
  const clear = dialog.querySelector("#reservation-clear");
  const launch = dialog.querySelector("#reservation-launch");
  const prefKeys = ["gender", "province", "city", "district", "bank", "outlet", "quantity", "date", "kind"];
  const prefs = Object.fromEntries(prefKeys.map(key => [key, dialog.querySelector("#reserve-" + key)]));
  const outlets = dialog.querySelector("#reserve-outlets");
  const allocation = dialog.querySelector("#reserve-allocation");
  const cities = dialog.querySelector("#reserve-cities");
  const autoStart = dialog.querySelector("#reserve-start");
  const autoSms = dialog.querySelector("#reserve-sms");
  const seconds = dialog.querySelector("#reserve-seconds");
  const tabs = dialog.querySelector("#reservation-tabs");
  prefs.province.add(new Option("暂不选择", ""));
  for (const name of coinParser.PBC_PROVINCES) prefs.province.add(new Option(name, name));
  let currentIssue;
  let displayedUntil;

  function link(url, text) {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.textContent = text;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  }

  function showProfile(record, selected = record?.selected) {
    const profile = record?.profiles?.[selected];
    displayedUntil = record?.until;
    for (const input of fields.querySelectorAll("input")) input.value = "";
    fields.hidden = Boolean(profile);
    saved.hidden = !record?.selected;
    save.textContent = profile ? "更新本机资料" : "保存到本机";
    clear.hidden = saved.hidden;
    remove.hidden = !profile;
    people.replaceChildren(...coinReservation.people(record).map(([id, person]) =>
      new Option(person.name + " · 证件 " + person.idCard.slice(-4) + " · 手机 " + person.phone.slice(-4), id)));
    if (!profile) people.add(new Option("新增预约人", ""));
    people.value = selected || "";
    prefs.gender.value = profile?.gender || "";
    status.textContent = "";
    showTabs(record);
  }

  function showTabs(record) {
    tabs.replaceChildren();
    for (const [id, grant] of Object.entries(record?.tabs || {})) {
      if (grant.until <= Date.now()) continue;
      const row = document.createElement("div");
      const plan = grant.plan;
      const state = !plan ? "仅填表" : plan.locked ? "已停刷" : plan.paused ? "已暂停" : !plan.doc ? "等待连接" :
        plan.manual ? "连续刷新" :
        Date.now() > plan.endAt ? "定时已结束" : !plan.kind ? "币钞通用" : Date.now() >= plan.at ? "请检查入口" :
        plan.kind === "币" ? "22:00 定时" : "22:30 定时";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "text-link-btn";
      cancel.textContent = "停止此页";
      cancel.onclick = async () => {
        await coinReservation.cancel(Number(id));
        showTabs(await coinReservation.read());
      };
      row.append([record.profiles[grant.profileId]?.name, grant.bank, grant.preferences.kind, grant.preferences.outlet, state].filter(Boolean).join(" · "), cancel);
      tabs.append(row);
    }
    tabs.hidden = !tabs.childElementCount;
  }

  function showWatch() {
    dialog.querySelector("#reserve-watch").hidden = currentIssue?.id !== coinParser.newYear2027.id;
    autoSms.disabled = !autoStart.checked;
    if (!autoStart.checked) autoSms.checked = false;
    const slot = prefs.kind.value === "币" ? "北京时间 22:00 约币" : prefs.kind.value === "钞" ? "北京时间 22:30 约钞" :
      "币钞共用资料。到点只有一个入口可用时自动进入，两个都可用时请手动点选";
    dialog.querySelector("#reserve-watch-note").textContent = slot + "。可在银行页调速或暂停。持续刷新至发现可预约入口，点击前即停刷。";
  }
  prefs.kind.addEventListener("change", showWatch);
  autoStart.addEventListener("change", showWatch);

  function localRows() {
    return currentIssue?.id === coinParser.newYear2027.id && prefs.province.value === "安徽省"
      ? coinAnhui2027[bank.value] || [] : [];
  }

  function showOutlet(reset = false) {
    if (reset) prefs.district.value = prefs.outlet.value = "";
    const city = prefs.city.value.trim().replace(/市$/, "");
    const rows = localRows().filter(row => row[0].replace(/市$/, "") === city);
    outlets.replaceChildren(new Option("请选择兑换网点", ""));
    for (const [, district, name, , amount] of rows) {
      outlets.add(new Option([district, name, "各分配 " + amount.toLocaleString("zh-CN")].filter(Boolean).join(" · "), name));
    }
    if (rows.length) outlets.add(new Option("手动输入其他网点全称", "*"));
    const selected = rows.find(row => row[2] === prefs.outlet.value);
    outlets.value = selected ? selected[2] : prefs.outlet.value ? "*" : "";
    outlets.hidden = !rows.length || outlets.value === "*";
    prefs.outlet.hidden = !outlets.hidden;
    outlets.parentElement.htmlFor = outlets.hidden ? prefs.outlet.id : outlets.id;
    allocation.textContent = selected ? selected[3] + " · 公告分配 " + selected[4] + " 枚、" + selected[4] + " 张，非实时余量。"
      : rows.length ? "共 " + rows.length + " 个网点，按公告分配额度排序。可预约余量以银行页面为准。"
      : localRows().length ? "选择城市后可查看本期网点与公告额度。" : "";
    if (localRows().length && bank.value === "中国邮政储蓄银行" && (!city || city === "合肥")) {
      allocation.textContent += " 邮储的长丰、肥东、肥西、庐江列在「巢湖市」下。";
    }
  }

  function showCities() {
    const rows = localRows();
    const names = rows.length ? rows.map(r => r[0]) : prefs.province.value === "安徽省"
      ? coinAnhui2027["中国工商银行"].map(r => r[0]) : [];
    cities.replaceChildren(...[...new Set(names)].map(name => new Option(name, name)));
  }

  function showProvince(preferredBank) {
    const province = prefs.province.value;
    const item = currentIssue;
    const local = item?.bankMap?.[province];
    const options = coinReservation.banks.filter(name => !local || local.includes(name));
    bank.replaceChildren(new Option(options.length ? "请选择承办银行" : "本地区暂无适配的网页入口", ""));
    for (const name of options) bank.add(new Option(name, name));
    if (options.includes(preferredBank)) bank.value = preferredBank;
    showCities();
    showOutlet();
    showRoute();
    schedule.textContent = [local && province, item?.name].filter(Boolean).join(" · ");
    if (item?.reserveStart) {
      schedule.append(document.createElement("br"), item.reserveTimeNote ||
        item.reserveStart + " 至 " + (item.reserveEnd || item.reserveStart));
    }
    if (!local) {
      if (schedule.textContent) schedule.append(document.createElement("br"));
      schedule.append("请核对所在地区的承办银行。");
    }
    if (item?.id === coinParser.newYear2027.id && (!province || local?.includes("徽商银行"))) {
      schedule.append(document.createElement("br"), "安徽另有", link(coinParser.newYear2027.hsNotice, "徽商银行 ↗"),
        "，请用手机微信扫码预约。");
    }
    schedule.hidden = false;
  }

  function restore(record, province) {
    showProfile(record);
    const stored = record?.preferences || {};
    const same = stored.issue === currentIssue?.id;
    for (const key of prefKeys) if (key !== "gender") prefs[key].value = same ? stored[key] || "" : "";
    if (!prefs.province.value) prefs.province.value = province || "";
    showProvince(same ? stored.bank || record?.bank : "");
    autoStart.checked = same && Boolean(stored.autoStart);
    autoSms.checked = same && Boolean(stored.autoSms);
    seconds.value = stored.seconds || coinReservation.defaultSeconds;
    showWatch();
  }

  function showRoute() {
    launch.disabled = !bank.value;
    route.replaceChildren();
    if (!bank.value) return;
    const url = coinReservation.entryUrl(bank.value, currentIssue?.id);
    route.append(new URL(url).hostname + " · ", link(url, "只打开官网 ↗"));
    if (currentIssue?.id === coinParser.newYear2027.id) {
      const guide = {
        中国工商银行: "按品种卡片和倒计时识别入口。",
        中国农业银行: "直接进入发行计划，按品种选择「预约」。",
        交通银行: "等待所选品种的「预约」按钮启用。",
        中国邮政储蓄银行: "启用定时或刷新后自动点击本期温馨提示的「同意并继续」，到点再检查预约入口。"
      };
      route.append(" · ", guide[bank.value], "开约后请核对填表结果，验证和提交由本人完成。");
    }
    if (bank.value === "中国工商银行") {
      route.append(document.createElement("br"), link("https://jnb.icbc.com.cn/ICBCCOINWEBPC/#/amountQuery", "工行额度查询 ↗"),
        "，选到区县后打开扩展查看网点余量。");
    } else if (bank.value === "中国农业银行" && currentIssue?.id === coinParser.newYear2027.id) {
      route.append(document.createElement("br"), "若直链打不开，从", link(coinParser.BANK_OFFICIAL_LINKS[bank.value].url, "农行首页"),
        "点「纪念币预约」，在发行计划页用扩展启用。");
    } else if (bank.value === "中国邮政储蓄银行" && currentIssue?.id === coinParser.newYear2027.id) {
      route.append(document.createElement("br"), "如无法打开，请从", link(coinParser.newYear2027.psbcNotice, "邮储公告"),
        "点击「进入预约」，再点扩展中的「填入当前页」。");
    } else if (bank.value === "交通银行") {
      route.append(document.createElement("br"), "如无法打开，请从", link("https://www.bankcomm.com/", "交行首页"),
        "进入「纪念币预约」，再点扩展中的「填入当前页」。");
    }
  }

  async function submit(openBank) {
    let tab;
    status.textContent = "";
    status.classList.remove("saved");
    launch.disabled = save.disabled = true;
    try {
      const record = fields.hidden ? await coinReservation.read() : null;
      if (fields.hidden && record?.until !== displayedUntil) {
        restore(record, "");
        status.textContent = "预约资料已变更，请重新核对后再打开银行页面。";
        return;
      }
      const data = fields.hidden ? record?.profiles?.[people.value] : {
        name: form.querySelector("#reserve-name").value,
        idCard: form.querySelector("#reserve-idCard").value,
        phone: form.querySelector("#reserve-phone").value
      };
      const result = coinReservation.validateProfile(data);
      if (result.error) {
        if (fields.hidden) showProfile(null);
        status.textContent = result.error;
        form.querySelector("#reserve-" + result.field).focus();
        return;
      }
      const preferences = Object.fromEntries(prefKeys.map(key => [key, prefs[key].value.trim()]));
      preferences.issue = currentIssue?.id;
      preferences.limit = Number(prefs.quantity.max) || null;
      preferences.autoStart = currentIssue?.id === coinParser.newYear2027.id && autoStart.checked;
      preferences.autoSms = preferences.autoStart && autoSms.checked;
      preferences.seconds = seconds.valueAsNumber;
      if (!coinReservation.validSeconds(preferences.seconds)) {
        status.textContent = "刷新间隔请填写 1 至 3600 之间的整数秒。";
        seconds.focus();
        return;
      }
      if (preferences.autoStart) {
        if (!bank.value) {
          status.textContent = "到点预约需要先选择银行。";
          return;
        }
        const { coinAt, noteAt } = coinParser.newYear2027;
        const first = preferences.kind === "钞" ? noteAt : coinAt;
        const last = preferences.kind === "币" ? coinAt : noteAt;
        if (Date.now() + 8 * 3600000 <= first || Date.now() > last + 3600000) {
          status.textContent = "请在开约前 8 小时至开约后 1 小时内启用，或取消勾选以仅填表。";
          return;
        }
      }
      if (!prefs.quantity.checkValidity() || !prefs.date.checkValidity()) {
        const badQuantity = !prefs.quantity.checkValidity();
        status.textContent = badQuantity ? "请填写限额内的正整数。" : "请选择兑换期内的日期。";
        (badQuantity ? prefs.quantity : prefs.date).focus();
        return;
      }
      if (preferences.outlet && (!preferences.bank || !preferences.city || !preferences.province)) {
        status.textContent = "请先确认兑换网点所属的省份、城市和银行。";
        return;
      }
      if (openBank) {
        const selected = bank.value;
        if (!coinReservation.banks.includes(selected)) return;
        // 先取得新标签页编号并授权，再导航。资料不会出现在网址、历史记录或页面参数中。
        tab = await chrome.tabs.create({ url: "about:blank", active: false });
        await coinReservation.save(result.profile, selected, tab.id, preferences);
        await chrome.tabs.update(tab.id, { url: coinReservation.entryUrl(selected, currentIssue?.id), active: true });
        dialog.close();
      } else {
        showProfile(await coinReservation.save(result.profile, "", null, preferences));
        status.classList.add("saved");
        status.textContent = "已加密保存到本机，更新或重启后仍可使用。";
        bank.focus();
      }
    } catch {
      if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
      status.textContent = "保存资料或打开银行页面失败，请检查本机存储空间并重试。";
    } finally {
      save.disabled = false;
      launch.disabled = !bank.value;
    }
  }

  bank.addEventListener("change", () => {
    showCities();
    showOutlet(true);
    showRoute();
  });
  prefs.province.addEventListener("change", () => {
    prefs.city.value = prefs.district.value = prefs.outlet.value = "";
    showProvince("");
  });
  prefs.city.addEventListener("input", () => showOutlet(true));
  outlets.addEventListener("change", () => {
    const row = localRows().find(r => r[0].replace(/市$/, "") === prefs.city.value.trim().replace(/市$/, "") && r[2] === outlets.value);
    prefs.district.value = row?.[1] || "";
    prefs.outlet.value = row?.[2] || "";
    if (outlets.value === "*") {
      outlets.hidden = true;
      prefs.outlet.hidden = false;
      outlets.parentElement.htmlFor = prefs.outlet.id;
      allocation.textContent = "请按银行页面输入完整网点名称。";
      prefs.outlet.focus();
    } else showOutlet();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!launch.disabled) void submit(true);
  });
  save.addEventListener("click", () => void submit(false));
  dialog.querySelector("#reservation-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    showProfile(null);
    form.reset();
  });
  people.addEventListener("change", async () => {
    const id = people.value;
    showProfile(await coinReservation.read(), id);
  });
  dialog.querySelector("#reservation-edit").addEventListener("click", async () => {
    showProfile(await coinReservation.read(), "");
    fields.querySelector("input").focus();
  });
  remove.addEventListener("click", async () => {
    if (!people.value) return;
    showProfile(await coinReservation.remove(people.value));
    status.textContent = "已删除该预约人并停止其授权，银行页面已填内容请自行处理。";
  });
  clear.addEventListener("click", async () => {
    try {
      await coinReservation.clear();
      restore(null, "");
      fields.querySelector("input").focus();
    } catch {
      status.textContent = "未能清除资料，请重试或重新加载扩展。";
    }
  });

  return async (item, province) => {
    currentIssue = item;
    const limits = item?.limitPerPerson?.match(/\d+/g)?.map(Number) || [];
    prefs.quantity.max = limits.length ? String(Math.min(...limits)) : "";
    prefs.quantity.placeholder = prefs.quantity.max ? "最多 " + prefs.quantity.max : "不预填";
    prefs.date.min = item?.exchangeStart || "";
    prefs.date.max = item?.exchangeEnd || "";
    dialog.querySelector("#reserve-limit").textContent = "选填项留空则跳过。若网页明确显示可预约余量不足，按较小值填入，余量为零时跳过数量。";
    try {
      const record = await coinReservation.read();
      restore(record, province);
      if (record?.profiles?.[record.selected] && !record.savedLocally && globalThis.coinStore) {
        status.classList.add("saved");
        status.textContent = "旧版资料已加密保存到本机，可在更新后继续使用。";
      }
    } catch {
      restore(null, province);
      status.textContent = "本机预约资料读取失败，请勿清除扩展数据。";
    }
    dialog.showModal();
    (fields.hidden ? bank : fields.querySelector("input")).focus();
  };
}
