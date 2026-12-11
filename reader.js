(() => {
  let session;
  let cancelPicker;
  let writeQueue = Promise.resolve();
  const settingsKey = "quiet-play:reader-settings";
  const bookshelfKey = "quiet-play:bookshelf";
  const autoOpenKey = "quiet-play:auto-open";
  const parseUrlSafe = (value, base) => readerExtract.parseUrlSafe(value, base);
  const style = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    dialog {
      --paper: #f6f3ec;
      --ink: #292520;
      --muted: #7d756b;
      --line: #e4ded2;
      --line-strong: #cfc7b8;
      --surface: #fdfbf7;
      --hover: #ede8dc;
      --primary: #292520;
      --primary-fg: #fdfbf7;
      --accent: #2563eb;
      --accent-soft: rgb(37 99 235 / 0.09);
      --accent-border: rgb(37 99 235 / 0.28);
      --switch-on: #292520;
      --switch-off: #d5cec0;
      --header-bg: rgb(253 251 247 / 0.88);
      --shadow: 0 14px 36px rgb(28 25 23 / 0.12), 0 2px 6px rgb(28 25 23 / 0.05);
      position: fixed; inset: 0; width: 100%; height: 100dvh; max-width: none; max-height: none;
      margin: 0; padding: 0; border: 0; color: var(--ink); background: var(--paper);
      font: 13.5px/1.5 "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
      color-scheme: light;
    }
    dialog[data-theme=night] {
      --paper: #101012;
      --ink: #e4e4e7;
      --muted: #94949e;
      --line: rgb(255 255 255 / 0.09);
      --line-strong: rgb(255 255 255 / 0.17);
      --surface: #18181c;
      --hover: #23232a;
      --primary: #f4f4f5;
      --primary-fg: #101012;
      --accent: #60a5fa;
      --accent-soft: rgb(96 165 250 / 0.14);
      --accent-border: rgb(96 165 250 / 0.34);
      --switch-on: #3b82f6;
      --switch-off: #34343c;
      --header-bg: rgb(24 24 28 / 0.88);
      --shadow: 0 18px 44px rgb(0 0 0 / 0.58);
      color-scheme: dark;
    }
    dialog[data-theme=white] {
      --paper: #f7f7f5;
      --surface: #ffffff;
      --ink: #18181b;
      --muted: #71717a;
      --line: #e6e5e0;
      --line-strong: #d4d3cc;
      --hover: #ecebe7;
      --primary: #18181b;
      --primary-fg: #ffffff;
      --switch-on: #18181b;
      --switch-off: #d4d3ce;
      --header-bg: rgb(255 255 255 / 0.88);
    }
    dialog[data-theme=green] {
      --paper: #e9f0ea;
      --surface: #f5faf6;
      --ink: #1b2a21;
      --muted: #617869;
      --line: #d4e3d7;
      --line-strong: #bdd3c2;
      --hover: #e1ece3;
      --primary: #1b2a21;
      --primary-fg: #f5faf6;
      --accent: #2f6f4e;
      --accent-soft: rgb(47 111 78 / 0.11);
      --accent-border: rgb(47 111 78 / 0.3);
      --switch-on: #2f6f4e;
      --switch-off: #c2d6c7;
      --header-bg: rgb(245 250 246 / 0.88);
    }
    .layout { height: 100%; display: flex; flex-direction: column; }
    header {
      flex: none; display: flex; align-items: center; gap: 8px; padding: 9px 22px;
      background: var(--header-bg); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--line); position: relative; z-index: 2;
    }
    /* 顶栏底边的本章阅读进度 */
    .read-progress { position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; pointer-events: none; }
    .read-progress i {
      display: block; height: 100%; background: var(--accent); opacity: .85;
      transform-origin: left center; transform: scaleX(0); transition: transform .12s linear;
    }
    header strong {
      margin-right: auto; font-size: 14px; font-weight: 700; letter-spacing: -.01em;
      display: inline-flex; align-items: center; gap: 8px;
    }
    button, select, summary { font: inherit; color: inherit; cursor: pointer; }
    button {
      background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
      padding: 5.5px 12px; font-size: 12px; font-weight: 550;
      transition: background-color .14s, border-color .14s, color .14s;
    }
    button:hover, summary:hover { background: var(--hover); border-color: var(--line-strong); }
    button[aria-pressed=true] {
      color: var(--accent); background: var(--accent-soft); border-color: var(--accent-border); font-weight: 600;
    }
    button:disabled { opacity: .4; cursor: not-allowed; }
    button:focus-visible, summary:focus-visible, input:focus-visible, select:focus-visible {
      outline: 2px solid var(--accent); outline-offset: 2px;
    }
    #close {
      color: var(--muted); background: transparent; border-color: transparent;
      margin-left: 2px; padding: 5.5px 10px;
    }
    #close:hover { color: var(--ink); background: var(--hover); border-color: var(--line); }
    .settings, .shelf-menu { position: relative; }
    summary {
      padding: 5.5px 12px; border-radius: 8px; border: 1px solid var(--line);
      background: var(--surface); font-size: 12px; font-weight: 550;
      list-style: none; user-select: none; transition: background-color .14s, border-color .14s;
      display: inline-flex; align-items: center; gap: 6px;
    }
    summary::-webkit-details-marker { display: none; }
    summary::after { content: '▾'; font-size: 11px; color: var(--muted); }
    .settings[open] summary, .shelf-menu[open] summary { background: var(--hover); border-color: var(--line-strong); }
    .settings[open] summary::after, .shelf-menu[open] summary::after { content: '▴'; color: var(--ink); }
    .settings-panel, .shelf-panel {
      position: absolute; top: calc(100% + 8px); right: 0; width: 356px;
      max-height: calc(100dvh - 100px); overflow-y: auto; padding: 12px 16px 14px;
      background: var(--surface); border: 1px solid var(--line); border-radius: 14px;
      box-shadow: var(--shadow); z-index: 20;
    }
    .shelf-panel { width: 348px; padding: 12px 14px 14px; }
    .shelf-panel-head {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-bottom: 10px; margin-bottom: 8px; border-bottom: 1px solid var(--line);
    }
    .shelf-panel-head strong { margin: 0; font-size: 13px; }
    .shelf-panel-hint { font-size: 11px; color: var(--muted); }
    .shelf-list { display: flex; flex-direction: column; gap: 6px; max-height: 380px; overflow-y: auto; }
    .shelf-empty { padding: 24px 12px; text-align: center; color: var(--muted); font-size: 12.5px; line-height: 1.6; }
    .shelf-item {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px;
      background: var(--paper); transition: border-color .14s, background-color .14s;
    }
    .shelf-item:hover { border-color: var(--line-strong); background: var(--hover); }
    .shelf-item.current { border-color: var(--accent-border); background: var(--accent-soft); }
    .shelf-item-main {
      flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 2px;
      background: transparent; border: 0; padding: 0; text-align: left;
    }
    .shelf-item-main:hover { background: transparent; }
    .shelf-item-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .shelf-item-title {
      font-size: 12.5px; font-weight: 650; color: var(--ink);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .shelf-item-badge {
      font-size: 10px; padding: 0 6px; border-radius: 999px;
      background: var(--surface); border: 1px solid var(--line); color: var(--muted); flex: none;
    }
    .shelf-item.current .shelf-item-badge { color: var(--accent); border-color: var(--accent-border); font-weight: 600; }
    .shelf-item-chap {
      font-size: 11.5px; color: var(--accent); font-weight: 550;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .shelf-item-meta { font-size: 11px; color: var(--muted); }
    .shelf-remove-btn {
      flex: none; padding: 4px 8px; font-size: 11px; border-radius: 6px;
      color: var(--muted); background: transparent; border: 1px solid transparent;
    }
    .shelf-remove-btn:hover { color: #dc2626; background: rgb(220 38 38 / 0.1); border-color: rgb(220 38 38 / 0.24); }
    .settings-panel .setting-row {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 12.5px; font-weight: 550;
    }
    .settings-panel .setting-label { flex: none; white-space: nowrap; color: var(--ink); }
    .settings-panel .setting-switch-row { cursor: pointer; user-select: none; }
    .pill-group {
      display: inline-flex; align-items: center; gap: 3px;
      background: var(--paper); border: 1px solid var(--line);
      border-radius: 8px; padding: 2.5px;
    }
    .pill-btn {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 8px; border: 0; border-radius: 6px;
      background: transparent; color: var(--muted); font-size: 11.5px; font-weight: 500;
      transition: background-color .14s, color .14s, box-shadow .14s;
    }
    .pill-btn:hover { color: var(--ink); background: var(--hover); }
    .pill-btn[aria-pressed=true] {
      background: var(--surface); color: var(--ink); font-weight: 600;
      box-shadow: 0 1px 2px rgb(0 0 0 / 0.1);
    }
    .theme-dot {
      width: 9px; height: 9px; border-radius: 50%;
      border: 1px solid rgb(0 0 0 / 0.18); flex: none;
    }
    .range-control {
      display: flex; align-items: center; gap: 6px;
      width: 242px; flex: none;
    }
    .step-btn {
      width: 25px; height: 25px; padding: 0; flex: none;
      display: inline-flex; align-items: center; justify-content: center;
      border-radius: 6px; border: 1px solid var(--line);
      background: var(--paper); color: var(--ink);
      font-size: 14px; font-weight: 600; line-height: 1;
      user-select: none; -webkit-user-select: none;
      transition: background-color .12s, border-color .12s, color .12s, transform .08s;
    }
    .step-btn:hover:enabled {
      border-color: var(--line-strong); color: var(--ink); background: var(--hover);
    }
    .step-btn:active:enabled { transform: scale(0.92); }
    .range-control input[type=range] {
      flex: 1; min-width: 0; height: 20px; margin: 0;
      -webkit-appearance: none; appearance: none; background: transparent; cursor: pointer;
    }
    .range-control input[type=range]::-webkit-slider-runnable-track {
      height: 4px; border-radius: 999px; background: var(--line-strong);
    }
    .range-control input[type=range]::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none; width: 14px; height: 14px; margin-top: -5px;
      border-radius: 50%; background: var(--surface); border: 2px solid var(--primary);
      box-shadow: 0 1px 3px rgb(0 0 0 / 0.2);
    }
    .range-control output {
      color: var(--ink); font-weight: 600; width: 54px; flex: none; text-align: right;
      font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap;
      cursor: pointer; border-radius: 4px; padding: 2px 3px;
      transition: background-color .12s;
    }
    .range-control output:hover { background: var(--hover); }
    input[type=checkbox][role=switch] {
      appearance: none; -webkit-appearance: none;
      width: 34px; height: 20px; flex: none; margin: 0;
      background: var(--switch-off); border-radius: 999px; cursor: pointer;
      position: relative; transition: background-color .18s ease;
    }
    input[type=checkbox][role=switch]::after {
      content: ""; position: absolute; width: 16px; height: 16px; left: 2px; top: 2px;
      border-radius: 50%; background: #fff; box-shadow: 0 1px 2.5px rgb(0 0 0 / 0.24);
      transition: transform .2s cubic-bezier(0.34, 1.45, 0.64, 1);
    }
    input[type=checkbox][role=switch]:checked { background: var(--switch-on); }
    input[type=checkbox][role=switch]:checked::after { transform: translateX(14px); }
    .settings-actions {
      display: grid; grid-template-columns: 1fr auto; gap: 8px; margin-top: 12px;
    }
    #pick {
      width: 100%; color: var(--ink); background: var(--paper);
      border: 1px dashed var(--line-strong); padding: 7.5px 12px; text-align: center;
    }
    #pick:hover { border-color: var(--accent-border); color: var(--accent); background: var(--accent-soft); }
    #reset-settings {
      color: var(--muted); background: var(--paper);
      border: 1px solid var(--line); padding: 7.5px 12px; white-space: nowrap;
    }
    #reset-settings:hover { color: var(--ink); border-color: var(--line-strong); background: var(--hover); }
    .main-body { flex: 1; min-height: 0; display: flex; overflow: hidden; position: relative; }
    .toc-sidebar {
      width: 272px; flex: none; background: var(--surface); border-right: 1px solid var(--line);
      display: flex; flex-direction: column; min-height: 0; z-index: 1;
    }
    .toc-head {
      display: flex; align-items: center; gap: 7px; padding: 11px 14px 9px;
      border-bottom: 1px solid var(--line); font-size: 12px; font-weight: 650; color: var(--muted);
    }
    .toc-badge {
      background: var(--paper); border: 1px solid var(--line); color: var(--muted); padding: 0 7px;
      border-radius: 999px; font-size: 10.5px; font-weight: 600; font-variant-numeric: tabular-nums;
    }
    .toc-locate-btn {
      margin-left: auto; padding: 2.5px 8px; font-size: 11px; border-radius: 6px;
      background: var(--paper); border: 1px solid var(--line); color: var(--muted);
    }
    .toc-locate-btn:hover { color: var(--ink); border-color: var(--line-strong); }
    .toc-search { padding: 8px 12px; border-bottom: 1px solid var(--line); }
    #toc-filter {
      width: 100%; padding: 6px 10px; border: 1px solid var(--line); border-radius: 7px;
      background: var(--paper); color: var(--ink); font: 12px/1.4 inherit;
    }
    .toc-list {
      flex: 1; min-height: 0; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 2px;
    }
    .toc-list::-webkit-scrollbar { width: 7px; }
    .toc-list::-webkit-scrollbar-thumb { background: var(--line-strong); border-radius: 999px; }
    .toc-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      width: 100%; text-align: left; padding: 6.5px 10px; border: 0; border-left: 2px solid transparent;
      border-radius: 6px; background: transparent; color: var(--ink); font-size: 12.5px;
      line-height: 1.4; cursor: pointer;
    }
    .toc-item:hover { background: var(--hover); }
    .toc-item.active {
      background: var(--accent-soft); color: var(--accent); border-left-color: var(--accent); font-weight: 600;
    }
    .toc-item-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
    .toc-item-tag {
      font-size: 10px; color: var(--muted); background: var(--paper); border: 1px solid var(--line);
      padding: 0 6px; border-radius: 999px; flex: none;
    }
    .toc-item.active .toc-item-tag { color: var(--accent); border-color: var(--accent-border); }
    .toc-empty { padding: 24px 12px; text-align: center; color: var(--muted); font-size: 12px; }
    .toc-pager {
      flex: none; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 6px;
      padding: 7px 10px; border-bottom: 1px solid var(--line); background: var(--paper);
    }
    .toc-pager button {
      padding: 3.5px 8.5px; font-size: 11px; border-radius: 6px;
      background: var(--surface); border: 1px solid var(--line); color: var(--ink); white-space: nowrap;
    }
    .toc-pager button:hover:enabled { border-color: var(--line-strong); background: var(--hover); }
    .toc-pager select {
      width: 100%; min-width: 0; padding: 3.5px 6px; font-size: 11px; border-radius: 6px;
      border: 1px solid var(--line); background: var(--surface); color: var(--ink); text-align: center;
    }
    .toc-foot {
      flex: none; padding: 7px 12px; border-top: 1px solid var(--line); font-size: 11.5px; color: var(--muted);
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }
    .toc-foot a { font-size: 11.5px; white-space: nowrap; }
    .chapter-nav { display: inline-flex; align-items: center; gap: 4px; }
    .chapter-nav button { padding: 5px 10px; font-size: 12px; }
    .footer button.secondary-btn {
      color: var(--ink); background: var(--surface); border-color: var(--line);
    }
    .footer button.secondary-btn:hover:enabled { background: var(--hover); border-color: var(--line-strong); }
    .viewport {
      overflow-y: scroll; overflow-x: hidden; flex: 1; min-width: 0; min-height: 0; overscroll-behavior: contain;
      scroll-behavior: auto; scrollbar-width: auto; scrollbar-gutter: stable; outline: none;
    }
    .viewport::-webkit-scrollbar { width: 12px; }
    .viewport::-webkit-scrollbar-track { background: var(--paper); }
    .viewport::-webkit-scrollbar-thumb {
      background: var(--line-strong); border: 3px solid var(--paper); border-radius: 999px;
    }
    .viewport::-webkit-scrollbar-thumb:hover { background: var(--muted); }
    .content { margin: 0 auto; width: min(calc(100% - 48px), var(--width, 800px)); padding: 48px 0 24px; }
    article { margin-bottom: 56px; }
    article + article { border-top: 1px solid var(--line); padding-top: 48px; }
    h1 {
      font: 650 1.2em/1.55 "Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      text-align: center; margin: 0 0 36px; color: var(--ink); letter-spacing: -.01em;
    }
    p.paragraph { margin: 0 0 .95em; white-space: pre-wrap; overflow-wrap: anywhere; text-indent: 2em; }
    .novel {
      font-size: var(--size, 22px); line-height: var(--line-height, 1.9);
      font-family: "Songti SC", "Noto Serif SC", Georgia, SimSun, serif;
    }
    .comic figure { margin: 0 0 14px; position: relative; border-radius: 6px; overflow: hidden; }
    .comic img { width: 100%; height: auto; display: block; object-fit: contain; background: var(--hover); }
    .image-error {
      display: none; padding: 20px; border: 1px dashed var(--line-strong); border-radius: 8px;
      background: var(--surface); text-align: center; font-size: 13px;
    }
    figure.failed img { display: none; }
    figure.failed .image-error { display: block; }
    .empty-chapter-box {
      margin: 18px 0; padding: 28px 20px; border: 1px dashed var(--line-strong); border-radius: 10px;
      background: var(--surface); text-align: center; color: var(--muted); font-size: 14px; line-height: 1.7;
    }
    .empty-chapter-box p { margin: 0 0 14px; }
    .empty-chapter-actions { display: flex; justify-content: center; align-items: center; gap: 10px; flex-wrap: wrap; }
    .empty-chapter-actions a, .empty-chapter-actions button {
      font: 500 13px/1 system-ui, -apple-system, sans-serif; padding: 8px 14px; border-radius: 999px;
      border: 1px solid var(--line); background: var(--paper); color: var(--ink); text-decoration: none; cursor: pointer;
    }
    .empty-chapter-actions button.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-fg); }
    a { color: var(--accent); text-underline-offset: 3px; }
    .footer {
      text-align: center; padding: 24px 16px 64px;
      font: 12.5px/1.8 system-ui, sans-serif; color: var(--muted);
    }
    .footer p { white-space: pre-line; margin: 0 0 14px; }
    .footer button {
      color: var(--primary-fg); background: var(--primary); border-color: var(--primary);
      padding: 8px 22px; margin-right: 12px; border-radius: 999px; font-weight: 600;
    }
    .footer button:hover:enabled { opacity: .9; }
    .footer a { font-size: 12px; color: var(--muted); }
    .footer a:hover { color: var(--accent); }
    .page-controls {
      display: flex; gap: 18px; align-items: center; justify-content: center;
      padding: 10px 16px; background: var(--header-bg); backdrop-filter: blur(12px);
      border-top: 1px solid var(--line);
    }
    #page-count {
      color: var(--ink); background: var(--surface); border: 1px solid var(--line);
      padding: 3px 12px; border-radius: 999px;
      font: 600 12px/1.5 system-ui, sans-serif; font-variant-numeric: tabular-nums;
      min-width: 64px; text-align: center;
    }
    .paged img { max-height: calc(100dvh - 185px); width: auto; max-width: 100%; margin: auto; border-radius: 6px; }
    .paged h1 { font-size: 12.5px; color: var(--muted); font-weight: 500; margin-bottom: 14px; }
    .paged .content { padding-top: 16px; }
    .paged article { margin: 0; border-top: 0; padding-top: 0; }
    .paged .footer { padding-bottom: 20px; }
    .notice {
      position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 16px; padding: 9px 18px;
      color: #f4f4f5; background: rgb(20 20 24 / 0.94); backdrop-filter: blur(12px);
      border: 1px solid rgb(255 255 255 / 0.14); border-radius: 999px; z-index: 2147483647;
      font: 500 12.5px/1.5 system-ui, sans-serif; box-shadow: 0 12px 32px rgb(0 0 0 / 0.36);
    }
    .notice button {
      color: #60a5fa; background: transparent; border: 0; border-left: 1px solid rgb(255 255 255 / 0.16);
      border-radius: 0; padding: 2px 0 2px 14px; font-weight: 600;
    }
    .notice button:hover { color: #93c5fd; background: transparent; border-color: rgb(255 255 255 / 0.16); }
    .outline {
      position: fixed; border: 2px solid #2563eb; background: rgb(37 99 235 / 0.1);
      border-radius: 6px; pointer-events: none; z-index: 2147483646;
      transition: all 0.06s ease-out;
    }
    @media(max-width: 720px) {
      header { padding: 9px 14px; gap: 6px; }
      .toc-sidebar { position: absolute; left: 0; top: 0; bottom: 0; box-shadow: var(--shadow); z-index: 5; }
      .content { width: calc(100% - 32px); padding-top: 32px; }
      .settings-panel { position: fixed; top: 56px; right: 12px; width: min(356px, calc(100vw - 24px)); }
      .range-control { flex: 1; width: auto; max-width: 242px; min-width: 0; }
      #close { padding-left: 10px; }
    }
  `;

  function normUrl(rawUrl) {
    const parsed = parseUrlSafe(rawUrl, location.href);
    if (!parsed) return rawUrl;
    parsed.hash = "";
    return parsed.href;
  }

  function chapterBaseUrl(rawUrl) {
    const parsed = parseUrlSafe(rawUrl, location.href);
    if (!parsed) return rawUrl;
    parsed.hash = "";
    parsed.pathname = parsed.pathname.replace(/([/_-]\d+)[_-][2-9]\d*(\.[a-z0-9]+)$/i, "$1$2");
    return parsed.href;
  }

  function progressKey(mode, url) {
    return "quiet-play:reading:" + mode + ":" + normUrl(url);
  }

  function normBookKey(rawUrl) {
    const parsed = parseUrlSafe(rawUrl || "", location.href);
    if (!parsed) return "";
    return (parsed.origin + parsed.pathname).replace(/\/(?:index\.[a-z0-9]+)?$/i, "");
  }

  function findBookInShelf(shelf, bookId, bookUrl, chapterUrl, bookTitle, site) {
    if (!Array.isArray(shelf)) return -1;
    const idNorm = normBookKey(bookId);
    const urlNorm = normBookKey(bookUrl);
    const chapNorm = normBookKey(chapterUrl);
    return shelf.findIndex(entry => {
      if (!entry) return false;
      const entryId = normBookKey(entry.id || entry.bookUrl);
      const entryBookUrl = normBookKey(entry.bookUrl || entry.id);
      const entryChapUrl = normBookKey(entry.chapterUrl);
      if (idNorm && entryId && idNorm === entryId) return true;
      if (urlNorm && entryBookUrl && urlNorm === entryBookUrl) return true;
      if (entryId && chapNorm && chapNorm.startsWith(entryId + "/")) return true;
      if (idNorm && entryChapUrl && entryChapUrl.startsWith(idNorm + "/")) return true;
      if (site && entry.site === site && bookTitle && entry.title === bookTitle &&
          !["未命名作品", "当前章节"].includes(bookTitle)) {
        return true;
      }
      return false;
    });
  }

  function selectorFor(element) {
    if (element === document.body) return "body";
    if (element.id) return "#" + CSS.escape(element.id);
    const parts = [];
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const siblings = [...node.parentElement.children].filter(child => child.tagName === node.tagName);
      parts.unshift(node.localName + ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")");
    }
    return "body > " + parts.join(" > ");
  }

  function pick(mode) {
    cancelPicker?.();
    const host = document.createElement("div");
    host.dataset.quietPlayReader = "picker";
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `<style>${style}</style><div class="notice">移动鼠标选择${mode === "novel" ? "正文" : "漫画"}区域，点击确认。Esc 取消。<button>取消</button></div><div class="outline"></div>`;
    document.documentElement.append(host);
    const outline = shadow.querySelector(".outline");
    let selected;
    function move(event) {
      if (event.composedPath().includes(host)) return;
      let target = event.target;
      if (!(target instanceof Element)) return;
      if (mode === "novel") target = target.closest("article,main,#content,#chaptercontent,.read-content,.chapter-content") || target.closest("div,section,p");
      else {
        target = target.closest("img") || target;
        let parent = target.parentElement;
        for (let i = 0; parent && i < 3; i++, parent = parent.parentElement) {
          if (parent.querySelectorAll("img").length > 1) { target = parent; break; }
        }
      }
      if (!target || target === document.documentElement || target === host) return;
      selected = target;
      const rect = selected.getBoundingClientRect();
      Object.assign(outline.style, { left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px" });
    }
    function click(event) {
      if (!selected || event.composedPath().includes(host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const chosen = selected;
      cleanup();
      void open(mode, chosen);
    }
    function key(event) { if (event.key === "Escape") { event.preventDefault(); cleanup(); } }
    function cleanup() {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
      host.remove();
      cancelPicker = null;
    }
    document.addEventListener("pointermove", move, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    shadow.querySelector("button").onclick = cleanup;
    cancelPicker = cleanup;
  }

  async function fetchHtmlDoc(url, signal) {
    let response;
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetch(url, {
          credentials: "same-origin",
          signal: combineAbortSignals([signal, requestTimeoutSignal(15000)])
        });
        if (response.ok && new URL(response.url).origin === location.origin) {
          break;
        }
        const statusErr = new Error("章节请求失败，可重试或打开原页。");
        statusErr.status = response.status;
        throw statusErr;
      } catch (err) {
        lastError = err;
        if (signal?.aborted || err?.status === 404 || attempt === 1) {
          throw lastError instanceof Error ? lastError : new Error("章节请求失败，可重试或打开原页。");
        }
        await new Promise(resolve => setTimeout(resolve, 350));
      }
    }
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > 4 * 1024 * 1024) throw new Error("章节页面过大，请打开原页继续。");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const preview = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
    const charset = (response.headers.get("content-type") || "").match(/charset\s*=\s*([^;\s]+)/i)?.[1]
      || preview.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || "utf-8";
    let decoder;
    try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
    return { doc: new DOMParser().parseFromString(decoder.decode(bytes), "text/html"), url: response.url };
  }

  async function fetchChapter(url, mode, selector, signal) {
    const { doc, url: finalUrl } = await fetchHtmlDoc(url, signal);
    const selected = selector ? doc.querySelector(selector) : null;
    const chapter = readerExtract.extract(doc, finalUrl, mode, selected) || readerExtract.extract(doc, finalUrl, mode, null, true);
    if (!chapter) throw new Error("目标章节未能识别，可能需要在原页加载内容。请打开原页后再次开启连读。");
    return chapter;
  }

  async function open(mode, selected) {
    session?.close();
    cancelPicker?.();
    const first = readerExtract.extract(document, location.href, mode, selected);
    if (!first) { pick(mode); return; }
    const selector = selected ? selectorFor(selected) : null;
    const host = document.createElement("div");
    host.dataset.quietPlayReader = mode;
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.innerHTML = `<style>${style}</style><dialog aria-label="${mode === "novel" ? "小说连读" : "漫画连读"}"><div class="layout">
      <header>
        <button id="toggle-toc" type="button" aria-pressed="true" title="显示或隐藏左侧章节目录">目录</button>
        <strong>${mode === "novel" ? "小说连读" : "漫画连读"}</strong>
        <div class="chapter-nav">
          <button id="prev-chapter" type="button" title="跳转到上一章">上一章</button>
          <button id="next-chapter" type="button" title="跳转到下一章">下一章</button>
        </div>
        <button id="fav-book" type="button" aria-pressed="false" title="收藏或取消收藏本书到书架">☆ 收藏</button>
        <details class="shelf-menu">
          <summary id="shelf-summary" title="打开我的书架">书架 <span id="shelf-count" class="toc-badge">0</span></summary>
          <div class="shelf-panel">
            <div class="shelf-panel-head">
              <strong>我的书架</strong>
              <span class="shelf-panel-hint">点击书籍即可继续阅读</span>
            </div>
            <div id="shelf-list" class="shelf-list"></div>
          </div>
        </details>
        ${mode === "novel" ? `<button id="scroll" aria-pressed="false">自动滚动</button>` : ""}
        <details class="settings"><summary>阅读设置</summary><div class="settings-panel">
          <div class="setting-row">
            <span class="setting-label">背景</span>
            <div class="pill-group" role="group" aria-label="背景主题">
              <button type="button" class="pill-btn" data-setting-pill="theme" data-pill-value="paper" aria-pressed="true"><i class="theme-dot" style="background:#f6f3ec"></i>纸色</button>
              <button type="button" class="pill-btn" data-setting-pill="theme" data-pill-value="white" aria-pressed="false"><i class="theme-dot" style="background:#ffffff"></i>白色</button>
              <button type="button" class="pill-btn" data-setting-pill="theme" data-pill-value="green" aria-pressed="false"><i class="theme-dot" style="background:#e9f0ea"></i>护眼</button>
              <button type="button" class="pill-btn" data-setting-pill="theme" data-pill-value="night" aria-pressed="false"><i class="theme-dot" style="background:#18181b"></i>夜间</button>
            </div>
          </div>
          <div class="setting-row">
            <span class="setting-label">宽度</span>
            <div class="range-control" data-range-for="width">
              <button type="button" class="step-btn" data-step-target="width" data-step-dir="-1" aria-label="减小阅读宽度" title="减小宽度 (−20px)">−</button>
              <input aria-label="阅读宽度" data-setting="width" type="range" min="480" max="1400" step="20">
              <button type="button" class="step-btn" data-step-target="width" data-step-dir="1" aria-label="增大阅读宽度" title="增大宽度 (+20px)">+</button>
              <output data-value="width" title="双击恢复默认宽度"></output>
            </div>
          </div>
          ${mode === "novel" ? `<div class="setting-row">
            <span class="setting-label">字号</span>
            <div class="range-control" data-range-for="size">
              <button type="button" class="step-btn" data-step-target="size" data-step-dir="-1" aria-label="减小字号" title="减小字号 (−1px)">−</button>
              <input aria-label="字号" data-setting="size" type="range" min="14" max="36" step="1">
              <button type="button" class="step-btn" data-step-target="size" data-step-dir="1" aria-label="增大字号" title="增大字号 (+1px)">+</button>
              <output data-value="size" title="双击恢复默认字号"></output>
            </div>
          </div>
          <div class="setting-row">
            <span class="setting-label">行距</span>
            <div class="pill-group" role="group" aria-label="行距">
              <button type="button" class="pill-btn" data-setting-pill="line" data-pill-value="1.6" aria-pressed="false">紧凑</button>
              <button type="button" class="pill-btn" data-setting-pill="line" data-pill-value="1.9" aria-pressed="true">舒适</button>
              <button type="button" class="pill-btn" data-setting-pill="line" data-pill-value="2.3" aria-pressed="false">宽松</button>
            </div>
          </div>
          <div class="setting-row">
            <span class="setting-label">滚动速度</span>
            <div class="range-control" data-range-for="speed">
              <button type="button" class="step-btn" data-step-target="speed" data-step-dir="-1" aria-label="减慢滚动速度" title="减慢速度 (−5 px/s)">−</button>
              <input aria-label="自动滚动速度" data-setting="speed" type="range" min="5" max="120" step="5">
              <button type="button" class="step-btn" data-step-target="speed" data-step-dir="1" aria-label="加快滚动速度" title="加快速度 (+5 px/s)">+</button>
              <output data-value="speed" title="双击恢复默认速度"></output>
            </div>
          </div>` : `<div class="setting-row">
            <span class="setting-label">阅读方式</span>
            <div class="pill-group" role="group" aria-label="阅读方式">
              <button type="button" class="pill-btn" data-setting-pill="layout" data-pill-value="strip" aria-pressed="true">长条</button>
              <button type="button" class="pill-btn" data-setting-pill="layout" data-pill-value="pages" aria-pressed="false">翻页</button>
            </div>
          </div>
          <label class="setting-row setting-switch-row"><span class="setting-label">从右往左</span><input data-setting="rtl" type="checkbox" role="switch"></label>`}
          <label class="setting-row setting-switch-row"><span class="setting-label">自动接下一章</span><input data-setting="auto" type="checkbox" role="switch"></label>
          <div class="settings-actions">
            <button id="pick" type="button">重新选择内容区域</button>
            <button id="reset-settings" type="button" title="恢复当前阅读模式的默认排版参数">恢复默认</button>
          </div>
        </div></details><button id="close" title="退出连读（Esc）">退出</button><div class="read-progress" aria-hidden="true"><i></i></div></header>
      <div class="main-body">
        <aside class="toc-sidebar" aria-label="章节目录">
          <div class="toc-head">
            <span>章节目录</span>
            <span id="toc-count" class="toc-badge">1</span>
            <button id="toc-reverse" type="button" class="toc-locate-btn" title="切换目录正序/倒序">正序 ⇅</button>
            <button id="toc-locate" type="button" class="toc-locate-btn" style="margin-left:0" title="定位到当前阅读章节">定位</button>
          </div>
          <div class="toc-search">
            <input id="toc-filter" type="search" placeholder="搜索章节名称或序号…" aria-label="搜索章节">
          </div>
          <div id="toc-pager" class="toc-pager">
            <button id="toc-prev-page" type="button" title="目录上一页" disabled>‹ 上一页</button>
            <select id="toc-page-select" aria-label="选择目录页码"></select>
            <button id="toc-next-page" type="button" title="目录下一页" disabled>下一页 ›</button>
          </div>
          <nav id="toc-list" class="toc-list" aria-label="章节列表"></nav>
          <div id="toc-foot" class="toc-foot">
            <span id="toc-status">已加载当前章节</span>
            <a id="toc-source-link" target="_blank" rel="noopener" hidden>原目录页 ↗</a>
          </div>
        </aside>
        <div class="viewport" tabindex="0"><div class="content ${mode}"></div><div class="footer"><p role="status"></p><button id="footer-prev" type="button" class="secondary-btn" hidden>上一章</button><button id="load">加载下一章</button><a id="original" target="_blank" rel="noopener">打开下一章原页</a></div></div>
      </div>
      <div class="page-controls" hidden><button id="previous">上一张</button><span id="page-count"></span><button id="next">下一张</button></div>
    </div></dialog>`;
    document.documentElement.append(host);
    const dialog = shadow.querySelector("dialog");
    const viewport = shadow.querySelector(".viewport");
    const content = shadow.querySelector(".content");
    const footer = shadow.querySelector(".footer");
    const progressFill = shadow.querySelector(".read-progress i");
    let progressFrame = 0;
    /* 按视口顶部所在章节计算本章阅读比例，rAF 合并滚动事件 */
    function updateReadProgress() {
      if (progressFrame) return;
      progressFrame = requestAnimationFrame(() => {
        progressFrame = 0;
        const view = viewport.getBoundingClientRect();
        const articles = [...content.querySelectorAll("article")];
        const article = articles.find(node => node.getBoundingClientRect().bottom > view.top + 10) || articles.at(-1);
        let fraction = 0;
        if (article) {
          const rect = article.getBoundingClientRect();
          fraction = Math.max(0, Math.min(1, (view.top - rect.top) / Math.max(1, rect.height - view.height)));
        }
        progressFill.style.transform = `scaleX(${fraction})`;
      });
    }
    const settingsPanel = shadow.querySelector(".settings");
    const shelfMenu = shadow.querySelector(".shelf-menu");
    const shelfListEl = shadow.querySelector("#shelf-list");
    const shelfCountEl = shadow.querySelector("#shelf-count");
    const favBookBtn = shadow.querySelector("#fav-book");
    const headerTitleEl = shadow.querySelector("header strong");
    const tocSidebar = shadow.querySelector(".toc-sidebar");
    const tocToggleBtn = shadow.querySelector("#toggle-toc");
    const tocList = shadow.querySelector("#toc-list");
    const tocCount = shadow.querySelector("#toc-count");
    const tocFilter = shadow.querySelector("#toc-filter");
    const tocStatus = shadow.querySelector("#toc-status");
    const tocSourceLink = shadow.querySelector("#toc-source-link");
    const tocPager = shadow.querySelector("#toc-pager");
    const tocPrevPageBtn = shadow.querySelector("#toc-prev-page");
    const tocNextPageBtn = shadow.querySelector("#toc-next-page");
    const tocPageSelect = shadow.querySelector("#toc-page-select");
    const prevChapterBtn = shadow.querySelector("#prev-chapter");
    const nextChapterBtn = shadow.querySelector("#next-chapter");
    const footerPrevBtn = shadow.querySelector("#footer-prev");
    const status = footer.querySelector("p");
    const loadButton = shadow.querySelector("#load");
    const original = shadow.querySelector("#original");
    const controller = new AbortController();
    const pageRoot = document.documentElement;
    const pageOverflow = ["overflow-x", "overflow-y"].map(name => ({
      name, value: pageRoot.style.getPropertyValue(name), priority: pageRoot.style.getPropertyPriority(name)
    }));
    const pagePosition = { left: window.scrollX, top: window.scrollY };
    const visited = new Set();
    const loadedArticles = new Map();
    const prefetchedChapters = new Map();
    const catalog = [];
    const catalogMap = new Map();
    const remotePages = [];
    const remotePageMap = new Map();
    const attemptedRemoteUrls = new Set();
    const inFlightRemotePages = new Map();
    let remotePageOptions = [];
    let currentRemoteIdx = 0;
    let localPageIdx = 0;
    const localPageSize = 20;
    let catalogLoaded = false;
    let initialCatalogChecked = false;
    let fetchingCatalog = false;
    let backgroundCatalogRunning = false;
    let discoveringTail = false;
    let allCatalogSynced = false;
    let userTouchedTocPager = false;
    let userNavigated = false;
    let lastRenderedTocKey = "";
    let chapterFetchController = null;
    let jumpSeq = 0;
    let tailNextUrl = null;
    let tocReversed = false;
    let volumeMode = false;
    let bookTitle = first.bookTitle || first.title;
    let bookRootUrl = first.catalogCandidates?.at(-1) || first.catalogUrl || chapterBaseUrl(first.url).replace(/\/[^/]*$/, "");
    let bookshelf = [];
    const currentSite = location.hostname.replace(/^www\./, "");

    function cacheChapterObject(chapter, reqUrl) {
      if (!chapter || !chapter.url) return;
      if (prefetchedChapters.size >= 120) {
        const oldestKey = prefetchedChapters.keys().next().value;
        if (oldestKey) prefetchedChapters.delete(oldestKey);
      }
      const normChap = normUrl(chapter.url);
      const baseChap = chapterBaseUrl(chapter.url);
      if (normChap) prefetchedChapters.set(normChap, chapter);
      if (baseChap) prefetchedChapters.set(baseChap, chapter);
      if (reqUrl) {
        prefetchedChapters.set(normUrl(reqUrl), chapter);
        prefetchedChapters.set(chapterBaseUrl(reqUrl), chapter);
      }
    }
    cacheChapterObject(first, location.href);

    function updateHeaderBookTitle() {
      const prefix = mode === "novel" ? "小说连读" : "漫画连读";
      headerTitleEl.textContent = bookTitle && bookTitle !== first.title ? `${prefix} · ${bookTitle}` : prefix;
    }
    updateHeaderBookTitle();

    function currentBookSnapshot() {
      const pos = currentPosition();
      const activeArt = activeArticleElement();
      const chapUrl = pos?.url ? normUrl(pos.url) : normUrl(first.url);
      const chapTitle = activeArt?.querySelector("h1")?.textContent?.trim() || first.title;
      const rootKey = normBookKey(bookRootUrl) || normBookKey(chapUrl);
      return {
        id: rootKey,
        title: bookTitle || chapTitle,
        mode,
        site: currentSite,
        bookUrl: bookRootUrl || chapUrl,
        chapterTitle: chapTitle,
        chapterUrl: chapUrl,
        item: pos?.item ?? 0,
        fraction: pos?.fraction ?? 0,
        totalChapters: catalog.length
      };
    }

    function renderBookshelfUI() {
      const snap = currentBookSnapshot();
      const matchedIdx = findBookInShelf(bookshelf, snap.id, snap.bookUrl, snap.chapterUrl, snap.title, snap.site);
      const isFav = matchedIdx >= 0;
      favBookBtn.textContent = isFav ? "★ 已收藏" : "☆ 收藏";
      favBookBtn.setAttribute("aria-pressed", String(isFav));
      shelfCountEl.textContent = String(bookshelf.length);
      shelfListEl.replaceChildren();
      if (!bookshelf.length) {
        const empty = document.createElement("div");
        empty.className = "shelf-empty";
        empty.textContent = "书架暂无藏书，点击顶栏「☆ 收藏」可将当前书籍加入书架。";
        shelfListEl.append(empty);
        return;
      }
      const sorted = [...bookshelf].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      for (const entry of sorted) {
        const isCurrent = isFav && bookshelf[matchedIdx] === entry;
        const row = document.createElement("div");
        row.className = "shelf-item" + (isCurrent ? " current" : "");
        const mainBtn = document.createElement("button");
        mainBtn.type = "button";
        mainBtn.className = "shelf-item-main";
        const topRow = document.createElement("div");
        topRow.className = "shelf-item-top";
        const titleSpan = document.createElement("span");
        titleSpan.className = "shelf-item-title";
        titleSpan.textContent = entry.title || "未命名作品";
        const badgeSpan = document.createElement("span");
        badgeSpan.className = "shelf-item-badge";
        badgeSpan.textContent = isCurrent ? "当前阅读" : (entry.mode === "comic" ? "漫画" : "小说");
        topRow.append(titleSpan, badgeSpan);

        const chapSpan = document.createElement("div");
        chapSpan.className = "shelf-item-chap";
        chapSpan.textContent = `读至：${entry.chapterTitle || "第 1 章"}`;

        const metaSpan = document.createElement("div");
        metaSpan.className = "shelf-item-meta";
        const totalTag = entry.totalChapters > 1 ? `共 ${entry.totalChapters} 章 · ` : "";
        metaSpan.textContent = `${totalTag}${entry.site || ""}`;

        mainBtn.append(topRow, chapSpan, metaSpan);
        mainBtn.onclick = async () => {
          shelfMenu.open = false;
          if (!entry.chapterUrl) return;
          const targetOrigin = parseUrlSafe(entry.chapterUrl)?.origin;
          if (targetOrigin === location.origin) {
            if (isCurrent) {
              await jumpToChapter({ title: entry.chapterTitle || entry.title, url: entry.chapterUrl });
              return;
            }
            const posPayload = { url: entry.chapterUrl, item: entry.item || 0, fraction: entry.fraction || 0, updated: Date.now() };
            await chrome.storage.local.set({
              [progressKey(entry.mode || "novel", entry.chapterUrl)]: posPayload,
              [autoOpenKey]: { url: entry.chapterUrl, mode: entry.mode || "novel", time: Date.now() }
            }).catch(() => {});
            location.href = entry.chapterUrl;
            return;
          }
          chrome.runtime.sendMessage({ type: "quiet-play:open-book", book: entry }).catch(() => {
            window.open(entry.chapterUrl, "_blank");
          });
        };

        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "shelf-remove-btn";
        rmBtn.title = "从书架移除";
        rmBtn.textContent = "移除";
        rmBtn.onclick = async event => {
          event.stopPropagation();
          const idx = bookshelf.indexOf(entry);
          if (idx >= 0) {
            bookshelf.splice(idx, 1);
            renderBookshelfUI();
            await chrome.storage.local.set({ [bookshelfKey]: bookshelf }).catch(() => {});
          }
        };

        row.append(mainBtn, rmBtn);
        shelfListEl.append(row);
      }
    }

    function syncBookInShelf() {
      if (!bookshelf.length) return;
      const snap = currentBookSnapshot();
      const idx = findBookInShelf(bookshelf, snap.id, snap.bookUrl, snap.chapterUrl, snap.title, snap.site);
      if (idx < 0) return;
      const existing = bookshelf[idx];
      bookshelf[idx] = {
        ...existing,
        id: snap.id || existing.id,
        title: (snap.title && snap.title !== snap.chapterTitle) ? snap.title : (existing.title || snap.title),
        mode: snap.mode,
        site: snap.site || existing.site,
        bookUrl: snap.bookUrl || existing.bookUrl,
        chapterTitle: snap.chapterTitle || existing.chapterTitle,
        chapterUrl: snap.chapterUrl || existing.chapterUrl,
        item: snap.item,
        fraction: snap.fraction,
        totalChapters: Math.max(snap.totalChapters || 0, existing.totalChapters || 0),
        updatedAt: Date.now()
      };
      renderBookshelfUI();
      writeQueue = writeQueue.catch(() => {}).then(() => chrome.storage.local.set({ [bookshelfKey]: bookshelf }));
    }

    async function toggleFavoriteBook() {
      const latest = await chrome.storage.local.get(bookshelfKey).catch(() => ({}));
      if (Array.isArray(latest[bookshelfKey])) {
        bookshelf = latest[bookshelfKey];
      }
      const snap = currentBookSnapshot();
      const idx = findBookInShelf(bookshelf, snap.id, snap.bookUrl, snap.chapterUrl, snap.title, snap.site);
      let added = false;
      if (idx >= 0) {
        bookshelf.splice(idx, 1);
        status.textContent = `已从书架移除《${snap.title}》。`;
      } else {
        bookshelf.unshift({
          ...snap,
          addedAt: Date.now(),
          updatedAt: Date.now()
        });
        added = true;
        status.textContent = `已收藏《${snap.title}》到书架，阅读进度将自动保存。`;
      }
      renderBookshelfUI();
      await chrome.storage.local.set({ [bookshelfKey]: bookshelf }).catch(() => {});
      return { ok: true, added, book: snap, bookshelf };
    }
    const entryKey = progressKey(mode, location.href);
    const defaultPreferences = { theme: "paper", width: mode === "novel" ? 800 : 1000, size: 22, line: 1.9, speed: 30, auto: true, layout: "strip", rtl: false, toc: true };
    const preferences = { ...defaultPreferences };
    let nextUrl;
    let loading = false;
    let failed = false;
    let pageIndex = 0;
    let saveTimer;
    let animation = 0;
    let previousTime;
    let scrollPosition = 0;
    let restoring = true;

    function upsertCatalogItem(title, url) {
      const key = chapterBaseUrl(url);
      if (!key) return;
      const cleanTitle = readerExtract.normalizeChapterTitle?.(title) || (title || "未命名章节").trim();
      if (catalogMap.has(key)) {
        const existing = catalogMap.get(key);
        if (cleanTitle && (existing.title === "当前章节" || existing.title.length < cleanTitle.length)) {
          existing.title = cleanTitle;
        }
      } else {
        const entry = { title: cleanTitle, url: key };
        catalogMap.set(key, entry);
        catalog.push(entry);
      }
    }

    function mergeCatalogList(items, isFullSort = false) {
      if (!Array.isArray(items) || !items.length) return;
      for (const item of items) {
        upsertCatalogItem(item.title, item.url);
      }
      if (isFullSort && readerExtract.sortChapters) {
        const sorted = readerExtract.sortChapters([...catalog]);
        catalog.length = 0;
        catalog.push(...sorted);
      }
    }

    function isRemotePaginated() {
      const cur = remotePages[currentRemoteIdx];
      return remotePageOptions.length > 1 || remotePages.length > 1 || Boolean(cur?.prevUrl || cur?.nextUrl);
    }

    function currentRemoteOptionIdx() {
      const cur = remotePages[currentRemoteIdx];
      if (!cur || !remotePageOptions.length) return -1;
      const idx = remotePageOptions.findIndex(opt => normUrl(opt.url) === cur.url || normUrl(opt.url) === cur.reqUrl);
      if (idx >= 0) return idx;
      if (currentRemoteIdx === 0) {
        return remotePageOptions.findIndex(opt => opt.current);
      }
      return -1;
    }

    function updateTocPager() {
      const query = tocFilter.value.trim();
      if (query) {
        tocPager.hidden = true;
        return;
      }
      const selectFocused = shadow.activeElement === tocPageSelect;
      if (isRemotePaginated()) {
        tocPager.hidden = false;
        const cur = remotePages[currentRemoteIdx];
        const optIdx = currentRemoteOptionIdx();
        if (!selectFocused) {
          tocPageSelect.replaceChildren();
          if (remotePageOptions.length >= 2) {
            remotePageOptions.forEach((opt, idx) => {
              const option = document.createElement("option");
              option.value = "opt:" + idx;
              option.textContent = opt.label;
              option.selected = idx === optIdx;
              tocPageSelect.append(option);
            });
          } else {
            remotePages.forEach((page, idx) => {
              const option = document.createElement("option");
              option.value = "idx:" + idx;
              option.textContent = page.label || `第 ${idx + 1} 页`;
              option.selected = idx === currentRemoteIdx;
              tocPageSelect.append(option);
            });
          }
          tocPageSelect.disabled = fetchingCatalog || tocPageSelect.options.length <= 1;
        }
        const hasPrev = currentRemoteIdx > 0 || (optIdx > 0) || Boolean(cur?.prevUrl && !remotePageMap.has(normUrl(cur.prevUrl)));
        const hasNext = (currentRemoteIdx + 1 < remotePages.length) ||
          (optIdx >= 0 && optIdx + 1 < remotePageOptions.length) ||
          Boolean(cur?.nextUrl && !remotePageMap.has(normUrl(cur.nextUrl)));
        tocPrevPageBtn.disabled = fetchingCatalog || !hasPrev;
        tocNextPageBtn.disabled = fetchingCatalog || !hasNext;
        return;
      }

      if (catalog.length > localPageSize) {
        tocPager.hidden = false;
        const totalPages = Math.ceil(catalog.length / localPageSize);
        localPageIdx = Math.max(0, Math.min(localPageIdx, totalPages - 1));
        if (!selectFocused) {
          tocPageSelect.replaceChildren();
          for (let p = 0; p < totalPages; p++) {
            const start = p * localPageSize + 1;
            const end = Math.min(catalog.length, (p + 1) * localPageSize);
            const option = document.createElement("option");
            option.value = "local:" + p;
            option.textContent = `第 ${p + 1}/${totalPages} 页 (${start}-${end})`;
            option.selected = p === localPageIdx;
            tocPageSelect.append(option);
          }
          tocPageSelect.disabled = false;
        }
        tocPrevPageBtn.disabled = localPageIdx === 0;
        tocNextPageBtn.disabled = localPageIdx >= totalPages - 1 && !tailNextUrl;
        return;
      }

      tocPager.hidden = false;
      if (!selectFocused) {
        tocPageSelect.replaceChildren();
        const singleOpt = document.createElement("option");
        singleOpt.value = "local:0";
        singleOpt.textContent = fetchingCatalog || discoveringTail ? "正在加载后续目录…" : `第 1/1 页 (${catalog.length}章)`;
        tocPageSelect.append(singleOpt);
        tocPageSelect.disabled = true;
      }
      tocPrevPageBtn.disabled = true;
      tocNextPageBtn.disabled = !tailNextUrl;
    }

    function updateCatalogFooter() {
      const syncing = fetchingCatalog || backgroundCatalogRunning || discoveringTail;
      if (isRemotePaginated()) {
        const cur = remotePages[currentRemoteIdx];
        const optIdx = currentRemoteOptionIdx();
        const totalKnownPages = remotePageOptions.length >= 2 ? remotePageOptions.length : remotePages.length;
        const pageTag = optIdx >= 0
          ? `${optIdx + 1}/${totalKnownPages} 页`
          : `第 ${currentRemoteIdx + 1}/${totalKnownPages} 页`;
        tocStatus.textContent = syncing
          ? `${pageTag} · 后台加载中 (${catalog.length}章)`
          : `${pageTag} · 共 ${catalog.length} 章`;
      } else if (syncing) {
        tocStatus.textContent = `后台加载中 · 已载 ${catalog.length} 章`;
      } else if (catalogLoaded || allCatalogSynced) {
        tocStatus.textContent = allCatalogSynced
          ? `共 ${catalog.length} 章 · 已全部加载`
          : `共 ${catalog.length} 章 · 点击可跳转`;
      } else {
        tocStatus.textContent = `已加载 ${loadedArticles.size} 章`;
      }
    }

    function updateTocChromeOnly() {
      tocCount.textContent = String(catalog.length);
      updateTocPager();
      updateCatalogFooter();
      updateChapterNavButtons();
    }

    function currentActiveUrl() {
      const pos = currentPosition();
      return pos?.url ? chapterBaseUrl(pos.url) : chapterBaseUrl(first.url);
    }

    function activeArticleElement() {
      const activeKey = currentActiveUrl();
      return loadedArticles.get(activeKey) || content.querySelector("article:last-of-type");
    }

    function resolvePrevTarget() {
      const article = activeArticleElement();
      if (article?.previousElementSibling?.tagName === "ARTICLE") {
        return { article: article.previousElementSibling, url: article.previousElementSibling.dataset.url };
      }
      if (article?.dataset.prev) {
        return { url: article.dataset.prev };
      }
      const activeKey = currentActiveUrl();
      const idx = catalog.findIndex(item => item.url === activeKey);
      if (idx > 0) {
        return { url: catalog[idx - 1].url, title: catalog[idx - 1].title };
      }
      return null;
    }

    function resolveNextTarget() {
      const article = activeArticleElement();
      if (article?.nextElementSibling?.tagName === "ARTICLE") {
        return { article: article.nextElementSibling, url: article.nextElementSibling.dataset.url };
      }
      if (nextUrl) return { url: nextUrl };
      const lastArticle = content.querySelector("article:last-of-type");
      const lastKey = lastArticle ? chapterBaseUrl(lastArticle.dataset.url) : currentActiveUrl();
      const idx = catalog.findIndex(item => item.url === lastKey);
      if (idx >= 0 && idx + 1 < catalog.length && !visited.has(normUrl(catalog[idx + 1].url))) {
        return { url: catalog[idx + 1].url, title: catalog[idx + 1].title };
      }
      return null;
    }

    function refreshNextUrlFromCatalog() {
      if (nextUrl) return;
      const lastArticle = content.querySelector("article:last-of-type");
      const lastKey = lastArticle ? chapterBaseUrl(lastArticle.dataset.url) : currentActiveUrl();
      const idx = catalog.findIndex(item => item.url === lastKey);
      if (idx >= 0 && idx + 1 < catalog.length) {
        const candidate = catalog[idx + 1].url;
        if (!visited.has(normUrl(candidate))) {
          nextUrl = candidate;
          updateFooter();
        }
      }
    }

    function updateChapterNavButtons() {
      const prevTarget = resolvePrevTarget();
      const nextTarget = resolveNextTarget();
      prevChapterBtn.disabled = !prevTarget || loading;
      nextChapterBtn.disabled = !nextTarget || loading;
      footerPrevBtn.hidden = !prevTarget;
      footerPrevBtn.disabled = !prevTarget || loading;
    }

    function visibleCatalogItems() {
      const query = tocFilter.value.trim().toLowerCase();
      if (query) {
        const baseList = tocReversed ? [...catalog].reverse() : catalog;
        return baseList.filter(item => item.title.toLowerCase().includes(query));
      }
      if (isRemotePaginated() && remotePages[currentRemoteIdx]) {
        const pageItems = remotePages[currentRemoteIdx].items;
        return tocReversed ? [...pageItems].reverse() : pageItems;
      }
      const ordered = tocReversed ? [...catalog].reverse() : catalog;
      if (ordered.length > localPageSize) {
        const totalPages = Math.ceil(ordered.length / localPageSize);
        localPageIdx = Math.max(0, Math.min(localPageIdx, totalPages - 1));
        return ordered.slice(localPageIdx * localPageSize, (localPageIdx + 1) * localPageSize);
      }
      return ordered;
    }

    function renderToc() {
      const itemsToShow = visibleCatalogItems();
      const activeKey = currentActiveUrl();
      tocCount.textContent = String(catalog.length);
      if (!itemsToShow.length) {
        lastRenderedTocKey = "";
        tocList.replaceChildren();
        const empty = document.createElement("div");
        empty.className = "toc-empty";
        empty.textContent = catalog.length ? "未找到匹配的章节" : "暂无章节目录";
        tocList.append(empty);
      } else {
        const nextTocKey = itemsToShow.map(item => item.url + "\t" + item.title).join("\n");
        if (nextTocKey === lastRenderedTocKey && tocList.querySelector(".toc-item")) {
          updateActiveToc(false);
          updateTocPager();
          updateCatalogFooter();
          updateChapterNavButtons();
          return;
        }
        lastRenderedTocKey = nextTocKey;
        tocList.replaceChildren();
        for (const item of itemsToShow) {
          const isLoaded = loadedArticles.has(item.url) || loadedArticles.has(normUrl(item.url));
          const isActive = item.url === activeKey;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "toc-item" + (isActive ? " active" : "");
          btn.dataset.url = item.url;
          btn.title = item.title;
          const titleSpan = document.createElement("span");
          titleSpan.className = "toc-item-title";
          titleSpan.textContent = item.title;
          btn.append(titleSpan);
          if (isActive || isLoaded) {
            const tag = document.createElement("span");
            tag.className = "toc-item-tag";
            tag.textContent = isActive ? "当前" : "已加载";
            btn.append(tag);
          }
          tocList.append(btn);
        }
      }
      updateTocPager();
      updateCatalogFooter();
      updateChapterNavButtons();
    }

    function updateActiveToc(scrollSidebar = false) {
      const activeKey = currentActiveUrl();
      let activeBtn = null;
      for (const btn of tocList.querySelectorAll(".toc-item")) {
        const isMatch = btn.dataset.url === activeKey;
        const isLoaded = loadedArticles.has(btn.dataset.url) || loadedArticles.has(normUrl(btn.dataset.url));
        btn.classList.toggle("active", isMatch);
        let tag = btn.querySelector(".toc-item-tag");
        if (isMatch || isLoaded) {
          if (!tag) {
            tag = document.createElement("span");
            tag.className = "toc-item-tag";
            btn.append(tag);
          }
          tag.textContent = isMatch ? "当前" : "已加载";
        } else if (tag) {
          tag.remove();
        }
        if (isMatch) activeBtn = btn;
      }
      updateChapterNavButtons();
      if (scrollSidebar && activeBtn) {
        activeBtn.scrollIntoView({ block: "nearest" });
      }
    }

    function locateCurrentChapterInToc() {
      const activeKey = currentActiveUrl();
      if (isRemotePaginated()) {
        const foundRemote = remotePages.findIndex(p => p.items.some(item => chapterBaseUrl(item.url) === activeKey));
        if (foundRemote >= 0 && foundRemote !== currentRemoteIdx) {
          currentRemoteIdx = foundRemote;
          renderToc();
        }
      } else if (catalog.length > localPageSize) {
        const ordered = tocReversed ? [...catalog].reverse() : catalog;
        const idx = ordered.findIndex(item => item.url === activeKey);
        if (idx >= 0) {
          const targetPage = Math.floor(idx / localPageSize);
          if (targetPage !== localPageIdx) {
            localPageIdx = targetPage;
            renderToc();
          }
        }
      }
      updateActiveToc(true);
    }

    const yieldWait = ms => new Promise(resolve => setTimeout(resolve, ms));

    async function fetchAndStoreRemotePage(url, refChapterUrl, position = "append") {
      const key = normUrl(url);
      attemptedRemoteUrls.add(key);
      if (remotePageMap.has(key)) {
        return remotePageMap.get(key);
      }
      if (inFlightRemotePages.has(key)) {
        return inFlightRemotePages.get(key);
      }
      const task = (async () => {
        const { doc, url: finalUrl } = await fetchHtmlDoc(key, controller.signal);
        if (controller.signal.aborted) return -1;
        const finalKey = normUrl(finalUrl);
        attemptedRemoteUrls.add(finalKey);
        if (remotePageMap.has(finalKey)) {
          const existingIdx = remotePageMap.get(finalKey);
          if (remotePages[existingIdx]) {
            remotePages[existingIdx].aliases?.add(key);
            remotePages[existingIdx].aliases?.add(finalKey);
          }
          remotePageMap.set(key, existingIdx);
          return existingIdx;
        }
        const info = readerExtract.extractCatalogInfo(doc, finalUrl, refChapterUrl);
        return storeRemotePage(key, finalUrl, info, position);
      })();
      inFlightRemotePages.set(key, task);
      try {
        return await task;
      } finally {
        inFlightRemotePages.delete(key);
      }
    }

    // 用新的完整目录替换当前目录（保持源站顺序，不再与旧的零散章节混排）
    function replaceCatalog(items) {
      catalog.length = 0;
      catalogMap.clear();
      for (const item of items) upsertCatalogItem(item.title, item.url);
    }

    // 按页码 / 分卷顺序整理已加载的目录页，并据此重建扁平目录
    function orderRemotePages() {
      const curUrl = remotePages[currentRemoteIdx]?.url;
      if (remotePageOptions.length >= 2) {
        const optOrder = new Map(remotePageOptions.map((opt, idx) => [normUrl(opt.url), idx]));
        const rank = page => optOrder.get(page.url) ?? optOrder.get(page.reqUrl) ?? 1e6;
        remotePages.sort((a, b) => rank(a) - rank(b));
      }
      remotePageMap.clear();
      remotePages.forEach((page, idx) => {
        remotePageMap.set(page.url, idx);
        if (page.reqUrl) remotePageMap.set(page.reqUrl, idx);
        if (page.aliases) {
          for (const alias of page.aliases) remotePageMap.set(alias, idx);
        }
      });
      if (curUrl) currentRemoteIdx = Math.max(0, remotePages.findIndex(page => page.url === curUrl));
      const merged = remotePages.flatMap(page => page.items);
      if (merged.length) {
        catalogLoaded = true;
        replaceCatalog(merged);
      }
    }

    function storeRemotePage(reqUrl, finalUrl, info, position = "append") {
      const key = normUrl(reqUrl);
      const finalKey = normUrl(finalUrl);
      attemptedRemoteUrls.add(key);
      attemptedRemoteUrls.add(finalKey);
      if (remotePageMap.has(finalKey)) {
        const existingIdx = remotePageMap.get(finalKey);
        remotePages[existingIdx]?.aliases?.add(key);
        remotePageMap.set(key, existingIdx);
        return existingIdx;
      }
      const pageItems = info.items.map(i => ({ title: i.title, url: chapterBaseUrl(i.url) }));
      if (!pageItems.length && remotePages.length > 0) {
        return -1;
      }
      if (!volumeMode && info.pageOptions?.length >= 2) {
        if (!remotePageOptions.length) {
          remotePageOptions = [...info.pageOptions];
        } else {
          const seenOptUrls = new Set(remotePageOptions.map(opt => normUrl(opt.url)));
          for (const opt of info.pageOptions) {
            const normOpt = normUrl(opt.url);
            if (normOpt && !seenOptUrls.has(normOpt)) {
              seenOptUrls.add(normOpt);
              remotePageOptions.push(opt);
            }
          }
        }
      }
      const optMatchIdx = remotePageOptions.findIndex(opt => normUrl(opt.url) === finalKey || normUrl(opt.url) === key);
      const pageEntry = {
        url: finalKey,
        reqUrl: key,
        aliases: new Set([finalKey, key]),
        label: optMatchIdx >= 0 ? remotePageOptions[optMatchIdx].label : `第 ${remotePages.length + 1} 页`,
        items: pageItems,
        prevUrl: !volumeMode && info.prevCatalogUrl ? normUrl(info.prevCatalogUrl) : null,
        nextUrl: !volumeMode && info.nextCatalogUrl ? normUrl(info.nextCatalogUrl) : null
      };
      if (position === "prepend") {
        remotePages.unshift(pageEntry);
        if (remotePages.length > 1) currentRemoteIdx++;
      } else {
        remotePages.push(pageEntry);
      }
      orderRemotePages();
      refreshNextUrlFromCatalog();
      return remotePageMap.get(finalKey) ?? -1;
    }

    async function backgroundLoadAllRemotePages() {
      if (backgroundCatalogRunning || controller.signal.aborted) return;
      backgroundCatalogRunning = true;
      updateTocChromeOnly();
      let safety = 0;
      const maxBgPages = 24;
      try {
        while (!controller.signal.aborted && safety < maxBgPages) {
          // 用户正在跳转或加载章节时优先让出网络带宽
          while (loading && !controller.signal.aborted) {
            await yieldWait(150);
          }
          if (controller.signal.aborted) break;

          if (remotePageOptions.length >= 2) {
            const nextOpt = remotePageOptions.find(opt => {
              const u = normUrl(opt.url);
              return u && !remotePageMap.has(u) && !attemptedRemoteUrls.has(u);
            });
            if (!nextOpt) {
              allCatalogSynced = true;
              break;
            }
            safety += 1;
            const currentUrl = remotePages[currentRemoteIdx]?.url;
            const idx = await fetchAndStoreRemotePage(nextOpt.url, currentActiveUrl(), "append").catch(() => -1);
            if (controller.signal.aborted) break;
            if (idx < 0) {
              await yieldWait(250);
              continue;
            }

            if (currentUrl && remotePageMap.has(currentUrl)) {
              currentRemoteIdx = remotePageMap.get(currentUrl);
            }

            const activeKey = currentActiveUrl();
            const curHasActive = remotePages[currentRemoteIdx]?.items.some(i => chapterBaseUrl(i.url) === activeKey);
            const foundActiveIdx = (!userTouchedTocPager && !curHasActive)
              ? remotePages.findIndex(p => p.items.some(i => chapterBaseUrl(i.url) === activeKey))
              : -1;
            if (foundActiveIdx >= 0 && foundActiveIdx !== currentRemoteIdx) {
              currentRemoteIdx = foundActiveIdx;
              renderToc();
              updateActiveToc(true);
            } else {
              updateTocChromeOnly();
            }
            await yieldWait(200);
            continue;
          }

          let nextTarget = null;
          let pos = "append";
          const tailPage = remotePages.at(-1);
          if (tailPage?.nextUrl && !remotePageMap.has(normUrl(tailPage.nextUrl)) && !attemptedRemoteUrls.has(normUrl(tailPage.nextUrl))) {
            nextTarget = tailPage.nextUrl;
          } else {
            const headPage = remotePages[0];
            if (headPage?.prevUrl && !remotePageMap.has(normUrl(headPage.prevUrl)) && !attemptedRemoteUrls.has(normUrl(headPage.prevUrl))) {
              nextTarget = headPage.prevUrl;
              pos = "prepend";
            }
          }
          if (!nextTarget) {
            allCatalogSynced = true;
            break;
          }
          safety++;
          const idx = await fetchAndStoreRemotePage(nextTarget, currentActiveUrl(), pos).catch(() => -1);
          if (controller.signal.aborted || idx < 0) break;

          const activeKey = currentActiveUrl();
          const curHasActive = remotePages[currentRemoteIdx]?.items.some(i => chapterBaseUrl(i.url) === activeKey);
          if (!userTouchedTocPager && !curHasActive && remotePages[idx]?.items.some(i => chapterBaseUrl(i.url) === activeKey)) {
            currentRemoteIdx = idx;
            renderToc();
            updateActiveToc(true);
          } else {
            updateTocChromeOnly();
          }
          await yieldWait(200);
        }
      } finally {
        backgroundCatalogRunning = false;
        updateTocChromeOnly();
      }
    }

    async function switchRemotePage(targetUrl, position = "append") {
      if (!targetUrl || controller.signal.aborted) return;
      const key = normUrl(targetUrl);
      if (remotePageMap.has(key)) {
        currentRemoteIdx = remotePageMap.get(key);
        renderToc();
        tocList.scrollTop = 0;
        return;
      }
      if (fetchingCatalog) return;
      fetchingCatalog = true;
      updateTocChromeOnly();
      try {
        const idx = await fetchAndStoreRemotePage(key, currentActiveUrl(), position);
        if (idx >= 0 && !controller.signal.aborted) {
          currentRemoteIdx = idx;
          tocSourceLink.href = remotePages[idx].url;
        }
      } catch {
        tocStatus.textContent = "该目录页加载失败，可重试";
      } finally {
        fetchingCatalog = false;
        renderToc();
        tocList.scrollTop = 0;
      }
    }

    async function loadChapterCached(url, customSignal) {
      const key = normUrl(url);
      const baseKey = chapterBaseUrl(url);
      if (prefetchedChapters.has(key)) return prefetchedChapters.get(key);
      if (baseKey && prefetchedChapters.has(baseKey)) return prefetchedChapters.get(baseKey);
      const sig = customSignal ? combineAbortSignals([controller.signal, customSignal]) : controller.signal;
      const chapter = await fetchChapter(url, mode, selector, sig);
      cacheChapterObject(chapter, url);
      return chapter;
    }

    async function fetchChapterMeta(url) {
      const key = normUrl(url);
      if (prefetchedChapters.has(key)) {
        const cached = prefetchedChapters.get(key);
        return { title: cached.title, url: cached.url, next: cached.next };
      }
      const { doc, url: finalUrl } = await fetchHtmlDoc(key, controller.signal);
      if (controller.signal.aborted) return null;
      return readerExtract.extractChapterMeta(doc, finalUrl);
    }

    // 顺延探查时排除指回目录页 / 书页的“下一章”链接（常见于最后一章）
    function looksLikeChapterUrl(rawUrl) {
      const key = normUrl(rawUrl);
      if (remotePageMap.has(key)) return false;
      if (tocSourceLink.href && key === normUrl(tocSourceLink.href)) return false;
      const candidate = parseUrlSafe(key);
      const reference = parseUrlSafe(first.url);
      if (!candidate || !reference || candidate.origin !== reference.origin) return false;
      if (/\.[a-z0-9]+$/i.test(reference.pathname) && !/\.[a-z0-9]+$/i.test(candidate.pathname)) return false;
      return true;
    }

    async function discoverUpcomingChapters(startNextUrl, maxSteps = 10) {
      if (discoveringTail || fetchingCatalog || !startNextUrl || controller.signal.aborted) return;
      discoveringTail = true;
      let cursor = startNextUrl;
      let steps = 0;
      const visitedChain = new Set();
      updateTocChromeOnly();
      try {
        while (cursor && steps < maxSteps && !controller.signal.aborted) {
          while (loading && !controller.signal.aborted) {
            await yieldWait(150);
          }
          if (controller.signal.aborted) break;
          const cursorKey = normUrl(cursor);
          if (visitedChain.has(cursorKey)) {
            tailNextUrl = null;
            allCatalogSynced = true;
            break;
          }
          visitedChain.add(cursorKey);

          const baseKey = chapterBaseUrl(cursor);
          const existingIdx = catalog.findIndex(item => item.url === baseKey);
          if (existingIdx >= 0 && existingIdx < catalog.length - 1) {
            // 该章已在目录中：直接跳到目录末尾一章，从那里继续向后探查，避免误判为“已全部加载”
            const lastUrl = catalog.at(-1).url;
            if (visitedChain.has(normUrl(lastUrl))) {
              tailNextUrl = null;
              allCatalogSynced = true;
              break;
            }
            cursor = lastUrl;
            continue;
          }

          const meta = await fetchChapterMeta(cursor).catch(() => null);
          if (!meta || controller.signal.aborted) break;
          const prevLen = catalog.length;
          upsertCatalogItem(meta.title, chapterBaseUrl(meta.url));
          cursor = meta.next && normUrl(meta.next) !== normUrl(meta.url) && looksLikeChapterUrl(meta.next) ? meta.next : null;
          tailNextUrl = cursor;
          if (!cursor) allCatalogSynced = true;
          steps++;

          if (catalog.length !== prevLen) {
            const affectsVisiblePage = tocReversed ||
              catalog.length <= (localPageIdx + 1) * localPageSize;
            if (affectsVisiblePage) {
              renderToc();
            } else {
              updateTocChromeOnly();
            }
          }
          await yieldWait(150);
        }
      } finally {
        discoveringTail = false;
        refreshNextUrlFromCatalog();
        renderToc();
      }
    }

    function ensureUpcomingChaptersVisible() {
      if (catalogLoaded || fetchingCatalog || discoveringTail || isRemotePaginated() || controller.signal.aborted) return;
      const lastArticle = content.querySelector("article:last-of-type");
      const activeKey = lastArticle ? chapterBaseUrl(lastArticle.dataset.url) : currentActiveUrl();
      const idx = catalog.findIndex(item => item.url === activeKey);
      const remainingAfter = idx >= 0 ? catalog.length - 1 - idx : 0;
      const startUrl = tailNextUrl || nextUrl;
      // 未找到完整目录时，在当前章节之后预先探查少量后续章节，仅解析标题与下一章链接
      if ((idx < 0 || remainingAfter < localPageSize) && startUrl) {
        void discoverUpcomingChapters(startUrl, 8);
      }
    }

    async function stepTocPage(delta) {
      if (fetchingCatalog) return;
      if (!isRemotePaginated()) {
        const totalPages = Math.max(1, Math.ceil(catalog.length / localPageSize));
        if (delta > 0 && localPageIdx >= totalPages - 1 && tailNextUrl) {
          if (!discoveringTail) {
            await discoverUpcomingChapters(tailNextUrl, 12);
          }
          const newTotal = Math.max(1, Math.ceil(catalog.length / localPageSize));
          if (newTotal > totalPages) {
            localPageIdx = totalPages;
            renderToc();
            tocList.scrollTop = 0;
          }
          return;
        }
        localPageIdx = Math.max(0, Math.min(totalPages - 1, localPageIdx + delta));
        renderToc();
        tocList.scrollTop = 0;
        return;
      }
      const cur = remotePages[currentRemoteIdx];
      const optIdx = currentRemoteOptionIdx();
      if (delta < 0) {
        if (currentRemoteIdx > 0) {
          currentRemoteIdx--;
          renderToc();
          tocList.scrollTop = 0;
        } else if (optIdx > 0) {
          await switchRemotePage(remotePageOptions[optIdx - 1].url, "prepend");
        } else if (cur?.prevUrl) {
          await switchRemotePage(cur.prevUrl, "prepend");
        }
      } else if (delta > 0) {
        if (currentRemoteIdx + 1 < remotePages.length) {
          currentRemoteIdx++;
          renderToc();
          tocList.scrollTop = 0;
        } else if (optIdx >= 0 && optIdx + 1 < remotePageOptions.length) {
          await switchRemotePage(remotePageOptions[optIdx + 1].url, "append");
        } else if (cur?.nextUrl) {
          await switchRemotePage(cur.nextUrl, "append");
        }
      }
    }

    // 读取全书目录：同时尝试「目录」按钮、面包屑中的分卷页与书籍页，
    // 选出包含当前章节且章节数最多的目录；若书籍页按「分卷 / 分篇」拆成多个目录页，则按卷分页并后台加载全部分卷。
    async function loadFullCatalog(catalogUrl, refChapterUrl, extraCandidates = []) {
      if (initialCatalogChecked || fetchingCatalog || !catalogUrl) return;
      initialCatalogChecked = true;
      tocSourceLink.href = catalogUrl;
      tocSourceLink.hidden = false;
      fetchingCatalog = true;
      tocStatus.textContent = "正在读取全书目录…";
      const refKey = chapterBaseUrl(refChapterUrl);
      const candidateUrls = [...new Set([catalogUrl, ...(extraCandidates || [])].filter(Boolean).map(normUrl))]
        .filter(url => url !== normUrl(refChapterUrl))
        .slice(0, 4);
      const dirOf = url => (parseUrlSafe(url)?.pathname || "").replace(/[^/]*$/, "");
      try {
        const results = (await Promise.all(candidateUrls.map(async (url, order) => {
          try {
            const { doc, url: finalUrl } = await fetchHtmlDoc(url, controller.signal);
            if (controller.signal.aborted) return null;
            let info = readerExtract.extractCatalogInfo(doc, finalUrl, refChapterUrl);
            let entryUrl = finalUrl;
            // 书籍简介页若提供「全部章节 / 完整目录」入口，则优先使用完整目录页
            if (info.fullCatalogUrl && normUrl(info.fullCatalogUrl) !== normUrl(finalUrl)) {
              const fullRes = await fetchHtmlDoc(normUrl(info.fullCatalogUrl), controller.signal).catch(() => null);
              if (fullRes && !controller.signal.aborted) {
                const fullInfo = readerExtract.extractCatalogInfo(fullRes.doc, fullRes.url, refChapterUrl);
                if (fullInfo.items.length >= info.items.length) {
                  info = fullInfo;
                  entryUrl = fullRes.url;
                }
              }
            }
            const items = info.items.map(i => ({ title: i.title, url: chapterBaseUrl(i.url) }));
            return {
              order,
              reqUrl: entryUrl === finalUrl ? url : entryUrl,
              url: entryUrl,
              info,
              items,
              catalogBookTitle: readerExtract.extractCatalogBookTitle?.(doc) || "",
              volumes: readerExtract.extractVolumeLinks?.(doc, finalUrl, refChapterUrl) || [],
              containsRef: items.some(item => item.url === refKey || parseUrlSafe(item.url)?.pathname === parseUrlSafe(refKey)?.pathname),
              paginated: info.pageOptions?.length >= 2 || Boolean(info.nextCatalogUrl || info.prevCatalogUrl)
            };
          } catch {
            return null;
          }
        }))).filter(Boolean);
        if (controller.signal.aborted) return;

        const valid = results
          .filter(r => r.items.length >= 2 && (r.containsRef || (r.order === 0 && r.paginated)))
          .sort((a, b) => b.items.length - a.items.length || a.order - b.order);
        let best = valid[0] || null;
        if (!best) {
          // 兜底：目录页虽未包含当前章节（如链接带查询参数），优先选择章节数最多的有效目录页
          best = results
            .filter(r => r.items.length >= 5)
            .sort((a, b) => b.items.length - a.items.length || a.order - b.order)[0] || null;
        }
        const bestSpansVolumes = Boolean(best) && new Set(best.items.map(item => dirOf(item.url))).size >= 2;
        const volumeSource = results
          .filter(r => r.volumes.length >= 2)
          .sort((a, b) => b.volumes.length - a.volumes.length)[0] || null;

        remotePages.length = 0;
        remotePageMap.clear();
        remotePageOptions = [];
        currentRemoteIdx = 0;
        volumeMode = false;
        allCatalogSynced = false;
        userTouchedTocPager = false;

        if (volumeSource && !bestSpansVolumes) {
          volumeMode = true;
          remotePageOptions = volumeSource.volumes.map(v => ({ label: v.title, url: normUrl(v.url), current: v.current }));
          tocSourceLink.href = volumeSource.url;
          const currentVolume = volumeSource.volumes.find(v => v.current);
          if (best?.containsRef && currentVolume) {
            storeRemotePage(currentVolume.url, best.url, best.info);
          } else if (currentVolume) {
            await fetchAndStoreRemotePage(currentVolume.url, refChapterUrl).catch(() => -1);
          }
          if (!remotePages.some(p => p.items.length > 0)) {
            volumeMode = false;
            remotePages.length = 0;
            remotePageMap.clear();
            remotePageOptions = [];
          }
        } else if (best) {
          if (best.info.pageOptions?.length >= 2) remotePageOptions = best.info.pageOptions;
          tocSourceLink.href = best.url;
          storeRemotePage(best.reqUrl, best.url, best.info);
        }
        const chosenCatalog = volumeSource || best;
        if (chosenCatalog) {
          if (chosenCatalog.url) bookRootUrl = chosenCatalog.url;
          const catTitle = chosenCatalog.catalogBookTitle;
          if (catTitle && !/^第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[卷篇部册集季]/.test(catTitle)) {
            bookTitle = catTitle;
            updateHeaderBookTitle();
          }
          syncBookInShelf();
        }
      } catch {
        // 目录读取失败时保留已加载章节，并由顺延探查补充后续目录
      } finally {
        fetchingCatalog = false;
        locateCurrentChapterInToc();
        renderToc();
        updateActiveToc(true);
      }

      if (controller.signal.aborted) return;
      if (isRemotePaginated()) {
        void backgroundLoadAllRemotePages();
      } else {
        ensureUpcomingChaptersVisible();
      }
    }

    function scrollToArticleInstant(article) {
      if (!article || !article.isConnected) return;
      const heading = article.querySelector("h1") || article;
      const deltaTop = heading.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      viewport.scrollTop = Math.max(0, viewport.scrollTop + deltaTop - 20);
      const targetBaseKey = chapterBaseUrl(article.dataset.url);
      if (article.previousElementSibling?.tagName === "ARTICLE" && currentActiveUrl() !== targetBaseKey) {
        while (article.previousElementSibling?.tagName === "ARTICLE") {
          const prevArt = article.previousElementSibling;
          const prevUrl = prevArt.dataset.url;
          if (prevUrl) {
            loadedArticles.delete(prevUrl);
            loadedArticles.delete(chapterBaseUrl(prevUrl));
          }
          prevArt.remove();
        }
        viewport.scrollTop = 0;
      }
    }

    function maybeTriggerAutoNext() {
      if (controller.signal.aborted || loading || restoring || failed || !preferences.auto) return;
      refreshNextUrlFromCatalog();
      if (!nextUrl) return;
      const footerRect = footer.getBoundingClientRect();
      const viewRect = viewport.getBoundingClientRect();
      if (footerRect.top < viewRect.bottom + 500) {
        void loadNext();
      }
    }

    async function jumpToChapter(item) {
      if (!item?.url || controller.signal.aborted) return;
      userNavigated = true;
      restoring = false;
      stopScroll();
      const targetKey = normUrl(item.url);
      const targetBaseKey = chapterBaseUrl(item.url);
      const loadedArticle = loadedArticles.get(targetKey) || loadedArticles.get(targetBaseKey);
      if (loadedArticle && loadedArticle.isConnected) {
        chapterFetchController?.abort();
        chapterFetchController = null;
        jumpSeq++;
        loading = false;
        failed = false;
        consecutiveEmpty = 0;
        if (mode === "comic" && preferences.layout === "pages") {
          const firstFigure = loadedArticle.querySelector("figure");
          const idx = figures().indexOf(firstFigure);
          if (idx >= 0) {
            pageIndex = idx;
            showPage();
            viewport.scrollTop = 0;
          }
        } else {
          scrollToArticleInstant(loadedArticle);
        }
        locateCurrentChapterInToc();
        renderToc();
        updateActiveToc(true);
        updateFooter();
        saveProgress();
        if (window.innerWidth <= 720) {
          preferences.toc = false;
          applyPreferences();
        }
        maybeTriggerAutoNext();
        return;
      }

      chapterFetchController?.abort();
      const myController = new AbortController();
      chapterFetchController = myController;
      const myJumpId = ++jumpSeq;
      loading = true;
      failed = false;
      tocStatus.textContent = `正在跳转：${item.title}…`;
      status.textContent = `正在加载章节：${item.title}…`;
      updateFooter();
      try {
        const chapter = await loadChapterCached(item.url, myController.signal);
        if (controller.signal.aborted || myController.signal.aborted || myJumpId !== jumpSeq) return;
        visited.clear();
        loadedArticles.clear();
        consecutiveEmpty = 0;
        content.replaceChildren();
        pageIndex = 0;
        viewport.scrollTop = 0;
        const added = append(chapter);
        if (targetKey) loadedArticles.set(targetKey, added);
        if (targetBaseKey) loadedArticles.set(targetBaseKey, added);
        locateCurrentChapterInToc();
        renderToc();
        updateActiveToc(true);
        saveProgress();
        if (window.innerWidth <= 720) {
          preferences.toc = false;
          applyPreferences();
        }
      } catch (error) {
        if (controller.signal.aborted || myController.signal.aborted || myJumpId !== jumpSeq) return;
        if (error?.status !== 404 && parseUrlSafe(targetKey)?.origin === location.origin) {
          const posPayload = { url: targetKey, item: 0, fraction: 0, updated: Date.now() };
          await chrome.storage.local.set({
            [entryKey]: posPayload,
            [progressKey(mode, targetKey)]: posPayload,
            [autoOpenKey]: { url: targetKey, mode, time: Date.now() }
          }).catch(() => {});
          location.href = targetKey;
          return;
        }
        failed = true;
        status.textContent = error.message;
        tocStatus.textContent = "跳转失败，可点右侧原目录页";
      } finally {
        if (myJumpId === jumpSeq) {
          if (chapterFetchController === myController) {
            chapterFetchController = null;
          }
          loading = false;
          updateFooter();
          updateChapterNavButtons();
          maybeTriggerAutoNext();
        }
      }
    }

    async function goRelativeChapter(delta) {
      stopScroll();
      if (delta < 0) {
        const target = resolvePrevTarget();
        if (!target) return;
        if (target.article && target.article.isConnected) {
          scrollToArticleInstant(target.article);
          locateCurrentChapterInToc();
          updateActiveToc(true);
          saveProgress();
        } else if (target.url) {
          await jumpToChapter({ title: target.title || "上一章", url: target.url });
        }
        return;
      }
      const target = resolveNextTarget();
      if (!target) return;
      if (target.article && target.article.isConnected) {
        scrollToArticleInstant(target.article);
        locateCurrentChapterInToc();
        updateActiveToc(true);
        saveProgress();
        maybeTriggerAutoNext();
        return;
      }
      if (loading) {
        if (target.url) {
          await jumpToChapter({ title: target.title || "下一章", url: target.url });
        }
        return;
      }
      if (!nextUrl && target.url) {
        nextUrl = target.url;
      }
      const added = await loadNext();
      if (added) {
        scrollToArticleInstant(added);
        locateCurrentChapterInToc();
        updateActiveToc(true);
        saveProgress();
      }
    }

    function figures() { return [...content.querySelectorAll("figure")]; }
    function syncRangeControls() {
      for (const input of shadow.querySelectorAll('input[type="range"][data-setting]')) {
        const key = input.dataset.setting;
        const min = Number(input.min);
        const max = Number(input.max);
        const val = Number(preferences[key]);
        if (Number.isFinite(val)) {
          const clamped = Math.max(min, Math.min(max, val));
          preferences[key] = clamped;
          input.value = String(clamped);
        }
        const cur = Number(input.value);
        const decBtn = shadow.querySelector(`.step-btn[data-step-target="${key}"][data-step-dir="-1"]`);
        const incBtn = shadow.querySelector(`.step-btn[data-step-target="${key}"][data-step-dir="1"]`);
        if (decBtn) decBtn.disabled = cur <= min;
        if (incBtn) incBtn.disabled = cur >= max;
      }
    }
    function applyPreferences() {
      dialog.dataset.theme = preferences.theme;
      content.style.setProperty("--width", preferences.width + "px");
      content.style.setProperty("--size", preferences.size + "px");
      content.style.setProperty("--line-height", preferences.line);
      syncRangeControls();
      for (const output of shadow.querySelectorAll("[data-value]")) {
        const key = output.dataset.value;
        output.textContent = key === "speed" ? `${preferences[key]} px/s` : `${preferences[key]}px`;
      }
      for (const pill of shadow.querySelectorAll("[data-setting-pill]")) {
        const key = pill.dataset.settingPill;
        pill.setAttribute("aria-pressed", String(String(preferences[key]) === pill.dataset.pillValue));
      }
      for (const checkbox of shadow.querySelectorAll('input[type="checkbox"][data-setting]')) {
        checkbox.checked = Boolean(preferences[checkbox.dataset.setting]);
      }
      tocSidebar.hidden = !preferences.toc;
      tocToggleBtn.setAttribute("aria-pressed", String(Boolean(preferences.toc)));
      dialog.classList.toggle("paged", mode === "comic" && preferences.layout === "pages");
      shadow.querySelector(".page-controls").hidden = mode !== "comic" || preferences.layout !== "pages";
      showPage();
    }
    function showPage() {
      if (mode !== "comic") return;
      const all = figures();
      pageIndex = Math.max(0, Math.min(pageIndex, all.length - 1));
      all.forEach((figure, index) => { figure.hidden = preferences.layout === "pages" && index !== pageIndex; });
      for (const article of content.querySelectorAll("article")) {
        article.hidden = preferences.layout === "pages" && !article.contains(all[pageIndex]);
      }
      shadow.querySelector("#page-count").textContent = `${pageIndex + 1} / ${all.length}`;
      shadow.querySelector("#previous").disabled = pageIndex === 0;
      shadow.querySelector("#next").disabled = pageIndex >= all.length - 1 && !nextUrl;
      footer.hidden = preferences.layout === "pages" && pageIndex < all.length - 1;
      if (preferences.layout === "pages") {
        // Load the next two images before they become visible.
        all.slice(pageIndex, pageIndex + 3).forEach(figure => { figure.querySelector("img").loading = "eager"; });
      }
    }
    function updateFooter() {
      loadButton.hidden = !nextUrl;
      loadButton.disabled = loading;
      loadButton.textContent = failed ? "重试下一章" : "加载下一章";
      original.hidden = !nextUrl;
      if (nextUrl) original.href = nextUrl;
      if (!failed) status.textContent = loading ? "正在加载下一章…" : nextUrl ? "读到这里时会按设置接上下一章。" : "当前页未找到可继续加载的章节链接。";
      updateChapterNavButtons();
    }
    function append(chapter) {
      const normalizedUrl = normUrl(chapter.url);
      visited.add(normalizedUrl);
      const article = document.createElement("article");
      article.dataset.url = normalizedUrl;
      if (chapter.prev) article.dataset.prev = normUrl(chapter.prev);
      const title = document.createElement("h1");
      title.textContent = chapter.title;
      article.append(title);
      chapter.lines.forEach((text, index) => {
        const paragraph = document.createElement("p");
        paragraph.className = "paragraph";
        paragraph.dataset.item = index;
        paragraph.textContent = text;
        article.append(paragraph);
      });
      chapter.images.forEach((item, index) => {
        const figure = document.createElement("figure");
        figure.dataset.item = index;
        const img = document.createElement("img");
        img.loading = index < 2 ? "eager" : "lazy";
        img.decoding = "async";
        img.width = item.width;
        img.height = item.height;
        img.alt = item.alt || `第 ${index + 1} 张`;
        const error = document.createElement("div");
        error.className = "image-error";
        error.textContent = `第 ${index + 1} 张图片加载失败。`;
        const retry = document.createElement("button");
        retry.textContent = "重试";
        retry.onclick = () => { figure.classList.remove("failed"); img.src = item.src; };
        const link = document.createElement("a");
        link.textContent = "打开图片";
        link.href = item.src;
        link.target = "_blank";
        link.rel = "noopener";
        error.append(retry, " ", link);
        img.onerror = () => figure.classList.add("failed");
        img.src = item.src;
        figure.append(img, error);
        article.append(figure);
      });
      let emptyActions = null;
      if (!chapter.lines.length && !chapter.images.length) {
        const emptyBox = document.createElement("div");
        emptyBox.className = "empty-chapter-box";
        emptyBox.dataset.item = "0";
        const note = document.createElement("p");
        note.textContent = "源站当前章节暂无正文内容（可能为空白章节或源站缺章）。";
        emptyActions = document.createElement("div");
        emptyActions.className = "empty-chapter-actions";
        const srcLink = document.createElement("a");
        srcLink.href = normalizedUrl;
        srcLink.target = "_blank";
        srcLink.rel = "noopener";
        srcLink.textContent = "查看源站原页 ↗";
        emptyActions.append(srcLink);
        emptyBox.append(note, emptyActions);
        article.append(emptyBox);
      }
      content.append(article);
      cacheChapterObject(chapter, normalizedUrl);
      const baseKey = chapterBaseUrl(normalizedUrl);
      if (!loadedArticles.has(baseKey)) {
        loadedArticles.set(baseKey, article);
      }
      loadedArticles.set(normalizedUrl, article);
      upsertCatalogItem(chapter.title, baseKey);
      if (chapter.inlineCatalog?.length >= 3 && !catalogLoaded) {
        catalogLoaded = true;
        replaceCatalog(chapter.inlineCatalog);
        upsertCatalogItem(chapter.title, baseKey);
        locateCurrentChapterInToc();
      }
      renderToc();
      if (!initialCatalogChecked && !fetchingCatalog && chapter.catalogUrl) {
        void loadFullCatalog(chapter.catalogUrl, normalizedUrl, chapter.catalogCandidates);
      }
      updateActiveToc();
      nextUrl = chapter.next && !visited.has(normUrl(chapter.next)) ? chapter.next : null;
      refreshNextUrlFromCatalog();
      if (emptyActions && nextUrl) {
        const nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "primary";
        nextBtn.textContent = "继续读下一章 →";
        nextBtn.addEventListener("click", () => { void goRelativeChapter(1); });
        emptyActions.append(nextBtn);
      }
      showPage();
      updateFooter();
      if (!chapter.catalogUrl || initialCatalogChecked) ensureUpcomingChaptersVisible();
      return article;
    }

    let consecutiveEmpty = 0;

    async function loadNext() {
      refreshNextUrlFromCatalog();
      if (loading || restoring || !nextUrl || controller.signal.aborted) return null;
      const myController = new AbortController();
      chapterFetchController = myController;
      loading = true;
      failed = false;
      updateFooter();
      try {
        const chapter = await loadChapterCached(nextUrl, myController.signal);
        if (controller.signal.aborted || myController.signal.aborted) return null;
        if (visited.has(normUrl(chapter.url))) {
          nextUrl = null;
          throw new Error("下一章跳回已读页面，已停止连续加载。");
        }
        const added = append(chapter);
        if (chapter.empty || (!chapter.lines.length && !chapter.images.length)) {
          consecutiveEmpty += 1;
          if (consecutiveEmpty >= 3) {
            failed = true;
            status.textContent = "连续多章为空白章节，已暂停自动加载。可点击「加载下一章」继续。";
            stopScroll();
          }
        } else {
          consecutiveEmpty = 0;
        }
        return added;
      } catch (error) {
        if (controller.signal.aborted || myController.signal.aborted) return null;
        failed = true;
        status.textContent = error.message;
        stopScroll();
        return null;
      } finally {
        if (chapterFetchController === myController) {
          chapterFetchController = null;
          loading = false;
          updateFooter();
        }
      }
    }
    function currentPosition() {
      const items = [...content.querySelectorAll("[data-item]")];
      const top = viewport.getBoundingClientRect().top;
      const item = preferences.layout === "pages" && mode === "comic" ? figures()[pageIndex]
        : items.find(node => node.getBoundingClientRect().bottom > top + 10) || items.at(-1);
      if (!item) return null;
      const rect = item.getBoundingClientRect();
      return { url: item.closest("article").dataset.url, item: Number(item.dataset.item),
        fraction: Math.max(0, Math.min(1, (top - rect.top) / Math.max(1, rect.height))), updated: Date.now() };
    }
    function saveProgress() {
      clearTimeout(saveTimer);
      if (restoring) return;
      const position = currentPosition();
      if (!position) return;
      const values = { [entryKey]: position, [progressKey(mode, position.url)]: position };
      writeQueue = writeQueue.catch(() => {}).then(() => chrome.storage.local.set(values));
      writeQueue.catch(() => { status.textContent = "阅读位置保存失败，请检查扩展存储。"; });
      syncBookInShelf();
    }
    function stopScroll() {
      cancelAnimationFrame(animation);
      animation = 0;
      previousTime = undefined;
      const button = shadow.querySelector("#scroll");
      if (button) { button.textContent = "自动滚动"; button.setAttribute("aria-pressed", "false"); }
    }
    function scrollFrame(time) {
      if (previousTime !== undefined) {
        scrollPosition += Math.min(100, time - previousTime) * preferences.speed / 1000;
        viewport.scrollTop = scrollPosition;
        scrollPosition = Math.min(scrollPosition, viewport.scrollHeight - viewport.clientHeight);
      }
      previousTime = time;
      if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2 && !nextUrl) { stopScroll(); return; }
      animation = requestAnimationFrame(scrollFrame);
    }
    function onStorageChanged(changes, area) {
      if (area === "local" && changes[bookshelfKey] && Array.isArray(changes[bookshelfKey].newValue)) {
        bookshelf = changes[bookshelfKey].newValue;
        renderBookshelfUI();
      }
    }
    chrome.storage.onChanged?.addListener(onStorageChanged);

    let persistTimer = 0;
    let activeHoldStop = null;
    function persistPreferences() {
      clearTimeout(persistTimer);
      persistTimer = 0;
      writeQueue = writeQueue.catch(() => {}).then(async () => {
        const latest = await chrome.storage.local.get(settingsKey);
        await chrome.storage.local.set({ [settingsKey]: { ...latest[settingsKey], [mode]: { ...preferences } } });
      });
      writeQueue.catch(() => { status.textContent = "阅读设置保存失败。"; });
    }
    function schedulePersistPreferences() {
      clearTimeout(persistTimer);
      persistTimer = setTimeout(persistPreferences, 200);
    }
    function close() {
      activeHoldStop?.();
      if (persistTimer) persistPreferences();
      saveProgress();
      stopScroll();
      controller.abort();
      observer.disconnect();
      chrome.storage.onChanged?.removeListener(onStorageChanged);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", saveProgress);
      dialog.close();
      host.remove();
      for (const property of pageOverflow) {
        if (property.value) pageRoot.style.setProperty(property.name, property.value, property.priority);
        else pageRoot.style.removeProperty(property.name);
      }
      window.scrollTo(pagePosition);
      if (session?.host === host) session = null;
    }
    function visibility() { if (document.hidden) { saveProgress(); stopScroll(); } }
    async function changePage(delta) {
      const before = figures().length;
      if (pageIndex + delta >= before && nextUrl) await loadNext();
      pageIndex = Math.max(0, Math.min(figures().length - 1, pageIndex + delta));
      showPage();
      viewport.scrollTop = 0;
      saveProgress();
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && preferences.auto && !failed && !restoring) void loadNext();
    }, { root: viewport, rootMargin: "0px 0px 500px 0px" });
    session = { host, close, toggleFavoriteBook, currentBookSnapshot };
    for (const property of pageOverflow) pageRoot.style.setProperty(property.name, "hidden", "important");
    dialog.showModal();
    append(first);
    applyPreferences();
    function adjustRange(key, dir) {
      const input = shadow.querySelector(`input[type="range"][data-setting="${key}"]`);
      if (!input) return false;
      const min = Number(input.min);
      const max = Number(input.max);
      const step = Number(input.step) || 1;
      const cur = Number(preferences[key]);
      const base = Number.isFinite(cur) ? cur : Number(input.value);
      const next = Math.max(min, Math.min(max, Math.round((base + dir * step) * 1000) / 1000));
      if (next === cur) return false;
      preferences[key] = next;
      input.value = String(next);
      applyPreferences();
      schedulePersistPreferences();
      return true;
    }
    for (const btn of shadow.querySelectorAll(".step-btn")) {
      const key = btn.dataset.stepTarget;
      const dir = Number(btn.dataset.stepDir);
      let pointerHandled = false;
      let holdTimeout = 0;
      let holdInterval = 0;
      const stopHold = (resetPointer = false) => {
        clearTimeout(holdTimeout);
        clearInterval(holdInterval);
        holdTimeout = 0;
        holdInterval = 0;
        if (resetPointer) pointerHandled = false;
        if (activeHoldStop === stopHold) activeHoldStop = null;
      };
      btn.addEventListener("pointerdown", event => {
        if (event.button !== 0 || btn.disabled) return;
        event.preventDefault();
        pointerHandled = true;
        adjustRange(key, dir);
        stopHold();
        activeHoldStop = stopHold;
        holdTimeout = setTimeout(() => {
          holdInterval = setInterval(() => {
            if (btn.disabled || !adjustRange(key, dir)) stopHold();
          }, 80);
        }, 360);
      });
      btn.addEventListener("pointerup", () => stopHold(false));
      btn.addEventListener("pointercancel", () => stopHold(true));
      btn.addEventListener("pointerleave", () => stopHold(true));
      btn.addEventListener("click", () => {
        if (pointerHandled) {
          pointerHandled = false;
          return;
        }
        adjustRange(key, dir);
      });
    }
    for (const ctrl of shadow.querySelectorAll(".range-control[data-range-for]")) {
      const key = ctrl.dataset.rangeFor;
      ctrl.addEventListener("wheel", event => {
        event.preventDefault();
        adjustRange(key, event.deltaY < 0 ? 1 : -1);
      }, { passive: false });
    }
    for (const out of shadow.querySelectorAll(".range-control output[data-value]")) {
      const key = out.dataset.value;
      out.addEventListener("dblclick", () => {
        if (preferences[key] !== defaultPreferences[key]) {
          preferences[key] = defaultPreferences[key];
          applyPreferences();
          persistPreferences();
        }
      });
    }
    for (const pill of shadow.querySelectorAll("[data-setting-pill]")) {
      pill.addEventListener("click", () => {
        const key = pill.dataset.settingPill;
        const rawVal = pill.dataset.pillValue;
        if (key === "layout" && preferences.layout === "strip" && rawVal === "pages") {
          const position = currentPosition();
          pageIndex = figures().findIndex(figure => figure.closest("article").dataset.url === position?.url && Number(figure.dataset.item) === position?.item);
        }
        preferences[key] = key === "line" ? Number(rawVal) : rawVal;
        applyPreferences();
        if (key === "layout") figures()[pageIndex]?.scrollIntoView({ block: "start" });
        persistPreferences();
      });
    }
    for (const input of shadow.querySelectorAll("[data-setting]")) {
      const key = input.dataset.setting;
      input.addEventListener("input", () => {
        preferences[key] = input.type === "checkbox" ? input.checked : Number(input.value);
        applyPreferences();
        if (input.type === "range") schedulePersistPreferences();
        else persistPreferences();
        if (key === "auto" && preferences.auto && footer.getBoundingClientRect().top < viewport.getBoundingClientRect().bottom + 500) void loadNext();
      });
    }
    shadow.querySelector("#reset-settings").onclick = () => {
      const keepToc = preferences.toc;
      const keepAuto = preferences.auto;
      Object.assign(preferences, defaultPreferences, { toc: keepToc, auto: keepAuto });
      applyPreferences();
      persistPreferences();
    };
    tocToggleBtn.onclick = () => {
      preferences.toc = !preferences.toc;
      applyPreferences();
      persistPreferences();
    };
    const tocReverseBtn = shadow.querySelector("#toc-reverse");
    tocReverseBtn.onclick = () => {
      tocReversed = !tocReversed;
      tocReverseBtn.textContent = tocReversed ? "倒序 ⇅" : "正序 ⇅";
      renderToc();
      updateActiveToc(true);
    };
    shadow.querySelector("#toc-locate").onclick = locateCurrentChapterInToc;
    tocPrevPageBtn.onclick = () => { userTouchedTocPager = true; void stepTocPage(-1); };
    tocNextPageBtn.onclick = () => { userTouchedTocPager = true; void stepTocPage(1); };
    tocPageSelect.addEventListener("blur", updateTocPager);
    tocPageSelect.addEventListener("change", () => {
      userTouchedTocPager = true;
      const val = tocPageSelect.value;
      if (val.startsWith("local:")) {
        localPageIdx = Number(val.slice(6)) || 0;
        renderToc();
        tocList.scrollTop = 0;
      } else if (val.startsWith("idx:")) {
        currentRemoteIdx = Number(val.slice(4)) || 0;
        renderToc();
        tocList.scrollTop = 0;
      } else if (val.startsWith("opt:")) {
        const opt = remotePageOptions[Number(val.slice(4))];
        if (opt?.url) void switchRemotePage(opt.url, "append");
      }
    });
    tocFilter.addEventListener("input", renderToc);
    tocList.addEventListener("click", event => {
      const btn = event.target instanceof Element ? event.target.closest(".toc-item") : null;
      if (!btn || !btn.dataset.url) return;
      const titleText = btn.querySelector(".toc-item-title")?.textContent || btn.title || "目标章节";
      void jumpToChapter({ title: titleText, url: btn.dataset.url });
    });
    prevChapterBtn.onclick = () => void goRelativeChapter(-1);
    nextChapterBtn.onclick = () => void goRelativeChapter(1);
    footerPrevBtn.onclick = () => void goRelativeChapter(-1);
    favBookBtn.onclick = () => void toggleFavoriteBook();
    shadow.querySelector("#close").onclick = close;
    shadow.querySelector("#pick").onclick = () => { close(); pick(mode); };
    dialog.addEventListener("cancel", event => {
      event.preventDefault();
      if (settingsPanel.open) settingsPanel.open = false;
      else if (shelfMenu.open) shelfMenu.open = false;
      else close();
    });
    shadow.addEventListener("pointerdown", event => {
      if (settingsPanel.open && !event.composedPath().includes(settingsPanel)) settingsPanel.open = false;
      if (shelfMenu.open && !event.composedPath().includes(shelfMenu)) shelfMenu.open = false;
    });
    loadButton.onclick = loadNext;
    original.addEventListener("click", saveProgress);
    shadow.querySelector("#previous").onclick = () => void changePage(-1);
    shadow.querySelector("#next").onclick = () => void changePage(1);
    viewport.addEventListener("scroll", () => {
      // Native scrollbar dragging may not dispatch pointer events to the page.
      if (animation && Math.abs(viewport.scrollTop - scrollPosition) > 1) stopScroll();
      updateActiveToc();
      updateReadProgress();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveProgress, 500);
    }, { passive: true });
    viewport.addEventListener("wheel", stopScroll, { passive: true });
    viewport.addEventListener("pointerdown", stopScroll, { passive: true });
    shadow.querySelector("#scroll")?.addEventListener("click", event => {
      if (animation) stopScroll();
      else { event.target.textContent = "暂停滚动"; event.target.setAttribute("aria-pressed", "true"); scrollPosition = viewport.scrollTop; animation = requestAnimationFrame(scrollFrame); }
    });
    dialog.addEventListener("keydown", event => {
      if (/INPUT|SELECT|BUTTON/.test(event.target.tagName)) return;
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) stopScroll();
      if (mode === "comic" && preferences.layout === "pages" && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        const forward = event.key === (preferences.rtl ? "ArrowLeft" : "ArrowRight");
        void changePage(forward ? 1 : -1);
      }
    });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", saveProgress);
    try {
      const saved = await chrome.storage.local.get([settingsKey, entryKey, bookshelfKey]);
      if (controller.signal.aborted) return;
      if (Array.isArray(saved[bookshelfKey])) {
        bookshelf = saved[bookshelfKey];
      }
      renderBookshelfUI();
      const stored = saved[settingsKey]?.[mode] || {};
      const validThemes = new Set(["paper", "white", "green", "night"]);
      const validLines = new Set([1.6, 1.9, 2.3]);
      const validLayouts = new Set(["strip", "pages"]);
      if (validThemes.has(stored.theme)) preferences.theme = stored.theme;
      if (validLines.has(Number(stored.line))) preferences.line = Number(stored.line);
      if (validLayouts.has(stored.layout)) preferences.layout = stored.layout;
      if (typeof stored.toc === "boolean") preferences.toc = stored.toc;
      for (const input of shadow.querySelectorAll("[data-setting]")) {
        const key = input.dataset.setting;
        if (input.type === "checkbox") {
          preferences[key] = typeof stored[key] === "boolean" ? stored[key] : preferences[key];
        } else if (stored[key] !== undefined && Number.isFinite(Number(stored[key]))) {
          const min = Number(input.min);
          const max = Number(input.max);
          preferences[key] = Math.max(min, Math.min(max, Number(stored[key])));
        }
      }
      applyPreferences();
      let position = saved[entryKey];
      if (!position && bookshelf.length) {
        const snap = currentBookSnapshot();
        const shelfIdx = findBookInShelf(bookshelf, snap.id, snap.bookUrl, snap.chapterUrl, snap.title, snap.site);
        if (shelfIdx >= 0 && bookshelf[shelfIdx].chapterUrl) {
          position = {
            url: bookshelf[shelfIdx].chapterUrl,
            item: bookshelf[shelfIdx].item || 0,
            fraction: bookshelf[shelfIdx].fraction || 0
          };
        }
      }
      if (!userNavigated && position && new URL(position.url).origin === location.origin) {
        if (normUrl(position.url) !== normUrl(first.url)) {
          status.textContent = "正在恢复上次阅读的章节…";
          const chapter = await loadChapterCached(position.url);
          if (controller.signal.aborted || userNavigated) return;
          visited.clear();
          loadedArticles.clear();
          content.replaceChildren();
          append(chapter);
          if (chapter.catalogUrl && normUrl(chapter.catalogUrl) !== normUrl(first.catalogUrl || "") &&
              !catalogMap.has(chapterBaseUrl(chapter.url))) {
            initialCatalogChecked = false;
            void loadFullCatalog(chapter.catalogUrl, normUrl(chapter.url), chapter.catalogCandidates);
          }
        }
        if (!userNavigated) {
          const item = content.querySelector(`[data-item="${Math.max(0, Number(position.item) || 0)}"]`);
          if (item) {
            pageIndex = figures().indexOf(item);
            showPage();
            item.scrollIntoView({ block: "start" });
            viewport.scrollTop += item.getBoundingClientRect().height * Math.max(0, Math.min(1, Number(position.fraction) || 0));
          }
          locateCurrentChapterInToc();
          ensureUpcomingChaptersVisible();
        }
      }
    } catch {
      status.textContent = "未能恢复上次记录，已打开当前章节。";
    } finally {
      restoring = false;
      ensureUpcomingChaptersVisible();
      if (!controller.signal.aborted) { observer.observe(footer); viewport.focus(); }
    }
  }

  function detectRawMarkdown() {
    const isMdPath = /\.(?:md|markdown|mdown|mkd)(?:$|[?#])/i.test(location.href) || document.contentType === "text/markdown";
    const singlePre = document.body?.children.length === 1 && document.body.firstElementChild?.tagName === "PRE";
    if (isMdPath && singlePre) {
      const text = document.body.firstElementChild.textContent || "";
      if (text.trim()) {
        return {
          markdown: text,
          title: decodeURIComponent(location.pathname.split("/").pop() || document.title || "Markdown 文档")
        };
      }
    }
    return null;
  }

  const rawMdDoc = detectRawMarkdown();
  if (rawMdDoc) {
    const bannerHost = document.createElement("div");
    const bannerShadow = bannerHost.attachShadow({ mode: "closed" });
    bannerShadow.innerHTML = `<style>${style}</style><div class="notice">检测到 Markdown 原始文档<button id="open-md">使用精美阅读器打开 ↗</button></div>`;
    document.documentElement.append(bannerHost);
    const openMarkdown = bannerShadow.querySelector("#open-md");
    openMarkdown.onclick = async () => {
      const result = await chrome.runtime.sendMessage({
        type: "quiet-play:open-markdown",
        markdown: rawMdDoc.markdown,
        title: rawMdDoc.title
      }).catch(() => null);
      if (result?.error) openMarkdown.textContent = result.error;
    };
  }

  function extractPageBookSnapshot() {
    if (session?.currentBookSnapshot) {
      return session.currentBookSnapshot();
    }
    const site = location.hostname.replace(/^www\./, "");
    const chap = readerExtract.extract(document, location.href, "novel") ||
      readerExtract.extract(document, location.href, "comic");
    if (chap) {
      const mode = chap.images?.length > 0 && !chap.lines?.length ? "comic" : "novel";
      const chapUrl = normUrl(chap.url);
      const bookUrl = chap.catalogCandidates?.at(-1) || chap.catalogUrl || chapterBaseUrl(chapUrl).replace(/\/[^/]*$/, "");
      return {
        id: normBookKey(bookUrl) || normBookKey(chapUrl),
        title: chap.bookTitle || chap.title,
        mode,
        site,
        bookUrl: bookUrl || chapUrl,
        chapterTitle: chap.title,
        chapterUrl: chapUrl,
        item: 0,
        fraction: 0,
        totalChapters: chap.inlineCatalog?.length || 0
      };
    }
    const catInfo = readerExtract.extractCatalogInfo?.(document, location.href, location.href);
    if (catInfo?.items?.length >= 3) {
      const firstChap = catInfo.items[0];
      const catTitle = readerExtract.extractCatalogBookTitle?.(document) || document.title || "未命名作品";
      const pageNorm = normUrl(location.href);
      return {
        id: normBookKey(pageNorm),
        title: catTitle,
        mode: "novel",
        site,
        bookUrl: pageNorm,
        chapterTitle: firstChap.title,
        chapterUrl: normUrl(firstChap.url),
        item: 0,
        fraction: 0,
        totalChapters: catInfo.items.length
      };
    }
    return null;
  }

  async function togglePageBookInShelf() {
    if (session?.toggleFavoriteBook) {
      return session.toggleFavoriteBook();
    }
    const snap = extractPageBookSnapshot();
    if (!snap) {
      return { ok: false, error: "当前页面未识别到可收藏的小说或漫画章节。" };
    }
    const stored = await chrome.storage.local.get(bookshelfKey).catch(() => ({}));
    const list = Array.isArray(stored[bookshelfKey]) ? stored[bookshelfKey] : [];
    const idx = findBookInShelf(list, snap.id, snap.bookUrl, snap.chapterUrl, snap.title, snap.site);
    let added = false;
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.unshift({
        ...snap,
        addedAt: Date.now(),
        updatedAt: Date.now()
      });
      added = true;
    }
    await chrome.storage.local.set({ [bookshelfKey]: list }).catch(() => {});
    return { ok: true, added, book: snap, bookshelf: list };
  }

  chrome.storage?.local?.get(autoOpenKey).then(res => {
    const auto = res?.[autoOpenKey];
    if (!auto || typeof auto.url !== "string") return;
    if (Date.now() - (auto.time || 0) < 30000 &&
        (chapterBaseUrl(auto.url) === chapterBaseUrl(location.href) ||
         parseUrlSafe(auto.url)?.pathname === location.pathname)) {
      chrome.storage.local.remove(autoOpenKey).catch(() => {});
      void open(auto.mode === "comic" ? "comic" : "novel");
    }
  }).catch(() => {});

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === "quiet-play:page-book-info") {
      respond({ ok: true, book: extractPageBookSnapshot() });
      return;
    }
    if (message?.type === "quiet-play:bookmark-current") {
      togglePageBookInShelf().then(respond, () => respond({ ok: false }));
      return true;
    }
    if (message?.type === "quiet-play:extract-markdown") {
      const selectedText = window.getSelection?.()?.toString()?.trim();
      if (selectedText) {
        respond({ markdown: selectedText, title: document.title || location.hostname });
        return;
      }
      const raw = detectRawMarkdown();
      if (raw) {
        respond(raw);
        return;
      }
      respond(null);
      return;
    }
    if (message?.type !== "quiet-play:reader" || !["novel", "comic"].includes(message.mode)) return;
    if (message.select) { session?.close(); pick(message.mode); }
    else void open(message.mode);
    respond({ ok: true });
  });
})();


