/* 独角鲸云延迟榜。页面、后台和部署页共用同一套匹配与统计规则。 */
const latencyCore = (() => {
  const url = "https://dash.fuckip.me/deploy";
  const keys = { config: "quiet-play:latency:config", run: "quiet-play:latency:run",
    history: "quiet-play:latency:history", slot: "quiet-play:latency:slot" };
  const groups = {
    国内三网: ["中国电信", "中国联通", "中国移动"],
    亚洲: ["香港", "台北", "东京", "大阪", "首尔", "新加坡", "孟买"],
    美洲: ["洛杉矶", "圣何塞", "西雅图", "芝加哥", "纽约", "多伦多", "圣保罗"],
    欧洲: ["法兰克福", "伦敦", "阿姆斯特丹", "巴黎", "莫斯科"],
    大洋洲: ["悉尼"]
  };
  const probes = Object.values(groups).flat();
  // 部署页选中第 11 条时会自动移除最早选中的线路。
  const batchSize = 10;
  function batches(lines) {
    const parts = [];
    for (let i = 0; i < lines.length; i += batchSize) parts.push(lines.slice(i, i + batchSize));
    return parts;
  }
  const defaults = {
    keywords: [], exclude: [], probes: groups.国内三网, enabled: false,
    times: ["08:00", "12:30", "20:00"], retries: 1, concurrency: 2,
    timeout: 45, interval: 3, weight: 60
  };
  const dayMs = 86400000;
  const clean = s => String(s || "").normalize("NFKC").trim().toLowerCase();
  const words = input => [...new Set(String(input || "").split(/[,，、;\n；]+/).map(clean).filter(Boolean))];
  function config(raw = {}) {
    const s = { ...defaults, ...raw };
    const keywords = words(s.keywords), exclude = words(s.exclude);
    if (!keywords.length) throw new Error("请先填写至少一个机器关键词，不会全站测试。");
    if (keywords.length > 12 || exclude.length > 12 || [...keywords, ...exclude].some(w => w.length > 50)) {
      throw new Error("包含和排除关键词各最多 12 个，每个不超过 50 个字符。");
    }
    const selected = probes.filter(p => s.probes?.includes(p));
    if (!selected.length) throw new Error("至少选择一条测试线路。");
    if (s.times?.length !== 3 || !s.times.every((t, i) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)
      && (!i || t > s.times[i - 1]))) throw new Error("请按早、中、晚顺序设置三个不同的测试时刻。");
    const result = { keywords, exclude, probes: selected, times: s.times, enabled: s.enabled === true };
    for (const [key, label, min, max] of [
      ["retries", "启动重试次数", 0, 2], ["concurrency", "并发数", 1, 4],
      ["timeout", "测试超时", 10, 120], ["interval", "间隔", 1, 60], ["weight", "延迟权重", 10, 90]
    ]) {
      const n = Number(s[key]);
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(label + "应为 " + min + " 至 " + max + " 的整数。");
      result[key] = n;
    }
    return result;
  }

  function matches(host, cfg) {
    const text = clean(host.name + " " + (host.tags || ""));
    return cfg.keywords.some(k => text.includes(k)) && !cfg.exclude.some(k => text.includes(k));
  }

  function clock(at = Date.now()) {
    const iso = new Date(at + 8 * 3600000).toISOString();
    return { day: iso.slice(0, 10), time: iso.slice(11, 16) };
  }

  // 只在计划时刻后一小时内补跑最近一档，不把错过的早测记成晚测。
  function schedule(cfg, last, now = Date.now()) {
    if (!cfg?.enabled) return {};
    const day = clock(now).day;
    const times = cfg.times.map(t => Date.parse(day + "T" + t + ":00+08:00"));
    const index = times.findLastIndex(t => t <= now);
    const slot = day + "/" + index;
    const due = index >= 0 && now - times[index] < 3600000 && slot !== last;
    return { next: times[index + 1] || times[0] + dayMs, due: due ? slot : "", index };
  }

  function reading(text) {
    const match = String(text).match(/(\d+(?:\.\d+)?)\s*(?:ms|毫秒)/i);
    const loss = Number(String(text).match(/丢包(?:率)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%/)?.[1] || 0);
    if (!match || loss >= 100 || !Number.isFinite(+match[1])) return null;
    return { ms: Number(match[1]), loss };
  }

  const mean = values => values.reduce((sum, n) => sum + n, 0) / values.length;
  function priceLabel(host) {
    if (!Number.isFinite(host.price)) return "未标价";
    return "$" + host.price.toFixed(2) + (host.monthly ? "/月起" : " 起");
  }

  function purchaseUrl(host) {
    const target = new URL(url);
    target.searchParams.set("region", host.region);
    if (host.machineId) target.searchParams.set("machine_id", host.machineId);
    // 旧记录没有站内机器编号。将核对信息放在片段中，不发给站点。
    target.hash = "qp-buy=" + encodeURIComponent(JSON.stringify([host.seller, host.name]));
    return target.href;
  }

  function purchaseLink(host) {
    const link = document.createElement("a");
    link.href = purchaseUrl(host);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "购买 ↗";
    link.title = "购买 " + host.name + " · " + host.region + " · " + host.seller;
    link.setAttribute("aria-label", link.title);
    return link;
  }

  // 按当前榜单的线路逐次汇总。未发起的线路不计丢包，全部失败时延迟留空。
  function trend(row) {
    return row.records.map(({ at, values }) => {
      const tested = row.stats.map(s => values[s.line]).filter(v => v !== undefined);
      const success = tested.filter(Boolean);
      return {
        at,
        ms: success.length ? mean(success.map(v => v.ms)) : null,
        loss: tested.length ? mean(tested.map(v => v?.loss ?? 100)) : null
      };
    }).sort((a, b) => a.at - b.at);
  }

  function rank(records, cfg, { days = 7, probe = "", now = Date.now() } = {}) {
    const firstDay = clock(now - (days - 1) * dayMs).day;
    const hosts = new Map();
    const lines = probe ? [probe] : cfg.probes;
    for (const rec of records) {
      if (clock(rec.at).day < firstDay || !matches(rec.host, cfg)) continue;
      // 综合榜只比较使用同一组线路的测试，单线路榜可跨配置比较。
      if (!lines.every(p => Object.hasOwn(rec.values, p) || rec.requested?.includes(p))) continue;
      const id = rec.host.id;
      const host = hosts.get(id) || { ...rec.host, records: [] };
      if (!host.records.length || rec.at >= host.latest) {
        host.latest = rec.at;
        host.price = rec.host.price;
        host.monthly = rec.host.monthly;
        host.plans = rec.host.plans;
        host.plansAt = rec.host.plansAt;
        host.regionName = rec.host.regionName;
        host.machineId = rec.host.machineId;
      }
      host.records.push(rec);
      hosts.set(id, host);
    }
    const rows = [];
    for (const host of hosts.values()) {
      const stats = lines.map(line => {
        // 未启动的批次不算网络丢包。已发出但超时的线路用 null 表示。
        const readings = host.records.filter(r => Object.hasOwn(r.values, line)).map(r => r.values[line]);
        const ok = readings.filter(Boolean);
        const ms = ok.length ? mean(ok.map(x => x.ms)) : null;
        const variation = ok.length >= 2 ? Math.sqrt(mean(ok.map(x => (x.ms - ms) ** 2))) : null;
        const loss = readings.length ? mean(readings.map(x => x?.loss ?? 100)) : null;
        return { line, ms, variation, loss, success: ok.length, total: readings.length };
      });
      const valid = stats.filter(x => x.ms !== null);
      const repeated = valid.filter(x => x.variation !== null);
      const ms = valid.length ? mean(valid.map(x => x.ms)) : null;
      const jitter = repeated.length ? mean(repeated.map(x => x.variation)) : null;
      const tested = stats.filter(x => x.total);
      if (!tested.length) continue;
      const loss = mean(tested.map(x => x.loss));
      const weight = cfg.weight / 100;
      // 每条线路等权，单样本只给临时稳定度，未返回结果按整条丢失计。
      const stability = (100 - loss) * (jitter === null ? 0.5 : 40 / (40 + jitter));
      const score = ms === null ? null : (weight * 10000 / (100 + ms) + (1 - weight) * stability) * (valid.length / lines.length);
      const slots = [0, 1, 2, -1].map(slot => {
        const samples = host.records.filter(r => r.slot === slot);
        const values = samples.flatMap(r => lines.map(p => r.values[p]?.ms)).filter(Number.isFinite);
        return { count: samples.length, ms: values.length ? mean(values) : null };
      });
      rows.push({ ...host, stats, ms, jitter, loss, score, slots });
    }
    return rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.loss - b.loss ||
      b.records.length - a.records.length || a.name.localeCompare(b.name, "zh-CN"));
  }
  return { url, keys, groups, probes, batchSize, batches, defaults, dayMs, config, matches, clean, clock, schedule, reading, rank, trend, priceLabel, purchaseUrl, purchaseLink };
})();
if (typeof module !== "undefined") module.exports = latencyCore;
