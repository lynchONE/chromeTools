const imageSearchClient = (() => {
  async function readResponse(response) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let length = 0, text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 6 * 1024 * 1024) throw new Error("平台返回内容过大，请稍后重试。");
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } finally { await reader.cancel().catch(() => {}); }
  }
  async function request(url, signal, options = {}) {
    const response = await fetch(url, { credentials: "include", referrerPolicy: "no-referrer", ...options, signal: combineAbortSignals([signal, requestTimeoutSignal(20000)]) });
    const text = await readResponse(response);
    return { status: response.status, url: response.url, text };
  }
  function parseResponse(engine, response) {
    const doc = new DOMParser().parseFromString(response.text, "text/html");
    const result = imageSearchResults.parse(engine, doc, response.url);
    if ([403, 429].includes(response.status)) return { status: "blocked", items: [], message: "平台限制了本次查询，可能需要验证或稍后重试。", verificationUrl: response.url };
    if (response.status >= 400) throw new Error("平台暂时无法返回结果，请稍后重试。");
    if (!result.items.length && result.status === "done") result.message = "暂未提取到相关结果，可以试试其他平台或调整选区。";
    return result;
  }
  async function yandex(dataUrl, signal) {
    const body = new FormData();
    body.append("upfile", await (await fetch(dataUrl)).blob(), "screenshot.jpg");
    const endpoint = new URL("https://yandex.com/images/touch/search");
    endpoint.searchParams.set("rpt", "imageview");
    endpoint.searchParams.set("format", "json");
    endpoint.searchParams.set("request", JSON.stringify({ blocks: [{ block: "cbir-uploader__get-cbir-id" }] }));
    const uploaded = await request(endpoint, signal, { method: "POST", body });
    let data;
    try { data = JSON.parse(uploaded.text); } catch { return parseResponse("yandex", uploaded); }
    const info = data.blocks?.find(block => block.params?.cbirId)?.params;
    if (!info?.cbirId) throw new Error("Yandex 暂未返回图片查询结果。");
    const url = new URL("https://yandex.com/images/search");
    url.searchParams.set("rpt", "imageview");
    url.searchParams.set("cbir_id", String(info.cbirId));
    url.searchParams.set("url", String(info.originalImageUrl || ""));
    return parseResponse("yandex", await request(url, signal));
  }
  async function saucenao(dataUrl, signal) {
    const body = new FormData();
    body.append("file", await (await fetch(dataUrl)).blob(), "screenshot.jpg");
    body.append("db", "999");
    body.append("hide", "0");
    const response = await request("https://saucenao.com/search.php", signal, { method: "POST", body });
    if (/Daily Search Limit Exceeded|Search Rate Too High|too many searches/i.test(response.text)) return { status: "error", items: [], message: "平台暂时限制了查询频率，请稍后重试。" };
    return parseResponse("saucenao", response);
  }
  async function run(dataUrl, engines, onUpdate, signal) {
    const prepared = await chrome.runtime.sendMessage({ type: "quiet-play:image-prepare", dataUrl, engines });
    if (!prepared?.ok) throw new Error(prepared?.error || "搜图未能启动。");
    const id = prepared.id;
    const controller = new AbortController();
    const querySignal = combineAbortSignals([signal, controller.signal, requestTimeoutSignal(55000)]);
    const frames = new Map();
    const waiting = new Set(engines);
    const started = new Set();
    const tasks = [];
    function update(engine, result) {
      if (querySignal.aborted || !waiting.has(engine)) return;
      waiting.delete(engine);
      frames.get(engine)?.remove();
      onUpdate(engine, result);
    }
    function track(engine, promise) {
      started.add(engine);
      tasks.push(promise.then(result => update(engine, result), error => update(engine, { status: "error", items: [], message: error.name === "TimeoutError" ? "平台响应超时，请稍后重试。" : "未能获取平台结果，请检查网络或稍后重试。" })));
    }
    try {
      querySignal.throwIfAborted();
      for (const engine of engines) {
        onUpdate(engine, { status: "loading", items: [] });
        if (engine === "yandex") { track(engine, yandex(dataUrl, querySignal)); continue; }
        if (engine === "saucenao") { track(engine, saucenao(dataUrl, querySignal)); continue; }
        const frame = document.createElement("iframe");
        frame.className = "search-worker";
        frame.setAttribute("aria-hidden", "true");
        frame.tabIndex = -1;
        frame.sandbox = "allow-scripts allow-same-origin allow-forms";
        frame.referrerPolicy = "no-referrer";
        frame.src = engine === "google" ? chrome.runtime.getURL("image-search-upload.html#" + id + "/google") : imageSearchEngines[engine].url;
        frames.set(engine, frame);
        document.body.append(frame);
      }
      while (waiting.size && !querySignal.aborted) {
        const results = await chrome.runtime.sendMessage({ type: "quiet-play:image-collect", id });
        for (const [engine, result] of Object.entries(results || {})) {
          if (!waiting.has(engine)) continue;
          if (engine === "google" && result.status === "redirect" && !started.has(engine)) {
            frames.get(engine)?.remove();
            const url = new URL(result.url);
            if (url.protocol === "https:" && ["www.google.com", "lens.google.com"].includes(url.hostname)) track(engine, request(url, querySignal).then(response => parseResponse(engine, response)));
          } else if (["done", "blocked", "error"].includes(result.status)) update(engine, result);
        }
        if (waiting.size) await new Promise(resolve => setTimeout(resolve, 400));
      }
      if (!signal.aborted) for (const engine of waiting) onUpdate(engine, { status: "error", items: [], message: "平台未能及时返回结果，可以稍后重试。" });
    } finally {
      controller.abort();
      for (const frame of frames.values()) frame.remove();
      await chrome.runtime.sendMessage({ type: "quiet-play:image-cancel", id }).catch(() => {});
      await Promise.allSettled(tasks);
    }
  }
  return { run };
})();
