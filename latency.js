(() => {
  const core = latencyCore;
  const { keys, defaults } = core;
  const $ = id => document.getElementById(id);
  const form = $("settings");
  const fields = form.elements;
  const times = ["early", "noon", "late"];
  const numbers = ["retries", "concurrency", "interval", "timeout", "weight"];
  const slots = ["早上", "中午", "晚上"];
  let cfg = defaults, records = [], run, lines, toastTimer;
  const expanded = new Set();
  const when = at => core.clock(at).day.slice(5) + " " + core.clock(at).time;
  const decimal = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const ms = n => n === null ? "—" : decimal.format(n) + " ms";
  const pct = n => n === null ? "—" : n.toFixed(1) + "%";

  function add(parent, tag, label, className) {
    const el = document.createElement(tag);
    if (label !== undefined) el.textContent = label;
    if (className) el.className = className;
    parent.append(el);
    return el;
  }

  function toast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3600);
  }

  function drawLines() {
    $("picked").replaceChildren();
    for (const p of lines) add($("picked"), "span", p);
    const batches = core.batches(lines);
    $("batch-note").hidden = batches.length <= 1;
    $("batch-note").textContent = "每台分 " + batches.length + " 批测试，每批最多 " + core.batchSize + " 条，合并为一条记录。";
  }
  function drawWeight() {
    $("weights").textContent = "延迟 " + fields.weight.value + "% · 稳定 " + (100 - fields.weight.value) + "%";
  }

  function fill() {
    fields.keywords.value = cfg.keywords.join("，");
    fields.exclude.value = cfg.exclude.join("，");
    fields.enabled.checked = cfg.enabled;
    times.forEach((name, i) => { fields[name].value = cfg.times[i]; });
    for (const name of numbers) fields[name].value = cfg[name];
    lines = cfg.probes;
    drawLines();
    drawWeight();
    const old = $("probe").value;
    $("probe").replaceChildren(new Option("全部已选线路", ""));
    for (const p of lines) $("probe").add(new Option(p, p));
    if (lines.includes(old)) $("probe").value = old;
    $("schedule").textContent = cfg.enabled ? "北京时间 · 每天 " + cfg.times.join(" / ") : "手动测试 · 自动计划未开启";
  }

  function readConfig() {
    return core.config({
      keywords: fields.keywords.value, exclude: fields.exclude.value, enabled: fields.enabled.checked,
      times: times.map(name => fields[name].value), probes: lines,
      ...Object.fromEntries(numbers.map(n => [n, fields[n].value]))
    });
  }

  function drawRun() {
    const busy = !!run?.running;
    $("fields").disabled = busy;
    $("run").hidden = $("preview").hidden = busy;
    $("stop").hidden = !busy;
    $("status").classList.toggle("error", !!run?.error);
    $("status").textContent = run?.message || "尚未开始测试";
    $("metrics").hidden = !run;
    if (run) {
      $("total-label").textContent = run.scanning || run.incomplete ? "已发现" : "匹配总数";
      for (const key of ["total", "done", "success", "skipped"]) $(key).textContent = run[key];
      $("failed").textContent = run.done - run.success - run.skipped;
      $("failed").classList.toggle("issue", run.done > run.success + run.skipped);
    }
    $("meta").textContent = run ? [
      when(run.at), run.preview ? "预览" : (slots[run.slot] || "手动"),
      run.total && !run.preview && !run.scanning ? run.done + " / " + run.total + " 台" : "",
      run.retried ? "启动重试 " + run.retried + " 次" : "",
      run.finished ? "用时 " + Math.ceil((run.finished - run.at) / 1000) + " 秒" : ""
    ].filter(Boolean).join(" · ") : "仅使用部署页内置的「测试延迟」，无需填写账号密码。";
    $("progress").hidden = !busy;
    if (run?.total && !run.scanning) {
      $("progress").max = run.total;
      $("progress").value = run.done;
    } else $("progress").removeAttribute("value");
    const active = busy ? run.hosts.flatMap((host, i) => {
      const status = run.outcomes?.[i];
      return status?.startsWith("测试中") ? [host.name + " " + status] : [];
    }) : [];
    $("active-hosts").hidden = !active.length;
    $("active-hosts").textContent = active.join("　·　");
    $("warning").hidden = !run?.issues.length;
    $("warning").textContent = (run?.incomplete ? "部分地区读取失败，匹配数可能不完整。 " : "") + (run?.issues.at(-1) || "");
    $("matched").hidden = !run?.total && !run?.issues.length;
    $("hosts").replaceChildren();
    if (run) {
      $("matched").querySelector("summary").textContent = "匹配清单 · " + run.total + " 台" +
        (run.issues.length ? " · " + run.issues.length + " 项提示" : "");
      for (const issue of run.issues) add($("hosts"), "div", issue, "issue");
      run.hosts.forEach((host, i) => {
        const state = run.preview ? "匹配" : run.outcomes?.[i] || (busy ? "待测" : "未测");
        add($("hosts"), "div", [state, host.regionName || host.region, host.name, host.seller, core.priceLabel(host)].join(" · "));
      });
    }
  }

  function drawTable() {
    const rows = core.rank(records, cfg, { days: Number($("period").value), probe: $("probe").value });
    $("count").textContent = rows.length + " 台";
    $("empty").hidden = !!rows.length;
    $("table-wrap").hidden = !rows.length;
    $("empty").querySelector("h3").textContent = records.length ? "当前范围暂无样本" : "等待第一轮测速";
    $("empty").querySelector("p").textContent = records.length ? "试试其他线路或统计周期。" : "填写关键词并预览匹配的机器，再点击「测试全部匹配」。";
    const body = $("ranking");
    body.replaceChildren();
    rows.forEach((row, i) => {
      const tr = add(body, "tr", undefined, "summary-row");
      add(add(tr, "td"), "b", row.score === null ? "—" : i + 1);
      const machine = add(tr, "td");
      const toggle = add(machine, "button", row.name, "text");
      add(machine, "small", (row.regionName || row.region) + " · " + row.seller);
      const price = add(tr, "td");
      add(price, "span", core.priceLabel(row), "price");
      price.append(core.purchaseLink(row));
      add(tr, "td", ms(row.ms));
      add(tr, "td", row.jitter === null ? (row.ms === null ? "—" : "样本不足") : ms(row.jitter));
      add(tr, "td", pct(row.loss));
      add(tr, "td", row.records.length);
      add(tr, "td", row.score === null ? "失败" : row.score.toFixed(1), "score");
      const lineCell = add(add(body, "tr", undefined, "line-row"), "td");
      lineCell.colSpan = tr.cells.length;
      const grid = add(lineCell, "div", undefined, "line-grid");
      for (const s of row.stats) {
        const chip = add(grid, "div", undefined, "reading");
        add(chip, "span", s.line);
        add(chip, "strong", !s.total ? "未测" : s.ms === null ? "失败" : ms(s.ms));
        chip.dataset.tone = !s.total ? "missing" : s.ms === null ? "failed" : s.ms < 100 ? "fast" : s.ms >= 200 ? "slow" : "normal";
        chip.title = "丢包 " + pct(s.loss) + " · 成功 " + s.success + "/" + s.total;
      }
      const extra = add(body, "tr", undefined, "breakdown");
      function expand(open) {
        extra.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        if (open && !extra.cells.length) {
          const cell = add(extra, "td");
          cell.colSpan = tr.cells.length;
          drawHistory(cell, row);
        }
      }
      expand(expanded.has(row.id));
      toggle.onclick = () => {
        if (extra.hidden) expanded.add(row.id);
        else expanded.delete(row.id);
        expand(expanded.has(row.id));
      };
    });
  }

  // 批量测速时只为已展开的机器生成明细，减少榜单刷新开销。
  function drawHistory(cell, row) {
    add(cell, "strong", row.slots.map((s, index) => (slots[index] || "手动") + " " +
      (s.count ? (s.ms === null ? "失败" : ms(s.ms)) : "未测")).join("　"));
    for (const s of row.stats) {
      add(cell, "p", s.line + "　均值 " + ms(s.ms) + "　波动 " + ms(s.variation) + "　丢包 " +
        pct(s.loss) + "　成功 " + s.success + "/" + s.total);
    }
    const history = add(cell, "details");
    add(history, "summary", "查看逐次记录");
    for (const item of [...row.records].reverse()) {
      add(history, "p", when(item.at) + " " + (slots[item.slot] || "手动") + "　" +
        row.stats.map(({ line }) => {
          const v = item.values[line];
          return line + " " + (v === undefined ? "未测" : v ? ms(v.ms) + " / 丢包 " + pct(v.loss) : "失败");
        }).join("　"));
    }
  }

  async function send(action, config) {
    const res = await chrome.runtime.sendMessage({ type: "quiet-play:latency", action, config });
    if (!res?.ok) throw new Error(res?.error || "后台未响应，请重新加载扩展。");
  }

  async function submit(action) {
    if (!form.reportValidity()) return;
    try {
      const next = readConfig();
      if (action === "save") {
        await send("save", next);
        toast("配置已保存。");
      } else if (action === "preview") {
        await send("preview", next);
      } else {
        // 手动测试不会悄悄打开或关闭定时任务。
        if (next.enabled !== cfg.enabled || next.times.join() !== cfg.times.join()) {
          throw new Error("定时设置有变更，请先保存配置。");
        }
        await send("save", next);
        await send(action, next);
      }
    } catch (e) { toast(e.message); }
  }

  for (const [name, names] of Object.entries(core.groups)) {
    add($("line-list"), "h3", name);
    for (const line of names) {
      const label = add($("line-list"), "label");
      const input = add(label, "input");
      input.type = "checkbox";
      input.value = line;
      label.append(line);
    }
  }
  const boxes = [...$("line-list").querySelectorAll("input")];
  const checked = () => boxes.filter(b => b.checked).map(b => b.value);
  function count() {
    const lines = checked();
    $("line-count").textContent = "已选 " + lines.length + " 条" +
      (lines.length > core.batchSize ? " · 分 " + core.batches(lines).length + " 批" : "");
    $("confirm").disabled = !lines.length;
  }
  function select(names) {
    boxes.forEach(b => { b.checked = names.includes(b.value); });
    count();
  }
  $("choose").onclick = () => { select(lines); $("lines").showModal(); };
  $("line-list").onchange = count;
  $("domestic").onclick = () => select(core.groups.国内三网);
  $("cancel").onclick = () => $("lines").close();
  $("confirm").onclick = () => { lines = checked(); drawLines(); $("lines").close(); };
  fields.weight.oninput = drawWeight;
  form.onsubmit = event => { event.preventDefault(); void submit("save"); };
  $("run").onclick = () => submit("run");
  $("preview").onclick = () => submit("preview");
  $("stop").onclick = () => send("stop").catch(e => toast(e.message));
  $("period").onchange = $("probe").onchange = drawTable;

  function show(data) {
    if (data[keys.config]) { cfg = { ...defaults, ...data[keys.config] }; fill(); }
    if (data[keys.history]) records = data[keys.history];
    if (data[keys.run]) run = {
      hosts: [], issues: [], outcomes: [], total: 0, done: 0, skipped: 0, success: 0, at: Date.now(),
      ...data[keys.run]
    };
    drawRun();
    if (data[keys.config] || data[keys.history]) drawTable();
  }
  fill();
  drawTable();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const changed = Object.values(keys).filter(k => changes[k]);
    if (changed.length) show(Object.fromEntries(changed.map(k => [k, changes[k].newValue])));
  });
  chrome.storage.local.get(Object.values(keys)).then(show);
})();
