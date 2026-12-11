function setupSiteCheckinPanel(onStatusChange) {
  const panel = document.querySelector("#checkin-site-panel");
  const title = document.querySelector("#checkin-site-title");
  const status = document.querySelector("#checkin-site-status");
  const run = document.querySelector("#checkin-site-run");
  const open = document.querySelector("#checkin-site-open");
  const enabled = document.querySelector("#checkin-site-enabled");
  const time = document.querySelector("#checkin-site-time");
  const states = new Map();
  const pending = new Map();
  let project;

  function render() {
    panel.hidden = !project;
    if (!project) return;
    const state = states.get(project.id);
    const busy = pending.get(project.id);
    const running = busy?.action === "run";
    const settings = busy?.settings || state?.settings;
    title.textContent = project.description;
    const result = state?.result;
    let lastRun = "请先在 Chrome 中登录原站。";
    if (result) {
      const today = result.day === siteCheckin.clock().day;
      const when = new Date(result.at).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"
      });
      lastRun = today ? result.message : `今日待签到 · 上次执行 ${when}`;
    }
    status.textContent = running ? "签到中…" :
      busy?.action === "refresh" ? "正在读取原站签到状态…" : state?.error || lastRun;
    run.disabled = !state || Boolean(running || busy);
    run.textContent = running ? "签到中…" : "立即签到";
    enabled.checked = settings?.enabled ?? false;
    enabled.disabled = !settings || Boolean(busy);
    time.value = settings?.time || "09:40";
    time.disabled = !enabled.checked || enabled.disabled;
  }

  async function request(id, action, settings) {
    // 本弹窗发起的操作结束后会直接返回新状态。
    if (pending.has(id)) return;
    if (action !== "get") {
      pending.set(id, { action, settings });
      render();
    }
    const response = await chrome.runtime.sendMessage({
      type: `quiet-play:site-checkin-${action}`, projectId: id, settings
    }).catch(() => null);
    if (action !== "get") pending.delete(id);
    if (pending.has(id)) return;
    states.set(id, response?.ok ? response : {
      ...states.get(id), error: response?.error || "签到服务暂不可用，请重试。"
    });
    if (project?.id === id) render();
    onStatusChange();
  }

  function save() {
    if (project && time.validity.valid) {
      void request(project.id, "save", { enabled: enabled.checked, time: time.value });
    }
  }

  enabled.addEventListener("change", save);
  time.addEventListener("change", save);
  run.addEventListener("click", () => {
    if (project) void request(project.id, "run");
  });
  open.addEventListener("click", () => {
    if (project) {
      chrome.tabs.create({ url: project.url }).then(() => window.close(), () => {
        showToolStatus("无法打开原站，请重试。", { tone: "error" });
      });
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const { id } of siteCheckin.projects) {
      if (changes[siteCheckin.settingsKey(id)] || changes[siteCheckin.resultKey(id)]) {
        void request(id, "get");
      }
    }
  });
  for (const { id } of siteCheckin.projects) void request(id, "get");

  function refresh() {
    if (project?.id === "nodeseek") void request(project.id, "refresh");
  }

  return {
    show(id) {
      project = siteCheckin.projects.find(item => item.id === id);
      render();
      refresh();
    },
    refresh,
    getState: id => states.get(id)
  };
}
