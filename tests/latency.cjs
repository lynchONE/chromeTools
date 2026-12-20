const assert = require("node:assert/strict");
const core = require("../latency-core.js");
const cfg = core.config({ keywords: "东京， ARM ,arm", exclude: "月抛", enabled: true, probes: ["中国电信"] });
assert.deepEqual(cfg.keywords, ["东京", "arm"]);
for (const [n, sizes] of [[1, [1]], [10, [10]], [11, [10, 1]], [20, [10, 10]], [23, [10, 10, 3]]]) {
  const lines = core.probes.slice(0, n);
  assert.deepEqual(core.batches(lines).map(part => part.length), sizes);
  assert.deepEqual(core.batches(lines).flat(), lines);
}
assert(core.matches({ name: "jp", tags: "ARM" }, cfg));
assert(!core.matches({ name: "东京月抛" }, cfg));
assert(!core.matches({ name: "新加坡" }, cfg));
assert.throws(() => core.config({ keywords: " , " }), /关键词/);
assert.equal(core.config({ ...cfg, limit: 1 }).limit, undefined, "忽略旧版机器上限");
assert.equal(core.priceLabel({ price: 0.29, monthly: true }), "$0.29/月起");
assert.equal(core.priceLabel({ price: null }), "未标价");
const machine = { region: "JP", seller: "#ab123456", name: "东京 #1 & /?试用" };
const buy = new URL(core.purchaseUrl({ ...machine, machineId: "abc-123" }));
assert.equal(buy.origin + buy.pathname, core.url);
assert.equal(buy.searchParams.get("machine_id"), "abc-123");
assert.equal(buy.searchParams.get("region"), "JP");
assert.deepEqual(JSON.parse(decodeURIComponent(buy.hash.slice("#qp-buy=".length))), [machine.seller, machine.name]);
assert.equal(new URL(core.purchaseUrl(machine)).searchParams.has("machine_id"), false);
for (const invalid of [{ concurrency: 5 }, { probes: [] }, { retries: 3 }, { timeout: 1 },
  { times: ["19:00", "08:00", "20:00"] }]) assert.throws(() => core.config({ ...cfg, ...invalid }));
const at = t => Date.parse("2026-12-14T" + t + ":00+08:00");
for (const [i, time] of cfg.times.entries()) {
  const plan = core.schedule(cfg, "", at(time));
  assert.equal(plan.due, "2026-12-14/" + i);
  assert.equal(core.schedule(cfg, plan.due, at(time)).due, "");
  assert.equal(plan.next, i === 2 ? at("08:00") + core.dayMs : at(cfg.times[i + 1]));
}
assert.equal(core.schedule(cfg, "", at("08:40")).index, 0);
assert.equal(core.schedule(cfg, "", at("10:00")).due, "");
assert.equal(core.schedule(cfg, "", at("07:58")).next, at("08:00"));
assert.deepEqual(core.schedule({ ...cfg, enabled: false }), {});
assert.deepEqual(core.reading("252.8ms (丢包 20%)"), { ms: 252.8, loss: 20 });
assert.deepEqual(core.reading("46.9ms"), { ms: 46.9, loss: 0 });
assert.equal(core.reading("请求超时"), null);
assert.equal(core.reading("0 ms (丢包 100%)"), null);

const records = [];
for (const [id, readings] of Object.entries({ 稳定: [50, 50, 50], 波动: [5, 45, 100], 失败: [null, null, null],
  丢包: [50, null, 50], 单样本: [50], 更快: [40, 40, 40] })) {
  readings.forEach((ms, slot) => records.push({ host: { name: "东京" + id, id }, at: at(cfg.times[slot]), slot,
    values: { 中国电信: ms === null ? null : { ms, loss: 0 }, 中国联通: { ms: 230, loss: 0 } } }));
}
const now = at("22:00");
const ranked = core.rank(records, cfg, { now });
assert.deepEqual(ranked.slice(0, 2).map(r => r.id), ["更快", "稳定"]);
assert.equal(ranked.at(-1).score, null);
assert.equal(ranked.find(r => r.id === "丢包").loss.toFixed(1), "33.3");
assert.equal(ranked[0].slots[2].ms, 40);
assert.equal(core.rank(records, cfg, { now: now + 7 * core.dayMs }).length, 0);
const both = core.rank(records, { ...cfg, probes: ["中国电信", "中国联通"] }, { now });
assert.equal(both.find(r => r.id === "稳定").jitter, 0, "不同线路固有时差不计为抖动");
assert.equal(core.rank(records, cfg, { now, probe: "东京" }).length, 0);
const repriced = [0.29, 0.16].map((price, i) => ({
  ...records[0], host: { ...records[0].host, price, machineId: "id-" + i,
    plans: [{ name: "小杯", fee: "$" + price + "/月", traffic: i ? "1T" : "500G" }] }, at: now - 1000 + i
}));
assert.equal(core.rank(repriced, cfg, { now })[0].machineId, "id-1");
assert.equal(core.rank(repriced.reverse(), cfg, { now })[0].price, 0.16);
assert.equal(core.rank(repriced, cfg, { now })[0].plans[0].traffic, "1T");
const requested = ["中国电信", "中国联通", "中国移动"];
const incomplete = { ...records[0], requested, values: { 中国电信: { ms: 38, loss: 0 }, 中国联通: null } };
const [partial] = core.rank([incomplete], { ...cfg, probes: requested }, { now });
assert.equal(partial.loss, 50, "未发起的线路不计算丢包");
assert.deepEqual(partial.stats.map(s => s.total), [1, 1, 0]);
assert.equal(core.rank([incomplete], cfg, { now, probe: "中国移动" }).length, 0);
assert.deepEqual(core.trend(partial), [{ at: incomplete.at, ms: 38, loss: 50 }]);
const samples = [
  { ...incomplete, at: now, values: { 中国电信: { ms: 50, loss: 20 }, 中国联通: { ms: 30, loss: 0 } } },
  { ...incomplete, at: now - 1000, values: { 中国电信: null, 中国联通: null } },
  { ...incomplete, at: now - 2 * core.dayMs }
];
const [combined] = core.rank(samples, { ...cfg, probes: requested }, { now, days: 1 });
assert.deepEqual(core.trend(combined), [
  { at: now - 1000, ms: null, loss: 100 }, { at: now, ms: 40, loss: 10 }
]);
const [single] = core.rank(samples, cfg, { now, probe: "中国联通" });
assert.deepEqual(core.trend(single).at(-1), { at: now, ms: 30, loss: 0 });
assert.deepEqual(core.trend(ranked.find(r => r.id === "单样本")), [{ at: at("08:00"), ms: 50, loss: 0 }]);
console.log("关键词、定时补测、线路解析、稳定性及失败样本排序测试通过");
