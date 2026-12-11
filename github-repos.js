(() => {
  const selected = new Set();
  const controls = new Map();
  let currentUrl = "";
  let toolbar;
  let opening = false;
  let scheduled = false;

  function createToolbar() {
    const bar = document.createElement("div");
    bar.className = "quiet-play-github-repos-bar";
    bar.innerHTML = `
      <label><input type="checkbox"> 全选本页</label>
      <span role="status" aria-live="polite"></span>
      <button type="button">批量删除…</button>
    `;
    bar.querySelector("input").addEventListener("change", event => {
      if (!event.isTrusted || opening) return;
      selected.clear();
      if (event.target.checked) {
        for (const { name } of controls.values()) selected.add(name);
      }
      updateToolbar();
    });
    bar.querySelector("button").addEventListener("click", async event => {
      if (!event.isTrusted || opening) return;
      scan();
      if (!selected.size) return;
      opening = true;
      updateToolbar();
      let error = "";
      try {
        const reply = await chrome.runtime.sendMessage({
          type: "quiet-play:github-repos-review", url: currentUrl, names: [...selected]
        });
        if (!reply?.ok) throw new Error();
      } catch {
        error = "无法打开确认页，请重新加载扩展后重试。";
      } finally {
        opening = false;
        updateToolbar(error);
      }
    });
    return bar;
  }

  function updateToolbar(error = "") {
    if (!toolbar) return;
    const count = selected.size;
    const all = toolbar.querySelector("input");
    all.checked = count === controls.size;
    all.indeterminate = count > 0 && !all.checked;
    all.disabled = opening;
    const status = toolbar.querySelector("[role=status]");
    const text = error || `已选 ${count} 个仓库`;
    if (status.textContent !== text) status.textContent = text;
    toolbar.querySelector("button").disabled = !count || opening;
    for (const { name, checkbox } of controls.values()) {
      checkbox.checked = selected.has(name);
      checkbox.disabled = opening;
    }
  }

  function scan() {
    const url = new URL(location.href);
    url.hash = "";
    if (currentUrl !== url.href) {
      currentUrl = url.href;
      selected.clear();
    }

    const route = githubRepos.listRoute(url);
    const list = route?.organization
      ? document.querySelector('react-app[app-name="org-repos-list"] [data-listview-component="items-list"]')
      : route && document.querySelector("#user-repositories-list > ul");
    const links = list?.querySelectorAll(route.organization
      ? '[data-listview-item-title-container] h3 a[href]'
      : 'a[itemprop~="codeRepository"][href]');
    const repositories = new Map();
    const names = new Set();
    for (const link of links || []) {
      let target;
      try {
        target = new URL(link.href);
      } catch {
        continue;
      }
      const name = target.pathname.slice(1);
      const key = name.toLowerCase();
      if (target.origin !== url.origin || !githubRepos.repoName(name, route.owner) ||
          names.has(key) || !link.getClientRects().length) continue;
      repositories.set(link, name);
      names.add(key);
    }

    for (const [link, control] of controls) {
      if (repositories.get(link) === control.name && control.checkbox.isConnected) continue;
      control.checkbox.remove();
      controls.delete(link);
    }
    for (const [link, name] of repositories) {
      if (controls.has(link)) continue;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "quiet-play-github-repo-check";
      checkbox.setAttribute("aria-label", `选择仓库 ${name}`);
      checkbox.addEventListener("click", event => event.stopPropagation());
      checkbox.addEventListener("change", event => {
        if (!event.isTrusted || opening) return;
        if (checkbox.checked) selected.add(name);
        else selected.delete(name);
        updateToolbar();
      });
      link.before(checkbox);
      controls.set(link, { name, checkbox });
    }
    const visibleNames = new Set(repositories.values());
    for (const name of selected) {
      if (!visibleNames.has(name)) selected.delete(name);
    }

    if (!controls.size) {
      toolbar?.remove();
      return;
    }
    toolbar ||= createToolbar();
    if (toolbar.nextElementSibling !== list) list.before(toolbar);
    updateToolbar();
  }

  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
    });
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== "quiet-play:github-repos-refresh" || message.url !== currentUrl ||
        !sender.url?.startsWith(chrome.runtime.getURL(`${githubRepos.reviewPage}?`))) return;
    const url = new URL(location.href);
    url.hash = "";
    if (url.href === currentUrl) location.reload();
  });
  new MutationObserver(scheduleScan).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "href"]
  });
  window.addEventListener("popstate", scheduleScan);
  document.addEventListener("turbo:render", scheduleScan);
  scan();
})();
