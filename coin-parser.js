/* 中国人民银行纪念币公告解析、日历事件展开与 ICS 导出模块 */
(function initCoinParser(globalScope) {
  const PBC_ORIGIN = "https://www.pbc.gov.cn";

  const PBC_CHANNELS = {
    ordinary: {
      id: "ordinary",
      label: "普通纪念币",
      url: "https://www.pbc.gov.cn/huobijinyinju/147948/147964/index.html"
    },
    precious: {
      id: "precious",
      label: "贵金属纪念币",
      url: "https://www.pbc.gov.cn/huobijinyinju/147948/147966/index.html"
    }
  };

  // 央行普通纪念币发行工作安排中使用的全部 32 个地区（含单列的深圳市）
  const PBC_PROVINCES = [
    "北京市", "天津市", "河北省", "山西省", "内蒙古自治区",
    "辽宁省", "吉林省", "黑龙江省", "上海市", "江苏省",
    "浙江省", "安徽省", "福建省", "江西省", "山东省",
    "河南省", "湖北省", "湖南省", "广东省", "深圳市",
    "广西壮族自治区", "海南省", "重庆市", "四川省", "贵州省",
    "云南省", "西藏自治区", "陕西省", "甘肃省", "青海省",
    "宁夏回族自治区", "新疆维吾尔自治区"
  ];

  // 各大承办银行及中国金币网官方入口
  const BANK_OFFICIAL_LINKS = {
    "中国工商银行": {
      short: "工行",
      url: "https://static.jnb.icbc.com.cn/ICBC/ICBCCOIN/roccentryPC.html",
      tip: "工行纪念币预约申请"
    },
    "中国农业银行": {
      short: "农行",
      url: "https://coin.abchina.com.cn/",
      tip: "农行纪念币预约专区"
    },
    "中国银行": {
      short: "中行",
      url: "https://cmcoins.boc.cn/BOC15_CoinSeller/welcome.html",
      tip: "中行纪念币预约系统 / 手机银行"
    },
    "中国建设银行": {
      short: "建行",
      url: "https://www.ccb.com/",
      tip: "官网网点业务预订 / 建行手机银行“纪念币预约”"
    },
    "交通银行": {
      short: "交行",
      url: "https://apply.95559.com.cn/personbank/commemorativeOrderCoins/index.html",
      tip: "交行纪念币预约，可从官网首页「纪念币预约」进入"
    },
    "中国邮政储蓄银行": {
      short: "邮储",
      url: "https://pbank.psbc.com/perbank/commemorativeCoinMake.gate",
      tip: "邮储纪念币预约，若无法打开请从官网纪念币公告进入"
    },
    "华夏银行": {
      short: "华夏",
      url: "https://www.hxb.com.cn/",
      tip: "华夏银行官网 / 微信公众号“华夏银行”"
    },
    "浦发银行": {
      short: "浦发",
      url: "https://www.spdb.com.cn/",
      tip: "浦发银行官网 / 手机银行“纪念币预约”"
    },
    "平安银行": {
      short: "平安",
      url: "https://bank.pingan.com/",
      tip: "平安口袋银行 App 搜索“纪念币”"
    },
    "徽商银行": {
      short: "徽商",
      url: "https://www.hsbank.com.cn/",
      tip: "徽商银行官网 / 手机银行纪念币专区"
    },
    "长沙银行": {
      short: "长沙银行",
      url: "https://www.cscb.cn/",
      tip: "长沙银行官网 / e钱庄 App"
    },
    "陕西省农村信用社联合社": {
      short: "陕西农信",
      url: "https://www.sxnxs.com/",
      tip: "陕西农信官网 / 手机银行"
    },
    "苏州银行": {
      short: "苏州银行",
      url: "https://www.suzhoubank.com/",
      tip: "苏州银行官网 / 手机银行"
    },
    "中国金币网": {
      short: "中国金币",
      url: "https://www.chngc.net/",
      tip: "贵金属纪念币官方发行与销售渠道查询"
    }
  };

  const KNOWN_BANK_NAMES = Object.keys(BANK_OFFICIAL_LINKS).filter(name => name !== "中国金币网");

  // 央行附件只列日期。分时入口和徽商扫码公告仅适用于本次发行。
  const newYear2027 = {
    id: "pbc-2026-31",
    name: "2027年贺岁普通纪念币和纪念钞",
    reserveStart: "2026-12-22",
    reserveEnd: "2026-12-23",
    coinAt: Date.parse("2026-12-22T22:00:00+08:00"),
    noteAt: Date.parse("2026-12-22T22:30:00+08:00"),
    times: "北京时间 12 月 22 日 22:00 约币、22:30 约钞，23 日 24:00 截止",
    // 首次同步尚未完成时也能打开安徽本期入口。来源为央行第 31 号公告附件。
    bankMap: { 安徽省: ["中国工商银行", "中国农业银行", "交通银行", "中国邮政储蓄银行", "徽商银行"] },
    hsNotice: "https://www.hsbank.com.cn/gkxx/tzgg/yhgg/gk/202612/t20261218_863891.html",
    psbcNotice: "https://www.psbc.com/cn/gyyc/zygg/202612/t20261217_495742.html"
  };

  function withBankSchedule(item) {
    if (item?.id !== newYear2027.id) return item;
    return {
      ...item,
      reserveStart: item.reserveStart || newYear2027.reserveStart,
      reserveEnd: item.reserveEnd || newYear2027.reserveEnd,
      reserveTimeNote: newYear2027.times,
      limitPerPerson: "10枚 / 10张",
      bankMap: { ...newYear2027.bankMap, ...item.bankMap }
    };
  }

  function reservationBadge(item, now = Date.now()) {
    if (item?.id === newYear2027.id) {
      if (now < newYear2027.coinAt) return "22:00 开约";
      if (now < newYear2027.noteAt) return "币已开约，钞 22:30";
    }
    return "预约中";
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateYmd(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return "";
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return "";
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return "";
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  function addDaysYmd(ymd, deltaDays) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function todayYmd(nowDate) {
    const d = nowDate instanceof Date ? nowDate : new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function diffDaysYmd(fromYmd, toYmd) {
    const a = String(fromYmd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const b = String(toYmd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!a || !b) return NaN;
    const t1 = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
    const t2 = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
    return Math.round((t2 - t1) / 86400000);
  }

  function decodeHtmlEntities(str) {
    if (!str) return "";
    return str
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&ldquo;/gi, "“")
      .replace(/&rdquo;/gi, "”")
      .replace(/&lsquo;/gi, "‘")
      .replace(/&rsquo;/gi, "’")
      .replace(/&mdash;/gi, "—")
      .replace(/&ndash;/gi, "–")
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
  }

  function resolveUrl(href, baseUrl) {
    if (!href) return "";
    try {
      return new URL(href.trim(), baseUrl || PBC_ORIGIN).href;
    } catch {
      return "";
    }
  }

  function stripHtmlToLines(html) {
    if (!html) return "";
    const withoutNoise = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "");
    const withBreaks = withoutNoise
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, "");
    return decodeHtmlEntities(withBreaks)
      .replace(/\u00a0|\u3000/g, " ")
      .split("\n")
      .map(s => s.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }

  function isDailyProgressNotice(title) {
    const t = String(title || "");
    return /预约数量[、，]?兑换数量|预约兑换进度|兑换情况的公告|预约情况的公告/.test(t);
  }

  function parseListPage(html, channel, baseUrl) {
    const entries = [];
    const seen = new Set();
    const listUrl = baseUrl || PBC_CHANNELS[channel]?.url || PBC_ORIGIN;

    // 央行列表页常见格式：<font class="newslist_style" ...><a href="..." title="...">...</a></font><span class="hui12">2026-10-27</span>
    const itemRegex = /<a[^>]+href="(\/huobijinyinju\/147948\/(?:147964|147966)\/[^"]+\/index\.html)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,220}?<span[^>]*class="hui12"[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/span>/gi;
    let m;
    while ((m = itemRegex.exec(html)) !== null) {
      const fullTagStart = html.lastIndexOf("<a", m.index);
      const openTag = html.slice(fullTagStart, html.indexOf(">", fullTagStart) + 1);
      const titleAttrMatch = openTag.match(/\btitle="([^"]+)"/i);
      let title = decodeHtmlEntities(titleAttrMatch ? titleAttrMatch[1] : "").trim();
      const innerText = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, "")).trim();
      if (!title || title === "true" || title === "false" || title.length < 4) {
        title = innerText;
      }
      const url = resolveUrl(m[1], listUrl);
      const publishDate = m[3].trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      entries.push({
        title,
        url,
        publishDate,
        channel,
        isProgressReport: isDailyProgressNotice(title)
      });
    }

    // 识别分页链接（tagname="/huobijinyinju/147948/147964/22786-2.html"）
    let nextPageUrl = "";
    const tagNames = [...html.matchAll(/tagname="(\/huobijinyinju\/147948\/(?:147964|147966)\/[^"]+-(\d+)\.html)"/gi)];
    if (tagNames.length) {
      // 查找页码为 2 的链接，或者比当前页大 1 的链接
      const currentPageMatch = listUrl.match(/-(\d+)\.html$/);
      const nextNum = currentPageMatch ? Number(currentPageMatch[1]) + 1 : 2;
      const target = tagNames.find(t => Number(t[2]) === nextNum);
      if (target) {
        nextPageUrl = resolveUrl(target[1], listUrl);
      }
    }

    return { entries, nextPageUrl };
  }

  function extractNoticeNo(text) {
    const m = text.match(/中国人民银行公告\s*[〔﹝\[（(]\s*(\d{4})\s*[〕﹞\]）)]\s*第\s*(\d+)\s*号/);
    if (!m) return { noticeNo: "", noticeKey: "" };
    return {
      noticeNo: `中国人民银行公告〔${m[1]}〕第${m[2]}号`,
      noticeKey: `pbc-${m[1]}-${m[2]}`
    };
  }

  function buildShortName(name) {
    if (!name) return "纪念币";
    let s = name
      .replace(/^中国人民银行/, "")
      .replace(/^中国工农红军/, "")
      .replace(/^中国(?=京剧|龙|航天|书法|世界)/, "")
      .replace(/(\d{4})中国(?=[甲乙丙丁戊己庚辛壬癸])/, "$1")
      .replace(/双色铜合金纪念币和纪念钞/g, "币/钞")
      .replace(/普通纪念币和纪念钞/g, "币/钞")
      .replace(/纪念币和纪念钞/g, "币/钞")
      .replace(/双色铜合金纪念币/g, "币")
      .replace(/普通纪念币/g, "币")
      .replace(/贵金属纪念币/g, "金银币")
      .replace(/金银纪念币/g, "金银币")
      .replace(/一套$|一枚$|1枚$/g, "")
      .trim();
    if (s.length > 10) {
      s = s.replace(/纪念币/, "币");
    }
    return s;
  }

  function extractDateRange(text, fallbackYear) {
    if (!text) return null;
    // 兼容：2026年11月17日至11月18日 / 2025年12月23日至2026年1月5日 / 2026年6月2日—6月3日 / 2026年6月2日至3日
    const rangeRegex = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(\d{1,2}\s*[:：时点]\s*\d{0,2}\s*分?))?\s*(?:至|到|—|–|-|~|～)\s*(?:(\d{4})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日(?:\s*(\d{1,2}\s*[:：时点]\s*\d{0,2}\s*分?))?/;
    const m = text.match(rangeRegex);
    if (m) {
      const y1 = Number(m[1]);
      const m1 = Number(m[2]);
      const d1 = Number(m[3]);
      const m2 = m[6] ? Number(m[6]) : m1;
      let y2 = m[5] ? Number(m[5]) : y1;
      if (!m[5] && m2 < m1) y2 = y1 + 1;
      const d2 = Number(m[7]);
      const start = formatDateYmd(y1, m1, d1);
      const end = formatDateYmd(y2, m2, d2);
      const timeNote = [m[4], m[8]].filter(Boolean).map(s => s.replace(/\s+/g, "")).join(" - ");
      if (start && end) return { start, end, timeNote };
    }
    // 无年份前缀的回退：11月17日至11月18日
    if (fallbackYear) {
      const shortRegex = /(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:至|到|—|–|-|~|～)\s*(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日/;
      const ms = text.match(shortRegex);
      if (ms) {
        const m1 = Number(ms[1]);
        const d1 = Number(ms[2]);
        const m2 = ms[3] ? Number(ms[3]) : m1;
        const y2 = m2 < m1 ? fallbackYear + 1 : fallbackYear;
        const start = formatDateYmd(fallbackYear, m1, d1);
        const end = formatDateYmd(y2, m2, Number(ms[4]));
        if (start && end) return { start, end, timeNote: "" };
      }
    }
    // 单日回退
    const single = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    if (single) {
      const d = formatDateYmd(single[1], single[2], single[3]);
      if (d) return { start: d, end: d, timeNote: "" };
    }
    return null;
  }

  function extractBankMap(text) {
    const bankMap = {};
    if (!text) return { bankMap, allBanks: [] };

    // 截取承办银行表格段落（避免正文其他地方提到省名造成干扰）
    let tableArea = text;
    const startIdx = text.search(/地区\s*承办银行|各地区承担[\s\S]{0,60}?如下/);
    if (startIdx !== -1) {
      tableArea = text.slice(startIdx);
      const endIdx = tableArea.search(/二\s*[、.]\s*各地|各地预约分配数量公布|三\s*[、.]\s*预约安排/);
      if (endIdx > 40) {
        tableArea = tableArea.slice(0, endIdx);
      }
    }

    // 定位每个省份在表格区中的出现位置
    const positions = [];
    for (const province of PBC_PROVINCES) {
      const idx = tableArea.indexOf(province);
      if (idx !== -1) {
        positions.push({ province, start: idx, end: idx + province.length });
      }
    }
    positions.sort((a, b) => a.start - b.start);

    const allSet = new Set();
    for (let i = 0; i < positions.length; i++) {
      const cur = positions[i];
      const nextStart = i + 1 < positions.length ? positions[i + 1].start : tableArea.length;
      const segment = tableArea.slice(cur.end, nextStart);
      const banks = [];
      for (const bankName of KNOWN_BANK_NAMES) {
        const bIdx = segment.indexOf(bankName);
        if (bIdx !== -1) {
          banks.push({ bankName, idx: bIdx });
        }
      }
      banks.sort((a, b) => a.idx - b.idx);
      if (banks.length) {
        const names = banks.map(b => b.bankName);
        bankMap[cur.province] = names;
        for (const n of names) allSet.add(n);
      }
    }

    return { bankMap, allBanks: [...allSet] };
  }

  function parseWorkArrangement(rawText, fallbackYear) {
    if (!rawText || rawText.length < 40) return null;
    // 压缩中文之间的误插空格与换行，便于匹配跨行断句
    const compact = rawText
      .replace(/\r\n?/g, "\n")
      .replace(/([\u4e00-\u9fff0-9，。、；：（）〔〕])\s+(?=[\u4e00-\u9fff0-9，。、；：（）〔〕])/g, "$1")
      .replace(/[ \t]+/g, " ");

    const result = {
      quotaPublishDate: "",
      reserveStart: "",
      reserveEnd: "",
      reserveTimeNote: "",
      verifyStart: "",
      verifyEnd: "",
      exchangeStart: "",
      exchangeEnd: "",
      limitPerPerson: "",
      idRequirement: "",
      bankMap: {},
      allBanks: []
    };

    // 1. 各地分配数量公布
    const quotaSec = compact.match(/(?:各地预约分配数量公布)([\s\S]{0,220}?)(?:三[、.]|预约安排|$)/);
    if (quotaSec) {
      const qd = quotaSec[1].match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
      if (qd) result.quotaPublishDate = formatDateYmd(qd[1], qd[2], qd[3]);
    }

    // 2. 预约安排
    const reserveSec = compact.match(/(?:三[、.]\s*)?预约安排([\s\S]{0,420}?)(?:四[、.]|预约核实期安排|核实期安排|$)/);
    if (reserveSec) {
      const range = extractDateRange(reserveSec[1], fallbackYear);
      if (range) {
        result.reserveStart = range.start;
        result.reserveEnd = range.end;
        result.reserveTimeNote = range.timeNote || "";
      }
      // 捕捉如 "22时" / "22:00" / "22:30" 等具体时段提示
      const timeHints = reserveSec[1].match(/\d{1,2}\s*[:：时点]\s*\d{0,2}\s*分?/g);
      if (timeHints && timeHints.length && !result.reserveTimeNote) {
        result.reserveTimeNote = [...new Set(timeHints.map(s => s.replace(/\s+/g, "")))].join(" / ");
      }
    }

    // 3. 预约核实期安排
    const verifySec = compact.match(/(?:四[、.]\s*)?(?:预约)?核实期安排([\s\S]{0,360}?)(?:五[、.]|兑换安排|$)/);
    if (verifySec) {
      const range = extractDateRange(verifySec[1], fallbackYear);
      if (range) {
        result.verifyStart = range.start;
        result.verifyEnd = range.end;
      }
    }

    // 4. 兑换安排
    const exchangeSec = compact.match(/(?:五[、.]\s*)?(?:预约)?兑换安排([\s\S]{0,420}?)(?:六[、.]|预约兑换限额|兑换限额|$)/);
    if (exchangeSec) {
      const range = extractDateRange(exchangeSec[1], fallbackYear);
      if (range) {
        result.exchangeStart = range.start;
        result.exchangeEnd = range.end;
      }
    }

    // 5. 预约兑换限额
    const limitSec = compact.match(/(?:六[、.]\s*)?(?:预约)?兑换限额([\s\S]{0,220}?)(?:七[、.]|身份证件要求|$)/);
    if (limitSec) {
      const limits = [...limitSec[1].matchAll(/限额为?\s*(\d+)\s*([枚张套])(?:\s*[/／]\s*([枚张套]))?/g)]
        .flatMap(([, n, unit, second]) => second ? [n + unit, n + second] : [n + unit]);
      if (limits.length) {
        result.limitPerPerson = [...new Set(limits)].join(" / ");
      }
    }

    // 6. 身份证件要求简述
    const idSec = compact.match(/(?:七[、.]\s*)?身份证件要求([\s\S]{0,260}?)(?:八[、.]|预约兑换信息公布|$)/);
    if (idSec) {
      const proxyMatch = idSec[1].match(/代办人数不超过\s*(\d+)\s*人/);
      result.idRequirement = proxyMatch
        ? `需二代身份证原件（可代办，最多 ${proxyMatch[1]} 人）`
        : "需第二代居民身份证原件";
    }

    // 7. 各省承办银行映射
    const { bankMap, allBanks } = extractBankMap(compact);
    result.bankMap = bankMap;
    result.allBanks = allBanks;

    return result;
  }

  function parseAnnouncementHtml(html, meta) {
    const sourceUrl = meta?.url || "";
    const publishDate = meta?.publishDate || "";
    const listTitle = meta?.title || "";
    const channel = meta?.channel || "ordinary";

    // 提取 #zoom 正文区块
    const zoomMatch = html.match(/<div[^>]+id=["']zoom["'][^>]*>([\s\S]*?)<\/div>\s*(?:<\/td>|<\/div>|<div[^>]+class)/i)
      || html.match(/<div[^>]+id=["']zoom["'][^>]*>([\s\S]*?)<\/div>/i);
    const bodyHtml = zoomMatch ? zoomMatch[1] : html;
    const bodyText = stripHtmlToLines(bodyHtml);
    const compactBody = bodyText.replace(/\n+/g, "\n");
    const firstPara = compactBody.split("\n")[0] || "";

    // 提取发布日期（优先 meta，其次页面正文时间）
    let resolvedPublishDate = publishDate;
    if (!resolvedPublishDate) {
      const dtMatch = html.match(/(\d{4}-\d{2}-\d{2})\s+\d{2}:\d{2}/);
      if (dtMatch) resolvedPublishDate = dtMatch[1];
    }

    // 提取公告编号
    const { noticeNo, noticeKey } = extractNoticeNo(listTitle + "\n" + html);

    // 提取附件链接
    const attachments = [];
    const seenAttach = new Set();
    for (const am of bodyHtml.matchAll(/<a[^>]+href="([^"]+\.(?:pdf|docx?|wps))"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const aUrl = resolveUrl(am[1], sourceUrl);
      const aTitle = decodeHtmlEntities(am[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim() || "查看附件";
      if (!aUrl || seenAttach.has(aUrl)) continue;
      seenAttach.add(aUrl);
      attachments.push({ title: aTitle, url: aUrl });
    }
    const workArrangementAttachment = attachments.find(a => /工作安排|预约兑换/.test(a.title)) || null;

    // 判断是否为“年度发行计划”
    if (/普通纪念币发行计划|贵金属纪念币项目发行计划/.test(listTitle)) {
      const yearMatch = listTitle.match(/(\d{4})/);
      return {
        id: `plan-${channel}-${yearMatch ? yearMatch[1] : resolvedPublishDate}`,
        noticeNo: listTitle,
        name: listTitle,
        shortName: listTitle.replace(/普通纪念币/, ""),
        category: "plan",
        hasReservation: false,
        publishDate: resolvedPublishDate,
        issueDate: resolvedPublishDate,
        quotaPublishDate: "",
        reserveStart: "",
        reserveEnd: "",
        reserveTimeNote: "",
        verifyStart: "",
        verifyEnd: "",
        exchangeStart: "",
        exchangeEnd: "",
        denomination: "",
        material: "",
        diameter: "",
        issuanceVolume: "",
        limitPerPerson: "",
        idRequirement: "",
        summary: compactBody.slice(0, 320),
        bankMap: {},
        allBanks: [],
        sourceUrl,
        attachments,
        workArrangementUrl: "",
        parseStatus: "body-only",
        channel
      };
    }

    // 判断是否为“余量兑换工作安排”
    if (/余量兑换|剩余部分/.test(listTitle) || /发行剩余部分面向公众兑换/.test(firstPara)) {
      const startYm = compactBody.match(/(\d{4})\s*年\s*(\d{1,2})\s*月(?:(\d{1,2})\s*日)?起/);
      const startDate = startYm
        ? formatDateYmd(startYm[1], startYm[2], startYm[3] || 1)
        : resolvedPublishDate;
      const limitMatch = compactBody.match(/限额\s*(\d+\s*[枚张（()）]+)/);
      return {
        id: `surplus-${resolvedPublishDate || sourceUrl.slice(-16)}`,
        noticeNo: listTitle || "普通纪念币余量兑换工作安排",
        name: listTitle || "普通纪念币余量兑换工作安排",
        shortName: "普通纪念币余量兑换",
        category: "surplus",
        hasReservation: true,
        publishDate: resolvedPublishDate,
        issueDate: startDate,
        quotaPublishDate: "",
        reserveStart: "",
        reserveEnd: "",
        reserveTimeNote: "各地分行公布具体时间，先到先得",
        verifyStart: "",
        verifyEnd: "",
        exchangeStart: startDate,
        exchangeEnd: startDate,
        denomination: "多品种面额",
        material: "多品种",
        diameter: "",
        issuanceVolume: "各地剩余数量",
        limitPerPerson: limitMatch ? limitMatch[1].replace(/\s+/g, "") : "20枚（张）",
        idRequirement: "需二代身份证原件（可代办，最多 5 人）",
        summary: compactBody.slice(0, 360),
        bankMap: {},
        allBanks: [],
        sourceUrl,
        attachments,
        workArrangementUrl: "",
        parseStatus: "body-only",
        channel: "ordinary"
      };
    }

    // 常规纪念币发行公告解析
    const issueMatch = compactBody.match(/定于\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:起陆续)?发行([^。；\n]{4,60}?)(?:一套|一枚|1枚|，|。)/);
    const issueDate = issueMatch ? formatDateYmd(issueMatch[1], issueMatch[2], issueMatch[3]) : resolvedPublishDate;
    let coinName = issueMatch ? issueMatch[4].trim() : listTitle;
    coinName = coinName.replace(/(?:共\d+枚|一套|一枚|1枚)$/, "").trim();

    // 针对京剧艺术普通纪念币，补充行当子名称（生角/旦角/净角/丑角）
    if (/中国京剧艺术/.test(coinName) && !/[（(][生旦净丑]角[）)]/.test(coinName)) {
      const roleMatch = compactBody.match(/中国京剧艺术中([生旦净丑]角)形象/);
      if (roleMatch) {
        coinName += `（${roleMatch[1]}）`;
      }
    }

    const hasOrdinary = /普通纪念币|双色铜合金纪念币|纪念钞|预约兑换方式发行/.test(compactBody) || Boolean(workArrangementAttachment);
    const hasPrecious = /贵金属纪念币|金银纪念币|金质纪念币|银质纪念币|铂质纪念币/.test(compactBody);
    let category = channel === "precious" ? "precious" : "ordinary";
    if (hasOrdinary && hasPrecious) category = "both";
    else if (hasOrdinary) category = "ordinary";
    else if (hasPrecious) category = "precious";

    // 面额、直径、材质、发行数量（优先提取普通纪念币段落参数，贵金属则提取套数/规格概要）
    let denomination = "";
    let diameter = "";
    let material = "";
    let issuanceVolume = "";

    const denomMatches = [...compactBody.matchAll(/面额为?\s*([0-9一二三四五六七八九十百千万.]+\s*元)/g)].map(x => x[1].replace(/\s+/g, ""));
    if (denomMatches.length) {
      const uniq = [...new Set(denomMatches)];
      denomination = uniq.slice(0, 3).join(" / ") + (uniq.length > 3 ? " 等" : "");
    }
    const diamMatch = compactBody.match(/直径为?\s*([0-9.]+\s*毫米)/);
    if (diamMatch) diameter = diamMatch[1].replace(/\s+/g, "");

    const matMatch = compactBody.match(/材质为\s*([^，。；\n]{2,16})/);
    if (matMatch) {
      material = matMatch[1].trim();
    } else if (category === "precious") {
      const metals = [];
      if (/金质纪念币/.test(compactBody)) metals.push("金");
      if (/银质纪念币/.test(compactBody)) metals.push("银");
      if (/铂质纪念币/.test(compactBody)) metals.push("铂");
      if (metals.length) material = metals.join("、") + "质";
    }

    const volMatches = [...compactBody.matchAll(/(?:最大)?发行数量为?\s*([0-9万亿.]+\s*[枚张])/g)].map(x => x[1].replace(/\s+/g, ""));
    if (volMatches.length) {
      issuanceVolume = [...new Set(volMatches)].slice(0, 2).join(" / ");
    } else {
      const countMatch = compactBody.match(/共\s*(\d+)\s*枚/);
      if (countMatch) issuanceVolume = `全套共 ${countMatch[1]} 枚`;
    }

    // 构建唯一去重 ID（同名公告在普通/贵金属两栏都有时自动合并去重）
    const urlIdMatch = sourceUrl.match(/\/(\d+)\/index\.html$/);
    const id = noticeKey || `pbc-${urlIdMatch ? urlIdMatch[1] : resolvedPublishDate}`;

    return {
      id,
      noticeNo: noticeNo || listTitle,
      name: coinName || noticeNo || listTitle,
      shortName: buildShortName(coinName || listTitle),
      category,
      hasReservation: hasOrdinary,
      publishDate: resolvedPublishDate,
      issueDate,
      quotaPublishDate: "",
      reserveStart: "",
      reserveEnd: "",
      reserveTimeNote: "",
      verifyStart: "",
      verifyEnd: "",
      exchangeStart: "",
      exchangeEnd: "",
      denomination,
      material,
      diameter,
      issuanceVolume,
      limitPerPerson: "",
      idRequirement: "",
      summary: firstPara.slice(0, 320),
      bankMap: {},
      allBanks: category === "precious" ? ["中国金币网"] : [],
      sourceUrl,
      attachments,
      workArrangementUrl: workArrangementAttachment?.url || "",
      parseStatus: workArrangementAttachment ? "pending-attachment" : "body-only",
      channel
    };
  }

  function mergeWorkArrangement(item, workInfo, extractOk) {
    if (!item) return item;
    if (!workInfo) {
      return {
        ...item,
        parseStatus: item.workArrangementUrl
          ? (extractOk ? "body-only" : "attachment-fallback")
          : item.parseStatus
      };
    }
    const merged = {
      ...item,
      quotaPublishDate: workInfo.quotaPublishDate || item.quotaPublishDate,
      reserveStart: workInfo.reserveStart || item.reserveStart,
      reserveEnd: workInfo.reserveEnd || item.reserveEnd,
      reserveTimeNote: workInfo.reserveTimeNote || item.reserveTimeNote,
      verifyStart: workInfo.verifyStart || item.verifyStart,
      verifyEnd: workInfo.verifyEnd || item.verifyEnd,
      exchangeStart: workInfo.exchangeStart || item.exchangeStart,
      exchangeEnd: workInfo.exchangeEnd || item.exchangeEnd,
      limitPerPerson: workInfo.limitPerPerson || item.limitPerPerson,
      idRequirement: workInfo.idRequirement || item.idRequirement,
      bankMap: Object.keys(workInfo.bankMap || {}).length ? workInfo.bankMap : item.bankMap,
      allBanks: workInfo.allBanks?.length ? workInfo.allBanks : item.allBanks,
      parseStatus: (workInfo.reserveStart || workInfo.exchangeStart) ? "full" : "attachment-fallback"
    };
    return withBankSchedule(merged);
  }

  // 把纪念币条目展开为日历上的多阶段日程（预约期 / 核实期 / 兑换期 / 发行日 / 余量兑换）
  function buildCalendarEvents(items) {
    const events = [];
    for (const item of items || []) {
      if (!item || item.category === "plan") continue;
      if (item.category === "surplus") {
        if (item.exchangeStart) {
          events.push({
            id: `${item.id}:surplus`,
            coinId: item.id,
            type: "surplus",
            typeLabel: "余量兑换启动",
            title: `${item.shortName}`,
            start: item.exchangeStart,
            end: item.exchangeEnd || item.exchangeStart,
            category: item.category,
            coin: item
          });
        }
        continue;
      }

      if (item.reserveStart) {
        events.push({
          id: `${item.id}:reserve`,
          coinId: item.id,
          type: "reserve",
          typeLabel: "预约期",
          title: `预约 · ${item.shortName}`,
          start: item.reserveStart,
          end: item.reserveEnd || item.reserveStart,
          category: item.category,
          coin: item
        });
      }
      if (item.verifyStart) {
        events.push({
          id: `${item.id}:verify`,
          coinId: item.id,
          type: "verify",
          typeLabel: "核实期",
          title: `核实 · ${item.shortName}`,
          start: item.verifyStart,
          end: item.verifyEnd || item.verifyStart,
          category: item.category,
          coin: item
        });
      }
      if (item.exchangeStart) {
        events.push({
          id: `${item.id}:exchange`,
          coinId: item.id,
          type: "exchange",
          typeLabel: "兑换期",
          title: `兑换 · ${item.shortName}`,
          start: item.exchangeStart,
          end: item.exchangeEnd || item.exchangeStart,
          category: item.category,
          coin: item
        });
      }
      // 发行日：若与兑换开始日不同，或属于无预约期的贵金属/降级条目，则在日历标注发行日
      if (item.issueDate && item.issueDate !== item.exchangeStart) {
        events.push({
          id: `${item.id}:issue`,
          coinId: item.id,
          type: "issue",
          typeLabel: "发行日",
          title: `发行 · ${item.shortName}`,
          start: item.issueDate,
          end: item.issueDate,
          category: item.category,
          coin: item
        });
      }
    }
    return events;
  }

  function escapeIcsText(str) {
    return String(str || "")
      .replace(/\\/g, "\\\\")
      .replace(/\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  }

  function ymdToIcsDate(ymd) {
    return String(ymd || "").replace(/-/g, "");
  }

  function generateCoinIcs(items, options) {
    const province = options?.province || "";
    const events = buildCalendarEvents(items);
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//QuietPlay//China Commemorative Coin Calendar//ZH",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:中国纪念币发行与预约日历",
      "X-WR-TIMEZONE:Asia/Shanghai"
    ];

    for (const ev of events) {
      const coin = ev.coin;
      const dtStart = ymdToIcsDate(ev.start);
      // RFC 5545 全天事件 DTEND 为结束日的次日
      const dtEnd = ymdToIcsDate(addDaysYmd(ev.end || ev.start, 1));
      if (!dtStart || !dtEnd) continue;

      const descParts = [];
      if (coin.noticeNo) descParts.push(`公告：${coin.noticeNo}`);
      if (coin.denomination) descParts.push(`面额：${coin.denomination}`);
      if (coin.issuanceVolume) descParts.push(`发行量：${coin.issuanceVolume}`);
      if (coin.limitPerPerson) descParts.push(`每人限额：${coin.limitPerPerson}`);
      if (ev.type === "reserve" && coin.reserveTimeNote) {
        descParts.push(`预约时段提示：${coin.reserveTimeNote}`);
      }
      if (province && coin.bankMap?.[province]?.length) {
        descParts.push(`${province}承办银行：${coin.bankMap[province].join("、")}`);
      }
      if (coin.sourceUrl) descParts.push(`央行原文：${coin.sourceUrl}`);

      const summary = `【${ev.typeLabel}】${coin.name}`;
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${ev.id}@quiet-play-coins`);
      lines.push(`DTSTAMP:${stamp}`);
      lines.push(`DTSTART;VALUE=DATE:${dtStart}`);
      lines.push(`DTEND;VALUE=DATE:${dtEnd}`);
      lines.push(`SUMMARY:${escapeIcsText(summary)}`);
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`);
      if (coin.sourceUrl) lines.push(`URL:${coin.sourceUrl}`);
      // 预约期默认附加提前 1 天提醒
      if (ev.type === "reserve") {
        lines.push("BEGIN:VALARM");
        lines.push("ACTION:DISPLAY");
        lines.push(`DESCRIPTION:${escapeIcsText(`明天开启预约：${coin.name}`)}`);
        lines.push("TRIGGER:-P1D");
        lines.push("END:VALARM");
      }
      lines.push("END:VEVENT");
    }

    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  }

  const api = {
    PBC_ORIGIN,
    PBC_CHANNELS,
    PBC_PROVINCES,
    BANK_OFFICIAL_LINKS,
    newYear2027,
    withBankSchedule,
    reservationBadge,
    formatDateYmd,
    addDaysYmd,
    todayYmd,
    diffDaysYmd,
    parseListPage,
    parseAnnouncementHtml,
    parseWorkArrangement,
    mergeWorkArrangement,
    buildCalendarEvents,
    generateCoinIcs
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.coinParser = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
