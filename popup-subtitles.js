function setupSubtitleControls(tabId, site, settings) {
  const automatic = document.querySelector("#subtitles-enabled");
  const subtitleStatus = document.querySelector("#subtitle-status");
  const adjustments = document.querySelector("#subtitle-adjustments");
  const offset = document.querySelector("#subtitle-offset");
  const importButton = document.querySelector("#import-subtitles");
  const clearButton = document.querySelector("#clear-subtitles");
  const fileInput = document.querySelector("#subtitle-file");
  const key = subtitleSettingPrefix + site;
  const subtitleStatuses = {
    idle: "播放视频后开始查找字幕。",
    searching: "正在查找中文字幕…",
    missing: "没有找到匹配的中文字幕。",
    "no-code": "未识别到番号，可导入本机的中文字幕文件。",
    error: "字幕搜索失败。可重新开启搜索，或导入字幕。"
  };
  let fileError;
  let updatingPlayer = false;

  function subtitleClock(seconds) {
    const whole = Math.max(0, Math.floor(seconds));
    const minutes = Math.floor(whole / 60);
    return minutes + ":" + String(whole % 60).padStart(2, "0");
  }

  function showSubtitleStatus(player) {
    const value = player?.status ?? "idle";
    const adjustable = value === "found" || value === "local";
    clearButton.hidden = value !== "local";
    adjustments.hidden = !adjustable || (!automatic.checked && value !== "local");
    subtitleStatus.hidden = !automatic.checked && value !== "local" && !fileError;
    let text = subtitleStatuses[value] ?? subtitleStatuses.idle;
    if (adjustable || value === "embedded") {
      const source = value === "found" ? "Subtitle Cat" : value === "local" ? "本地文件" : "视频自带";
      text = (player.code ? player.code + " · " : "") + source;
      text += player.cueCount ? " · 已读取 " + player.cueCount + " 条字幕" : " · 正在读取字幕";
      if (player.display === "mini") {
        text += "\n字幕正在增强小窗显示";
      } else if (player.display === "overlay") {
        text += "\n画面正在显示字幕";
      } else if (player.display === "native") {
        text += "\n当前字幕已交给全屏播放器显示";
      } else if (Number.isFinite(player.next)) {
        text += Number.isFinite(player.duration) && player.next >= player.duration
          ? "\n下一条字幕超出当前视频时长"
          : "\n当前 " + subtitleClock(player.currentTime) + " 无字幕 · 下一条 " + subtitleClock(player.next);
      } else if (player.cueCount) {
        text += "\n当前时间没有字幕";
      }
    }
    const detail = fileError ?? text;
    if (subtitleStatus.textContent !== detail) {
      subtitleStatus.textContent = detail;
    }
    if (adjustable) {
      const direction = player.offset < 0 ? "提前 " : player.offset > 0 ? "延后 " : "";
      offset.textContent = direction + Math.abs(player.offset) + " 秒";
    }
  }

  const sendToPlayer = (type, data = {}) =>
    chrome.tabs.sendMessage(tabId, { type, ...data });
  const playerStatus = () => sendToPlayer("quiet-play:subtitle-player").catch(() => null);
  async function refreshPlayer() {
    if (!updatingPlayer) {
      updatingPlayer = true;
      try {
        showSubtitleStatus(await playerStatus());
      } finally {
        updatingPlayer = false;
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === "quiet-play:subtitle-status" && sender.tab?.id === tabId) {
      void refreshPlayer();
    }
  });

  automatic.checked = subtitlesEnabledForSite(site, settings);
  automatic.disabled = false;
  importButton.disabled = false;
  showSubtitleStatus();
  void refreshPlayer();
  // 字幕状态只在「视频」分页显示：切到其他分页时暂停轮询，切回时立即刷新
  const videoPane = document.querySelector("#pane-video");
  setInterval(() => {
    if (videoPane?.hidden) return;
    if (automatic.checked || !clearButton.hidden) {
      void refreshPlayer();
    }
  }, 750);
  document.addEventListener("quiet-play:tab-change", event => {
    if (event.detail === "video") void refreshPlayer();
  });

  automatic.addEventListener("change", async () => {
    const checked = automatic.checked;
    automatic.disabled = true;
    fileError = null;
    try {
      await chrome.storage.local.set({ [key]: checked });
      await refreshPlayer();
      if (document.querySelector("#pane-video")?.hidden && typeof showToolStatus === "function") {
        showToolStatus(checked ? "已为当前网站开启自动中文字幕。" : "已为当前网站关闭自动中文字幕。");
      }
    } catch {
      automatic.checked = !checked;
      fileError = "字幕设置保存失败，请重试。";
      await refreshPlayer();
      if (document.querySelector("#pane-video")?.hidden && typeof showToolStatus === "function") {
        showToolStatus(fileError, { tone: "error" });
      }
    } finally {
      automatic.disabled = false;
    }
  });

  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) {
      return;
    }
    fileError = null;
    try {
      if (file.size > maxSubtitleBytes) {
        throw new Error("字幕文件请控制在 2 MB 以内。");
      }
      const player = await playerStatus();
      if (!player) {
        throw new Error("请先打开视频播放器，必要时刷新播放页。");
      }
      const text = decodeSubtitle(await file.arrayBuffer());
      const updated = await sendToPlayer("quiet-play:subtitle-file", { frameToken: player.frameToken, text });
      if (!updated) {
        throw new Error("读取不到字幕时间轴。请选择 SRT、VTT 或 ASS 文件。");
      }
      showSubtitleStatus(updated);
    } catch (error) {
      fileError = error.message;
      subtitleStatus.hidden = false;
      subtitleStatus.textContent = fileError;
    }
  });

  clearButton.addEventListener("click", async () => {
    fileError = null;
    const player = await playerStatus();
    if (player) {
      await sendToPlayer("quiet-play:subtitle-clear-file", { frameToken: player.frameToken })
        .catch(() => {});
    }
    await refreshPlayer();
  });

  for (const button of adjustments.querySelectorAll("[data-shift]")) {
    button.addEventListener("click", async () => {
      const player = await playerStatus();
      if (player) {
        const updated = await sendToPlayer("quiet-play:subtitle-shift", {
          frameToken: player.frameToken, delta: Number(button.dataset.shift)
        }).catch(() => null);
        if (updated) {
          showSubtitleStatus(updated);
        }
      }
    });
  }

}
