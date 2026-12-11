const subtitleOverlaySupportsPopover =
  typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";
const subtitleOverlayStyle = new CSSStyleSheet();
subtitleOverlayStyle.replaceSync(`
  :host {
    all: initial !important;
    position: fixed !important;
    display: block !important;
    inset: auto !important;
    left: var(--quiet-play-left) !important;
    top: var(--quiet-play-top) !important;
    width: var(--quiet-play-width) !important;
    height: var(--quiet-play-height) !important;
    z-index: 2147483647 !important;
    pointer-events: none !important;
  }
  ${subtitleOverlaySupportsPopover ? ":host(:not(:popover-open))" : ":host([data-quiet-play-hidden])"} {
    display: none !important;
  }
  .caption {
    position: absolute;
    inset: auto 5% max(8%, 40px);
    text-align: center;
    pointer-events: none;
  }
  span {
    color: #fff;
    background: rgb(14 14 16 / .84);
    border: 1px solid rgb(255 255 255 / .08);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    border-radius: 7px;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
    padding: .16em .46em;
    font: 500 clamp(13.5px, calc(var(--quiet-play-height) * .039), 26px)/1.44 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    text-shadow: 0 1px 2px rgb(0 0 0 / .45);
    box-shadow: 0 4px 12px rgb(0 0 0 / .32);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
`);

function createSubtitleOverlay(video) {
  const host = document.createElement("div");
  host.dataset.quietPlaySubtitles = "";
  if (subtitleOverlaySupportsPopover) {
    host.popover = "manual";
  } else {
    host.setAttribute("data-quiet-play-hidden", "");
  }
  host.setAttribute("aria-hidden", "true");
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.adoptedStyleSheets = [subtitleOverlayStyle];
  const caption = document.createElement("div");
  caption.className = "caption";
  const line = document.createElement("span");
  caption.append(line);
  shadow.append(caption);
  let animation = 0;

  function layout() {
    if (!video.isConnected || !host.isConnected) {
      host.remove();
      animation = 0;
      return false;
    }
    const rect = video.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const width = Math.max(0, Math.min(innerWidth, rect.right) - left);
    const height = Math.max(0, Math.min(innerHeight, rect.bottom) - top);
    const visible = width >= 100 && height >= 60;
    line.hidden = !visible;
    if (visible) {
      host.style.setProperty("--quiet-play-left", left + "px");
      host.style.setProperty("--quiet-play-top", top + "px");
      host.style.setProperty("--quiet-play-width", width + "px");
      host.style.setProperty("--quiet-play-height", height + "px");
    }
    return visible;
  }

  function followVideo() {
    layout();
    if (animation) {
      animation = requestAnimationFrame(followVideo);
    }
  }

  function hide() {
    cancelAnimationFrame(animation);
    animation = 0;
    if (!subtitleOverlaySupportsPopover) {
      host.setAttribute("data-quiet-play-hidden", "");
    }
    host.remove();
  }

  return {
    show(text) {
      const parent = document.fullscreenElement ?? document.body;
      if (!text || !parent || parent === video || !parent.contains(video)) {
        hide();
        return false;
      }
      if (host.parentNode !== parent) {
        parent.append(host);
      }
      if (subtitleOverlaySupportsPopover) {
        if (!host.matches(":popover-open")) {
          host.showPopover();
        }
      } else {
        host.removeAttribute("data-quiet-play-hidden");
      }
      if (line.textContent !== text) {
        line.textContent = text;
      }
      const visible = layout();
      if (!animation) {
        animation = requestAnimationFrame(followVideo);
      }
      return visible;
    },
    hide
  };
}
