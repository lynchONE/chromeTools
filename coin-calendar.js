/* 中国纪念币发行与预约日历页面交互逻辑 */
(function initCoinCalendarPage() {
  const els = {
    syncMeta: document.getElementById("sync-meta"),
    filterBtns: [...document.querySelectorAll(".seg-btn[data-filter]")],
    provinceSelect: document.getElementById("province-select"),
    exportIcsBtn: document.getElementById("export-ics-btn"),
    settingsBtn: document.getElementById("settings-btn"),
    settingsPopover: document.getElementById("settings-popover"),
    nextAlarmBadge: document.getElementById("next-alarm-badge"),
    optEnabled: document.getElementById("opt-enabled"),
    optTime: document.getElementById("opt-time"),
    optNotifyNew: document.getElementById("opt-notify-new"),
    optNotifySoon: document.getElementById("opt-notify-soon"),
    optBadge: document.getElementById("opt-badge"),
    forceRefreshBtn: document.getElementById("force-refresh-btn"),
    checkNowBtn: document.getElementById("check-now-btn"),
    checkNowLabel: document.getElementById("check-now-label"),
    alertBanner: document.getElementById("alert-banner"),
    alertText: document.getElementById("alert-text"),
    alertRetryBtn: document.getElementById("alert-retry-btn"),
    spotlightStrip: document.getElementById("spotlight-strip"),
    prevMonthBtn: document.getElementById("prev-month"),
    nextMonthBtn: document.getElementById("next-month"),
    todayBtn: document.getElementById("today-btn"),
    nearestReserveBtn: document.getElementById("nearest-reserve-btn"),
    monthTitle: document.getElementById("month-title"),
    calGrid: document.getElementById("cal-grid"),
    tabDetail: document.getElementById("tab-detail"),
    tabList: document.getElementById("tab-list"),
    allCount: document.getElementById("all-count"),
    paneDetail: document.getElementById("pane-detail"),
    paneList: document.getElementById("pane-list"),
    dayHeader: document.getElementById("day-header"),
    dayEventChips: document.getElementById("day-event-chips"),
    coinDetailContent: document.getElementById("coin-detail-content"),
    coinSearch: document.getElementById("coin-search"),
    coinList: document.getElementById("coin-list"),
    toast: document.getElementById("toast")
  };

  const EVENT_ORDER = { reserve: 1, verify: 2, exchange: 3, surplus: 4, issue: 5 };
  const WEEKDAY_CN = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  const nowInit = new Date();
  const state = {
    data: { items: [], lastCheckedAt: 0, lastError: "", unreadIds: [] },
    settings: {
      enabled: true,
      checkTime: "09:30",
      notifyNew: true,
      notifyReserveSoon: true,
      showBadge: true,
      province: "",
      defaultFilter: "all"
    },
    nextAlarmTime: null,
    checking: false,
    filter: "all",
    activeTab: "detail",
    viewYear: nowInit.getFullYear(),
    viewMonth: nowInit.getMonth() + 1, // 1..12
    selectedYmd: coinParser.todayYmd(nowInit),
    selectedCoinId: "",
    searchQuery: ""
  };

  const openReservation = setupReservationDialog();
  let toastTimer = null;

  function describeError(message) {
    return /Failed to fetch|NetworkError/i.test(message) ? "无法连接央行网站，请检查网络后重试。" : message;
  }

  function showToast(message) {
    message = describeError(message);
    if (!message) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2800);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function isSafeHttpUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }

  function formatDateTimeShort(ts) {
    if (!ts) return "尚未检查";
    const d = new Date(ts);
    const today = coinParser.todayYmd();
    const ymd = coinParser.todayYmd(d);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    if (ymd === today) return `今天 ${hm}`;
    if (coinParser.diffDaysYmd(today, ymd) === 1) return `明天 ${hm}`;
    if (coinParser.diffDaysYmd(today, ymd) === -1) return `昨天 ${hm}`;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  }

  function formatRangeCn(start, end) {
    if (!start) return "待央行公告";
    if (!end || end === start) return start;
    if (start.slice(0, 4) === end.slice(0, 4)) {
      return `${start} 至 ${end.slice(5)}`;
    }
    return `${start} 至 ${end}`;
  }

  function formatYmdWithWeekday(ymd) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return ymd || "";
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日 ${WEEKDAY_CN[dt.getDay()]}`;
  }

  function categoryMeta(category) {
    if (category === "ordinary") return { label: "普通纪念币 / 钞", cls: "badge-ordinary" };
    if (category === "precious") return { label: "贵金属纪念币", cls: "badge-precious" };
    if (category === "both") return { label: "普通 + 贵金属纪念币", cls: "badge-both" };
    if (category === "surplus") return { label: "余量兑换安排", cls: "badge-surplus" };
    return { label: "年度发行计划", cls: "badge-plan" };
  }

  function coinLiveStatus(item, today) {
    if (!item) return null;
    if (item.category === "plan") {
      return { text: "年度计划", cls: "badge-plan", tone: "plan" };
    }
    if (item.reserveStart) {
      const end = item.reserveEnd || item.reserveStart;
      if (today >= item.reserveStart && today <= end) {
        return { text: coinParser.reservationBadge(item), cls: "badge-status-live", tone: "reserve" };
      }
      const dReserve = coinParser.diffDaysYmd(today, item.reserveStart);
      if (dReserve > 0) {
        return { text: `${dReserve} 天后开启预约`, cls: "badge-status-soon", tone: "reserve" };
      }
    }
    if (item.verifyStart) {
      const end = item.verifyEnd || item.verifyStart;
      if (today >= item.verifyStart && today <= end) {
        return { text: "预约核实期", cls: "badge-status-soon", tone: "reserve" };
      }
    }
    if (item.exchangeStart) {
      const end = item.exchangeEnd || item.exchangeStart;
      if (today >= item.exchangeStart && today <= end) {
        return { text: item.category === "surplus" ? "余量兑换启动" : "正在兑换期", cls: "badge-status-live", tone: "exchange" };
      }
      const dEx = coinParser.diffDaysYmd(today, item.exchangeStart);
      if (dEx > 0) {
        return { text: `${dEx} 天后开始兑换`, cls: "badge-status-soon", tone: "exchange" };
      }
    }
    if (item.issueDate) {
      const dIssue = coinParser.diffDaysYmd(today, item.issueDate);
      if (dIssue === 0) return { text: "今日发行", cls: "badge-status-live", tone: "issue" };
      if (dIssue > 0) return { text: `${dIssue} 天后发行`, cls: "badge-status-soon", tone: "issue" };
    }
    return { text: "往期公告", cls: "badge-plan", tone: "plan" };
  }

  function getFilteredItems() {
    const items = state.data.items || [];
    if (state.filter === "ordinary") {
      return items.filter(i => i.category === "ordinary" || i.category === "both" || i.category === "surplus" || i.category === "plan");
    }
    if (state.filter === "precious") {
      return items.filter(i => i.category === "precious" || i.category === "both");
    }
    return items;
  }

  function getFilteredEvents() {
    return coinParser.buildCalendarEvents(getFilteredItems()).sort((a, b) => {
      const pa = EVENT_ORDER[a.type] || 9;
      const pb = EVENT_ORDER[b.type] || 9;
      if (pa !== pb) return pa - pb;
      return (a.start || "").localeCompare(b.start || "");
    });
  }

  function eventsOnDay(ymd, events) {
    return events.filter(ev => ev.start && ymd >= ev.start && ymd <= (ev.end || ev.start));
  }

  function coinPrimaryDate(item) {
    return item?.reserveStart || item?.exchangeStart || item?.issueDate || item?.publishDate || "";
  }

  function jumpToDate(ymd, coinId) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      state.viewYear = Number(m[1]);
      state.viewMonth = Number(m[2]);
      state.selectedYmd = ymd;
    }
    if (coinId) {
      state.selectedCoinId = coinId;
    }
    switchTab("detail");
    renderAll();
  }

  function jumpToCoin(item) {
    if (!item) return;
    // 若当前筛选隐藏了该条目，自动切回“全部”
    if (!getFilteredItems().some(i => i.id === item.id)) {
      state.filter = "all";
      updateFilterButtons();
    }
    const targetYmd = coinPrimaryDate(item) || coinParser.todayYmd();
    jumpToDate(targetYmd, item.id);
  }

  function findNearestReservationCoin() {
    const today = coinParser.todayYmd();
    const candidates = (state.data.items || []).filter(i => i.reserveStart);
    if (!candidates.length) return null;
    // 优先：正在预约 > 未来最近预约 > 过去最近预约
    const active = candidates.find(i => today >= i.reserveStart && today <= (i.reserveEnd || i.reserveStart));
    if (active) return active;
    const future = candidates
      .filter(i => i.reserveStart > today)
      .sort((a, b) => a.reserveStart.localeCompare(b.reserveStart));
    if (future.length) return future[0];
    return [...candidates].sort((a, b) => b.reserveStart.localeCompare(a.reserveStart))[0];
  }

  function currentReservation() {
    const nearest = findNearestReservationCoin();
    const today = coinParser.todayYmd();
    const issue = coinParser.newYear2027;
    if (today >= issue.reserveStart && today <= issue.reserveEnd &&
        (!nearest || (nearest.reserveEnd || nearest.reserveStart) < today || nearest.reserveStart > today)) {
      return coinParser.withBankSchedule(issue);
    }
    return nearest;
  }

  function populateProvinces() {
    for (const prov of coinParser.PBC_PROVINCES) {
      const opt = document.createElement("option");
      opt.value = prov;
      opt.textContent = prov;
      els.provinceSelect.append(opt);
    }
  }

  function updateFilterButtons() {
    for (const btn of els.filterBtns) {
      btn.classList.toggle("is-active", btn.dataset.filter === state.filter);
    }
  }

  function syncSettingsControls() {
    const s = state.settings;
    els.provinceSelect.value = s.province || "";
    els.optEnabled.checked = Boolean(s.enabled);
    els.optTime.value = s.checkTime || "09:30";
    els.optTime.disabled = !s.enabled;
    els.optNotifyNew.checked = Boolean(s.notifyNew);
    els.optNotifySoon.checked = Boolean(s.notifyReserveSoon);
    els.optBadge.checked = Boolean(s.showBadge);

    if (s.enabled && state.nextAlarmTime) {
      els.nextAlarmBadge.textContent = `下次：${formatDateTimeShort(state.nextAlarmTime)}`;
    } else if (s.enabled) {
      els.nextAlarmBadge.textContent = `每日 ${s.checkTime}`;
    } else {
      els.nextAlarmBadge.textContent = "已暂停";
    }

    const lastStr = state.data.lastCheckedAt
      ? `上次检查：${formatDateTimeShort(state.data.lastCheckedAt)}`
      : "尚未拉取央行公告";
    const schedStr = s.enabled
      ? `每日 ${s.checkTime} 自动定时检查${state.nextAlarmTime ? `（下次：${formatDateTimeShort(state.nextAlarmTime)}）` : ""}`
      : "每日定时检查已关闭";
    const countStr = state.data.items.length ? ` · 已收录 ${state.data.items.length} 条公告` : "";
    els.syncMeta.textContent = `${lastStr} · ${schedStr}${countStr}`;
  }

  function setCheckingUi(isChecking) {
    state.checking = isChecking;
    els.checkNowBtn.disabled = isChecking;
    els.checkNowBtn.classList.toggle("is-loading", isChecking);
    els.checkNowLabel.textContent = isChecking ? "正在检查…" : "立即检查";
    els.forceRefreshBtn.disabled = isChecking;
  }

  function renderAlert() {
    if (state.data.lastError) {
      els.alertText.textContent = `最近一次同步遇到问题：${describeError(state.data.lastError)}`;
      els.alertBanner.hidden = false;
    } else {
      els.alertBanner.hidden = true;
    }
  }

  function renderSpotlight() {
    const today = coinParser.todayYmd();
    const items = state.data.items || [];
    const cards = [];

    // 1. 正在预约或即将预约的普通币
    const reserveCandidates = items
      .filter(i => i.reserveStart && coinParser.diffDaysYmd(today, i.reserveEnd || i.reserveStart) >= 0)
      .sort((a, b) => a.reserveStart.localeCompare(b.reserveStart));
    if (reserveCandidates.length) {
      const c = reserveCandidates[0];
      const st = coinLiveStatus(c, today);
      cards.push({
        tone: "reserve",
        tag: st?.text || "近期预约",
        title: c.name,
        sub: c.id === coinParser.newYear2027.id ? c.reserveTimeNote
          : `预约期：${formatRangeCn(c.reserveStart, c.reserveEnd)}${c.limitPerPerson ? ` · 限额 ${c.limitPerPerson}` : ""}`,
        item: c,
        date: c.reserveStart
      });
    }

    // 2. 正在兑换或即将兑换的普通币
    const exchangeCandidates = items
      .filter(i => i.category !== "surplus" && i.exchangeStart && coinParser.diffDaysYmd(today, i.exchangeEnd || i.exchangeStart) >= 0)
      .sort((a, b) => a.exchangeStart.localeCompare(b.exchangeStart));
    if (exchangeCandidates.length && !cards.some(x => x.item.id === exchangeCandidates[0].id)) {
      const c = exchangeCandidates[0];
      const st = coinLiveStatus(c, today);
      cards.push({
        tone: "exchange",
        tag: st?.text || "兑换排期",
        title: c.name,
        sub: `兑换期：${formatRangeCn(c.exchangeStart, c.exchangeEnd)}${c.reserveStart ? ` · 预约：${formatRangeCn(c.reserveStart, c.reserveEnd)}` : ""}`,
        item: c,
        date: c.exchangeStart
      });
    }

    // 3. 近期即将发行的纪念币（含贵金属币，未来 30 天内）
    const upcomingIssues = items
      .filter(i => i.category !== "plan" && i.issueDate && coinParser.diffDaysYmd(today, i.issueDate) >= 0 && coinParser.diffDaysYmd(today, i.issueDate) <= 30)
      .sort((a, b) => a.issueDate.localeCompare(b.issueDate));
    for (const c of upcomingIssues) {
      if (cards.length >= 3) break;
      if (cards.some(x => x.item.id === c.id)) continue;
      const st = coinLiveStatus(c, today);
      cards.push({
        tone: "issue",
        tag: st?.text || "即将发行",
        title: c.name,
        sub: `发行日：${c.issueDate}${c.issuanceVolume ? ` · ${c.issuanceVolume}` : ""}`,
        item: c,
        date: c.issueDate
      });
    }

    // 4. 若不足 3 张卡片，补充最近一次普通纪念币预约记录或年度发行计划
    if (cards.length < 2) {
      const nearest = findNearestReservationCoin();
      if (nearest && !cards.some(x => x.item.id === nearest.id)) {
        cards.push({
          tone: "reserve",
          tag: "最近一次预约记录",
          title: nearest.name,
          sub: `预约：${formatRangeCn(nearest.reserveStart, nearest.reserveEnd)} · 兑换：${formatRangeCn(nearest.exchangeStart, nearest.exchangeEnd)}`,
          item: nearest,
          date: nearest.reserveStart
        });
      }
    }
    const latestPlan = items.find(i => i.category === "plan");
    if (latestPlan && cards.length < 3) {
      cards.push({
        tone: "plan",
        tag: "央行年度发行计划",
        title: latestPlan.name,
        sub: latestPlan.summary.slice(0, 48) + (latestPlan.summary.length > 48 ? "…" : ""),
        item: latestPlan,
        date: latestPlan.publishDate || today
      });
    }

    els.spotlightStrip.replaceChildren();
    if (!cards.length) {
      els.spotlightStrip.hidden = true;
      return;
    }
    els.spotlightStrip.hidden = false;
    for (const card of cards) {
      const btn = el("button", `spotlight-card tone-${card.tone}`);
      btn.type = "button";
      const main = el("div", "spotlight-main");
      main.append(
        el("div", "spotlight-tag", card.tag),
        el("div", "spotlight-title", card.title),
        el("div", "spotlight-sub", card.sub)
      );
      btn.append(main, el("span", "spotlight-arrow", "→"));
      btn.addEventListener("click", () => {
        if (!getFilteredItems().some(i => i.id === card.item.id)) {
          state.filter = "all";
          updateFilterButtons();
        }
        jumpToDate(card.date, card.item.id);
      });
      els.spotlightStrip.append(btn);
    }
  }

  function renderCalendar() {
    els.monthTitle.textContent = `${state.viewYear} 年 ${state.viewMonth} 月`;
    const events = getFilteredEvents();
    const today = coinParser.todayYmd();

    // 计算周一为每周第一天的 6×7 网格起点
    const firstOfMonth = new Date(state.viewYear, state.viewMonth - 1, 1);
    const weekdayMon0 = (firstOfMonth.getDay() + 6) % 7; // 周一=0 .. 周日=6
    const gridStart = new Date(state.viewYear, state.viewMonth - 1, 1 - weekdayMon0);

    els.calGrid.replaceChildren();
    for (let i = 0; i < 42; i++) {
      const dt = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const ymd = coinParser.todayYmd(dt);
      const inMonth = dt.getMonth() + 1 === state.viewMonth;
      const isToday = ymd === today;
      const isSelected = ymd === state.selectedYmd;
      const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;

      const cell = el("div", "cal-day");
      cell.setAttribute("role", "gridcell");
      cell.setAttribute("tabindex", "0");
      cell.dataset.ymd = ymd;
      if (!inMonth) cell.classList.add("is-outside");
      if (isToday) cell.classList.add("is-today");
      if (isSelected) cell.classList.add("is-selected");
      if (isWeekend) cell.classList.add("is-weekend");

      const top = el("div", "day-top");
      top.append(el("span", "day-num", dt.getDate()));
      if (isToday) {
        top.append(el("span", "today-tag", "今天"));
      }
      cell.append(top);

      const dayEvs = eventsOnDay(ymd, events);
      if (dayEvs.length) {
        const list = el("div", "day-events");
        const visible = dayEvs.slice(0, 3);
        for (const ev of visible) {
          const pill = el("button", `cal-pill type-${ev.type}`, ev.title);
          pill.type = "button";
          pill.title = `${ev.typeLabel}：${ev.coin.name}（${formatRangeCn(ev.start, ev.end)}）`;
          if (ev.coinId === state.selectedCoinId) {
            pill.classList.add("is-focused");
          }
          pill.addEventListener("click", event => {
            event.stopPropagation();
            if (!inMonth) {
              state.viewYear = dt.getFullYear();
              state.viewMonth = dt.getMonth() + 1;
            }
            state.selectedYmd = ymd;
            state.selectedCoinId = ev.coinId;
            switchTab("detail");
            renderCalendar();
            renderDetailPanel();
            renderAllList();
          });
          list.append(pill);
        }
        if (dayEvs.length > 3) {
          list.append(el("div", "day-more", `+${dayEvs.length - 3} 项日程`));
        }
        cell.append(list);
      }

      const selectCell = () => {
        if (!inMonth) {
          state.viewYear = dt.getFullYear();
          state.viewMonth = dt.getMonth() + 1;
        }
        state.selectedYmd = ymd;
        if (dayEvs.length && !dayEvs.some(ev => ev.coinId === state.selectedCoinId)) {
          state.selectedCoinId = dayEvs[0].coinId;
        }
        switchTab("detail");
        renderCalendar();
        renderDetailPanel();
        renderAllList();
      };

      cell.addEventListener("click", selectCell);
      cell.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectCell();
        }
      });

      els.calGrid.append(cell);
    }
  }

  function renderDetailPanel() {
    const events = getFilteredEvents();
    const dayEvs = eventsOnDay(state.selectedYmd, events);
    const today = coinParser.todayYmd();

    els.dayHeader.replaceChildren(
      el("span", "", formatYmdWithWeekday(state.selectedYmd)),
      el("span", "day-header-sub", dayEvs.length ? `当日 ${dayEvs.length} 项日程` : "当日无排期")
    );

    // 若当日有多个纪念币日程，提供快速切换胶囊
    const uniqueDayCoins = [];
    const seenCoin = new Set();
    for (const ev of dayEvs) {
      if (!seenCoin.has(ev.coinId)) {
        seenCoin.add(ev.coinId);
        uniqueDayCoins.push(ev);
      }
    }
    if (uniqueDayCoins.length > 1) {
      els.dayEventChips.hidden = false;
      els.dayEventChips.replaceChildren();
      for (const ev of uniqueDayCoins) {
        const chip = el("button", "day-chip", `${ev.typeLabel} · ${ev.coin.shortName}`);
        chip.type = "button";
        if (ev.coinId === state.selectedCoinId) chip.classList.add("is-active");
        chip.addEventListener("click", () => {
          state.selectedCoinId = ev.coinId;
          renderCalendar();
          renderDetailPanel();
          renderAllList();
        });
        els.dayEventChips.append(chip);
      }
    } else {
      els.dayEventChips.hidden = true;
    }

    // 确定当前右侧要渲染的纪念币详情
    let coin = (state.data.items || []).find(i => i.id === state.selectedCoinId) || null;
    if (!coin && dayEvs.length) {
      coin = dayEvs[0].coin;
      state.selectedCoinId = coin.id;
    }
    if (!coin) {
      coin = findNearestReservationCoin() || getFilteredItems()[0] || (state.data.items || [])[0] || null;
      if (coin) state.selectedCoinId = coin.id;
    }

    els.coinDetailContent.replaceChildren();
    if (!coin) {
      const msg = state.checking
        ? "正在从中国人民银行官网同步最新纪念币公告与预约工作安排，请稍候…"
        : "暂无已缓存的纪念币发行信息，请点击右上角「立即检查」拉取央行最新公告。";
      els.coinDetailContent.append(el("div", "empty-state", msg));
      return;
    }

    // 1. 类别与实时状态徽章
    const badges = el("div", "detail-badges");
    const cm = categoryMeta(coin.category);
    badges.append(el("span", `badge ${cm.cls}`, cm.label));
    const live = coinLiveStatus(coin, today);
    if (live) {
      badges.append(el("span", `badge ${live.cls}`, live.text));
    }
    els.coinDetailContent.append(badges);

    // 2. 标题与公告号
    const titleWrap = el("div");
    titleWrap.append(el("h3", "detail-title", coin.name));
    const subParts = [];
    if (coin.noticeNo && coin.noticeNo !== coin.name) subParts.push(coin.noticeNo);
    if (coin.publishDate) subParts.push(`公告发布：${coin.publishDate}`);
    if (subParts.length) {
      titleWrap.append(el("p", "detail-notice-no", subParts.join(" · ")));
    }
    els.coinDetailContent.append(titleWrap);

    // 解析降级提示
    if (coin.parseStatus === "attachment-fallback") {
      els.coinDetailContent.append(
        el("div", "fallback-note", "未能完整读取央行附件，请以官方公告中的预约时间和承办网点为准。")
      );
    }

    // 3. 参数规格 2×2 卡片
    const specs = [
      ["面额", coin.denomination],
      ["材质 / 规格", [coin.material, coin.diameter].filter(Boolean).join(" · ")],
      ["发行量", coin.issuanceVolume],
      ["每人限额", coin.limitPerPerson]
    ].filter(([, val]) => Boolean(val));
    if (specs.length) {
      const grid = el("div", "spec-grid");
      for (const [label, val] of specs) {
        const cell = el("div", "spec-cell");
        cell.append(el("span", "spec-label", label), el("span", "spec-value", val));
        grid.append(cell);
      }
      els.coinDetailContent.append(grid);
    }

    // 4. 若已设置常驻省份且匹配到当地承办银行，优先在首屏置顶展示本地承办银行快捷入口
    const bankEntries = Object.entries(coin.bankMap || {});
    const mineProv = state.settings.province;
    if (bankEntries.length > 0 && mineProv && coin.bankMap[mineProv]?.length) {
      const box = el("div", "province-highlight");
      const localBanks = coin.bankMap[mineProv];
      const isNewYear = coin.id === coinParser.newYear2027.id;
      box.append(el("div", "province-highlight-title", `${mineProv} · ${localBanks.length} 家承办银行`));
      if (isNewYear) box.append(el("div", "bank-note", coinParser.newYear2027.times));
      const linksWrap = el("div", "bank-links");
      for (const bankName of localBanks) {
        const info = coinParser.BANK_OFFICIAL_LINKS[bankName];
        const scan = isNewYear && bankName === "徽商银行";
        const a = el("a", "bank-link", bankName + (scan ? " · 微信扫码" : "") + " ↗");
        a.href = scan ? coinParser.newYear2027.hsNotice : coinReservation.entryUrl(bankName, coin.id) || "https://www.pbc.gov.cn/";
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = scan ? "使用手机微信扫描本期公告中的预约二维码" : info?.tip || bankName;
        linksWrap.append(a);
      }
      if (localBanks.some(name => coinReservation.banks.includes(name))) {
        const btn = el("button", "btn btn-primary btn-sm", "预约填表");
        btn.type = "button";
        btn.addEventListener("click", () => void openReservation(coin, mineProv));
        linksWrap.append(btn);
      }
      box.append(linksWrap);
      if (isNewYear && mineProv === "安徽省") {
        box.append(el("div", "bank-note", "徽商银行仅承办合肥、芜湖、马鞍山、淮北、淮南、阜阳、池州市区。其余四家可通过网页预约。"));
      }
      els.coinDetailContent.append(box);
    }

    // 5. 预约与发行排期时间轴
    const stages = [];
    if (coin.quotaPublishDate) {
      stages.push({
        type: "quota",
        label: "网点分配数量公布",
        dateText: `${coin.quotaPublishDate} 前`,
        note: "央行各分行及承办银行官网公布各网点额度",
        jumpYmd: coin.quotaPublishDate
      });
    }
    if (coin.reserveStart) {
      stages.push({
        type: "reserve",
        label: "线上 / 网点预约期",
        dateText: formatRangeCn(coin.reserveStart, coin.reserveEnd),
        note: coin.reserveTimeNote || "通过当地承办银行官网、手机银行或微信公众号线上预约",
        jumpYmd: coin.reserveStart
      });
    }
    if (coin.verifyStart) {
      stages.push({
        type: "verify",
        label: "预约核实期",
        dateText: formatRangeCn(coin.verifyStart, coin.verifyEnd),
        note: "未通过核查者可持二代身份证原件到网点办理撤销违约记录及保留资格",
        jumpYmd: coin.verifyStart
      });
    }
    if (coin.exchangeStart) {
      stages.push({
        type: coin.category === "surplus" ? "surplus" : "exchange",
        label: coin.category === "surplus" ? "余量兑换启动" : "预约兑换期",
        dateText: coin.category === "surplus" ? `${coin.exchangeStart} 起（1 年内先到先得）` : formatRangeCn(coin.exchangeStart, coin.exchangeEnd),
        note: coin.idRequirement || "持预约登记的有效第二代居民身份证原件前往约定网点兑换",
        jumpYmd: coin.exchangeStart
      });
    }
    if (coin.issueDate && coin.category !== "surplus" && coin.category !== "plan") {
      stages.push({
        type: "issue",
        label: "正式发行日",
        dateText: coin.issueDate,
        note: coin.category === "precious" ? "贵金属纪念币由中国金币集团有限公司总经销" : "与现行流通人民币职能相同，等值流通",
        jumpYmd: coin.issueDate
      });
    }

    if (stages.length) {
      const sec = el("div", "section-block");
      sec.append(el("div", "section-heading", "预约与发行时间轴"));
      const tl = el("div", "timeline");
      for (const st of stages) {
        const row = el("div", `timeline-item type-${st.type}`);
        const copy = el("div");
        copy.append(
          el("div", "tl-label", st.label),
          el("div", "tl-date", st.dateText)
        );
        if (st.note) copy.append(el("div", "tl-note", st.note));
        row.append(copy);
        if (st.jumpYmd) {
          const jBtn = el("button", "tl-jump", "定位");
          jBtn.type = "button";
          jBtn.title = `在日历定位到 ${st.jumpYmd}`;
          jBtn.addEventListener("click", () => jumpToDate(st.jumpYmd, coin.id));
          row.append(jBtn);
        }
        tl.append(row);
      }
      sec.append(tl);
      els.coinDetailContent.append(sec);
    }

    // 6. 全国承办银行表与官方渠道
    if (bankEntries.length > 0) {
      const sec = el("div", "section-block");
      sec.append(el("div", "section-heading", "全国各地区承办银行"));
      if (!mineProv || !coin.bankMap[mineProv]?.length) {
        sec.append(
          el("div", "province-hint-box", "在顶部选择您的常驻省份/地区后，会自动在详情上方置顶高亮本地承办银行与预约官网入口。")
        );
      }

      const details = el("details", "bank-details");
      details.append(el("summary", "", `查看全国 ${bankEntries.length} 个地区承办银行分配表`));
      const table = el("div", "bank-table");
      for (const prov of coinParser.PBC_PROVINCES) {
        const banks = coin.bankMap[prov];
        if (!banks?.length) continue;
        const row = el("div", "bank-row");
        if (mineProv && prov === mineProv) row.classList.add("is-mine");
        row.append(el("div", "bank-prov", prov), el("div", "bank-names", banks.join("、")));
        table.append(row);
      }
      details.append(table);
      sec.append(details);
      els.coinDetailContent.append(sec);
    } else if (coin.category === "precious") {
      const sec = el("div", "section-block");
      sec.append(el("div", "section-heading", "官方发售渠道"));
      const box = el("div", "province-highlight");
      box.append(el("div", "province-highlight-title", "中国金币集团有限公司总经销"));
      const linksWrap = el("div", "bank-links");
      const goldLink = el("a", "bank-link", "中国金币网销售渠道 ↗");
      goldLink.href = "https://www.chngc.net/qd";
      goldLink.target = "_blank";
      goldLink.rel = "noopener noreferrer";
      goldLink.title = "查看金币云商、商业银行直销及特许零售商名录";
      linksWrap.append(goldLink);
      box.append(linksWrap);
      sec.append(box);
      els.coinDetailContent.append(sec);
    }

    // 6. 公告摘要
    if (coin.summary) {
      const sec = el("div", "section-block");
      sec.append(el("div", "section-heading", "央行公告摘要"));
      sec.append(el("p", "summary-text", coin.summary));
      els.coinDetailContent.append(sec);
    }

    // 7. 原文链接、单条导出与官方附件
    const actions = el("div", "detail-actions");
    if (isSafeHttpUrl(coin.sourceUrl)) {
      const srcBtn = el("a", "btn btn-primary", "查看央行原文公告 ↗");
      srcBtn.href = coin.sourceUrl;
      srcBtn.target = "_blank";
      srcBtn.rel = "noopener noreferrer";
      actions.append(srcBtn);
    }
    if (coin.category !== "plan") {
      const singleIcsBtn = el("button", "btn btn-secondary", "导出本项 .ics");
      singleIcsBtn.type = "button";
      singleIcsBtn.addEventListener("click", () => downloadIcs([coin], `${coin.shortName}-预约日历.ics`));
      actions.append(singleIcsBtn);
    }
    els.coinDetailContent.append(actions);

    if (coin.attachments?.length) {
      const sec = el("div", "section-block");
      sec.append(el("div", "section-heading", `官方公告附件（${coin.attachments.length}）`));
      const aList = el("div", "attach-list");
      for (const att of coin.attachments) {
        if (!isSafeHttpUrl(att.url)) continue;
        const a = el("a", "attach-link");
        a.href = att.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = att.title;
        a.append(el("span", "attach-name", att.title), el("span", "", "↗"));
        aList.append(a);
      }
      sec.append(aList);
      els.coinDetailContent.append(sec);
    }
  }

  function renderAllList() {
    const filtered = getFilteredItems();
    els.allCount.textContent = String(filtered.length);
    const q = state.searchQuery.trim().toLowerCase();
    const matched = q
      ? filtered.filter(item =>
          (item.name || "").toLowerCase().includes(q) ||
          (item.noticeNo || "").toLowerCase().includes(q) ||
          (item.publishDate || "").includes(q) ||
          (item.reserveStart || "").includes(q)
        )
      : filtered;

    const today = coinParser.todayYmd();
    els.coinList.replaceChildren();
    if (!matched.length) {
      els.coinList.append(el("div", "empty-state", q ? "没有匹配该关键词的纪念币公告。" : "当前分类下暂无纪念币公告。"));
      return;
    }

    for (const item of matched) {
      const card = el("button", "coin-list-card");
      card.type = "button";
      if (item.id === state.selectedCoinId) card.classList.add("is-selected");

      const top = el("div", "coin-list-top");
      const cm = categoryMeta(item.category);
      top.append(el("span", `badge ${cm.cls}`, cm.label));
      const live = coinLiveStatus(item, today);
      if (live) top.append(el("span", `badge ${live.cls}`, live.text));

      const meta = el("div", "coin-list-meta");
      if (item.reserveStart) {
        meta.append(el("span", "", `预约：${formatRangeCn(item.reserveStart, item.reserveEnd)}`));
      }
      if (item.exchangeStart && item.category !== "surplus") {
        meta.append(el("span", "", `兑换：${formatRangeCn(item.exchangeStart, item.exchangeEnd)}`));
      } else if (item.issueDate) {
        meta.append(el("span", "", `发行：${item.issueDate}`));
      }

      card.append(top, el("div", "coin-list-name", item.name), meta);
      card.addEventListener("click", () => jumpToCoin(item));
      els.coinList.append(card);
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName === "list" ? "list" : "detail";
    const isDetail = state.activeTab === "detail";
    els.tabDetail.classList.toggle("is-active", isDetail);
    els.tabDetail.setAttribute("aria-selected", String(isDetail));
    els.tabList.classList.toggle("is-active", !isDetail);
    els.tabList.setAttribute("aria-selected", String(!isDetail));
    els.paneDetail.hidden = !isDetail;
    els.paneList.hidden = isDetail;
  }

  function downloadIcs(items, filename) {
    const ics = coinParser.generateCoinIcs(items, { province: state.settings.province });
    const count = (ics.match(/BEGIN:VEVENT/g) || []).length;
    if (!count) {
      showToast("当前范围暂无可导出的日历排期。");
      return;
    }
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "中国纪念币发行与预约日历.ics";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出 ${count} 条纪念币日历日程（.ics）`);
  }

  function renderAll() {
    syncSettingsControls();
    updateFilterButtons();
    renderAlert();
    renderSpotlight();
    renderCalendar();
    renderDetailPanel();
    renderAllList();
  }

  async function saveSettingsPatch(patch, toastText) {
    const res = await chrome.runtime.sendMessage({
      type: "quiet-play:coins-save-settings",
      settings: patch
    }).catch(() => null);
    if (!res?.ok) {
      showToast(res?.error || "保存设置失败，请重试。");
      return;
    }
    state.settings = res.settings;
    state.nextAlarmTime = res.nextAlarmTime;
    renderAll();
    if (toastText) showToast(toastText);
  }

  async function triggerCheckNow(force) {
    setCheckingUi(true);
    try {
      const res = await chrome.runtime.sendMessage({
        type: "quiet-play:coins-check-now",
        force: Boolean(force)
      }).catch(() => null);
      if (res?.data) {
        state.data = res.data;
        if (res.settings) state.settings = res.settings;
        state.nextAlarmTime = res.nextAlarmTime;
      }
      if (res?.ok) {
        const msg = res.newCount > 0
          ? `同步完成，发现 ${res.newCount} 条新纪念币公告！`
          : `同步完成，共收录 ${state.data.items.length} 条央行纪念币公告。`;
        showToast(msg);
      } else {
        showToast(res?.error || "检查央行官网失败，请稍后重试。");
      }
      renderAll();
    } finally {
      setCheckingUi(false);
    }
  }

  function applyHashTarget() {
    const hash = location.hash || "";
    const match = hash.match(/coin=([^&]+)/);
    if (!match) return false;
    const coinId = decodeURIComponent(match[1]);
    const item = (state.data.items || []).find(i => i.id === coinId);
    if (item) {
      jumpToCoin(item);
      return true;
    }
    return false;
  }

  function bindEvents() {
    document.querySelector("#open-reservation").addEventListener("click", () => {
      const selected = state.data.items.find(i => i.id === state.selectedCoinId && i.reserveStart);
      void openReservation(selected || currentReservation(), state.settings.province);
    });
    for (const btn of els.filterBtns) {
      btn.addEventListener("click", () => {
        state.filter = btn.dataset.filter || "all";
        updateFilterButtons();
        renderCalendar();
        renderDetailPanel();
        renderAllList();
      });
    }

    els.provinceSelect.addEventListener("change", () => {
      const prov = els.provinceSelect.value;
      void saveSettingsPatch({ province: prov }, prov ? `已设置常驻地区：${prov}` : "已切换为显示全部地区");
    });

    els.exportIcsBtn.addEventListener("click", () => {
      downloadIcs(getFilteredItems(), "中国纪念币发行与预约日历.ics");
    });

    els.settingsBtn.addEventListener("click", event => {
      event.stopPropagation();
      const willOpen = els.settingsPopover.hidden;
      els.settingsPopover.hidden = !willOpen;
      els.settingsBtn.setAttribute("aria-expanded", String(willOpen));
    });

    document.addEventListener("click", event => {
      if (!els.settingsPopover.hidden && !els.settingsPopover.contains(event.target) && event.target !== els.settingsBtn) {
        els.settingsPopover.hidden = true;
        els.settingsBtn.setAttribute("aria-expanded", "false");
      }
    });

    els.optEnabled.addEventListener("change", () => {
      void saveSettingsPatch(
        { enabled: els.optEnabled.checked },
        els.optEnabled.checked ? `已开启每日 ${els.optTime.value} 自动检查` : "已暂停每日自动检查"
      );
    });
    els.optTime.addEventListener("change", () => {
      if (!els.optTime.value) return;
      void saveSettingsPatch({ checkTime: els.optTime.value }, `每日检查时间已更新为 ${els.optTime.value}`);
    });
    els.optNotifyNew.addEventListener("change", () => {
      void saveSettingsPatch({ notifyNew: els.optNotifyNew.checked });
    });
    els.optNotifySoon.addEventListener("change", () => {
      void saveSettingsPatch({ notifyReserveSoon: els.optNotifySoon.checked });
    });
    els.optBadge.addEventListener("change", () => {
      void saveSettingsPatch({ showBadge: els.optBadge.checked });
    });
    els.forceRefreshBtn.addEventListener("click", () => {
      els.settingsPopover.hidden = true;
      els.settingsBtn.setAttribute("aria-expanded", "false");
      void triggerCheckNow(true);
    });

    els.checkNowBtn.addEventListener("click", event => {
      void triggerCheckNow(event.shiftKey);
    });
    els.alertRetryBtn.addEventListener("click", () => {
      void triggerCheckNow(false);
    });

    els.prevMonthBtn.addEventListener("click", () => {
      state.viewMonth -= 1;
      if (state.viewMonth < 1) {
        state.viewMonth = 12;
        state.viewYear -= 1;
      }
      renderCalendar();
    });

    els.nextMonthBtn.addEventListener("click", () => {
      state.viewMonth += 1;
      if (state.viewMonth > 12) {
        state.viewMonth = 1;
        state.viewYear += 1;
      }
      renderCalendar();
    });

    els.todayBtn.addEventListener("click", () => {
      const today = coinParser.todayYmd();
      jumpToDate(today, "");
    });

    els.nearestReserveBtn.addEventListener("click", () => {
      const nearest = findNearestReservationCoin();
      if (!nearest) {
        showToast("暂未收录带预约期的普通纪念币公告。");
        return;
      }
      jumpToCoin(nearest);
    });

    els.tabDetail.addEventListener("click", () => switchTab("detail"));
    els.tabList.addEventListener("click", () => switchTab("list"));

    els.coinSearch.addEventListener("input", () => {
      state.searchQuery = els.coinSearch.value;
      renderAllList();
    });

    document.addEventListener("keydown", event => {
      if (document.querySelector("#reservation").open) return;
      if (event.key === "Escape" && !els.settingsPopover.hidden) {
        els.settingsPopover.hidden = true;
        els.settingsBtn.setAttribute("aria-expanded", "false");
        els.settingsBtn.focus();
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (event.key === "ArrowLeft") {
        els.prevMonthBtn.click();
      } else if (event.key === "ArrowRight") {
        els.nextMonthBtn.click();
      }
    });

    window.addEventListener("hashchange", () => {
      applyHashTarget();
    });

    // 监听后台定时任务或首次同步完成后的本地存储变更，实时刷新日历与详情
    if (chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        let dirty = false;
        if (changes["quiet-play:coins:data"]?.newValue) {
          state.data = changes["quiet-play:coins:data"].newValue;
          state.data.items = state.data.items.map(coinParser.withBankSchedule);
          dirty = true;
        }
        if (changes["quiet-play:coins:settings"]?.newValue) {
          state.settings = changes["quiet-play:coins:settings"].newValue;
          dirty = true;
        }
        if (dirty) {
          setCheckingUi(false);
          if (!applyHashTarget()) {
            renderAll();
          }
        }
      });
    }
  }

  async function init() {
    populateProvinces();
    bindEvents();

    const res = await chrome.runtime.sendMessage({ type: "quiet-play:coins-get-state" }).catch(() => null);
    if (res?.ok) {
      state.data = res.data;
      state.settings = res.settings;
      state.nextAlarmTime = res.nextAlarmTime;
      state.filter = state.settings.defaultFilter || "all";
      setCheckingUi(Boolean(res.checking));
    }

    // 打开日历页即清除未读新公告角标
    void chrome.runtime.sendMessage({ type: "quiet-play:coins-mark-read" }).catch(() => {});

    if (!applyHashTarget()) {
      renderAll();
    }

    if (location.hash === "#reservation") {
      history.replaceState(null, "", location.pathname);
      void openReservation(currentReservation(), state.settings.province);
    }

    // 日历可能从下午一直打开至开约，切换状态时不刷新正在录入的资料。
    for (const at of [coinParser.newYear2027.coinAt, coinParser.newYear2027.noteAt]) {
      const delay = at - Date.now();
      if (delay > 0 && delay < 86400000) setTimeout(renderAll, delay + 50);
    }

    // 首次安装尚无缓存，或后台正在执行同步时，复用进行中的检查任务并在完成后刷新界面
    if (!state.data.items.length || state.checking) {
      await triggerCheckNow(false);
    }
  }

  void init();
})();
