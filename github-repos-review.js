(() => {
  const batchId = new URLSearchParams(location.search).get("batch");
  const repositories = document.querySelector("#repositories");
  const status = document.querySelector("#status");
  const deleteButton = document.querySelector("#delete");
  const verify = document.querySelector("#verify");
  const resume = document.querySelector("#resume");
  const back = document.querySelector("#back");
  let batch;
  let workTabId;
  let nextRow = 0;
  let deleted = 0;
  let checkingSubmission = false;
  let busy = false;
  let refreshNeeded = false;
  const failureMessages = {
    "wrong-page": "GitHub 未打开此仓库的设置页，请检查可见性和权限",
    "no-entry": "设置页未提供可用的删除按钮，请检查仓库权限及组织策略",
    "no-warning": "插件未识别到 GitHub 删除确认弹窗，未提交删除",
    "no-verification": "插件未能核对 GitHub 弹窗中的仓库名，未提交删除",
    "no-submit": "GitHub 的最终删除按钮未就绪，未提交删除",
    "no-bridge": "插件未能连接 GitHub 设置页，请检查扩展的网站访问权限",
    timeout: "GitHub 未返回删除确认，请核对仓库状态"
  };

  async function loadBatch() {
    if (!/^[0-9a-f-]{36}$/.test(batchId || "")) throw new Error();
    const key = githubRepos.batchPrefix + batchId;
    const saved = (await chrome.storage.session.get(key))[key];
    const route = saved && githubRepos.listRoute(new URL(saved.url));
    if (!route || !saved.names.length || !saved.names.every(name => githubRepos.repoName(name, route.owner))) {
      throw new Error();
    }
    await chrome.storage.session.remove(key);
    saved.rows = saved.names.map(name => {
      const row = document.createElement("li");
      const label = document.createElement("code");
      const result = document.createElement("span");
      label.textContent = name;
      row.append(label, result);
      repositories.append(row);
      return { name, result };
    });
    batch = saved;
    status.textContent = `即将永久删除以下 ${batch.rows.length} 个仓库及其内容。请核对仓库名称。`;
    deleteButton.textContent = `确认删除 ${batch.rows.length} 个仓库`;
    repositories.hidden = false;
    deleteButton.hidden = false;
  }

  async function send(name, step) {
    const response = await chrome.tabs.sendMessage(workTabId, {
      type: "quiet-play:github-repos-settings", name, step
    }, { frameId: 0 });
    return response?.state;
  }

  async function waitForSettings(name, checkResult = false) {
    const deadline = Date.now() + 12000;
    do {
      const tab = await chrome.tabs.get(workTabId);
      if (tab.status === "complete") {
        const state = await send(name, "inspect").catch(() => undefined);
        if (state && (!checkResult || state !== "pending")) return state;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    } while (Date.now() < deadline);
    return "timeout";
  }

  async function deleteRepository(name) {
    if (!checkingSubmission) {
      await chrome.tabs.update(workTabId, { url: githubRepos.settingsUrl(name) });
      const page = await waitForSettings(name);
      if (page !== "pending") return page === "auth" ? page : "no-bridge";
      const prepared = await send(name, "prepare").catch(() => waitForSettings(name));
      if (prepared !== "ready") return prepared;
      // Losing the reply during navigation is ambiguous. Inspect the result without submitting again.
      const sent = await send(name, "submit").catch(() => "submitted");
      if (sent !== "submitted") return sent || "no-bridge";
      checkingSubmission = true;
      refreshNeeded = true;
    }
    const result = await waitForSettings(name, true);
    if (result !== "auth") checkingSubmission = false;
    return result;
  }

  async function closeWorkTab() {
    if (workTabId !== undefined) await chrome.tabs.remove(workTabId).catch(() => {});
    workTabId = undefined;
  }

  async function run(event) {
    if (!event.isTrusted || !batch || busy || (deleteButton.hidden && resume.hidden)) return;
    busy = true;
    deleteButton.hidden = verify.hidden = resume.hidden = true;
    back.disabled = true;
    let paused = false;
    try {
      if (workTabId === undefined) {
        workTabId = (await chrome.tabs.create({ url: "about:blank", active: false })).id;
      }
      while (nextRow < batch.rows.length) {
        const { name, result } = batch.rows[nextRow];
        status.textContent = `正在处理 ${nextRow + 1} / ${batch.rows.length}…`;
        result.textContent = "处理中";
        const outcome = await deleteRepository(name);
        if (outcome === "auth") {
          paused = true;
          result.textContent = "等待 GitHub 验证";
          status.textContent = "GitHub 要求登录或验证身份。请在 GitHub 完成后，回到此页继续。";
          verify.hidden = resume.hidden = false;
          await chrome.tabs.update(workTabId, { active: true }).catch(() => {});
          return;
        }
        nextRow++;
        if (outcome === "deleted") {
          result.textContent = "已删除";
          deleted++;
        } else {
          result.classList.add("failed");
          result.textContent = failureMessages[outcome] || failureMessages["no-bridge"];
          if (outcome === "timeout") break;
        }
      }
    } catch {
      if (nextRow < batch.rows.length) {
        batch.rows[nextRow++].result.textContent = "GitHub 页面无法访问，请核对仓库状态";
      }
    } finally {
      busy = false;
      back.disabled = false;
      if (!paused) {
        for (const { result } of batch.rows.slice(nextRow)) result.textContent = "未处理";
        status.textContent = deleted === batch.rows.length
          ? `已删除全部 ${deleted} 个仓库。`
          : `已删除 ${deleted} 个仓库，${batch.rows.length - deleted} 个未确认删除。`;
        await closeWorkTab();
        back.focus();
      }
    }
  }

  deleteButton.addEventListener("click", run);
  resume.addEventListener("click", run);
  verify.addEventListener("click", () => {
    chrome.tabs.update(workTabId, { active: true }).catch(() => {});
  });

  back.addEventListener("click", async () => {
    if (busy) return;
    await closeWorkTab();
    if (batch) {
      if (refreshNeeded) {
        await chrome.tabs.sendMessage(batch.tabId, {
          type: "quiet-play:github-repos-refresh", url: batch.url
        }).catch(() => {});
      }
      await chrome.tabs.update(batch.tabId, { active: true }).catch(() => {});
    }
    window.close();
  });

  window.addEventListener("beforeunload", event => {
    if (busy) event.preventDefault();
  });
  window.addEventListener("pagehide", () => { void closeWorkTab(); });

  loadBatch().catch(() => {
    status.textContent = "确认页已失效，请返回仓库列表重新勾选。";
  });
})();
