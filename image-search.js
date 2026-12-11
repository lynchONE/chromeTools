(() => {
  const capture = document.querySelector("#capture");
  const frame = document.querySelector("#frame");
  const selectionBox = document.querySelector("#selection");
  const viewer = document.querySelector("#viewer");
  const preview = document.querySelector("#preview");
  const status = document.querySelector("#status");
  const instruction = document.querySelector("#instruction");
  const search = document.querySelector("#search");
  const save = document.querySelector("#save");
  const engines = document.querySelector("#engines");
  const settingsKey = "quiet-play:image-engines";
  let sourceTabId;
  let selection;
  let gesture;
  let crop;
  let busy = false;
  let searchController;
  let resultFilter = "all";
  let resultStates = new Map();
  const resultPanel = document.querySelector("#results");
  const workspace = document.querySelector(".workspace");

  function renderResults() {
    const merged = new Map();
    for (const [engine, state] of resultStates) {
      if (resultFilter !== "all" && engine !== resultFilter) continue;
      for (const item of state.items || []) {
        const prior = merged.get(item.key || item.url);
        if (prior) { prior.engines.push(engine); if (item.kind === "source") prior.kind = "source"; }
        else merged.set(item.key || item.url, { ...item, engines: [engine] });
      }
    }
    const filters = document.querySelector("#result-filters");
    filters.replaceChildren();
    for (const id of ["all", ...resultStates.keys()]) {
      const button = document.createElement("button");
      button.textContent = id === "all" ? "全部" : `${imageSearchEngines[id].name} · ${resultStates.get(id).items?.length || 0}`;
      button.setAttribute("aria-pressed", String(id === resultFilter));
      button.onclick = () => { resultFilter = id; renderResults(); };
      filters.append(button);
    }
    const states = document.querySelector("#engine-states");
    states.replaceChildren();
    for (const [engine, state] of resultStates) {
      const row = document.createElement("div");
      row.className = "engine-state";
      const label = document.createElement("span");
      label.textContent = imageSearchEngines[engine].name + " · " + (state.status === "loading" ? "正在查询…" : state.status === "done" && state.items.length ? `${state.items.length} 条结果` : state.message || "暂无结果");
      row.append(label);
      const verification = imageSearchResults.url(state.verificationUrl);
      if (verification && state.status === "blocked") {
        const link = document.createElement("a");
        link.href = verification;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "前往验证";
        row.append(link);
      }
      states.append(row);
    }
    const grid = document.querySelector("#result-grid");
    grid.replaceChildren();
    const ordered = [...merged.values()].sort((a, b) => Number(b.kind === "source") - Number(a.kind === "source"));
    for (const item of ordered) {
      const card = document.createElement("a");
      card.className = "result-card";
      card.href = item.url;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
      const picture = document.createElement("div");
      picture.className = "result-image";
      picture.textContent = "查看来源页面";
      if (item.image) {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        image.src = item.image;
        image.onerror = () => { picture.textContent = "图片暂不可用 · 查看来源"; };
        picture.replaceChildren(image);
      }
      const title = document.createElement("h3");
      title.textContent = item.title;
      const meta = document.createElement("div");
      meta.className = "result-meta";
      for (const text of [item.site, item.score !== null && item.score !== undefined ? `相似度 ${item.score.toFixed(1)}%` : item.kind === "source" ? "来源线索" : "相似图片"]) {
        const span = document.createElement("span"); span.textContent = text; meta.append(span);
      }
      const source = document.createElement("p");
      source.className = "result-source";
      source.textContent = item.engines.map(id => imageSearchEngines[id].name).join(" · ") + "　查看来源 ↗";
      card.append(picture, title, meta, source);
      grid.append(card);
    }
    const loading = [...resultStates.values()].filter(state => state.status === "loading").length;
    document.querySelector("#result-summary").textContent = `已显示 ${merged.size} 条去重结果` + (loading ? `，${loading} 个平台仍在查询` : "");
    const empty = document.querySelector("#results-empty");
    empty.hidden = merged.size > 0;
    empty.textContent = loading ? "正在查找相关结果，先返回的会先显示…" : "暂无可展示的结果，可调整截图范围或更换平台重试。";
  }
  function showCrop() {
    searchController?.abort();
    resultPanel.hidden = true;
    workspace.hidden = false;
    fitImage();
  }
  document.querySelector("#back-to-crop").onclick = showCrop;
  document.querySelector("#stop-search").onclick = () => searchController?.abort();

  for (const [id, engine] of Object.entries(imageSearchEngines)) {
    const label = document.createElement("label");
    label.className = "engine";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = id;
    input.checked = id === "saucenao" || id === "yandex";
    const name = document.createElement("span");
    name.textContent = engine.name;
    label.append(input, name);
    engines.append(label);
  }

  function selectedEngines() { return [...engines.querySelectorAll("input:checked")].map(input => input.value); }
  function updateButtons() {
    const count = selectedEngines().length;
    search.disabled = !crop || !count || busy;
    save.disabled = !crop;
    search.textContent = busy ? "正在搜图…" : count ? `在 ${count} 个平台搜图` : "请选择搜图平台";
    document.querySelector("#stop-search").hidden = !busy;
    document.querySelector("#all").textContent = count === Object.keys(imageSearchEngines).length ? "取消全选" : "全选";
  }
  async function storeEngines() {
    updateButtons();
    await chrome.storage.local.set({ [settingsKey]: selectedEngines() }).catch(() => { status.textContent = "平台偏好未能保存，本次仍可搜图。"; });
  }
  engines.addEventListener("change", storeEngines);
  document.querySelector("#all").onclick = () => {
    const checked = selectedEngines().length !== Object.keys(imageSearchEngines).length;
    for (const input of engines.querySelectorAll("input")) input.checked = checked;
    void storeEngines();
  };

  function fitImage() {
    if (!capture.naturalWidth) return;
    const scale = Math.min((viewer.clientWidth - 24) / capture.naturalWidth, (viewer.clientHeight - 24) / capture.naturalHeight, 1);
    frame.style.width = Math.max(1, capture.naturalWidth * scale) + "px";
    frame.style.height = Math.max(1, capture.naturalHeight * scale) + "px";
    drawSelection();
  }
  new ResizeObserver(fitImage).observe(viewer);

  function pixelBounds() {
    if (!selection) return null;
    const x = Math.floor(selection.x * capture.naturalWidth);
    const y = Math.floor(selection.y * capture.naturalHeight);
    return { x, y, width: Math.min(capture.naturalWidth - x, Math.ceil(selection.width * capture.naturalWidth)),
      height: Math.min(capture.naturalHeight - y, Math.ceil(selection.height * capture.naturalHeight)) };
  }
  function drawSelection() {
    selectionBox.hidden = !selection;
    frame.classList.toggle("choosing", !selection);
    if (!selection) return;
    Object.assign(selectionBox.style, { left: selection.x * 100 + "%", top: selection.y * 100 + "%", width: selection.width * 100 + "%", height: selection.height * 100 + "%" });
    const bounds = pixelBounds();
    document.querySelector("#size").textContent = `${bounds.width} × ${bounds.height}`;
  }
  function cropCanvas(maxSide = Infinity) {
    const bounds = pixelBounds();
    const scale = Math.min(1, maxSide / Math.max(bounds.width, bounds.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bounds.width * scale));
    canvas.height = Math.max(1, Math.round(bounds.height * scale));
    canvas.getContext("2d").drawImage(capture, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function updatePreview() {
    if (selection) {
      const bounds = pixelBounds();
      const canvas = cropCanvas(2000);
      crop = canvas.toDataURL("image/jpeg", .92);
      if (crop.length > 3 * 1024 * 1024) crop = canvas.toDataURL("image/jpeg", .78);
      if (crop.length > 3 * 1024 * 1024) crop = cropCanvas(1400).toDataURL("image/jpeg", .85);
      preview.src = crop;
      document.querySelector("#dimensions").textContent = `${bounds.width} × ${bounds.height}`;
      instruction.textContent = "已选好画面，可拖动选区或四角继续调整";
    } else {
      crop = null;
      preview.removeAttribute("src");
      document.querySelector("#dimensions").textContent = "";
      instruction.textContent = "拖动鼠标，框选要搜索的画面";
    }
    preview.hidden = !crop;
    document.querySelector("#preview-empty").hidden = Boolean(crop);
    document.querySelector("#reset").disabled = !selection;
    updateButtons();
  }
  function clearSelection() {
    gesture = null;
    selection = null;
    drawSelection();
    updatePreview();
    status.textContent = "";
  }
  function point(event) {
    const rect = frame.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  function fromPoints(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
  }
  frame.addEventListener("pointerdown", event => {
    if (event.button !== 0 || busy) return;
    event.preventDefault();
    const start = point(event);
    const corner = event.target.dataset.corner;
    if (corner && selection) {
      gesture = { type: "resize", anchor: { x: selection.x + (corner.includes("w") ? selection.width : 0), y: selection.y + (corner.includes("n") ? selection.height : 0) } };
    } else if (event.target === selectionBox && selection) {
      gesture = { type: "move", start, before: { ...selection } };
    } else {
      gesture = { type: "new", anchor: start };
      selection = fromPoints(start, start);
    }
    frame.setPointerCapture(event.pointerId);
    search.disabled = true;
    save.disabled = true;
    drawSelection();
  });
  frame.addEventListener("pointermove", event => {
    if (!gesture) return;
    const current = point(event);
    if (gesture.type === "move") {
      const before = gesture.before;
      selection = { ...before, x: Math.max(0, Math.min(1 - before.width, before.x + current.x - gesture.start.x)),
        y: Math.max(0, Math.min(1 - before.height, before.y + current.y - gesture.start.y)) };
    } else selection = fromPoints(gesture.anchor, current);
    drawSelection();
  });
  function finishSelection(event) {
    if (!gesture) return;
    gesture = null;
    if (frame.hasPointerCapture(event.pointerId)) frame.releasePointerCapture(event.pointerId);
    if (selection.width * frame.clientWidth < 6 || selection.height * frame.clientHeight < 6) {
      clearSelection();
      instruction.textContent = "选区太小，请拖动框选一块更大的画面";
      return;
    }
    drawSelection();
    updatePreview();
    status.textContent = "";
  }
  frame.addEventListener("pointerup", finishSelection);
  frame.addEventListener("pointercancel", clearSelection);
  document.querySelector("#reset").onclick = clearSelection;
  document.querySelector("#whole").onclick = () => {
    selection = { x: 0, y: 0, width: 1, height: 1 };
    drawSelection();
    updatePreview();
  };
  async function close() {
    searchController?.abort();
    if (sourceTabId !== undefined) await chrome.tabs.update(sourceTabId, { active: true }).catch(() => {});
    const tab = await chrome.tabs.getCurrent();
    if (tab) await chrome.tabs.remove(tab.id);
  }
  document.querySelector("#close").onclick = close;
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); if (!resultPanel.hidden) showCrop(); else if (selection) clearSelection(); else void close(); }
    if (event.key === "Enter" && !/INPUT|BUTTON/.test(event.target.tagName) && !search.disabled) search.click();
  });
  save.onclick = () => {
    if (!crop) return;
    cropCanvas().toBlob(blob => {
      if (!blob) { status.textContent = "截图保存失败，请重试。"; return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "截图-" + new Date().toISOString().replace(/[:.]/g, "-") + ".png";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }, "image/png");
  };
  search.onclick = async () => {
    if (!crop || busy || !selectedEngines().length) return;
    busy = true;
    updateButtons();
    status.textContent = "";
    searchController = new AbortController();
    const controller = searchController;
    const selected = selectedEngines();
    resultStates = new Map(selected.map(id => [id, { status: "loading", items: [] }]));
    resultFilter = "all";
    workspace.hidden = true;
    resultPanel.hidden = false;
    renderResults();
    try {
      await imageSearchClient.run(crop, selected, (id, result) => {
        if (!controller.signal.aborted) { resultStates.set(id, result); renderResults(); }
      }, controller.signal);
    } catch (error) { if (!controller.signal.aborted) status.textContent = error.message; }
    finally {
      for (const [id, state] of resultStates) if (state.status === "loading") resultStates.set(id, { status: "error", items: [], message: controller.signal.aborted ? "已停止" : "未能完成查询，请重试。" });
      busy = false;
      renderResults();
      updateButtons();
    }
  };

  (async () => {
    const [data, settings] = await Promise.all([
      chrome.runtime.sendMessage({ type: "quiet-play:image-take" }),
      chrome.storage.local.get(settingsKey).catch(() => ({}))
    ]);
    if (Array.isArray(settings[settingsKey])) {
      const valid = settings[settingsKey].filter(id => Object.hasOwn(imageSearchEngines, id));
      if (valid.length || settings[settingsKey].length === 0) for (const input of engines.querySelectorAll("input")) input.checked = valid.includes(input.value);
      if (valid.length !== settings[settingsKey].length) await chrome.storage.local.set({ [settingsKey]: selectedEngines() }).catch(() => {});
    }
    if (!data?.dataUrl) throw new Error("截图已失效，请返回原网页，重新点击扩展中的「截图搜图」。");
    sourceTabId = data.sourceTabId;
    capture.src = data.dataUrl;
    await capture.decode();
    document.querySelector("#empty").hidden = true;
    frame.hidden = false;
    document.querySelector("#whole").disabled = false;
    fitImage();
    clearSelection();
  })().catch(error => {
    instruction.textContent = "未能打开截图";
    document.querySelector("#empty").textContent = error.message;
    updateButtons();
  });
})();
