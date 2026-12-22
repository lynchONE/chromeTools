/* 预约资料只在扩展页面录入。普通官网链接与授权预填入口相互独立。 */
function setupReservationDialog() {
  const dialog = document.querySelector("#reservation");
  const form = dialog.querySelector("form");
  const schedule = dialog.querySelector("#reservation-schedule");
  const saved = dialog.querySelector("#reservation-saved");
  const fields = dialog.querySelector("#reservation-fields");
  const bank = dialog.querySelector("#reserve-bank");
  const route = dialog.querySelector("#reservation-route");
  const status = dialog.querySelector("#reservation-status");
  const save = dialog.querySelector("#reservation-save");
  const clear = dialog.querySelector("#reservation-clear");
  const launch = dialog.querySelector("#reservation-launch");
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

  function showProfile(record) {
    const profile = record?.profile;
    displayedUntil = record?.until;
    for (const input of fields.querySelectorAll("input")) input.value = "";
    fields.hidden = Boolean(profile);
    saved.hidden = !profile;
    save.hidden = Boolean(profile);
    clear.hidden = !profile;
    dialog.querySelector("#reservation-mask").textContent = profile
      ? profile.name.slice(0, 1) + "** · 证件尾号 " + profile.idCard.slice(-4) + " · 手机尾号 " + profile.phone.slice(-4) : "";
    status.textContent = "";
  }

  function showRoute() {
    launch.disabled = !bank.value;
    route.replaceChildren();
    if (!bank.value) return;
    const entry = coinParser.BANK_OFFICIAL_LINKS[bank.value];
    route.append(new URL(entry.url).hostname + " · ", link(entry.url, "只打开官网 ↗"));
    if (bank.value === "中国邮政储蓄银行" && currentIssue?.id === coinParser.newYear2027.id) {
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
    launch.disabled = save.disabled = true;
    try {
      const record = fields.hidden ? await coinReservation.read() : null;
      if (fields.hidden && record?.until !== displayedUntil) {
        showProfile(record);
        status.textContent = "暂存资料已变更，请重新核对后再打开银行页面。";
        return;
      }
      const data = fields.hidden ? record?.profile : {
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
      if (openBank) {
        const selected = bank.value;
        if (!coinReservation.banks.includes(selected)) return;
        // 先取得新标签页编号并授权，再导航。资料不会出现在网址、历史记录或页面参数中。
        tab = await chrome.tabs.create({ url: "about:blank", active: false });
        await coinReservation.save(result.profile, selected, tab.id);
        await chrome.tabs.update(tab.id, { url: coinParser.BANK_OFFICIAL_LINKS[selected].url, active: true });
        dialog.close();
      } else {
        showProfile(await coinReservation.save(result.profile));
        bank.focus();
      }
    } catch {
      if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
      status.textContent = "暂存或打开银行页面失败，请重新加载扩展后再试。";
    } finally {
      save.disabled = false;
      launch.disabled = !bank.value;
    }
  }

  bank.addEventListener("change", showRoute);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!launch.disabled) void submit(true);
  });
  save.addEventListener("click", () => void submit(false));
  dialog.querySelector("#reservation-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => showProfile(null));
  dialog.querySelector("#reservation-edit").addEventListener("click", () => {
    showProfile(null);
    clear.hidden = false;
    fields.querySelector("input").focus();
  });
  clear.addEventListener("click", async () => {
    try {
      await coinReservation.clear();
      showProfile(null);
      fields.querySelector("input").focus();
    } catch {
      status.textContent = "未能清除资料，请重试或重新加载扩展。";
    }
  });

  return async (item, province) => {
    currentIssue = item;
    const local = item?.bankMap?.[province];
    const options = coinReservation.banks.filter(name => !local || local.includes(name));
    bank.replaceChildren(new Option(options.length ? "请选择承办银行" : "本地区暂无适配的网页入口", ""));
    for (const name of options) bank.add(new Option(name, name));
    schedule.textContent = [local && province, item?.name].filter(Boolean).join(" · ");
    if (item?.reserveStart) {
      schedule.append(document.createElement("br"), item.reserveTimeNote ||
        item.reserveStart + " 至 " + (item.reserveEnd || item.reserveStart));
    }
    if (!local) {
      if (schedule.textContent) schedule.append(document.createElement("br"));
      schedule.append("请先核对所在地区的承办银行，或在日历顶部选择省份。");
    }
    if (item?.id === coinParser.newYear2027.id && (!province || local?.includes("徽商银行"))) {
      schedule.append(document.createElement("br"), "安徽另有", link(coinParser.newYear2027.hsNotice, "徽商银行 ↗"),
        "，请用手机微信扫码预约。");
    }
    schedule.hidden = false;
    showRoute();
    try {
      const record = await coinReservation.read();
      showProfile(record);
      if (options.includes(record?.bank)) bank.value = record.bank;
      showRoute();
    } catch {
      showProfile(null);
      status.textContent = "当前浏览器无法使用会话存储，请直接在银行官网填写。";
    }
    dialog.showModal();
    (fields.hidden ? bank : fields.querySelector("input")).focus();
  };
}
