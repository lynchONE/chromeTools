(() => {
  // Older Chrome may inject this script into the extension's isolated world.
  if (globalThis.chrome?.runtime?.id) return;

  window.addEventListener("quiet-play:guard-probe", event => event.preventDefault());
  let enabled = /(?:^|\.)missav\d*\.[a-z0-9.-]+$/i.test(location.hostname);
  let playerGuardUntil = 0;

  window.addEventListener("quiet-play:enabled", (event) => {
    enabled = event.detail === true;
    if (!enabled) {
      playerGuardUntil = 0;
    }
  });

  const playButtonSelector = [
    "[data-plyr='play']",
    "[data-plyr='restart']",
    ".plyr__control--overlaid",
    ".plyr__controls button",
    ".vjs-big-play-button",
    ".vjs-play-control",
    ".dplayer-play-icon",
    ".dplayer-bezel",
    ".art-state",
    ".art-control-playAndPause",
    ".jw-display-icon-container",
    ".jw-icon-playback",
    "button[aria-label*='play' i]",
    "button[title*='play' i]",
    "button[aria-label*='播放']",
    "button[title*='播放']",
    "[role='button'][aria-label*='play' i]",
    "[role='button'][aria-label*='播放']",
    "[class*='play-btn' i]",
    "[class*='play_btn' i]",
    "[class*='playbutton' i]",
    "[class*='btn-play' i]"
  ].join(",");

  const playerContainerSelector = [
    ".plyr",
    ".plyr__video-wrapper",
    ".video-js",
    ".dplayer",
    ".artplayer-app",
    ".jwplayer",
    "#player",
    "#video-player",
    ".video-player"
  ].join(",");

  function getMainPlayerElements() {
    const candidates = new Set(document.querySelectorAll(playerContainerSelector));
    for (const video of document.querySelectorAll("video")) {
      if (!video.closest("a[href]")) {
        candidates.add(video);
      }
    }
    return [...candidates].filter((el) => {
      if (!(el instanceof Element) || el.closest("a[href]")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width >= 160 && rect.height >= 100;
    });
  }

  function isPlayerInteraction(event) {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    for (const node of path) {
      if (!(node instanceof Element)) continue;
      if (node.matches(playButtonSelector)) {
        return true;
      }
      if ((node.tagName === "VIDEO" || node.matches(playerContainerSelector)) && !node.closest("a[href]")) {
        return true;
      }
    }

    if (typeof event.clientX === "number" && typeof event.clientY === "number" &&
        (event.clientX !== 0 || event.clientY !== 0)) {
      const x = event.clientX;
      const y = event.clientY;
      for (const playerEl of getMainPlayerElements()) {
        const rect = playerEl.getBoundingClientRect();
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return true;
        }
      }
    }
    return false;
  }

  function markPlayerInteraction(event) {
    if (!enabled || !event.isTrusted) return;
    if (isPlayerInteraction(event)) {
      playerGuardUntil = performance.now() + 1200;
    }
  }

  function isGuardingPlayer(event) {
    if (!enabled) return false;
    if (performance.now() <= playerGuardUntil) return true;
    if (event && isPlayerInteraction(event)) {
      playerGuardUntil = performance.now() + 1200;
      return true;
    }
    return false;
  }

  window.addEventListener("pointerdown", markPlayerInteraction, true);
  window.addEventListener("mousedown", markPlayerInteraction, true);
  window.addEventListener("touchstart", markPlayerInteraction, true);
  window.addEventListener("play", (event) => {
    if (enabled && event.target instanceof HTMLVideoElement && !event.target.closest("a[href]") &&
        navigator.userActivation?.isActive) {
      playerGuardUntil = performance.now() + 1200;
    }
  }, true);

  function opensNewContext(target, noOpener = false) {
    const lowerTarget = target.toLowerCase();
    if (lowerTarget === "_self" || lowerTarget === "_parent" || lowerTarget === "_top") {
      return false;
    }
    if (lowerTarget === "_blank" || noOpener) {
      return true;
    }
    if (target === window.name) {
      return false;
    }
    return !Array.from(document.querySelectorAll("iframe[name], frame[name]")).some(
      (frame) => frame.name === target && frame.contentWindow
    );
  }

  window.open = new Proxy(window.open, {
    apply(open, receiver, args) {
      if (isGuardingPlayer()) {
        const target = args[1] === undefined ? "" : String(args[1]);
        const features = args[2] === undefined ? "" : String(args[2]);
        const noOpener = /(?:^|[,\s])(?:noopener|noreferrer)(?:$|[=,\s])/i.test(features);
        if (opensNewContext(target || "_blank", noOpener)) {
          return null;
        }
        return Reflect.apply(open, receiver, [args[0], target, features]);
      }
      return Reflect.apply(open, receiver, args);
    }
  });

  function targetFor(element, override) {
    return override ?? element.getAttribute("target") ??
      document.querySelector("base[target]")?.getAttribute("target") ?? "";
  }

  function blockLink(event) {
    if (!enabled || (event.isTrusted && (
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
    ))) {
      return;
    }
    if (!isGuardingPlayer(event)) {
      return;
    }
    const link = event.composedPath().find((node) =>
      node instanceof Element && node.matches("a[href], area[href], svg a[target]")
    );
    if (!link || link.hasAttribute("download")) {
      return;
    }
    const noOpener = link.relList?.contains("noopener") || link.relList?.contains("noreferrer");
    if (opensNewContext(targetFor(link) || "_self", noOpener)) {
      // 阻止播放器点击时触发的弹窗跳转，同时保留播放器自身的播放事件
      event.preventDefault();
    }
  }

  window.addEventListener("click", blockLink, true);
  window.addEventListener("click", blockLink);

  function formOpensTab(form, submitter) {
    const noOpener = form.relList.contains("noopener") || form.relList.contains("noreferrer");
    const target = targetFor(form, submitter?.getAttribute("formtarget"));
    return opensNewContext(target || "_self", noOpener);
  }

  window.addEventListener("submit", (event) => {
    if (isGuardingPlayer(event) && event.target instanceof HTMLFormElement &&
        formOpensTab(event.target, event.submitter)) {
      event.preventDefault();
    }
  });

  HTMLFormElement.prototype.submit = new Proxy(HTMLFormElement.prototype.submit, {
    apply(submit, form, args) {
      if (isGuardingPlayer() && form instanceof HTMLFormElement && formOpensTab(form)) {
        return;
      }
      return Reflect.apply(submit, form, args);
    }
  });
})();
