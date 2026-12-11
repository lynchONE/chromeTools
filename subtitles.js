const playbackSubtitles = (() => {
  const frameToken = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const chinese = /^(?:zh(?:[-_]|$)|cmn(?:[-_]|$)|chi$|zho$)|中文|Chinese/i;
  const tracks = new WeakMap();
  const playbackEvents = ["timeupdate", "seeking", "seeked", "pause", "ended", "loadedmetadata"];
  let enabled = false;
  let player;

  function mainVideo(playingOnly) {
    const mini = miniVideoPlayer.video();
    if (mini && (!playingOnly || (!mini.paused && !mini.ended))) return mini;
    let best;
    let bestArea = 0;
    for (const video of document.querySelectorAll("video")) {
      if (playingOnly && (video.paused || video.ended)) {
        continue;
      }
      const { width, height } = video.getBoundingClientRect();
      const area = width * height;
      const visible = typeof video.checkVisibility === "function"
        ? video.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })
        : getComputedStyle(video).visibility !== "hidden";
      if (width >= 100 && height >= 60 && area > bestArea && visible) {
        best = video;
        bestArea = area;
      }
    }
    return best;
  }

  function clearTrack(track) {
    if (!track) {
      return;
    }
    track.mode = "hidden";
    for (const cue of Array.from(track.cues ?? [])) {
      track.removeCue(cue);
    }
  }

  function makeCue(start, end, text) {
    return new VTTCue(start, end, text.replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
  }

  function extensionTrack(state) {
    if (!state.timed) {
      state.timed = state.video.addTextTrack("subtitles", "原页播放 · 中文字幕", "zh");
      tracks.set(state.video, { timed: state.timed });
    }
    return state.timed;
  }

  function loadNativeCues(state) {
    const track = extensionTrack(state);
    clearTrack(track);
    for (const { start, end, text } of state.cues) {
      if (end + state.offset > 0) {
        track.addCue(makeCue(Math.max(0, start + state.offset), end + state.offset, text));
      }
    }
  }

  function releaseEmbedded(state) {
    if (state.embedded && state.embeddedMode !== undefined) {
      state.embedded.mode = state.embeddedMode;
      state.embeddedMode = undefined;
    }
  }

  function currentLine(cues, time) {
    const lines = [];
    let next;
    for (const cue of cues) {
      const start = cue.start ?? cue.startTime;
      if (start > time) {
        next = start;
        break;
      }
      if (time < (cue.end ?? cue.endTime)) {
        lines.push(cue.getCueAsHTML?.().textContent ?? cue.text);
      }
    }
    return { text: lines.join("\n").trim(), next };
  }

  function render(state) {
    const native = document.fullscreenElement === state.video;
    const useEmbedded = enabled && !state.local && state.embedded;
    const timed = state.local || (enabled && state.status === "found");
    if (useEmbedded) {
      state.embeddedMode ??= state.embedded.mode;
      state.embedded.mode = native ? "showing" : "hidden";
    } else {
      releaseEmbedded(state);
    }
    if (state.timed) {
      state.timed.mode = !useEmbedded && timed && native ? "showing" : "hidden";
    }
    state.video.toggleAttribute("data-quiet-play-native-subtitles",
      native && Boolean(useEmbedded || timed));

    const timedCues = useEmbedded ? state.embedded.cues ?? [] : timed ? state.cues : [];
    const offset = useEmbedded ? 0 : state.offset;
    const current = currentLine(timedCues, state.video.currentTime - offset);
    const text = current.text;
    const mini = miniVideoPlayer.setCaption(state.video, text);
    let display;
    if (text && state.video.isConnected) {
      if (mini) {
        display = "mini";
      } else if (native) {
        display = "native";
      } else {
        state.overlay ??= createSubtitleOverlay(state.video);
        if (state.overlay.show(text)) {
          display = "overlay";
        }
      }
    }
    if (!text || native || mini || !state.video.isConnected) {
      state.overlay?.hide();
    }
    return {
      frameToken,
      status: state.status,
      code: state.code,
      cueCount: timedCues.length,
      currentTime: state.video.currentTime,
      duration: state.video.duration,
      next: current.next === undefined ? undefined : current.next + offset,
      offset,
      display
    };
  }

  function bindVideo(video, fresh = false) {
    if (player?.video === video && player.page === location.href && !fresh) {
      return player;
    }
    const old = player;
    if (old) {
      old.overlay?.hide();
      releaseEmbedded(old);
      clearTrack(old.timed);
      old.video.removeAttribute("data-quiet-play-native-subtitles");
      old.video.textTracks.removeEventListener("addtrack", old.onTrack);
      old.embedded?.removeEventListener("cuechange", old.onTime);
      for (const event of playbackEvents) {
        old.video.removeEventListener(event, old.onTime);
      }
    }
    // addTextTrack has no removal API. Reuse extension tracks when the source changes.
    const state = {
      ...tracks.get(video), video, page: location.href, status: "idle", cues: [], offset: 0
    };
    state.onTrack = () => updateOnline();
    state.onTime = () => render(state);
    video.textTracks.addEventListener("addtrack", state.onTrack);
    for (const event of playbackEvents) {
      video.addEventListener(event, state.onTime);
    }
    player = state;
    return state;
  }

  function report(state, status) {
    state.status = status;
    chrome.runtime.sendMessage({
      type: "quiet-play:subtitle-status", player: render(state)
    }).catch(() => {});
  }

  function updateOnline() {
    const state = player;
    if (!state || !enabled || state.local) {
      return;
    }
    const embedded = Array.from(state.video.textTracks).find(track =>
      track !== state.timed &&
      (track.kind === "subtitles" || track.kind === "captions") &&
      (chinese.test(track.language) || chinese.test(track.label)) &&
      !state.failedTracks?.has(track)
    );
    if (embedded) {
      if (state.embedded !== embedded) {
        releaseEmbedded(state);
        state.embedded?.removeEventListener("cuechange", state.onTime);
        state.embedded = embedded;
        embedded.addEventListener("cuechange", state.onTime);
        report(state, "embedded");
      }
      return;
    }
    if (state.searched || state.video.paused || state.video.ended) {
      return;
    }
    state.searched = true;
    report(state, "searching");
    chrome.runtime.sendMessage({ type: "quiet-play:subtitle-lookup" }).then(result => {
      if (player !== state || !enabled || state.local || state.embedded || state.page !== location.href) {
        return;
      }
      state.code = result?.code;
      if (result?.status === "found") {
        state.cues = result.cues;
        loadNativeCues(state);
      }
      report(state, result?.status ?? "error");
    }).catch(() => {
      if (player === state && enabled && !state.local && !state.embedded) {
        report(state, "error");
      }
    });
  }

  function onPlay() {
    if (!enabled && !player?.local) {
      return;
    }
    const video = mainVideo(true);
    if (video) {
      const state = bindVideo(video);
      render(state);
      updateOnline();
    }
  }

  document.addEventListener("play", onPlay, true);
  document.addEventListener("playing", onPlay, true);
  document.addEventListener("fullscreenchange", () => {
    if (player) {
      render(player);
    }
  });
  document.addEventListener("error", event => {
    const track = event.target?.track;
    if (track && player?.embedded === track) {
      player.failedTracks ??= new WeakSet();
      player.failedTracks.add(track);
      releaseEmbedded(player);
      track.removeEventListener("cuechange", player.onTime);
      player.embedded = null;
      player.searched = false;
      updateOnline();
    }
  }, true);
  document.addEventListener("loadstart", event => {
    if (event.target === player?.video) {
      bindVideo(player.video, true);
      updateOnline();
    }
  }, true);
  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === "quiet-play:subtitle-player") {
      const playing = mainVideo(true);
      const answer = () => respond(player?.video.isConnected ? render(player) :
        { frameToken, status: "idle" });
      if (playing) {
        answer();
      } else if (player?.video.isConnected || mainVideo(false)) {
        // Give the frame that is playing priority over paused previews.
        setTimeout(answer, 50);
        return true;
      }
    }
    if (message?.type === "quiet-play:subtitle-file" && message.frameToken === frameToken) {
      const video = mainVideo(true) ?? mainVideo(false);
      const cues = parseSubtitles(message.text);
      if (video && cues.length) {
        const state = bindVideo(video);
        state.local = true;
        state.code = undefined;
        state.offset = 0;
        state.cues = cues;
        loadNativeCues(state);
        report(state, "local");
        respond(render(state));
      } else {
        respond(null);
      }
    }
    if (message?.type === "quiet-play:subtitle-clear-file" && message.frameToken === frameToken) {
      if (player?.local) {
        player.local = false;
        player.searched = false;
        player.cues = [];
        player.offset = 0;
        clearTrack(player.timed);
        report(player, "idle");
        updateOnline();
      }
      respond(true);
    }
    if (message?.type === "quiet-play:subtitle-shift" && message.frameToken === frameToken &&
        [0, -0.5, -0.1, 0.1, 0.5].includes(message.delta)) {
      if (player && (player.local || player.status === "found")) {
        player.offset = message.delta === 0 ? 0 : Math.round((player.offset + message.delta) * 10) / 10;
        loadNativeCues(player);
        respond(render(player));
      } else {
        respond(null);
      }
    }
  });

  return {
    setEnabled(value) {
      if (enabled === value) {
        return;
      }
      enabled = value;
      if (player) {
        player.searched = false;
        render(player);
      }
      onPlay();
    }
  };
})();
