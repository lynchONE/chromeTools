const imageSearchResults = (() => {
  function safeParseUrl(value, base) {
    if (typeof URL.parse === "function") {
      return base === undefined ? URL.parse(value) : URL.parse(value, base);
    }
    try {
      return base === undefined ? new URL(value) : new URL(value, base);
    } catch {
      return null;
    }
  }
  function url(value, base) {
    if (typeof value !== "string" || !value.trim()) return "";
    const parsed = safeParseUrl(value, base);
    return parsed && /^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : "";
  }
  function thumbnail(value, base) {
    if (typeof value === "string" && value.length < 30000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
    return url(value, base);
  }
  function normalize(items, base) {
    const seen = new Set();
    return items.flatMap(item => {
      const href = url(item.url, base);
      if (!href) return [];
      const key = new URL(href);
      key.hash = "";
      for (const name of [...key.searchParams.keys()]) if (/^utm_|^yclid$|^fbclid$/.test(name)) key.searchParams.delete(name);
      if (seen.has(key.href)) return [];
      seen.add(key.href);
      return [{ url: href, key: key.href, title: String(item.title || new URL(href).hostname).replace(/\s+/g, " ").trim().slice(0, 240),
        image: thumbnail(item.image, base), kind: item.kind === "similar" ? "similar" : "source", site: new URL(href).hostname.replace(/^www\./, ""),
        score: Number.isFinite(item.score) && item.score >= 0 && item.score <= 100 ? item.score : null }];
    }).slice(0, 40);
  }
  function blocked(doc, pageUrl) {
    const path = new URL(pageUrl).pathname;
    const body = doc.body?.cloneNode(true);
    body?.querySelectorAll("script,style,noscript").forEach(node => node.remove());
    const text = body?.textContent || "";
    return /\/sorry\/|\/showcaptcha/.test(path) || Boolean(doc.querySelector("form[action*='captcha'],#b_captcha,[id='captcha-container'],a[href*='/httpservice/retry/enablejs']"))
      || /我们的系统检测到.*异常流量|请解决以下难题以继续|verify you are human|confirm that you.re not a robot|unusual traffic from your computer/i.test(text);
  }
  function parse(engine, doc, pageUrl) {
    const items = [];
    if (blocked(doc, pageUrl)) return { status: "blocked", items, message: "平台要求完成验证，暂时无法返回结果。完成验证后可回到这里重试。", verificationUrl: pageUrl };
    if (engine === "yandex") {
      for (const card of doc.querySelectorAll(".CbirSites-Item")) {
        const link = card.querySelector(".CbirSites-ItemTitle a");
        items.push({ url: link?.getAttribute("href"), title: link?.textContent, image: card.querySelector("img")?.getAttribute("src") });
      }
      for (const card of doc.querySelectorAll(".CbirSimilarList-Thumb")) {
        const link = card.querySelector("a[href]");
        const href = url(link?.getAttribute("href"), pageUrl);
        const image = card.querySelector("img");
        if (href) items.push({ url: new URL(href).searchParams.get("img_url"), image: image?.getAttribute("src"), title: image?.alt, kind: "similar" });
      }
    } else if (engine === "bing") {
      for (const card of doc.querySelectorAll("a.iusc[m]")) {
        try { const data = JSON.parse(card.getAttribute("m")); items.push({ url: data.purl, image: data.turl || data.murl, title: data.t, kind: "similar" }); } catch {}
      }
      for (const card of doc.querySelectorAll(".b_algo")) {
        const link = card.querySelector("h2 a[href]");
        items.push({ url: link?.getAttribute("href"), image: card.querySelector("img")?.getAttribute("src"), title: link?.textContent });
      }
    } else if (engine === "saucenao") {
      for (const card of doc.querySelectorAll(".result")) {
        const link = card.querySelector(".resultcontentcolumn a[href]");
        const title = card.querySelector(".resulttitle")?.textContent;
        items.push({ url: link?.getAttribute("href"), title: title || link?.textContent,
          image: card.querySelector(".resultimage img")?.getAttribute("src"), kind: "similar",
          score: parseFloat(card.querySelector(".resultsimilarityinfo")?.textContent) });
      }
      items.sort((a, b) => (b.score || 0) - (a.score || 0));
    } else if (engine === "google") {
      for (const link of doc.querySelectorAll("a[href]")) {
        const image = link.querySelector("img");
        if (!image) continue;
        let href = url(link.getAttribute("href"), pageUrl);
        if (!href) continue;
        const parsed = new URL(href);
        if (parsed.hostname === "www.google.com" && parsed.pathname === "/url") href = url(parsed.searchParams.get("q") || parsed.searchParams.get("url"));
        if (!href || /(^|\.)(google\.com|gstatic\.com|googleusercontent\.com)$/.test(new URL(href).hostname)) continue;
        items.push({ url: href, image: image.getAttribute("src") || image.getAttribute("data-src"), title: link.textContent.trim() || image.alt });
      }
    }
    return { status: "done", items: normalize(items, pageUrl) };
  }
  return { url, normalize, parse };
})();
