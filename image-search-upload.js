(async () => {
  const task = await chrome.runtime.sendMessage({ type: "quiet-play:image-upload" });
  if (!task?.dataUrl || !imageSearchEngines[task.engine]) throw new Error("截图任务已过期，请回到截图页重新搜索。");
  const engine = imageSearchEngines[task.engine];
  document.title = "正在打开 " + engine.name;
  document.querySelector("#empty").textContent = "正在打开 " + engine.name + "…";
  if (task.engine !== "google") {
    location.replace(engine.url);
    return;
  }
  // An ordinary multipart navigation lets Google show results in this tab.
  // The original screenshot stays on the local preview page.
  const file = new File([await (await fetch(task.dataUrl)).blob()], "screenshot.jpg", { type: "image/jpeg" });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  const form = document.createElement("form");
  form.method = "POST";
  form.enctype = "multipart/form-data";
  form.action = engine.url + "?hl=zh-CN&ep=ccm";
  const input = document.createElement("input");
  input.type = "file";
  input.name = "encoded_image";
  input.files = transfer.files;
  form.hidden = true;
  form.append(input);
  document.body.append(form);
  form.submit();
})().catch(error => { document.querySelector("#empty").textContent = error.message; });
