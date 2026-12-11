(() => {
  if (window === window.top) return;
  async function start() {
    const task = await chrome.runtime.sendMessage({ type: "quiet-play:image-frame-task" });
    if (!task?.engine) return;
    const send = result => chrome.runtime.sendMessage({ type: "quiet-play:image-frame-result", id: task.id, result });
    const engine = imageSearchEngines[task.engine];
    if (!task.submitted) {
      let input;
      for (let attempt = 0; attempt < 60; attempt++) {
        const state = imageSearchResults.parse(task.engine, document, location.href);
        if (state.status === "blocked") { await send(state); return; }
        if (engine.button && attempt % 10 === 0) document.querySelector(engine.button)?.click();
        input = document.querySelector(engine.input);
        if (input) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!input) { await send({ status: "error", message: "平台上传入口暂不可用，请稍后重试。" }); return; }
      const transfer = new DataTransfer();
      transfer.items.add(new File([await (await fetch(task.dataUrl)).blob()], "screenshot.jpg", { type: "image/jpeg" }));
      await new Promise(resolve => setTimeout(resolve, 150));
      await chrome.runtime.sendMessage({ type: "quiet-play:image-frame-submitted", id: task.id });
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    for (let attempt = 0; attempt < 90; attempt++) {
      const ready = /\/search$/.test(location.pathname);
      const result = imageSearchResults.parse(task.engine, document, location.href);
      if (result.status === "blocked") { await send(result); return; }
      if (ready && result.items.length) {
        await send(result);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    await send({ status: "error", message: "未能提取平台返回的结果，可更换平台或稍后重试。" });
  }
  start().catch(() => {});
})();
