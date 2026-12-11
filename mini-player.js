const miniVideoPlayer = (() => {
  let active;
  let launcher;
  let candidate;
  let savedSize = { width: 640, height: 430 };
  chrome.storage.local.get("quiet-play:mini-size").then(saved => {
    const size = saved["quiet-play:mini-size"];
    if (Number.isFinite(size?.width) && Number.isFinite(size?.height)) {
      savedSize = { width: Math.max(320, Math.min(1600, size.width)), height: Math.max(240, Math.min(1000, size.height)) };
    }
  }).catch(() => {});

  function findCandidate() {
    if (active) return { video: active.video, active: true, playing: true, area: 0 };
    const candidates = [];
    for (const video of document.querySelectorAll("video")) {
      const rect = video.getBoundingClientRect();
      const visible = typeof video.checkVisibility === "function"
        ? video.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })
        : getComputedStyle(video).visibility !== "hidden";
      if (!visible || rect.width < 100 || rect.height < 60) continue;
      const width = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
      const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
      candidates.push({ video, active: false, playing: !video.paused && !video.ended, area: width * height });
    }
    return candidates.sort(compareMiniPlayers)[0];
  }

  function topPip() {
    try { return window.top.documentPictureInPicture; } catch { return null; }
  }

  function clock(seconds) {
    if (!Number.isFinite(seconds)) return "直播";
    const value = Math.max(0, Math.floor(seconds));
    return Math.floor(value / 60) + ":" + String(value % 60).padStart(2, "0");
  }

  async function open(video) {
    if (active) { active.window.focus(); return; }
    const api = topPip();
    if (!api) {
      await video.requestPictureInPicture();
      return;
    }
    const pip = await api.requestWindow({ ...savedSize, preferInitialWindowPlacement: false });
    const doc = pip.document;
    doc.title = "原页播放 · 小窗";
    const base = doc.createElement("base");
    base.href = document.baseURI;
    doc.head.append(base);
    const style = doc.createElement("style");
    style.textContent = `
      :root {
        color-scheme: dark;
        --bg: #0c0c0e;
        --panel: #151519;
        --hover: #222229;
        --line: rgb(255 255 255 / 0.09);
        --line-strong: rgb(255 255 255 / 0.17);
        --text: #f4f4f5;
        --muted: #94949e;
        --primary: #f4f4f5;
        --primary-fg: #101012;
        --accent: #60a5fa;
        --accent-soft: rgb(96 165 250 / 0.16);
        --accent-border: rgb(96 165 250 / 0.36);
        font: 12.5px/1.45 "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        color: var(--text);
        background: var(--bg);
      }
      * { box-sizing: border-box; }
      body { margin: 0; height: 100dvh; display: flex; flex-direction: column; background: var(--bg); -webkit-font-smoothing: antialiased; }
      .stage { flex: 1; min-height: 0; position: relative; display: flex; align-items: center; justify-content: center; background: #000; }
      .caption { position: absolute; left: 5%; right: 5%; bottom: 6%; text-align: center; pointer-events: none; }
      .caption span {
        background: rgb(14 14 16 / 0.84); backdrop-filter: blur(6px);
        border: 1px solid rgb(255 255 255 / 0.08);
        padding: .18em .5em; border-radius: 7px; font-size: clamp(14px, 3vw, 26px);
        white-space: pre-line; box-decoration-break: clone; -webkit-box-decoration-break: clone;
        box-shadow: 0 4px 14px rgb(0 0 0 / 0.38);
      }
      .caption[hidden] { display: none; }
      .transport {
        padding: 10px 16px 12px;
        background: var(--panel);
        border-top: 1px solid var(--line);
      }
      .timeline { display: flex; gap: 12px; align-items: center; padding-bottom: 8px; }
      .controls { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
      button, select {
        color: inherit; background: transparent; border: 1px solid transparent;
        border-radius: 7px; padding: 5.5px 9px; font: inherit; font-weight: 500;
        cursor: pointer; transition: background-color .14s, border-color .14s, color .14s;
      }
      button:hover, select:hover { background: var(--hover); border-color: var(--line); }
      button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
      input[type=range] {
        -webkit-appearance: none; appearance: none; background: transparent; cursor: pointer; margin: 0;
      }
      input[type=range]::-webkit-slider-runnable-track {
        height: 4px; border-radius: 999px; background: var(--line-strong);
      }
      input[type=range]::-webkit-slider-thumb {
        -webkit-appearance: none; appearance: none; width: 13px; height: 13px; margin-top: -4.5px;
        border-radius: 50%; background: var(--primary); border: 2px solid var(--panel);
        box-shadow: 0 1px 4px rgb(0 0 0 / 0.45);
      }
      #seek { flex: 1; min-width: 0; height: 18px; }
      .volume-group { display: inline-flex; align-items: center; gap: 4px; }
      .vol-step {
        width: 22px; height: 22px; padding: 0; flex: none;
        display: inline-flex; align-items: center; justify-content: center;
        border-radius: 6px; border: 1px solid var(--line); background: var(--bg); color: var(--text);
        font-size: 13px; font-weight: 600; line-height: 1; user-select: none;
      }
      .vol-step:hover:enabled { border-color: var(--line-strong); background: var(--hover); }
      .vol-step:disabled { opacity: .38; cursor: not-allowed; }
      #volume { width: 64px; height: 18px; }
      #vol-val { font-variant-numeric: tabular-nums; font-size: 11px; color: var(--muted); min-width: 30px; text-align: right; }
      #time { font-variant-numeric: tabular-nums; white-space: nowrap; font-size: 11px; color: var(--muted); font-weight: 500; }
      #play {
        width: 34px; height: 34px; font-size: 0; display: grid; place-items: center;
        margin: 0 2px; border-radius: 50%; background: var(--primary); color: var(--primary-fg);
      }
      #play:hover { background: #ffffff; border-color: transparent; }
      #play::before { content: ''; width: 0; height: 0; border-top: 5.5px solid transparent; border-bottom: 5.5px solid transparent; border-left: 9.5px solid currentColor; transform: translateX(1px); }
      #play[data-playing=true]::before { width: 3px; height: 11px; border: 0; background: currentColor; box-shadow: 5px 0 currentColor; transform: translateX(-2.5px); }
      .space { flex: 1; }
      #back, #forward { font-size: 11.5px; color: var(--muted); }
      #back:hover, #forward:hover { color: var(--text); }
      #rate { background: var(--bg); border-color: var(--line); border-radius: 999px; padding: 4px 10px; font-size: 11.5px; }
      #rate option { background: var(--panel); color: var(--text); }
      #captions[aria-pressed=true] { color: var(--accent); background: var(--accent-soft); border-color: var(--accent-border); font-weight: 600; }
      #return { font-size: 14px; padding: 4px 9px; color: var(--muted); }
      #return:hover { color: var(--text); }
      #error { margin: 0; padding: 0 16px 8px; color: #f87171; font-size: 11.5px; background: var(--panel); }
      #error:empty { display: none; }
      @media(max-width: 480px) { .transport { padding: 8px 10px; } .controls { gap: 2px; } button, select { padding: 5px 7px; } #volume { width: 44px; } #vol-val { display: none; } }
    `;
    doc.head.append(style);
    doc.body.innerHTML = `<div class="stage"><div class="caption" hidden><span></span></div></div>
      <div class="transport"><div class="timeline"><input id="seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="播放进度"><span id="time"></span></div><div class="controls">
      <button id="back" title="后退 10 秒">−10秒</button><button id="play">播放</button><button id="forward" title="快进 10 秒">+10秒</button>
      <span class="space"></span><select id="rate" aria-label="播放速度" title="播放速度">${[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3].map(rate => `<option value="${rate}">${rate}×</option>`).join("")}</select>
      <button id="mute" title="静音 / 取消静音 (M)">静音</button><span class="volume-group"><button id="vol-down" class="vol-step" type="button" aria-label="减小音量" title="减小音量 (−5%)">−</button><input id="volume" type="range" min="0" max="1" step="0.05" aria-label="音量"><button id="vol-up" class="vol-step" type="button" aria-label="增大音量" title="增大音量 (+5%)">+</button><output id="vol-val">100%</output></span>
      <button id="captions" aria-pressed="true">字幕开</button><button id="return" aria-label="返回原页" title="返回原页">↗</button></div></div><p id="error" role="status"></p>`;
    const stage = doc.querySelector(".stage");
    const caption = doc.querySelector(".caption");
    const seek = doc.querySelector("#seek");
    const play = doc.querySelector("#play");
    const volume = doc.querySelector("#volume");
    const volDown = doc.querySelector("#vol-down");
    const volUp = doc.querySelector("#vol-up");
    const volVal = doc.querySelector("#vol-val");
    const volumeGroup = doc.querySelector(".volume-group");
    const mute = doc.querySelector("#mute");
    const rate = doc.querySelector("#rate");
    const error = doc.querySelector("#error");
    const originalParent = video.parentNode;
    const placeholder = document.createElement("div");
    const rect = video.getBoundingClientRect();
    Object.assign(placeholder.style, {
      width: rect.width + "px",
      height: rect.height + "px",
      display: "grid",
      placeItems: "center",
      background: "#141418",
      color: "#d4d4d8",
      borderRadius: "10px",
      border: "1px solid rgb(255 255 255 / 0.1)",
      font: '13px/1.6 "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    });
    placeholder.textContent = "视频正在增强小窗中置顶播放，关闭小窗即可返回原处。";
    const originalStyle = video.getAttribute("style");
    const originalControls = video.controls;
    originalParent.insertBefore(placeholder, video);
    const state = { video, window: pip, caption, captions: true };
    const mutedTracks = new Map();
    active = state;
    let closed = false;
    let resizing;
    const events = ["play", "pause", "ended", "timeupdate", "durationchange", "loadedmetadata", "volumechange", "ratechange", "progress", "seeked"];
    function update() {
      play.textContent = video.paused ? "播放" : "暂停";
      play.setAttribute("aria-label", play.textContent);
      play.title = play.textContent;
      play.dataset.playing = !video.paused;
      seek.disabled = !Number.isFinite(video.duration) || video.duration <= 0;
      if (!seek.disabled) { seek.max = video.duration; seek.value = video.currentTime; }
      doc.querySelector("#time").textContent = clock(video.currentTime) + " / " + clock(video.duration);
      const effectiveVol = video.muted ? 0 : video.volume;
      volume.value = effectiveVol;
      volVal.textContent = Math.round(effectiveVol * 100) + "%";
      volDown.disabled = effectiveVol <= 0.001;
      volUp.disabled = !video.muted && video.volume >= 0.999;
      mute.textContent = video.muted ? "取消静音" : "静音";
      if (![...rate.options].some(option => Number(option.value) === video.playbackRate)) {
        const option = doc.createElement("option");
        option.value = video.playbackRate;
        option.textContent = video.playbackRate + "×";
        rate.append(option);
      }
      rate.value = video.playbackRate;
    }
    function restore() {
      if (closed) return;
      closed = true;
      clearTimeout(resizing);
      for (const event of events) video.removeEventListener(event, update);
      window.removeEventListener("pagehide", closeWindow);
      const wasPlaying = !video.paused && !video.ended;
      if (placeholder.isConnected) placeholder.replaceWith(video);
      else if (originalParent.isConnected) originalParent.append(video);
      else document.body.append(video);
      if (originalStyle === null) video.removeAttribute("style");
      else video.setAttribute("style", originalStyle);
      video.controls = originalControls;
      for (const [track, mode] of mutedTracks) track.mode = mode;
      active = null;
      video.dispatchEvent(new Event("timeupdate"));
      if (wasPlaying) void video.play().catch(() => {});
    }
    function closeWindow() { restore(); pip.close(); }
    pip.addEventListener("pagehide", restore, { once: true });
    window.addEventListener("pagehide", closeWindow, { once: true });
    pip.addEventListener("resize", () => {
      clearTimeout(resizing);
      resizing = setTimeout(() => {
        if (closed) return;
        savedSize = { width: pip.innerWidth, height: pip.innerHeight };
        chrome.storage.local.set({ "quiet-play:mini-size": savedSize }).catch(() => {});
      }, 250);
    });
    try {
      const wasPlaying = !video.paused;
      stage.prepend(video);
      video.controls = false;
      for (const [name, value] of Object.entries({ width: "100%", height: "100%", position: "static", display: "block", margin: "0", transform: "none", "object-fit": "contain", "max-width": "100%", "max-height": "100%" })) {
        video.style.setProperty(name, value, "important");
      }
      if (wasPlaying) void video.play().catch(() => { error.textContent = "点播放继续。"; });
      const togglePlay = () => {
        if (video.paused) void video.play().catch(() => { error.textContent = "播放失败，请返回原页检查播放器。"; });
        else video.pause();
      };
      const skip = delta => { if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + delta)); };
      play.onclick = togglePlay;
      video.addEventListener("click", togglePlay);
      pip.addEventListener("pagehide", () => video.removeEventListener("click", togglePlay), { once: true });
      doc.querySelector("#back").onclick = () => skip(-10);
      doc.querySelector("#forward").onclick = () => skip(10);
      const adjustVolume = delta => {
        const base = video.muted ? 0 : video.volume;
        const next = Math.max(0, Math.min(1, Math.round((base + delta) * 20) / 20));
        video.volume = next;
        video.muted = next <= 0;
        update();
      };
      const bindVolStep = (btn, delta) => {
        let pointerHandled = false;
        let holdTimeout = 0;
        let holdInterval = 0;
        const stopHold = (resetPointer = false) => {
          clearTimeout(holdTimeout);
          clearInterval(holdInterval);
          holdTimeout = 0;
          holdInterval = 0;
          if (resetPointer) pointerHandled = false;
        };
        btn.addEventListener("pointerdown", event => {
          if (event.button !== 0 || btn.disabled) return;
          event.preventDefault();
          pointerHandled = true;
          adjustVolume(delta);
          stopHold();
          holdTimeout = setTimeout(() => {
            holdInterval = setInterval(() => {
              if (btn.disabled) stopHold();
              else adjustVolume(delta);
            }, 90);
          }, 360);
        });
        btn.addEventListener("pointerup", () => stopHold(false));
        btn.addEventListener("pointercancel", () => stopHold(true));
        btn.addEventListener("pointerleave", () => stopHold(true));
        btn.addEventListener("click", () => {
          if (pointerHandled) { pointerHandled = false; return; }
          adjustVolume(delta);
        });
        pip.addEventListener("pagehide", () => stopHold(true), { once: true });
      };
      bindVolStep(volDown, -0.05);
      bindVolStep(volUp, 0.05);
      volumeGroup.addEventListener("wheel", event => {
        event.preventDefault();
        adjustVolume(event.deltaY < 0 ? 0.05 : -0.05);
      }, { passive: false });
      seek.oninput = () => { video.currentTime = Number(seek.value); };
      volume.oninput = () => { video.volume = Number(volume.value); video.muted = video.volume <= 0; };
      mute.onclick = () => { video.muted = !video.muted; };
      rate.onchange = () => { video.playbackRate = Number(rate.value); };
      doc.querySelector("#captions").onclick = event => {
        state.captions = !state.captions;
        event.target.textContent = state.captions ? "字幕开" : "字幕关";
        event.target.setAttribute("aria-pressed", state.captions);
        caption.hidden = !state.captions || !caption.textContent;
        if (!state.captions) {
          for (const track of video.textTracks) {
            if (track.mode === "showing") { mutedTracks.set(track, track.mode); track.mode = "hidden"; }
          }
        } else {
          for (const [track, mode] of mutedTracks) track.mode = mode;
          mutedTracks.clear();
        }
      };
      doc.querySelector("#return").onclick = () => { window.top.focus(); closeWindow(); };
      doc.addEventListener("keydown", event => {
        if (/INPUT|SELECT|BUTTON/.test(event.target.tagName)) return;
        if (event.code === "Space") { event.preventDefault(); togglePlay(); }
        if (event.key === "ArrowLeft") { event.preventDefault(); skip(-5); }
        if (event.key === "ArrowRight") { event.preventDefault(); skip(5); }
        if (event.key === "ArrowUp") { event.preventDefault(); adjustVolume(0.05); }
        if (event.key === "ArrowDown") { event.preventDefault(); adjustVolume(-0.05); }
        if (event.key === "m" || event.key === "M") { event.preventDefault(); video.muted = !video.muted; }
      });
      for (const event of events) video.addEventListener(event, update);
      update();
      video.dispatchEvent(new Event("timeupdate"));
    } catch (problem) {
      closeWindow();
      throw problem;
    }
  }

  function prepare(video) {
    launcher?.remove();
    const host = document.createElement("div");
    host.id = "quiet-play-mini-launcher";
    const shadow = host.attachShadow({ mode: "closed" });
    const enhanced = Boolean(topPip());
    shadow.innerHTML = `<style>
      :host { all: initial; position: fixed; top: 18px; right: 18px; z-index: 2147483647; }
      .box {
        color: #f4f4f5; background: rgb(20 20 24 / 0.94); backdrop-filter: blur(14px);
        border: 1px solid rgb(255 255 255 / 0.12); padding: 15px 17px; border-radius: 12px; max-width: 308px;
        font: 12.5px/1.65 "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        box-shadow: 0 16px 40px rgb(0 0 0 / 0.45);
      }
      .actions { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
      button {
        font: inherit; font-weight: 600; border: 1px solid transparent;
        color: #101012; background: #f4f4f5; border-radius: 8px; padding: 6.5px 14px;
        cursor: pointer; transition: background-color .14s, border-color .14s, color .14s;
      }
      button:hover:enabled { background: #ffffff; }
      #cancel {
        background: transparent; border-color: rgb(255 255 255 / 0.14); color: #a1a1aa; font-weight: 500;
      }
      #cancel:hover { background: rgb(255 255 255 / 0.08); color: #f4f4f5; }
      button:focus-visible { outline: 2px solid #60a5fa; outline-offset: 2px; }
      p { margin: 0; }
      #error { margin-top: 8px; color: #f87171; font-size: 11.5px; }
      #error:empty { display: none; }
    </style><div class="box"><p>${enhanced ? "点击下方按钮开启置顶画中画小窗，支持进度、倍速、音量与字幕控制。" : "当前浏览器或页面将使用标准画中画小窗。"}</p><div class="actions"><button id="open">${enhanced ? "打开增强小窗" : "打开标准小窗"}</button><button id="cancel">取消</button></div><p id="error" role="status"></p></div>`;
    document.documentElement.append(host);
    launcher = host;
    shadow.querySelector("#cancel").onclick = () => host.remove();
    shadow.querySelector("#open").onclick = async event => {
      event.target.disabled = true;
      try {
        if (!video.isConnected) throw new Error("播放器已切换，请重新打开扩展选择小窗。");
        await open(video);
        host.remove();
      } catch {
        shadow.querySelector("#error").textContent = "小窗未能打开。请先播放视频，再重试；网站也可能限制了画中画。";
        event.target.disabled = false;
      }
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === "quiet-play:mini-player-probe") {
      launcher?.remove();
      const found = findCandidate();
      candidate = found && { requestId: message.requestId, video: new WeakRef(found.video) };
      if (found) {
        const { active, playing, area } = found;
        chrome.runtime.sendMessage({
          type: "quiet-play:mini-player-candidate", requestId: message.requestId, active, playing, area
        }).catch(() => {});
      }
      respond(true);
    }
    if (message?.type === "quiet-play:mini-player" && candidate?.requestId === message.requestId) {
      const video = candidate.video.deref();
      candidate = null;
      if (!video?.isConnected) return;
      prepare(video);
      respond({ ok: true });
    }
  });

  return {
    video: () => active?.video,
    contains: video => active?.video === video,
    setCaption(video, text) {
      if (active?.video !== video) return false;
      active.caption.querySelector("span").textContent = text;
      active.caption.hidden = !text || !active.captions;
      return true;
    }
  };
})();


