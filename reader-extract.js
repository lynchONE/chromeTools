const readerExtract = (() => {
  const ignored = "script,style,noscript,iframe,nav,header,footer,aside,form,button,svg,[hidden],[aria-hidden='true'],.advertisement,.adsbygoogle,[data-ad-slot],[data-quiet-play-reader]";
  const blocks = new Set(["P", "DIV", "SECTION", "ARTICLE", "BR", "LI", "H1", "H2", "H3"]);

  function parseUrlSafe(value, base) {
    if (typeof URL.parse === "function") {
      return base === undefined ? URL.parse(value) : URL.parse(value, base);
    }
    try {
      return base === undefined ? new URL(value) : new URL(value, base);
    } catch {
      return null;
    }
  }

  function textLines(element) {
    const copy = element.cloneNode(true);
    copy.querySelectorAll(ignored).forEach(node => node.remove());
    const parts = [];
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.textContent);
        return;
      }
      const block = blocks.has(node.nodeName);
      if (block) parts.push("\n");
      node.childNodes.forEach(walk);
      if (block) parts.push("\n");
    }
    walk(copy);
    return parts.join("").split(/\n+/).map(line => line.replace(/[\t \u00a0\u3000]+/g, " ").trim())
      .filter(line => line && !/^(?:上一[章页頁话話節节]|下一[章页頁话話節节]|返回目录|加入书签|章节目录|投推荐票|最新网址|本章未完|请记住本站域名|一秒记住|手机阅读)/.test(line));
  }

  function imageItems(element, pageUrl) {
    const images = element.matches?.("img") ? [element] : [...element.querySelectorAll("img")];
    const seen = new Set();
    return images.flatMap(img => {
      if (img.closest(ignored) || /avatar|logo|icon|banner|qrcode|二维码|广告/i.test(img.className + " " + img.alt)) return [];
      const width = img.naturalWidth || Number(img.getAttribute("width"));
      const height = img.naturalHeight || Number(img.getAttribute("height"));
      const lazy = img.dataset.src || img.dataset.original || img.dataset.lazySrc || img.dataset.url;
      if (!lazy && ((width && width < 240) || (height && height < 180))) return [];
      const srcset = (img.getAttribute("data-srcset") || img.getAttribute("srcset") || "")
        .split(",").map(part => part.trim().split(/\s+/)).filter(part => part[0]);
      const source = lazy || (img.isConnected && img.currentSrc) || srcset.at(-1)?.[0] || img.getAttribute("src");
      const url = parseUrlSafe(source ?? "", pageUrl);
      if (!source || !url || !["http:", "https:"].includes(url.protocol) || seen.has(url.href)) return [];
      seen.add(url.href);
      return [{ src: url.href, width: width >= 240 ? width : 800, height: height >= 180 ? height : 1100, alt: img.alt }];
    });
  }

  function candidates(doc, mode) {
    const found = new Set(doc.querySelectorAll("article,main,#content,#chaptercontent,#chapter-content,.chapter-content,.read-content,.reading-content,.book-content,.novel-content,#reader,.reader,.comic-content,.comic-pages,.chapter-images,.reading-content,.wp-manga-chapter-img"));
    for (const node of doc.querySelectorAll(mode === "novel" ? "p,br" : "img")) {
      if (node.closest(ignored)) continue;
      let parent = node.parentElement;
      for (let level = 0; parent && level < 3; level++, parent = parent.parentElement) {
        if (parent !== doc.documentElement) found.add(parent);
      }
    }
    return [...found].filter(node => !node.closest(ignored));
  }

  function findContent(doc, mode) {
    let best;
    let bestScore = 0;
    for (const element of candidates(doc, mode)) {
      let score;
      if (mode === "novel") {
        const lines = textLines(element);
        const length = lines.join("").length;
        if (length < 200) continue;
        const links = [...element.querySelectorAll("a")].reduce((sum, link) => sum + link.textContent.length, 0);
        const prose = lines.filter(line => line.length >= 25).join("");
        score = prose.length - links * 2 - element.querySelectorAll("img").length * 80;
        score /= 1 + element.querySelectorAll("*").length / Math.max(100, length);
      } else {
        const items = imageItems(element, doc.URL === "about:blank" ? location.href : doc.URL);
        score = items.length * 100 - element.querySelectorAll("a").length * 15 - element.textContent.trim().length / 20;
      }
      if (score > bestScore) {
        best = element;
        bestScore = score;
      }
    }
    return best;
  }

  function resolveLinkUrl(element, pageUrl) {
    const rawHref = element.getAttribute("href")?.trim();
    if (rawHref && !/^(?:javascript:|#|$)/i.test(rawHref)) {
      return parseUrlSafe(rawHref, pageUrl);
    }
    const dataHref = element.dataset?.href || element.dataset?.url;
    if (dataHref && !/^(?:javascript:|#|$)/i.test(dataHref)) {
      return parseUrlSafe(dataHref, pageUrl);
    }
    const onclick = element.getAttribute("onclick") || "";
    const jsMatch = onclick.match(/(?:location(?:\.href)?|window\.open)\s*(?:=|\()\s*['"]([^'"]+)['"]/i);
    if (jsMatch?.[1]) {
      return parseUrlSafe(jsMatch[1], pageUrl);
    }
    return null;
  }

  function findNavUrl(doc, pageUrl, direction) {
    const current = new URL(pageUrl);
    current.hash = "";
    const isNext = direction === "next";
    const exactLabel = isNext
      ? /^[<«‹←>»›→\s]*(?:下一[章页頁话話節节]|下[章页頁话話]|后一[章页]|继续阅读|next(?:\s*(?:chapter|page))?)(?:[（(][^）)]*[）)])?[<«‹←>»›→\s]*$/i
      : /^[<«‹←>»›→\s]*(?:上一[章页頁话話節节]|上[章页頁话話]|前一[章页]|prev(?:ious)?(?:\s*(?:chapter|page))?)(?:[（(][^）)]*[）)])?[<«‹←>»›→\s]*$/i;
    const prefixLabel = isNext
      ? /^[>»›→\s]*(?:下一[章页頁话話節节]|下[章页頁话話]|后一[章页]|next(?:\s*(?:chapter|page))?)(?:[>»›→:：\s]+.+|第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[章节節话話回集篇].*)$/i
      : /^[<«‹←\s]*(?:上一[章页頁话話節节]|上[章页頁话話]|前一[章页]|prev(?:ious)?(?:\s*(?:chapter|page))?)(?:[<«‹←:：\s]+.+|第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[章节節话話回集篇].*)$/i;
    const idClassHint = isNext
      ? /(?:^|[\s_-])(?:next|pb_next|next_url|pt_next|nextchap|chapternext|booknext|next-btn)(?:$|[\s_-])/i
      : /(?:^|[\s_-])(?:prev|pb_prev|prev_url|pt_prev|prevchap|chapterprev|bookprev|prev-btn)(?:$|[\s_-])/i;

    const elements = [...doc.querySelectorAll("a[href], link[rel][href], a[onclick], button[onclick]")];
    const ranked = elements.flatMap(el => {
      const subNodes = el.querySelectorAll
        ? el.querySelectorAll("span, div, strong, em, b")
        : (el.children || []);
      const labels = [
        el.textContent,
        el.getAttribute("aria-label"),
        el.getAttribute("title"),
        ...Array.from(subNodes, child => child.textContent)
      ]
        .filter(Boolean)
        .map(text => text.replace(/[\t\r\n\u00a0]+/g, " ").trim());
      const name = labels[0] || "";
      const rel = el.relList?.contains(direction);
      const explicit = labels.some(label => exactLabel.test(label) || prefixLabel.test(label));
      const hinted = idClassHint.test(el.id + " " + el.className) && name.length > 0 && name.length <= 30 && !/(?:目录|书架|登录|首页|书签)/.test(name);
      if (!rel && !explicit && !hinted) return [];

      const url = resolveLinkUrl(el, pageUrl);
      if (!url || url.origin !== current.origin || url.username || url.password || !/^https?:$/.test(url.protocol)) return [];
      url.hash = "";
      if (url.href === current.href || /(?:目录|书架|登录|报错|推荐)/.test(name)) return [];

      let score = 0;
      if (rel) score += 10;
      if (explicit) score += 8;
      if (hinted) score += 3;
      if (isNext ? /下一[章话节]|后一章/.test(name) : /上一[章话节]|前一章/.test(name)) score += 4;
      return [{ url: url.href, score }];
    });
    return ranked.sort((a, b) => b.score - a.score)[0]?.url || null;
  }

  function nextPage(doc, pageUrl) {
    return findNavUrl(doc, pageUrl, "next");
  }

  function prevPage(doc, pageUrl) {
    return findNavUrl(doc, pageUrl, "prev");
  }

  function catalogLink(doc, pageUrl) {
    const current = new URL(pageUrl);
    current.hash = "";
    const exactCatalog = /^[<«‹←≡☰•·\s]*(?:返回目录|章节目录|章節目錄|查看目录|目录|目錄|章节列表|章節列表|小说目录|漫画目录|作品目录|全部章节|完整目录|返回书页|书页|index|catalog|contents)[>»›→\s]*$/i;
    const links = [...doc.querySelectorAll("a[href]")];
    const currentDir = current.pathname.replace(/\/[^/]*$/, "/");
    const bookIdMatch = current.pathname.match(/\/(\d{2,})(?:\/|\.|_|-)/);
    const bookId = bookIdMatch?.[1];
    const ranked = links.flatMap(link => {
      const text = (link.textContent || "").replace(/\s+/g, "").trim();
      const title = (link.getAttribute("title") || "").replace(/\s+/g, "").trim();
      if (!exactCatalog.test(text) && !exactCatalog.test(title)) return [];
      const url = resolveLinkUrl(link, pageUrl);
      if (!url || url.origin !== current.origin || !/^https?:$/.test(url.protocol)) return [];
      url.hash = "";
      if (url.href === current.href) return [];
      const sharesDir = currentDir.length > 1 && (url.pathname.startsWith(currentDir) || current.pathname.startsWith(url.pathname.replace(/\/[^/]*$/, "/")));
      const sharesId = Boolean(bookId && url.pathname.includes(bookId));
      const inGlobalNav = Boolean(link.closest("header, nav"));
      const score = (/^(?:章节目录|返回目录|目录|目錄|全部章节|完整目录)$/.test(text) ? 6 : 3) +
        (sharesDir ? 12 : 0) +
        (sharesId ? 6 : 0) -
        (inGlobalNav && !sharesDir && !sharesId ? 8 : 0);
      return [{ url: url.href, score }];
    });
    if (ranked.length) {
      return ranked.sort((a, b) => b.score - a.score)[0].url;
    }
    if (currentDir && currentDir !== "/" && currentDir.split("/").filter(Boolean).length >= 1) {
      return new URL(currentDir, current.origin).href;
    }
    return null;
  }

  function parseChineseNumber(raw) {
    if (!raw) return null;
    const str = String(raw).trim();
    if (/^\d+$/.test(str)) return Number(str);
    const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 贰: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const units = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
    let total = 0;
    let section = 0;
    let current = 0;
    let matched = false;
    for (const ch of str) {
      if (ch in digits) {
        current = digits[ch];
        matched = true;
      } else if (ch in units) {
        const unit = units[ch];
        matched = true;
        if (unit === 10000) {
          section = (section + (current || 1)) * unit;
          total += section;
          section = 0;
        } else {
          section += (current || 1) * unit;
        }
        current = 0;
      } else {
        return null;
      }
    }
    return matched ? total + section + current : null;
  }

  function extractUrlTailNumber(urlHref) {
    const path = (parseUrlSafe(urlHref)?.pathname || "").replace(/[_-]\d+\.[a-z]+$/i, "");
    const matches = [...path.matchAll(/(\d+)/g)];
    return matches.length ? Number(matches.at(-1)[1]) : null;
  }

  function parseChapterMeta(title, urlHref) {
    const clean = (title || "").trim();
    let vol = null;
    const volMatch = clean.match(/第\s*([0-9零〇一二两贰三四五六七八九十百千万]+)\s*[卷部册辑]/);
    if (volMatch) {
      vol = parseChineseNumber(volMatch[1]);
    }

    let ch = null;
    const chMatch = clean.match(/第\s*([0-9零〇一二两贰三四五六七八九十百千万]+)\s*[章节節话話回集篇]/);
    if (chMatch) {
      ch = parseChineseNumber(chMatch[1]);
    } else {
      const leadMatch = clean.match(/^(?:chapter\s*|ch\.?\s*|ep\.?\s*)?(\d{1,5})(?:[\s.、:：_-]+|$)/i);
      if (leadMatch && !/^\d{4}年/.test(clean)) {
        ch = Number(leadMatch[1]);
      }
    }

    let role = "normal";
    if (!Number.isFinite(ch)) {
      if (/^(?:楔子|序[章言曲幕]?|引子|前言|内容简介|简介|开篇|人物介绍)(?:$|[\s:：])/i.test(clean)) {
        role = "prologue";
      } else if (/^(?:大结局|尾声|终章|后记|完本感言|新书预告|番外)/i.test(clean)) {
        role = "epilogue";
      }
    }

    const parsedUrl = parseUrlSafe(urlHref);
    const urlDir = parsedUrl ? parsedUrl.pathname.replace(/\/[^/]*$/, "/") : "";
    return { vol, ch, role, urlNum: extractUrlTailNumber(urlHref), urlDir };
  }

  function sortChapters(items) {
    if (!Array.isArray(items) || items.length < 3) return items;

    const annotated = items.map((item, idx) => ({
      item,
      idx,
      ...parseChapterMeta(item.title, item.url)
    }));

    // Segment at volume directory boundaries or genuine multi-volume chapter restarts
    const seenNums = new Set();
    const segments = [[]];
    let maxChInSeg = 0;
    let lastVol = null;
    let lastUrlDir = null;

    for (let i = 0; i < annotated.length; i++) {
      const entry = annotated[i];
      const dirChanged = Boolean(entry.urlDir && lastUrlDir && entry.urlDir !== lastUrlDir && segments[segments.length - 1].length > 0);
      if (dirChanged) {
        segments.push([]);
        seenNums.clear();
        maxChInSeg = 0;
      }
      if (entry.urlDir) lastUrlDir = entry.urlDir;

      if (Number.isFinite(entry.ch)) {
        const upcoming = annotated.slice(i + 1, i + 5).filter(n => Number.isFinite(n.ch));
        const volChanged = entry.vol !== null && lastVol !== null && entry.vol !== lastVol;
        const isGenuineRestart =
          !dirChanged &&
          maxChInSeg >= 4 &&
          entry.ch <= 3 &&
          seenNums.has(entry.ch) &&
          upcoming.length >= 1 &&
          upcoming.some(n => n.ch > entry.ch && n.ch <= entry.ch + 4) &&
          upcoming.every(n => n.ch <= 6);

        if (volChanged || isGenuineRestart) {
          segments.push([]);
          seenNums.clear();
          maxChInSeg = 0;
        }
        seenNums.add(entry.ch);
        if (entry.ch > maxChInSeg) maxChInSeg = entry.ch;
        if (entry.vol !== null) lastVol = entry.vol;
      }
      segments[segments.length - 1].push(entry);
    }

    const result = [];
    for (const seg of segments) {
      const numbered = seg.filter(e => Number.isFinite(e.ch));
      const numberedRatio = numbered.length / Math.max(1, seg.length);
      let hasInversion = false;
      for (let i = 1; i < numbered.length; i++) {
        if (numbered[i].ch < numbered[i - 1].ch) {
          hasInversion = true;
          break;
        }
      }

      if (numbered.length >= 3 && numberedRatio >= 0.55 && hasInversion) {
        let anchorCh = 0;
        for (let i = 0; i < seg.length; i++) {
          const e = seg[i];
          if (Number.isFinite(e.ch)) {
            e.sortKey = e.ch;
            anchorCh = e.ch;
          } else if (e.role === "prologue" && i < seg.length / 2) {
            e.sortKey = -1000 + i * 0.001;
          } else if (e.role === "epilogue") {
            e.sortKey = 1e9 + i;
          } else {
            e.sortKey = anchorCh + 0.0001 * (i + 1);
          }
        }
        seg.sort((a, b) => a.sortKey - b.sortKey || a.idx - b.idx);
      }

      for (const e of seg) {
        result.push(e.item);
      }
    }

    return result;
  }

  function createBookChapterMatcher(referenceChapterUrl, catalogUrl) {
    const ref = parseUrlSafe(referenceChapterUrl || catalogUrl);
    if (!ref) return () => false;
    const refPath = ref.pathname;
    const cat = parseUrlSafe(catalogUrl || "");
    let catDir = "";
    if (cat && cat.origin === ref.origin) {
      // 无扩展名的目录型地址（如 /book/abc 或 /book/abc/）一律视作目录本身
      catDir = /\.[a-z0-9]+$/i.test(cat.pathname)
        ? cat.pathname.replace(/\/[^/]*$/, "/")
        : cat.pathname.replace(/\/$/, "") + "/";
    }
    const parentDirOf = dir => dir.replace(/[^/]+\/$/, "");

    const dirMatch = refPath.match(/^(\/.+\/)([^/]+\/?)$/);
    if (dirMatch && dirMatch[1] !== "/") {
      const refDir = dirMatch[1];
      let bookDir = refDir;
      if (catDir && catDir !== "/") {
        if (refPath.startsWith(catDir) && catDir.length < refDir.length) {
          // 书籍总目录位于章节所在分卷目录的上层
          bookDir = catDir;
        } else if (!refPath.startsWith(catDir) && parentDirOf(catDir) === parentDirOf(refDir) && parentDirOf(refDir) !== "/") {
          // 同一本书的兄弟分卷目录（参考章节位于另一个分卷）
          bookDir = catDir;
        }
      }
      const allowNested = bookDir !== refDir && refPath.startsWith(bookDir);
      const sampleFile = dirMatch[2];
      const hasExt = /\.[a-z0-9]+$/i.test(sampleFile);
      const endsSlash = sampleFile.endsWith("/");
      return candidateUrl => {
        if (candidateUrl.origin !== ref.origin) return false;
        if (!candidateUrl.pathname.startsWith(bookDir)) return false;
        const rest = candidateUrl.pathname.slice(bookDir.length);
        if (!rest) return false;
        const cleanRest = endsSlash ? rest.replace(/\/$/, "") : rest;
        const depth = cleanRest.split("/").length;
        if (depth > (allowNested ? 2 : 1)) return false;
        const leaf = cleanRest.split("/").pop();
        if (!leaf || /^(?:index|default|catalog|list|all|page)(?:[_-]?\d+)?(?:\.[a-z0-9]+)?$/i.test(leaf)) {
          return false;
        }
        if (hasExt && !/\.[a-z0-9]+$/i.test(rest)) return false;
        return true;
      };
    }

    const flatPrefix = refPath.match(/^(\/[^/]*?[_-]\d+[_-])[^/_-]+$/);
    if (flatPrefix) {
      const prefix = flatPrefix[1];
      return candidateUrl => candidateUrl.origin === ref.origin && candidateUrl.pathname.startsWith(prefix);
    }

    const bookIdMatch = (refPath + " " + (catalogUrl || "")).match(/\/(\d{2,})(?:\/|\.|_|-)/);
    if (bookIdMatch) {
      const bookId = bookIdMatch[1];
      return candidateUrl =>
        candidateUrl.origin === ref.origin &&
        candidateUrl.pathname !== refPath.replace(/\/[^/]*$/, "/") &&
        new RegExp(`(?:^|[/_-])${bookId}(?:[/_-]|\\.|$)`).test(candidateUrl.pathname) &&
        !/(?:index|catalog|list|page)(?:[_-]?\d+)?(?:\.[a-z0-9]+)?$/i.test(candidateUrl.pathname);
    }

    return () => false;
  }

  function normalizeChapterTitle(rawTitle) {
    return (rawTitle || "")
      .replace(/[\t\r\n\u00a0]+/g, " ")
      .replace(/\s*[(\[（【]\s*\d+\s*\/\s*\d+\s*[)\]）】]\s*$/g, "")
      .replace(/\s*第\s*[2-9]\d*\s*页\s*$/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function cleanAndOrderChapterList(rawLinks, pageUrl, isBookChapter) {
    const skipPattern = /^(?:上一[章页頁话話節节]|下一[章页頁话話節节]|返回目录|章节目录|目录|目錄|加入书架|加入书签|投推荐票|直达底部|顶部|首页|尾页|登录|注册|阅读记录|报错|展开|收起|正序|倒序|最新章节|全部章节|点击阅读|开始阅读|TXT下载|章节报错|第?\s*\d+\s*页|[上下前后]\d+章|\d+\s*[-~—–－～]\s*\d+\s*章?)$/i;
    const rawItems = [];
    const indexByUrl = new Map();
    const seenBasePaths = new Set();

    for (const link of rawLinks) {
      if (link.closest("header,footer,nav,.nav,.header,.footer,.topbar,.breadcrumb,.crumb,.path,.pagination,.pages,.pagelist,.listpage,.pagebar,.pager,.fenye,.paging,#pages,#pagelist,#pagination,.mulu_page,.index-page,.page-nav,.pagenav")) continue;
      const rawText = (link.textContent || "").replace(/[\t\r\n\u00a0]+/g, " ").trim();
      const title = normalizeChapterTitle(rawText);
      if (!title || title.length < 2 || title.length > 85 || skipPattern.test(title)) continue;
      const url = resolveLinkUrl(link, pageUrl);
      if (!url || !/^https?:$/.test(url.protocol)) continue;
      url.hash = "";
      if (!isBookChapter(url)) continue;

      // Skip explicit intra-chapter subpages like 12345_2.html when 12345.html is also in the list
      const subPageMatch = url.pathname.match(/^(.+)[_-]([2-9]\d*)(\.[a-z0-9]+)$/i);
      if (subPageMatch && seenBasePaths.has(subPageMatch[1] + subPageMatch[3])) {
        continue;
      }
      if (/\(\s*[2-9]\d*\s*\/\s*\d+\s*\)\s*$|第\s*[2-9]\d*\s*页\s*$/.test(rawText)) {
        continue;
      }
      seenBasePaths.add(url.pathname);

      if (indexByUrl.has(url.href)) {
        rawItems[indexByUrl.get(url.href)] = null;
      }
      indexByUrl.set(url.href, rawItems.length);
      rawItems.push({ title, url: url.href });
    }

    let items = rawItems.filter(Boolean);
    if (items.length < 3) return items;

    // Remove top "最新章节" reverse block if followed by "第一章"
    const annotated = items.map(item => ({ ...item, ...parseChapterMeta(item.title, item.url) }));
    const firstChapOneIdx = annotated.findIndex((item, idx) => idx > 0 && idx <= 20 && item.ch === 1);
    if (firstChapOneIdx > 0) {
      const headSlice = annotated.slice(0, firstChapOneIdx);
      const bodySlice = annotated.slice(firstChapOneIdx);
      const maxBodyNum = Math.max(0, ...bodySlice.map(i => i.ch || 0));
      const headLooksLikeLatest = headSlice.every(i => !i.ch || i.ch > 10 || i.ch >= maxBodyNum - 20);
      if (headLooksLikeLatest) {
        const bodyUrls = new Set(bodySlice.map(i => i.url));
        const uniqueLatest = headSlice
          .filter(i => !bodyUrls.has(i.url))
          .sort((a, b) => (a.ch ?? a.urlNum ?? 0) - (b.ch ?? b.urlNum ?? 0));
        items = [...bodySlice, ...uniqueLatest].map(({ title, url }) => ({ title, url }));
      }
    }

    // Detect if whole catalog is reverse-ordered (latest to ch 1)
    const numbered = items.map(i => parseChapterMeta(i.title, i.url).ch).filter(Number.isFinite);
    if (numbered.length >= 6) {
      let ascPairs = 0;
      let descPairs = 0;
      for (let i = 1; i < numbered.length; i++) {
        if (numbered[i] > numbered[i - 1]) ascPairs++;
        else if (numbered[i] < numbered[i - 1]) descPairs++;
      }
      if (descPairs > ascPairs * 2) {
        items.reverse();
      }
    }

    return sortChapters(items);
  }

  function extractCatalogPagination(doc, pageUrl, chapterItems) {
    const base = parseUrlSafe(pageUrl);
    if (!base) return { fullCatalogUrl: null, prevCatalogUrl: null, nextCatalogUrl: null, pageOptions: [], pageUrls: [] };
    base.hash = "";
    const chapterSet = new Set((chapterItems || []).map(item => item.url));

    let fullCatalogUrl = null;
    const fullRegex = /^[<«‹←>»›→\[\]【】\s]*(?:(?:查看|点击|展开|显示|进入|阅读)?(?:全部|完整|所有|更多)?(?:章节|目录|章節目錄|章节列表|目录列表)|查看全部|全部章节|展开全部|更多章节|完整目录)(?:\s*[（(]?共?\d+章?[）)]?)?[<«‹←>»›→》＞\[\]【】\s]*$/i;
    const bookIdMatch = base.pathname.match(/(\d{2,})/);
    const bookId = bookIdMatch?.[1];
    const baseDir = base.pathname.replace(/\/[^/]*$/, "/");
    for (const link of doc.querySelectorAll("a[href]")) {
      if (link.closest("header, nav, .nav, .header, .topbar, footer")) continue;
      const text = (link.textContent || "").replace(/\s+/g, "").trim();
      if (!fullRegex.test(text)) continue;
      if (/^(?:返回目录|回目录|回到目录)$/.test(text)) continue;
      const url = resolveLinkUrl(link, pageUrl);
      if (!url || url.origin !== base.origin || !/^https?:$/.test(url.protocol)) continue;
      url.hash = "";
      if (url.href === base.href || chapterSet.has(url.href) || url.pathname === "/") continue;
      const sharesBook = (bookId && url.pathname.includes(bookId)) ||
        (baseDir.length > 1 && url.pathname.startsWith(baseDir)) ||
        /(?:all|catalog|list|mulu|chapters)/i.test(url.pathname);
      if (sharesBook) {
        fullCatalogUrl = url.href;
        break;
      }
    }

    const pageOptions = [];
    const seenOptionUrls = new Set();

    function resolveSelectOptionUrl(select, rawVal) {
      if (!rawVal) return null;
      if (/[/.?=]/.test(rawVal)) {
        return parseUrlSafe(rawVal, pageUrl);
      }
      // Support bare page numbers like value="2" when onchange builds the URL
      if (/^\d+$/.test(rawVal)) {
        const onchange = select.getAttribute("onchange") || "";
        const prefixSuffix = onchange.match(/['"]([^'"]+)['"]\s*\+\s*(?:this\.value|val|v|page)(?:\s*\+\s*['"]([^'"]*)['"])?/i);
        if (prefixSuffix) {
          const built = prefixSuffix[1] + rawVal + (prefixSuffix[2] || "");
          return parseUrlSafe(built, pageUrl);
        }
        // Infer from base URL if it already ends with index_1.html or ?page=1 or /1/
        if (/([?&](?:page|p|pg)=)\d+/i.test(base.search)) {
          return parseUrlSafe(base.pathname + base.search.replace(/([?&](?:page|p|pg)=)\d+/i, `$1${rawVal}`), base.origin);
        }
        if (/([_-])\d+(\.[a-z0-9]+)$/i.test(base.pathname)) {
          return parseUrlSafe(base.pathname.replace(/([_-])\d+(\.[a-z0-9]+)$/i, `$1${rawVal}$2`), base.origin);
        }
      }
      return null;
    }

    // 1. Paginated <select> dropdown (e.g., "1-20章", "第1章-第20章", "第1页", "1～20")
    for (const select of doc.querySelectorAll("select")) {
      const options = [...select.querySelectorAll("option[value]")];
      if (options.length < 2) continue;
      const pageLikeCount = options.filter(opt =>
        /(?:第?\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[页頁]|[-~—–－～至到])/.test(opt.textContent)
      ).length;
      if (pageLikeCount < 2) continue;
      const extractedOpts = [];
      for (const opt of options) {
        const val = opt.getAttribute("value")?.trim();
        const label = opt.textContent.replace(/\s+/g, " ").trim();
        const url = resolveSelectOptionUrl(select, val);
        if (!url || url.origin !== base.origin || !/^https?:$/.test(url.protocol)) continue;
        url.hash = "";
        if (chapterSet.has(url.href) || seenOptionUrls.has(url.href)) continue;
        seenOptionUrls.add(url.href);
        extractedOpts.push({
          label: label || `第 ${extractedOpts.length + 1} 页`,
          url: url.href,
          current: url.href === base.href || opt.selected || opt.hasAttribute("selected")
        });
      }
      if (extractedOpts.length >= 2) {
        pageOptions.push(...extractedOpts);
        break;
      }
    }

    // 2. Numeric / range pagination links inside pagination containers (or any container with >=2 page links)
    const pageContainerSelector = ".pages,.pagelist,.pagination,#pages,#pagelist,#pagination,.listpage,.pagebar,.pager,.index-page,.mulu_page,.fenye,.paging,.page-nav,.pagenav,[class*='fenye'],[class*='pager'],[class*='pagelist'],[class*='pagination']";
    if (!pageOptions.length) {
      const candidateContainers = new Set(doc.querySelectorAll(pageContainerSelector));
      // Fallback: inspect containers holding explicit page-like links
      for (const link of doc.querySelectorAll("a[href]")) {
        const text = (link.textContent || "").replace(/\s+/g, " ").trim();
        if (/^(?:下一页|下页|上一页|上页|第\s*\d+\s*页|\d+\s*[-~—–－～]\s*\d+\s*章?)$/.test(text) && link.parentElement) {
          candidateContainers.add(link.parentElement);
          if (link.parentElement.parentElement && link.parentElement.parentElement !== doc.body) {
            candidateContainers.add(link.parentElement.parentElement);
          }
        }
      }
      for (const container of candidateContainers) {
        if (container === doc.body || container === doc.documentElement) continue;
        const tempOpts = [];
        const localSeen = new Set();
        for (const node of container.querySelectorAll("a[href], strong, span.active, span.current, b, em")) {
          const text = (node.textContent || "").replace(/\s+/g, " ").trim();
          if (!/^(?:第?\s*\d+\s*页?|\d+\s*[-~—–－～]\s*\d+\s*章?)$/.test(text)) continue;
          if (node.tagName !== "A") {
            if (!localSeen.has(base.href)) {
              localSeen.add(base.href);
              tempOpts.push({ label: /^\d+$/.test(text) ? `第 ${text} 页` : text, url: base.href, current: true });
            }
            continue;
          }
          const url = resolveLinkUrl(node, pageUrl);
          if (!url || url.origin !== base.origin || !/^https?:$/.test(url.protocol)) continue;
          url.hash = "";
          if (localSeen.has(url.href) || chapterSet.has(url.href)) continue;
          localSeen.add(url.href);
          tempOpts.push({
            label: /^\d+$/.test(text) ? `第 ${text} 页` : text,
            url: url.href,
            current: url.href === base.href
          });
        }
        if (tempOpts.length >= 2) {
          pageOptions.push(...tempOpts);
          break;
        }
      }
    }

    const findCatalogDirectionUrl = (isNext) => {
      const regex = isNext
        ? /^[<«‹←>»›→《》＞❯▸▶\[\]【】\s]*(?:下一页|下页|后一页|后页|下一頁|下頁|下\d+章|后\d+章|next(?:\s*page)?|[>»›]+)(?:[\s]*(?:[（(\[][^）)\]]*[）)\]]|[:：]\s*\S+))?[<«‹←>»›→》＞❯▸▶\[\]【】\s]*$/i
        : /^[<«‹←>»›→《》＜❮◂◀\[\]【】\s]*(?:上一页|上页|前一页|前页|上一頁|上頁|上\d+章|前\d+章|prev(?:ious)?(?:\s*page)?|[<«‹]+)(?:[\s]*(?:[（(\[][^）)\]]*[）)\]]|[:：]\s*\S+))?[<«‹←>»›→《》＜❮◂◀\[\]【】\s]*$/i;
      const relAttr = isNext ? "next" : "prev";
      const idClassHint = isNext
        ? /(?:next[_-]?page|page[_-]?next|nextpage)/i
        : /(?:prev[_-]?page|page[_-]?prev|prevpage)/i;
      let bestUrl = null;
      let bestScore = 0;
      for (const el of doc.querySelectorAll("a[href], link[rel][href], a[onclick], button[onclick], input[type='button'][onclick]")) {
        const candidates = [
          el.textContent,
          el.value,
          el.getAttribute("title"),
          el.getAttribute("aria-label")
        ].filter(Boolean).map(t => t.replace(/\s+/g, "").trim());
        const relMatch = el.relList?.contains(relAttr);
        const textMatch = candidates.some(t => regex.test(t));
        const hintMatch = idClassHint.test(el.id + " " + el.className) && !/章/.test(candidates[0] || "");
        if (!relMatch && !textMatch && !hintMatch) continue;
        const url = resolveLinkUrl(el, pageUrl);
        if (!url || url.origin !== base.origin || !/^https?:$/.test(url.protocol)) continue;
        url.hash = "";
        if (url.href === base.href || chapterSet.has(url.href)) continue;
        const inPager = Boolean(el.closest(pageContainerSelector));
        const label = candidates[0] || "";
        const score = (relMatch ? 10 : 0) + (/(?:上|下|前|后)一?页/.test(label) ? 7 : textMatch ? 4 : 2) + (inPager ? 5 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestUrl = url.href;
        }
      }
      return bestUrl;
    };

    let prevCatalogUrl = findCatalogDirectionUrl(false);
    let nextCatalogUrl = findCatalogDirectionUrl(true);

    if (pageOptions.length >= 2) {
      const currentIdx = pageOptions.findIndex(opt => opt.current || opt.url === base.href);
      if (currentIdx >= 0) {
        if (!prevCatalogUrl && currentIdx > 0) prevCatalogUrl = pageOptions[currentIdx - 1].url;
        if (!nextCatalogUrl && currentIdx + 1 < pageOptions.length) nextCatalogUrl = pageOptions[currentIdx + 1].url;
      }
    }

    const pageUrls = pageOptions.map(opt => opt.url).filter(url => url !== base.href);
    return { fullCatalogUrl, prevCatalogUrl, nextCatalogUrl, pageOptions, pageUrls };
  }

  function extractCatalogInfo(doc, pageUrl, referenceChapterUrl, isChapterPage = false) {
    const base = parseUrlSafe(pageUrl);
    if (!base) return { items: [], fullCatalogUrl: null, prevCatalogUrl: null, nextCatalogUrl: null, pageOptions: [], pageUrls: [] };
    const isBookChapter = createBookChapterMatcher(referenceChapterUrl || pageUrl, pageUrl);
    const refNorm = parseUrlSafe(referenceChapterUrl || pageUrl);
    if (refNorm) {
      refNorm.hash = "";
      refNorm.pathname = refNorm.pathname.replace(/([_-])[2-9]\d*(\.[a-z0-9]+)$/i, "$2");
    }

    let items = [];

    // 1. Check <select> chapter dropdowns
    for (const select of doc.querySelectorAll("select")) {
      const optItems = [];
      const seen = new Set();
      let containsCurrent = false;
      for (const option of select.querySelectorAll("option[value]")) {
        const rawVal = option.getAttribute("value")?.trim();
        const label = normalizeChapterTitle(option.textContent);
        if (!rawVal || !label || /^(?:选择|跳转|目录|第?\s*\d+\s*页|\d+\s*[-~—至到]\s*\d+)/.test(label) || /第.+章\s*[-~—至到]\s*第.+章/.test(label)) continue;
        const url = parseUrlSafe(rawVal, pageUrl);
        if (!url || url.origin !== base.origin || !/^https?:$/.test(url.protocol)) continue;
        url.hash = "";
        if (!isBookChapter(url)) continue;
        if (refNorm && url.href === refNorm.href) containsCurrent = true;
        if (seen.has(url.href)) continue;
        seen.add(url.href);
        optItems.push({ title: label, url: url.href });
      }
      if (optItems.length >= 5 && (!isChapterPage || containsCurrent)) {
        items = sortChapters(optItems);
        break;
      }
    }

    // 2. Check <dl> with a "正文" <dt> separator
    if (!items.length) {
      for (const dl of doc.querySelectorAll("dl")) {
        const dts = [...dl.querySelectorAll("dt")];
        if (dts.length >= 2) {
          const mainDt = dts.slice(1).find(dt => /正文|章节目录|全部章节|第一[卷篇部]|卷一|目录/.test(dt.textContent));
          if (mainDt) {
            const linksAfterDt = [];
            for (let node = mainDt.nextElementSibling; node; node = node.nextElementSibling) {
              if (node.tagName === "A" && node.hasAttribute("href")) linksAfterDt.push(node);
              else linksAfterDt.push(...node.querySelectorAll("a[href]"));
            }
            const cleaned = cleanAndOrderChapterList(linksAfterDt, pageUrl, isBookChapter);
            if (cleaned.length >= 5 && (!isChapterPage || (refNorm && cleaned.some(i => i.url === refNorm.href)))) {
              items = cleaned;
              break;
            }
          }
        }
      }
    }

    // 3. Score candidate catalog containers and merge sibling volume lists when present
    if (!items.length) {
      const containers = new Set(doc.querySelectorAll(
        "#list,#chapterlist,#chapter-list,.listmain,.chapter-list,.catalog,.catalogue,.volume-list,.book-list,.dirlist,.mulu,dl,ul,ol,table,div,section,main"
      ));
      const validContainers = [];
      let bestContainer = null;
      let bestScore = 0;

      for (const container of containers) {
        if (container.closest("script,style,noscript,header,footer,nav")) continue;
        const allLinks = [...container.querySelectorAll("a[href]")];
        if (allLinks.length < 3 || allLinks.length > 8000) continue;

        const cleaned = cleanAndOrderChapterList(allLinks, pageUrl, isBookChapter);
        if (cleaned.length < 3) continue;
        if (isChapterPage && refNorm && !cleaned.some(item => item.url === refNorm.href)) continue;

        const density = cleaned.length / allLinks.length;
        if (density < 0.4) continue;

        const idClass = (container.id + " " + container.className).toLowerCase();
        const bonus = /list|chapter|catalog|mulu|dir|volume/.test(idClass) ? 1.4 : 1;
        const score = cleaned.length * density * bonus;
        validContainers.push({ container, cleaned, score });
        if (score > bestScore) {
          bestScore = score;
          bestContainer = container;
        }
      }

      if (bestContainer) {
        const bestEntry = validContainers.find(v => v.container === bestContainer);
        const canMergeSiblings = !isChapterPage &&
          bestContainer.tagName !== "MAIN" &&
          bestContainer.tagName !== "SECTION" &&
          (bestContainer.tagName !== "DIV" || Boolean(bestContainer.className.trim()));
        if (canMergeSiblings) {
          const scope = bestContainer.parentElement?.parentElement || bestContainer.parentElement;
          const siblings = validContainers.filter(v =>
            v.container !== bestContainer &&
            v.container.tagName === bestContainer.tagName &&
            (!bestContainer.className || v.container.className === bestContainer.className) &&
            scope?.contains(v.container) &&
            !/最新章节|最近更新|猜你喜欢|相关推荐/.test(v.container.previousElementSibling?.textContent || "")
          );
          if (siblings.length) {
            const combinedLinks = [...doc.querySelectorAll(bestContainer.tagName)]
              .filter(el => el === bestContainer || siblings.some(s => s.container === el))
              .flatMap(el => [...el.querySelectorAll("a[href]")]);
            const merged = cleanAndOrderChapterList(combinedLinks, pageUrl, isBookChapter);
            if (merged.length > bestEntry.cleaned.length) {
              items = merged;
            }
          }
        }
        if (!items.length && bestEntry.cleaned.length >= 5) {
          items = bestEntry.cleaned;
        }
      }
    }

    const pagination = isChapterPage
      ? { fullCatalogUrl: null, prevCatalogUrl: null, nextCatalogUrl: null, pageOptions: [], pageUrls: [] }
      : extractCatalogPagination(doc, pageUrl, items);

    return { items, ...pagination };
  }

  function extractCatalog(doc, pageUrl, referenceChapterUrl, isChapterPage = false) {
    return extractCatalogInfo(doc, pageUrl, referenceChapterUrl, isChapterPage).items;
  }

  // 收集章节页上指向“上层目录”的链接（面包屑中的分卷页、书籍页），由深到浅排列
  function catalogCandidates(doc, pageUrl) {
    const current = parseUrlSafe(pageUrl);
    if (!current) return [];
    const segs = current.pathname.split("/").filter(Boolean);
    const ancestors = [];
    for (let i = segs.length - 1; i >= 1; i--) {
      // 章节所在目录总是保留；更上层目录至少要两级，避免把“/book/”这类频道页当目录
      if (i < segs.length - 1 && i < 2) break;
      ancestors.push("/" + segs.slice(0, i).join("/"));
    }
    if (!ancestors.length) return [];
    const found = new Map();
    for (const link of doc.querySelectorAll("a[href]")) {
      const url = resolveLinkUrl(link, pageUrl);
      if (!url || url.origin !== current.origin || url.search || !/^https?:$/.test(url.protocol)) continue;
      url.hash = "";
      const path = url.pathname.replace(/\/(?:index\.[a-z0-9]+)?$/i, "");
      if (ancestors.includes(path) && !found.has(path)) found.set(path, url.href);
    }
    return ancestors.filter(path => found.has(path)).map(path => found.get(path));
  }

  // 在书籍总页中识别“分卷 / 分篇”目录链接（每卷单独一个目录页的站点）
  function extractVolumeLinks(doc, pageUrl, referenceChapterUrl) {
    const base = parseUrlSafe(pageUrl);
    const ref = parseUrlSafe(referenceChapterUrl || "");
    if (!base || !ref || base.origin !== ref.origin) return [];
    const refDir = ref.pathname.replace(/\/[^/]*$/, "");
    const parent = refDir.replace(/\/[^/]*$/, "");
    if (!parent) return [];
    const volumeTitle = /^(?:第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[卷篇部册集季]|卷\s*[0-9零〇一二两三四五六七八九十百]+|[上中下]\s*[卷篇部册]|(?:序|终|外传|番外)[卷篇章]?)/;
    const out = [];
    const seen = new Set();
    for (const link of doc.querySelectorAll("a[href]")) {
      const url = resolveLinkUrl(link, pageUrl);
      if (!url || url.origin !== base.origin || url.search || !/^https?:$/.test(url.protocol)) continue;
      url.hash = "";
      const path = url.pathname.replace(/\/(?:index\.[a-z0-9]+)?$/i, "");
      if (!path.startsWith(parent + "/")) continue;
      const seg = path.slice(parent.length + 1);
      if (!seg || seg.includes("/") || /\.[a-z0-9]+$/i.test(seg) || seen.has(path)) continue;
      const title = normalizeChapterTitle(link.textContent || "");
      if (!volumeTitle.test(title)) continue;
      seen.add(path);
      out.push({ title, url: url.href, current: path === refDir });
    }
    return out.length >= 2 && out.some(v => v.current) ? out : [];
  }

  function cleanBookTitle(raw, chapterTitle = "") {
    if (!raw) return "";
    let text = String(raw).replace(/[\t\r\n\u00a0]+/g, " ").trim();
    const bracketMatch = text.match(/^《([^》]{1,40})》$/);
    if (bracketMatch) text = bracketMatch[1].trim();
    if (chapterTitle && text.startsWith(chapterTitle)) {
      text = text.slice(chapterTitle.length).replace(/^[\s_|\-—–:：,，]+/, "").trim();
    }
    text = text
      .replace(/(?:小说|漫画)?(?:全文|全集|最新章节|免费|在线|无弹窗|完整版|目录|列表|阅读|TXT下载){1,4}.*$/i, "")
      .replace(/\s*[-_|—–]\s*[^-_|—–]+$/, "")
      .replace(/^[《【\s]+|[》】\s]+$/g, "")
      .trim();
    if (!text || text.length < 1 || text.length > 50) return "";
    if (/^(?:首页|主页|返回目录|章节目录|目录|目錄|作品目录|网络小说|武侠小说|言情小说|青春文学|科幻小说|官场小说|盗墓小说|侦探小说|影视小说|现代文学|古典文学|外国文学|玄幻小说|都市小说|仙侠小说|历史军事|游戏竞技|更多图书分类|全部章节|我的书架|书架)$/i.test(text)) {
      return "";
    }
    return text;
  }

  function extractBookTitle(doc, pageUrl, chapterTitle, catalogUrl, candidates = []) {
    if (doc.querySelector) {
      const metaBook = doc.querySelector("meta[property='og:novel:book_name'], meta[name='book_name'], meta[name='og:novel:book_name']");
      const metaVal = cleanBookTitle(metaBook?.getAttribute?.("content") || "", chapterTitle);
      if (metaVal) return metaVal;
    }

    const normTarget = u => {
      const p = parseUrlSafe(u || "", pageUrl);
      return p ? (p.origin + p.pathname).replace(/\/(?:index\.[a-z0-9]+)?$/i, "") : "";
    };

    const targetUrls = [...(candidates || [])].reverse();
    if (catalogUrl) targetUrls.push(catalogUrl);
    const allLinks = [...(doc.querySelectorAll?.("a[href]") || [])];

    for (const target of targetUrls) {
      const targetKey = normTarget(target);
      if (!targetKey) continue;
      for (const link of allLinks) {
        const resolved = resolveLinkUrl(link, pageUrl);
        if (!resolved || normTarget(resolved.href) !== targetKey) continue;
        const candidate = cleanBookTitle(link.textContent || link.getAttribute?.("title") || "", chapterTitle);
        if (candidate && candidate !== chapterTitle) {
          return candidate;
        }
      }
    }

    if (doc.querySelectorAll) {
      const crumbLinks = [...doc.querySelectorAll(".crumb a[href], .breadcrumb a[href], .path a[href], .chapter-book-name a, .book-name, .bookname")];
      const validCrumbs = crumbLinks
        .map(el => cleanBookTitle(el.textContent || el.getAttribute?.("title") || "", chapterTitle))
        .filter(t => t && t !== chapterTitle);
      const nonVolume = validCrumbs.find(t => !/^第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*[卷篇部册集季]/.test(t));
      if (nonVolume) return nonVolume;
      if (validCrumbs.length) return validCrumbs.at(-1);
    }

    const rawDocTitle = doc.title || "";
    const parts = rawDocTitle.split(/[_|\-—–]/).map(s => cleanBookTitle(s, chapterTitle)).filter(Boolean);
    const nonChapPart = parts.find(p => p !== chapterTitle && !p.includes(chapterTitle));
    if (nonChapPart) return nonChapPart;

    return cleanBookTitle(rawDocTitle, chapterTitle) || chapterTitle || "未命名作品";
  }

  function extractCatalogBookTitle(doc) {
    if (!doc) return "";
    const metaBook = doc.querySelector?.("meta[property='og:novel:book_name'], meta[name='book_name']");
    const metaVal = cleanBookTitle(metaBook?.getAttribute?.("content") || "");
    if (metaVal) return metaVal;
    const h1Text = cleanBookTitle(doc.querySelector?.("h1")?.textContent || "");
    if (h1Text) return h1Text;
    return cleanBookTitle((doc.title || "").split(/[_|\-—–]/)[0] || "");
  }

  function extract(doc, pageUrl, mode, selected, allowEmpty = false) {
    const rawTitle = (doc.querySelector("h1")?.textContent || doc.title || "当前章节").trim();
    const title = normalizeChapterTitle(rawTitle) || rawTitle;
    const prev = prevPage(doc, pageUrl);
    const next = nextPage(doc, pageUrl);
    const catalogUrl = catalogLink(doc, pageUrl);
    const element = selected || findContent(doc, mode);
    const lines = element && mode === "novel" ? textLines(element) : [];
    if (lines[0] === rawTitle || lines[0] === title) lines.shift();
    const images = element && mode === "comic" ? imageItems(element, pageUrl) : [];
    const hasContent = (mode === "novel" && lines.join("").length >= 40) || (mode === "comic" && images.length > 0);
    const candidates = catalogCandidates(doc, pageUrl);
    const bookTitle = extractBookTitle(doc, pageUrl, title, catalogUrl, candidates);
    if (!hasContent) {
      if (selected && !allowEmpty) {
        return null;
      }
      if (!allowEmpty && !(mode === "novel" && doc.querySelector("h1") && (prev || next))) {
        return null;
      }
      return {
        title,
        bookTitle,
        url: pageUrl,
        prev,
        next,
        catalogUrl,
        catalogCandidates: candidates,
        inlineCatalog: extractCatalog(doc, pageUrl, pageUrl, true),
        lines: [],
        images: [],
        empty: true
      };
    }
    return {
      title,
      bookTitle,
      url: pageUrl,
      prev,
      next,
      catalogUrl,
      catalogCandidates: candidates,
      inlineCatalog: extractCatalog(doc, pageUrl, pageUrl, true),
      lines,
      images
    };
  }

  function extractChapterMeta(doc, pageUrl) {
    const rawTitle = (doc.querySelector("h1")?.textContent || doc.title || "未命名章节").trim();
    const title = normalizeChapterTitle(rawTitle) || rawTitle;
    return {
      title,
      url: pageUrl,
      next: nextPage(doc, pageUrl)
    };
  }

  return { parseUrlSafe, extract, extractChapterMeta, extractBookTitle, extractCatalogBookTitle, findContent, extractCatalog, extractCatalogInfo, extractVolumeLinks, catalogCandidates, sortChapters, catalogLink, normalizeChapterTitle };
})();
