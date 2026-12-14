(() => {
  const settingsKey = "quiet-play:md-settings";
  const draftKey = "quiet-play:md-draft";
  const payloadKey = "quiet-play:md-payload";

  const SAMPLE_MARKDOWN = `---
title: Markdown 全样式排版图鉴与阅读指南
author: 原页播放 · 阅读引擎
date: 2026-11-17
tags: Markdown, 排版图鉴, 语法高亮, 沉浸阅读
---

# Markdown 全样式排版图鉴

欢迎使用 **原页播放 · Markdown 阅读器**。这里不仅能流畅阅读本地与网页中的 \`.md\` 文档，还支持丰富的扩展语法、四种护眼主题、实时目录大纲以及双栏对照编辑。

---

## 1. 文本内联样式展示

在日常写作与技术文档中，你可以使用丰富的行内标记来强调重点：

- **加粗强调文本**：使用 \`**粗体**\` 突出核心概念，例如 **高性能渲染引擎**。
- *斜体修饰文本*：使用 \`*斜体*\` 表达术语或引用，例如 *Typography & Layout*。
- ***粗斜体组合***：使用 \`***粗斜体***\` 同时兼具力量感与节奏感。
- ~~删除线文本~~：使用 \`~~删除线~~\` 标记已废弃的方案，例如 ~~旧版纯文本视图~~。
- ==重点高亮标记==：使用 \`==高亮内容==\` 像荧光笔一样标出 ==关键结论与核心指标==。
- 行内代码与快捷键：调用 \`chrome.runtime.sendMessage()\` 接口，或按下 [[Ctrl]] + [[Shift]] + [[P]] 打开命令面板（也支持 \`<kbd>Esc</kbd>\` 语法：<kbd>Esc</kbd>）。
- 上标与下标排版：化学式 H~2~O、二氧化碳 CO~2~，以及数学幂次 x^2^ + y^2^ = z^2^，还可添加脚注引用[^1]。

---

## 2. GitHub 风格提示框（GFM Alerts）

支持五种语义化高亮提示卡片，让文档中的注意事项一目了然：

> [!NOTE]
> **说明（Note）**：阅读器会自动提取文档中的所有多级标题生成左侧大纲目录，滚动页面时会自动高亮当前所在章节。

> [!TIP]
> **小技巧（Tip）**：你可以直接将电脑上的 \`.md\` 或 \`.txt\` 文件**拖拽到本页面任意位置**快速打开，或点击顶部「双栏编辑」实时修改预览。

> [!IMPORTANT]
> **重要信息（Important）**：所有阅读偏好（主题配色、字体、字号、页宽、代码行号开关）均自动保存在本机，下次打开直接生效。

> [!WARNING]
> **警告提醒（Warning）**：外部链接默认在新标签页安全打开，阅读器会自动过滤潜在的不安全脚本协议。

> [!CAUTION]
> **高危操作提示（Caution）**：在双栏编辑模式下点击「清空」会移除当前编辑器中的草稿内容，重要笔记请及时点击「下载 .md 文件」保存。

### 传统多级引用块

> 「优秀的排版不是为了吸引读者注意排版本身，而是为了让文字背后的思想毫无阻碍地流淌进读者脑海。」
> —— *罗伯特·布林赫斯特《字体的精神》*

---

## 3. 代码块与语法高亮

代码块配备 macOS 风格顶栏、语言标识、行号显示与右上角**一键复制**功能：

\`\`\`javascript
// 示例：异步读取并渲染 Markdown 文档配置
async function initializeReader(tabId, options = { theme: "light", fontSize: 16 }) {
  const startTime = performance.now();
  const response = await fetch("https://example.com/guide.md");
  if (!response.ok) {
    throw new Error("文档加载失败，请检查网络连接");
  }
  const markdownText = await response.text();
  const elapsed = (performance.now() - startTime).toFixed(2);
  console.log(\`文档解析完成，耗时 \${elapsed} ms，共 \${markdownText.length} 字符\`);
  return { ok: true, count: 42, theme: options.theme };
}
\`\`\`

\`\`\`python
# 示例：Python 数据汇总与列表推导式
def summarize_chapters(chapters: list[dict]) -> dict:
    total_words = sum(item.get("words", 0) for item in chapters)
    completed = [c["title"] for c in chapters if c.get("done") is True]
    return {
        "total_chapters": len(chapters),
        "total_words": total_words,
        "completed_count": len(completed),
    }
\`\`\`

---

## 4. 数据表格与对齐控制

支持左对齐（\`:---\`）、居中对齐（\`:---:\`）与右对齐（\`---:\`），自带斑马纹与悬停高亮：

| 功能模块 | 触发方式 | 核心特性说明 | 默认状态 | 响应耗时 |
| :--- | :---: | :--- | :---: | ---: |
| **Markdown 阅读** | 弹窗 / 网页提取 | 四套主题、目录导航、双栏预览、全语法样式 | 随时可用 | < 15 ms |
| **拦截新标签页** | 自动生效 | 阻止点击播放器或链接时意外弹出广告窗口 | 默认开启 | 0 ms |
| **屏蔽页面广告** | 自动生效 | 拦截常见广告域名请求并隐藏页面广告浮层 | 默认开启 | < 2 ms |
| **自动中文字幕** | 播放视频时 | 优先使用内嵌轨，或自动按番号搜索匹配字幕 | 默认开启 | ~ 300 ms |
| **截图多平台搜图** | 弹窗快捷卡片 | 框选画面，聚合 Google / Yandex / 必应 / SauceNAO | 按需启动 | ~ 1.2 s |

---

## 5. 交互式任务清单与多级列表

你可以直接在阅读页面中**点击勾选或取消勾选**下方复选框，实时更新完成状态：

- [x] 完成扩展弹窗 2×2 宫格卡片与深浅色主题重构
- [x] 将「拦截新标签页、屏蔽页面广告、自动中文字幕」设为默认开启
- [x] 新增全功能 Markdown 阅读器与样式图鉴工作台
- [ ] 尝试点击顶部「排版与主题」切换为 **羊皮纸** 或 **暗夜黑** 模式
- [ ] 尝试切换到「双栏编辑」粘贴你自己的 Markdown 笔记

1. **第一阶段：内容获取**
   - 从当前浏览网页一键提取文章或原始 Markdown
   - 从本地电脑选择或直接拖入 \`.md\` 文件
2. **第二阶段：沉浸阅读与导出**
   - 利用左侧目录快速定位章节并筛选标题
   - 通过「打印 / 导出 PDF」生成干净的纸质版排版文档

---

## 6. 数学公式与折叠详情块

支持行内数学表达式如质能方程 $E = mc^2$、欧拉恒等式 $e^{i\\pi} + 1 = 0$，以及独立公式块展示：

$$
\\mathcal{L}(\\theta) = \\frac{1}{N} \\sum_{i=1}^{N} \\left( y_i - \\hat{y}_i \\right)^2 + \\lambda \\sum_{j=1}^{M} \\theta_j^2
$$

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi} \\approx 1.77245
$$

::: details 点击展开查看：Markdown 常用扩展语法速查表
在双栏编辑器中，你可以使用以下扩展语法来获得更丰富的排版效果：

- **五色提示框**：在引用块首行写入 \`> [!NOTE]\`、\`> [!TIP]\`、\`> [!IMPORTANT]\`、\`> [!WARNING]\` 或 \`> [!CAUTION]\`。
- **高亮标记**：使用双等号包裹文字 \`==高亮文字==\`。
- **键盘按键**：使用双中括号 \`[[Ctrl]]\` 或 \`<kbd>Enter</kbd>\`。
- **折叠卡片**：使用 \`::: details 标题\` 开始，以单独一行 \`:::\` 结束。
:::

---

## 7. 矢量插图与灯箱预览

点击下方图片可打开**全屏高清灯箱（Lightbox）**预览大图：

![原页播放 · 现代青绿渐变视觉标识（点击图片可放大预览）](icons/icon.svg)

[^1]: 这是脚注的详细解释内容：点击正文中的上标序号可跳转到此处，点击右侧返回箭头可回到正文阅读位置。
`;

  const mdInput = document.querySelector("#md-input");
  const mdOutput = document.querySelector("#md-output");
  const frontmatterBox = document.querySelector("#frontmatter-box");
  const tocList = document.querySelector("#toc-list");
  const tocCount = document.querySelector("#toc-count");
  const tocFilter = document.querySelector("#toc-filter");
  const tocSidebar = document.querySelector("#toc-sidebar");
  const docTitle = document.querySelector("#doc-title");
  const docStats = document.querySelector("#doc-stats");
  const readerPane = document.querySelector("#reader-pane");
  const progressBar = document.querySelector("#reading-progress-bar");
  const toastEl = document.querySelector("#toast");
  const lightbox = document.querySelector("#lightbox");
  const lightboxImg = document.querySelector("#lightbox-img");
  const lightboxCaption = document.querySelector("#lightbox-caption");

  let sourceTabId;
  let toastTimer;
  let currentRaw = "";
  const appearance = localStorage.getItem("quiet-play:appearance");
  const defaultPreferences = {
    theme: appearance === "dark" || (appearance !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
      ? "dark" : "light",
    font: "sans",
    fontSize: 16,
    pageWidth: 860,
    lineNumbers: true,
    tocVisible: true
  };
  let preferences = { ...defaultPreferences };

  function showToast(message) {
    clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2400);
  }

  function escapeHtml(text) {
    return String(text)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function safeUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("#") || trimmed.startsWith("icons/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed, location.href);
      if (["http:", "https:", "mailto:", "data:"].includes(parsed.protocol)) {
        if (parsed.protocol === "data:" && !/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);/i.test(trimmed)) {
          return "";
        }
        return parsed.href;
      }
    } catch {
      return "";
    }
    return "";
  }

  function formatMath(tex) {
    let out = escapeHtml(tex.trim());
    const replacements = [
      ["\\alpha", "α"], ["\\beta", "β"], ["\\gamma", "γ"], ["\\delta", "δ"],
      ["\\epsilon", "ϵ"], ["\\theta", "θ"], ["\\lambda", "λ"], ["\\mu", "μ"],
      ["\\pi", "π"], ["\\sigma", "σ"], ["\\omega", "ω"], ["\\Delta", "Δ"],
      ["\\Sigma", "Σ"], ["\\Omega", "Ω"], ["\\mathcal{L}", "ℒ"],
      ["\\infty", "∞"], ["\\approx", "≈"], ["\\neq", "≠"], ["\\leq", "≤"],
      ["\\geq", "≥"], ["\\pm", "±"], ["\\times", "×"], ["\\div", "÷"],
      ["\\cdot", "·"], ["\\rightarrow", "→"], ["\\Rightarrow", "⇒"],
      ["\\leftarrow", "←"], ["\\sum", "∑"], ["\\prod", "∏"], ["\\int", "∫"],
      ["\\partial", "∂"], ["\\nabla", "∇"], ["\\in", "∈"], ["\\forall", "∀"],
      ["\\exists", "∃"], ["\\left(", "("], ["\\right)", ")"],
      ["\\left[", "["], ["\\right]", "]"]
    ];
    for (const [key, symbol] of replacements) {
      out = out.replaceAll(key, symbol);
    }
    out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1) / ($2)");
    out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
    out = out.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
    out = out.replace(/\^([a-zA-Z0-9+\-]+)/g, "<sup>$1</sup>");
    out = out.replace(/\_\{([^{}]+)\}/g, "<sub>$1</sub>");
    out = out.replace(/\_([a-zA-Z0-9+\-]+)/g, "<sub>$1</sub>");
    out = out.replace(/\\hat\{([^{}]+)\}/g, "$1̂");
    return out;
  }

  function highlightCodeLine(line) {
    const tokenRegex = /(\/\/.*$|#.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(async|await|function|const|let|var|return|if|else|for|while|switch|case|break|continue|class|new|try|catch|finally|throw|import|from|export|default|def|elif|except|lambda|yield|with|as|pass|True|False|None|true|false|null|undefined|typeof|instanceof|in|of|interface|type|pub|fn|struct|impl|use|package|func|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|ORDER|BY|GROUP)\b|\b(\d+(?:\.\d+)?)\b|\b([A-Z][A-Za-z0-9_]*)\b|\b([a-zA-Z_][a-zA-Z0-9_]*)(?=\s*\()/g;
    let result = "";
    let lastIndex = 0;
    let match;
    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        result += escapeHtml(line.slice(lastIndex, match.index));
      }
      const [full, comment, str, kw, num, typeName, fnName] = match;
      if (comment) result += `<span class="tok-com">${escapeHtml(full)}</span>`;
      else if (str) result += `<span class="tok-str">${escapeHtml(full)}</span>`;
      else if (kw) result += `<span class="tok-kw">${escapeHtml(full)}</span>`;
      else if (num) result += `<span class="tok-num">${escapeHtml(full)}</span>`;
      else if (typeName) result += `<span class="tok-type">${escapeHtml(full)}</span>`;
      else if (fnName) result += `<span class="tok-fn">${escapeHtml(full)}</span>`;
      else result += escapeHtml(full);
      lastIndex = tokenRegex.lastIndex;
    }
    if (lastIndex < line.length) {
      result += escapeHtml(line.slice(lastIndex));
    }
    return result;
  }

  function parseInline(text, footnotes) {
    const codeSlots = [];
    let working = String(text).replace(/`([^`]+)`/g, (_m, code) => {
      const id = `\u0000CODE${codeSlots.length}\u0000`;
      codeSlots.push(`<code>${escapeHtml(code)}</code>`);
      return id;
    });

    working = working.replace(/\$([^\$\n]+)\$/g, (_m, tex) => {
      const id = `\u0000CODE${codeSlots.length}\u0000`;
      codeSlots.push(`<span class="md-math-inline">${formatMath(tex)}</span>`);
      return id;
    });

    working = working.replace(/<kbd>([^<\n]+)<\/kbd>/gi, (_m, key) => {
      const id = `\u0000CODE${codeSlots.length}\u0000`;
      codeSlots.push(`<kbd>${escapeHtml(key)}</kbd>`);
      return id;
    });

    working = escapeHtml(working);

    working = working.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_m, alt, rawUrl, title) => {
      const url = safeUrl(rawUrl);
      if (!url) return escapeHtml(alt);
      const caption = title || alt;
      return `<span class="md-figure" style="display:block"><img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" title="${escapeHtml(caption)}" loading="lazy">${caption ? `<span class="figcaption" style="display:block;margin-top:6px;font-size:.86em;color:var(--muted)">${escapeHtml(caption)}</span>` : ""}</span>`;
    });

    working = working.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_m, label, rawUrl, title) => {
      const url = safeUrl(rawUrl);
      if (!url) return label;
      const external = !url.startsWith("#");
      const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : "";
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(url)}"${titleAttr}${attrs}>${label}</a>`;
    });

    working = working.replace(/\[\[([^\]]+)\]\]/g, "<kbd>$1</kbd>");
    working = working.replace(/\[\^([a-zA-Z0-9_-]+)\]/g, (_m, id) => {
      if (footnotes) footnotes.used.add(id);
      return `<sup id="fnref-${id}"><a href="#fn-${id}">[${id}]</a></sup>`;
    });

    working = working.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    working = working.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    working = working.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    working = working.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    working = working.replace(/==([^=]+)==/g, "<mark>$1</mark>");
    working = working.replace(/\^([^\^\s]+)\^/g, "<sup>$1</sup>");
    working = working.replace(/~([^~\s]+)~/g, "<sub>$1</sub>");

    working = working.replace(/\u0000CODE(\d+)\u0000/g, (_m, index) => codeSlots[Number(index)] || "");
    return working;
  }

  function extractFrontmatter(raw) {
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!match) return { meta: null, body: raw };
    const meta = {};
    for (const line of match[1].split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx > 0) {
        const key = line.slice(0, idx).trim();
        const val = line.slice(idx + 1).trim();
        if (key && val) meta[key] = val;
      }
    }
    return { meta: Object.keys(meta).length ? meta : null, body: raw.slice(match[0].length) };
  }

  function parseMarkdown(raw) {
    const { meta, body } = extractFrontmatter(raw);
    const footnotes = { defs: new Map(), used: new Set() };
    const cleanedLines = [];
    for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
      const fnMatch = line.match(/^\[\^([a-zA-Z0-9_-]+)\]:\s*(.+)$/);
      if (fnMatch) {
        footnotes.defs.set(fnMatch[1], fnMatch[2]);
      } else {
        cleanedLines.push(line);
      }
    }

    const headings = [];
    const slugCounts = new Map();
    let taskIndex = 0;

    function renderBlocks(lines) {
      const html = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
          i++;
          continue;
        }

        // Code block
        const fenceMatch = line.match(/^```([\w+-]*)\s*$/);
        if (fenceMatch) {
          const lang = fenceMatch[1] || "text";
          const codeLines = [];
          i++;
          while (i < lines.length && !/^```\s*$/.test(lines[i])) {
            codeLines.push(lines[i]);
            i++;
          }
          if (i < lines.length) i++;
          const rawCode = codeLines.join("\n");
          const highlighted = codeLines
            .map((codeLine, idx) => `<span class="code-line" data-line="${idx + 1}">${highlightCodeLine(codeLine) || " "}</span>`)
            .join("\n");
          html.push(
            `<div class="md-code-block">` +
              `<div class="md-code-header">` +
                `<div><span class="code-dots"><i></i><i></i><i></i></span><span class="code-lang">${escapeHtml(lang)}</span></div>` +
                `<button type="button" class="copy-code-btn" data-code="${encodeURIComponent(rawCode)}">复制代码</button>` +
              `</div>` +
              `<pre><code>${highlighted}</code></pre>` +
            `</div>`
          );
          continue;
        }

        // Math block $$ ... $$
        if (line.trim().startsWith("$$")) {
          const mathLines = [];
          if (line.trim() !== "$$" && line.trim().endsWith("$$") && line.trim().length > 4) {
            mathLines.push(line.trim().slice(2, -2));
            i++;
          } else {
            const firstRest = line.trim().slice(2);
            if (firstRest) mathLines.push(firstRest);
            i++;
            while (i < lines.length && !lines[i].trim().endsWith("$$")) {
              mathLines.push(lines[i]);
              i++;
            }
            if (i < lines.length) {
              const lastPart = lines[i].trim().slice(0, -2);
              if (lastPart) mathLines.push(lastPart);
              i++;
            }
          }
          html.push(`<div class="md-math-block">${formatMath(mathLines.join(" "))}</div>`);
          continue;
        }

        // Collapsible ::: details Title
        const detailsMatch = line.match(/^:::\s*details\s+(.+)$/i);
        if (detailsMatch) {
          const summaryTitle = detailsMatch[1].trim();
          const innerLines = [];
          i++;
          while (i < lines.length && !/^:::\s*$/.test(lines[i])) {
            innerLines.push(lines[i]);
            i++;
          }
          if (i < lines.length) i++;
          html.push(`<details><summary>${parseInline(summaryTitle, footnotes)}</summary>${renderBlocks(innerLines)}</details>`);
          continue;
        }

        // Horizontal rule
        if (/^(?:---|\*\*\*|___)\s*$/.test(line.trim())) {
          html.push("<hr>");
          i++;
          continue;
        }

        // Heading
        const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (headingMatch) {
          const level = headingMatch[1].length;
          const rawTitle = headingMatch[2].trim();
          const plainTitle = rawTitle.replace(/[*_`~=\[\]]/g, "").trim() || "section";
          const baseSlug = "sec-" + plainTitle.toLowerCase().replace(/\s+/g, "-").replace(/[^\w\u4e00-\u9fa5-]/g, "");
          const count = slugCounts.get(baseSlug) || 0;
          slugCounts.set(baseSlug, count + 1);
          const id = count ? `${baseSlug}-${count}` : baseSlug;
          headings.push({ id, level, text: plainTitle });
          html.push(
            `<h${level} id="${escapeHtml(id)}">${parseInline(rawTitle, footnotes)}<a class="heading-anchor" href="#${escapeHtml(id)}" aria-label="章节链接">#</a></h${level}>`
          );
          i++;
          continue;
        }

        // Blockquote or GFM Alert
        if (line.trim().startsWith(">")) {
          const quoteLines = [];
          while (i < lines.length && lines[i].trim().startsWith(">")) {
            quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
            i++;
          }
          const alertMatch = quoteLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
          if (alertMatch) {
            const kind = alertMatch[1].toLowerCase();
            const labels = {
              note: "说明 · NOTE",
              tip: "技巧 · TIP",
              important: "重要 · IMPORTANT",
              warning: "警告 · WARNING",
              caution: "注意 · CAUTION"
            };
            const bodyHtml = renderBlocks(quoteLines.slice(1));
            html.push(
              `<div class="md-alert md-alert-${kind}">` +
                `<div class="md-alert-title">${labels[kind] || kind.toUpperCase()}</div>` +
                `${bodyHtml}` +
              `</div>`
            );
          } else {
            html.push(`<blockquote>${renderBlocks(quoteLines)}</blockquote>`);
          }
          continue;
        }

        // GFM Table
        if (line.includes("|") && i + 1 < lines.length && /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(lines[i + 1])) {
          const splitCells = row => {
            let trimmed = row.trim();
            if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
            if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
            return trimmed.split("|").map(cell => cell.trim());
          };
          const headers = splitCells(lines[i]);
          const aligns = splitCells(lines[i + 1]).map(col => {
            if (col.startsWith(":") && col.endsWith(":")) return "center";
            if (col.endsWith(":")) return "right";
            return "left";
          });
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
            rows.push(splitCells(lines[i]));
            i++;
          }
          const thead = `<thead><tr>${headers.map((h, idx) => `<th style="text-align:${aligns[idx] || "left"}">${parseInline(h, footnotes)}</th>`).join("")}</tr></thead>`;
          const tbody = `<tbody>${rows.map(row => `<tr>${headers.map((_h, idx) => `<td style="text-align:${aligns[idx] || "left"}">${parseInline(row[idx] ?? "", footnotes)}</td>`).join("")}</tr>`).join("")}</tbody>`;
          html.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
          continue;
        }

        // Lists (Ordered, Unordered, Task Lists)
        const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/);
        if (listMatch) {
          const isOrdered = /\d+\./.test(listMatch[2]);
          const tag = isOrdered ? "ol" : "ul";
          const items = [];
          while (i < lines.length) {
            const itemMatch = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.+)$/);
            if (!itemMatch) break;
            const content = itemMatch[3];
            const subLines = [];
            i++;
            while (i < lines.length && /^\s{2,}/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
              subLines.push(lines[i].trim());
              i++;
            }
            const taskMatch = content.match(/^\[([ xX])\]\s+(.+)$/);
            const extra = subLines.length ? `<div style="margin-top:4px">${subLines.map(l => parseInline(l, footnotes)).join("<br>")}</div>` : "";
            if (taskMatch) {
              const checked = taskMatch[1].toLowerCase() === "x";
              const currentTaskIdx = taskIndex++;
              items.push(
                `<li class="task-list-item${checked ? " checked" : ""}">` +
                  `<input type="checkbox" data-task-index="${currentTaskIdx}"${checked ? " checked" : ""}>` +
                  `<span>${parseInline(taskMatch[2], footnotes)}${extra}</span>` +
                `</li>`
              );
            } else {
              items.push(`<li>${parseInline(content, footnotes)}${extra}</li>`);
            }
          }
          html.push(`<${tag}>${items.join("")}</${tag}>`);
          continue;
        }

        // Paragraph
        const paraLines = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,6}\s|```|:::|\$\$|>\s?|---|\*\*\*|___|\s*([-*+]|\d+\.)\s+)/.test(lines[i])
        ) {
          paraLines.push(lines[i].trim());
          i++;
        }
        if (paraLines.length) {
          html.push(`<p>${paraLines.map(l => parseInline(l, footnotes)).join("<br>")}</p>`);
        } else {
          i++;
        }
      }

      return html.join("\n");
    }

    let bodyHtml = renderBlocks(cleanedLines);
    if (footnotes.used.size > 0 && footnotes.defs.size > 0) {
      const fnItems = [];
      for (const id of footnotes.used) {
        if (footnotes.defs.has(id)) {
          fnItems.push(`<li id="fn-${escapeHtml(id)}">${parseInline(footnotes.defs.get(id))} <a href="#fnref-${escapeHtml(id)}" aria-label="返回正文">↩</a></li>`);
        }
      }
      if (fnItems.length) {
        bodyHtml += `<section class="md-footnotes"><ol>${fnItems.join("")}</ol></section>`;
      }
    }

    return { meta, headings, html: bodyHtml };
  }

  function renderFrontmatter(meta) {
    if (!meta) {
      frontmatterBox.hidden = true;
      frontmatterBox.replaceChildren();
      return;
    }
    frontmatterBox.hidden = false;
    frontmatterBox.replaceChildren();
    const labelMap = { title: "标题", author: "作者", date: "日期", tags: "标签", category: "分类" };
    for (const [key, val] of Object.entries(meta)) {
      const item = document.createElement("div");
      item.className = "fm-item";
      const keySpan = document.createElement("span");
      keySpan.className = "fm-key";
      keySpan.textContent = (labelMap[key.toLowerCase()] || key) + ":";
      item.append(keySpan);
      if (key.toLowerCase() === "tags") {
        for (const tag of val.split(/[,，]/).map(s => s.trim()).filter(Boolean)) {
          const badge = document.createElement("span");
          badge.className = "fm-tag";
          badge.textContent = tag;
          item.append(badge);
        }
      } else {
        const valSpan = document.createElement("span");
        valSpan.className = "fm-val";
        valSpan.textContent = val;
        item.append(valSpan);
      }
      frontmatterBox.append(item);
    }
  }

  function renderToc(headings) {
    const query = tocFilter.value.trim().toLowerCase();
    const filtered = query ? headings.filter(h => h.text.toLowerCase().includes(query)) : headings;
    tocCount.textContent = String(headings.length);
    tocList.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "toc-empty";
      empty.textContent = headings.length ? "未找到匹配的章节标题" : "当前文档暂无章节标题";
      tocList.append(empty);
      return;
    }
    for (const h of filtered) {
      const link = document.createElement("a");
      link.className = `toc-item toc-level-${h.level}`;
      link.href = `#${h.id}`;
      link.dataset.targetId = h.id;
      link.textContent = h.text;
      link.onclick = event => {
        event.preventDefault();
        const target = document.getElementById(h.id);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      tocList.append(link);
    }
    updateActiveToc();
  }

  let cachedHeadings = [];

  function renderDocument(raw, saveDraft = true) {
    currentRaw = raw;
    if (mdInput.value !== raw) {
      mdInput.value = raw;
    }
    const { meta, headings, html } = parseMarkdown(raw);
    cachedHeadings = headings;
    renderFrontmatter(meta);
    mdOutput.innerHTML = html;

    const titleText = meta?.title || headings[0]?.text || "Markdown 阅读器";
    docTitle.textContent = titleText;
    docTitle.title = titleText;
    document.title = `${titleText} · 原页播放`;

    const plainText = raw.replace(/```[\s\S]*?```/g, "").replace(/[#>*_`~\-!\[\]()]/g, "").trim();
    const charCount = plainText.length;
    const minutes = Math.max(1, Math.ceil(charCount / 400));
    docStats.textContent = `${charCount} 字 · 约 ${minutes} 分钟阅读`;

    renderToc(headings);
    updateReadingProgress();

    if (saveDraft) {
      chrome.storage.local.set({ [draftKey]: raw }).catch(() => {});
    }
  }

  function updateReadingProgress() {
    const maxScroll = readerPane.scrollHeight - readerPane.clientHeight;
    const ratio = maxScroll > 0 ? Math.min(100, Math.max(0, (readerPane.scrollTop / maxScroll) * 100)) : 100;
    progressBar.style.width = ratio + "%";
  }

  function updateActiveToc() {
    if (!cachedHeadings.length) return;
    const paneTop = readerPane.getBoundingClientRect().top;
    let activeId = cachedHeadings[0].id;
    for (const h of cachedHeadings) {
      const el = document.getElementById(h.id);
      if (el && el.getBoundingClientRect().top - paneTop <= 80) {
        activeId = h.id;
      }
    }
    for (const link of tocList.querySelectorAll(".toc-item")) {
      link.classList.toggle("active", link.dataset.targetId === activeId);
    }
  }

  readerPane.addEventListener("scroll", () => {
    updateReadingProgress();
    updateActiveToc();
  }, { passive: true });

  tocFilter.addEventListener("input", () => renderToc(cachedHeadings));

  // Interactive events inside Markdown output (Copy code, Task checkbox, Image lightbox)
  mdOutput.addEventListener("click", async event => {
    const copyBtn = event.target.closest(".copy-code-btn");
    if (copyBtn) {
      const code = decodeURIComponent(copyBtn.dataset.code || "");
      try {
        await navigator.clipboard.writeText(code);
        copyBtn.textContent = "已复制 ✓";
        setTimeout(() => { copyBtn.textContent = "复制代码"; }, 1800);
      } catch {
        showToast("复制失败，请手动选中代码复制");
      }
      return;
    }

    const taskCheckbox = event.target.closest("input[data-task-index]");
    if (taskCheckbox) {
      const targetIdx = Number(taskCheckbox.dataset.taskIndex);
      let currentIdx = 0;
      const updated = currentRaw.replace(/^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)/gm, (full, prefix, state, suffix) => {
        if (currentIdx++ === targetIdx) {
          return prefix + (taskCheckbox.checked ? "x" : " ") + suffix;
        }
        return full;
      });
      renderDocument(updated, true);
      return;
    }

    const img = event.target.closest("img");
    if (img && img.src) {
      lightboxImg.src = img.src;
      lightboxCaption.textContent = img.title || img.alt || "";
      lightbox.showModal();
    }
  });

  document.querySelector("#lightbox-close").onclick = () => lightbox.close();
  lightbox.addEventListener("click", event => {
    if (event.target === lightbox) lightbox.close();
  });

  // View Mode Switcher (Read vs Split)
  for (const btn of document.querySelectorAll(".view-switcher button")) {
    btn.onclick = () => {
      const mode = btn.dataset.mode;
      document.body.dataset.view = mode;
      for (const b of document.querySelectorAll(".view-switcher button")) {
        b.setAttribute("aria-pressed", String(b === btn));
      }
    };
  }

  // Editor live input
  mdInput.addEventListener("input", () => {
    renderDocument(mdInput.value, true);
  });

  document.querySelector("#clear-editor").onclick = () => {
    renderDocument("", true);
    mdInput.focus();
    showToast("已清空编辑区内容");
  };

  document.querySelector("#copy-raw").onclick = async () => {
    try {
      await navigator.clipboard.writeText(currentRaw);
      showToast("已复制 Markdown 源码到剪贴板");
    } catch {
      showToast("复制失败，请检查剪贴板权限");
    }
  };

  // Toolbar Actions
  document.querySelector("#load-sample").onclick = () => {
    renderDocument(SAMPLE_MARKDOWN, true);
    readerPane.scrollTop = 0;
    showToast("已加载全语法样式图鉴");
  };

  const fileInput = document.querySelector("#file-input");
  document.querySelector("#open-file").onclick = () => fileInput.click();
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    const text = await file.text();
    renderDocument(text, true);
    readerPane.scrollTop = 0;
    showToast(`已打开文件：${file.name}`);
  });

  document.querySelector("#paste-md").onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        showToast("剪贴板中没有可用的文本内容");
        return;
      }
      renderDocument(text, true);
      readerPane.scrollTop = 0;
      showToast("已从剪贴板导入 Markdown 内容");
    } catch {
      document.body.dataset.view = "split";
      for (const b of document.querySelectorAll(".view-switcher button")) {
        b.setAttribute("aria-pressed", String(b.dataset.mode === "split"));
      }
      mdInput.focus();
      showToast("请在左侧编辑框按 Ctrl+V / ⌘+V 粘贴内容");
    }
  };

  const toggleTocBtn = document.querySelector("#toggle-toc");
  const compactView = matchMedia("(max-width: 960px)");
  let drawerOpen = false;
  function updateTocVisibility() {
    const visible = compactView.matches ? drawerOpen : preferences.tocVisible;
    tocSidebar.hidden = !visible;
    toggleTocBtn.setAttribute("aria-pressed", String(visible));
  }
  function closeDrawer() {
    drawerOpen = false;
    updateTocVisibility();
  }
  compactView.addEventListener("change", closeDrawer);
  tocList.addEventListener("click", event => {
    if (drawerOpen && event.target.closest(".toc-item")) {
      closeDrawer();
      readerPane.focus({ preventScroll: true });
    }
  });
  toggleTocBtn.onclick = () => {
    if (compactView.matches) {
      drawerOpen = !drawerOpen;
      updateTocVisibility();
      if (drawerOpen) tocFilter.focus();
      return;
    }
    preferences.tocVisible = !preferences.tocVisible;
    applyPreferences();
    savePreferences();
  };

  // Drag & Drop .md file support
  const dropHint = document.querySelector("#drop-hint");
  window.addEventListener("dragover", event => {
    event.preventDefault();
    dropHint.hidden = false;
  });
  window.addEventListener("dragleave", event => {
    if (event.relatedTarget === null) dropHint.hidden = true;
  });
  window.addEventListener("drop", async event => {
    event.preventDefault();
    dropHint.hidden = true;
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const text = await file.text();
    renderDocument(text, true);
    readerPane.scrollTop = 0;
    showToast(`已导入文件：${file.name}`);
  });

  // Appearance & Typography Settings
  const fontSizeInput = document.querySelector("#font-size");
  const fontSizeVal = document.querySelector("#font-size-val");
  const pageWidthInput = document.querySelector("#page-width");
  const pageWidthVal = document.querySelector("#page-width-val");
  const lineNumbersInput = document.querySelector("#show-line-numbers");
  const rangeInputs = { fontSize: fontSizeInput, pageWidth: pageWidthInput };
  let savePrefsTimer = 0;

  function syncRangeStepButtons() {
    for (const [key, input] of Object.entries(rangeInputs)) {
      const min = Number(input.min);
      const max = Number(input.max);
      const clamped = Math.max(min, Math.min(max, Number(preferences[key]) || defaultPreferences[key]));
      preferences[key] = clamped;
      input.value = String(clamped);
      const decBtn = document.querySelector(`.step-btn[data-step-target="${key}"][data-step-dir="-1"]`);
      const incBtn = document.querySelector(`.step-btn[data-step-target="${key}"][data-step-dir="1"]`);
      if (decBtn) decBtn.disabled = clamped <= min;
      if (incBtn) incBtn.disabled = clamped >= max;
    }
  }

  function applyPreferences() {
    document.body.dataset.theme = preferences.theme;
    document.body.dataset.font = preferences.font;
    syncRangeStepButtons();
    document.body.style.setProperty("--md-font-size", preferences.fontSize + "px");
    document.body.style.setProperty("--md-page-width", preferences.pageWidth + "px");
    document.body.classList.toggle("show-line-numbers", Boolean(preferences.lineNumbers));
    fontSizeVal.textContent = preferences.fontSize + "px";
    pageWidthVal.textContent = preferences.pageWidth + "px";
    lineNumbersInput.checked = Boolean(preferences.lineNumbers);
    updateTocVisibility();

    for (const btn of document.querySelectorAll("[data-set-theme]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.setTheme === preferences.theme));
    }
    for (const btn of document.querySelectorAll("[data-set-font]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.setFont === preferences.font));
    }
  }

  function savePreferences() {
    clearTimeout(savePrefsTimer);
    savePrefsTimer = 0;
    chrome.storage.local.set({ [settingsKey]: preferences }).catch(() => {});
  }

  function scheduleSavePreferences() {
    clearTimeout(savePrefsTimer);
    savePrefsTimer = setTimeout(savePreferences, 200);
  }

  function adjustMdRange(key, dir) {
    const input = rangeInputs[key];
    if (!input) return false;
    const min = Number(input.min);
    const max = Number(input.max);
    const step = Number(input.step) || 1;
    const cur = Number(preferences[key]);
    const next = Math.max(min, Math.min(max, Math.round((cur + dir * step) * 1000) / 1000));
    if (next === cur) return false;
    preferences[key] = next;
    applyPreferences();
    scheduleSavePreferences();
    return true;
  }

  for (const btn of document.querySelectorAll(".step-btn")) {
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
    };
    btn.addEventListener("pointerdown", event => {
      if (event.button !== 0 || btn.disabled) return;
      event.preventDefault();
      pointerHandled = true;
      adjustMdRange(key, dir);
      stopHold();
      holdTimeout = setTimeout(() => {
        holdInterval = setInterval(() => {
          if (btn.disabled || !adjustMdRange(key, dir)) stopHold();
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
      adjustMdRange(key, dir);
    });
  }

  for (const wrap of document.querySelectorAll(".range-wrap[data-range-for]")) {
    const key = wrap.dataset.rangeFor;
    wrap.addEventListener("wheel", event => {
      event.preventDefault();
      adjustMdRange(key, event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  for (const out of document.querySelectorAll("[data-reset-key]")) {
    const key = out.dataset.resetKey;
    out.addEventListener("dblclick", () => {
      if (preferences[key] !== defaultPreferences[key]) {
        preferences[key] = defaultPreferences[key];
        applyPreferences();
        savePreferences();
        showToast(key === "fontSize" ? "已恢复默认字号" : "已恢复默认页面宽度");
      }
    });
  }

  for (const btn of document.querySelectorAll("[data-set-theme]")) {
    btn.onclick = () => {
      preferences.theme = btn.dataset.setTheme;
      applyPreferences();
      savePreferences();
    };
  }

  for (const btn of document.querySelectorAll("[data-set-font]")) {
    btn.onclick = () => {
      preferences.font = btn.dataset.setFont;
      applyPreferences();
      savePreferences();
    };
  }

  fontSizeInput.addEventListener("input", () => {
    preferences.fontSize = Number(fontSizeInput.value);
    applyPreferences();
    scheduleSavePreferences();
  });

  pageWidthInput.addEventListener("input", () => {
    preferences.pageWidth = Number(pageWidthInput.value);
    applyPreferences();
    scheduleSavePreferences();
  });

  lineNumbersInput.addEventListener("change", () => {
    preferences.lineNumbers = lineNumbersInput.checked;
    applyPreferences();
    savePreferences();
  });

  document.querySelector("#reset-md-settings").onclick = () => {
    const keepToc = preferences.tocVisible;
    preferences = { ...defaultPreferences, tocVisible: keepToc };
    applyPreferences();
    savePreferences();
    showToast("已恢复默认排版设置");
  };

  window.addEventListener("pagehide", () => {
    if (savePrefsTimer) savePreferences();
  });

  document.querySelector("#export-md").onclick = () => {
    const blob = new Blob([currentRaw], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = (docTitle.textContent || "document").replace(/[\\/:*?"<>|]/g, "-");
    a.download = `${safeName}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast("已开始下载 .md 文件");
  };

  document.querySelector("#print-doc").onclick = () => {
    window.print();
  };

  // Close dropdown menus when clicking outside or choosing an item
  const appearanceMenu = document.querySelector(".appearance-menu");
  const docMenu = document.querySelector(".doc-menu");
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
    const open = [appearanceMenu, docMenu].find(menu => menu.open);
    if (open) {
      open.open = false;
      open.querySelector("summary").focus();
    } else if (drawerOpen) {
      closeDrawer();
      toggleTocBtn.focus();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (drawerOpen && !tocSidebar.contains(event.target) && !toggleTocBtn.contains(event.target)) closeDrawer();
  });
  document.addEventListener("pointerdown", event => {
    if (appearanceMenu?.open && !appearanceMenu.contains(event.target)) {
      appearanceMenu.open = false;
    }
    if (docMenu?.open && !docMenu.contains(event.target)) {
      docMenu.open = false;
    }
  });
  docMenu?.addEventListener("click", event => {
    if (event.target.closest(".menu-item")) {
      docMenu.open = false;
    }
  });

  // Back to source tab button
  const backTabBtn = document.querySelector("#back-tab");
  backTabBtn.onclick = async () => {
    if (sourceTabId !== undefined) {
      await chrome.tabs.update(sourceTabId, { active: true }).catch(() => {});
    }
    const currentTab = await chrome.tabs.getCurrent();
    if (currentTab?.id !== undefined) {
      await chrome.tabs.remove(currentTab.id).catch(() => {});
    }
  };

  // Initialization
  (async () => {
    const [localData, sessionData] = await Promise.all([
      chrome.storage.local.get([settingsKey, draftKey]).catch(() => ({})),
      chrome.storage.session?.get(payloadKey).catch(() => ({})) ?? {}
    ]);

    if (localData[settingsKey]) {
      preferences = { ...preferences, ...localData[settingsKey] };
    }
    applyPreferences();

    const payload = sessionData[payloadKey];
    if (payload?.markdown) {
      await chrome.storage.session.remove(payloadKey).catch(() => {});
      if (payload.sourceTabId !== undefined) {
        sourceTabId = payload.sourceTabId;
        backTabBtn.hidden = false;
      }
      renderDocument(payload.markdown, true);
      if (payload.sourceTitle) {
        showToast(`已从网页提取：${payload.sourceTitle}`);
      }
      return;
    }

    if (typeof localData[draftKey] === "string" && localData[draftKey].trim()) {
      renderDocument(localData[draftKey], false);
    } else {
      renderDocument(SAMPLE_MARKDOWN, false);
    }
  })();
})();
