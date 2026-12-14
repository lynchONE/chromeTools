const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const core = require("../latency-core.js");
const service = fs.readFileSync(require.resolve("../latency-service.js"), "utf8");

// 模拟扩展消息和标签页，批量任务不访问真实站点。
async function simulate(blocked) {
  const { keys } = core;
  const db = {}, pages = new Map(), started = [], attempts = [];
  let listener, finish, next = 0, peak = 0;
  const done = new Promise(resolve => { finish = resolve; });
  const event = { addListener() {} };
  const chrome = {
    runtime: { onStartup: event, onInstalled: event, getURL: s => s, onMessage: { addListener(fn) { listener = fn; } } },
    alarms: { onAlarm: event, clear() {} },
    storage: { local: {
      async get(key) { return { [key]: db[key] }; },
      async set(data) {
        Object.assign(db, structuredClone(data));
        if (db[keys.run]?.running === false) finish();
      }
    } },
    tabs: {
      async create({ url }) {
        const tab = { id: ++next, status: "complete", url };
        pages.set(tab.id, tab);
        peak = Math.max(peak, pages.size);
        return tab;
      },
      async get(id) { return pages.get(id); },
      async remove(id) { pages.delete(id); },
      async sendMessage(id, msg) {
        if (msg.type.endsWith("-ready")) return true;
        if (msg.action === "regions") return { codes: ["JP", "SG"] };
        if (msg.action === "discover") return { hosts: Array.from({ length: 19 }, (_, i) => ({
          id: msg.code + i, region: msg.code, name: "ARM" + i, seller: "#12345678"
        })) };
        const host = msg.host.id;
        assert.equal(db[keys.run].total, 38);
        attempts.push(host);
        if (blocked) return { error: "站点限流", fatal: true, started: false };
        if (host === "JP0" && attempts.filter(x => x === host).length === 1) {
          return { error: "面板加载失败", started: false };
        }
        if (host === "JP1") return { error: "无法确认机器", started: false };
        if (host === "JP2") return { skip: "同名机器" };
        started.push(host);
        if (host === "JP3") return { error: "选择已改变", started: true };
        return { values: { 中国电信: { ms: 52, loss: 0 } } };
      }
    }
  };
  vm.runInNewContext(service, {
    chrome, latencyCore: core, crypto: require("node:crypto"), console,
    setInterval, clearInterval, clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, ms === 1000 ? 0 : ms)
  });
  const timer = setTimeout(() => { throw new Error("队列未结束"); }, 5000);
  const cfg = { keywords: "arm,m", limit: 1, probes: ["中国电信"], interval: 1, concurrency: 4 };
  const res = await new Promise(resolve => listener({ type: "quiet-play:latency", action: "run", config: cfg },
    { url: "latency.html" }, resolve));
  assert(res.ok);
  await done;
  clearTimeout(timer);
  const state = db[keys.run];
  assert.equal(pages.size, 0);
  if (blocked) {
    assert.equal(state.error, true);
    assert.match(state.message, /限流/);
    assert.equal(state.retried, 0);
    assert(attempts.length <= 4);
    return;
  }
  assert.equal(peak, 4);
  assert.equal(state.total, 38);
  assert.equal(state.done, 38);
  assert.equal(state.success, 35);
  assert.equal(state.skipped, 1);
  assert.equal(state.retried, 2);
  assert.equal(db[keys.history].length, 35);
  assert.equal(started.length, 36);
  assert.equal(new Set(started).size, started.length);
  assert(started.includes("SG18"));
}

simulate(false).then(() => simulate(true)).then(() => {
  console.log("38 台去重、四路并发、故障隔离、启动重试、防重复测试与限流停止均通过");
}).catch(error => { console.error(error); process.exitCode = 1; });
