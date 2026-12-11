const subtitleCat = "https://www.subtitlecat.com";
const subtitleSearches = new Map();


function subtitleCatLinks(html, page, extension) {
  const links = [];
  for (const match of html.matchAll(/<a\b([^>]+)>/gi)) {
    const attributes = match[1];
    const href = attributes.match(/\s+href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!href) {
      continue;
    }
    const url = safeParseUrl((href[1] ?? href[2]).replaceAll("&amp;", "&"), page);
    if (url?.origin === subtitleCat && !url.username && !url.password &&
        /^\/subs\/\d+\/[^/]+$/.test(url.pathname) &&
        url.pathname.toLowerCase().endsWith(extension)) {
      const id = attributes.match(/\s+id\s*=\s*["']([^"']+)["']/i)?.[1];
      links.push({ url: url.href, id });
    }
  }
  return links;
}

async function fetchSubtitleCat(url, deadline) {
  const response = await fetch(url, {
    credentials: "omit",
    redirect: "error",
    signal: combineAbortSignals([deadline, requestTimeoutSignal(8500)])
  });
  if (!response.ok || Number(response.headers.get("Content-Length")) > maxSubtitleBytes) {
    throw new Error("Subtitle Cat returned an invalid response");
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxSubtitleBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        return decodeSubtitle(bytes.buffer.slice(0, size));
      }
      if (size + value.byteLength > bytes.byteLength) {
        throw new Error("Subtitle Cat response is too large");
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function searchChineseSubtitles(code) {
  const search = new URL("/index.php", subtitleCat);
  search.searchParams.set("search", code);
  const deadline = requestTimeoutSignal(24000);
  const html = await fetchSubtitleCat(search.href, deadline);
  const candidates = subtitleCatLinks(html, search.href, ".html").flatMap(({ url }) => {
    try {
      const name = decodeURIComponent(new URL(url).pathname.split("/").pop());
      return videoCodesIn(name).includes(code) ? [{ url, name }] : [];
    } catch {
      return [];
    }
  });
  if (!candidates.length && !/\bname=["']search["']/i.test(html)) {
    throw new Error("Subtitle Cat search layout changed");
  }

  // A release named for a Chinese subtitle is more likely to be the original Chinese track.
  const chineseName = /(?:zh[-_. ]?(?:cn|tw|hans|hant)|chinese|字幕)/i;
  candidates.sort((left, right) => Number(chineseName.test(right.name)) -
    Number(chineseName.test(left.name)));
  const pages = await Promise.allSettled(
    [...new Set(candidates.map(candidate => candidate.url))].slice(0, 4).map(async url => {
      return subtitleCatLinks(await fetchSubtitleCat(url, deadline), url, ".srt");
    })
  );
  let failed = pages.some(page => page.status === "rejected");
  const links = pages.flatMap(page => page.status === "fulfilled" ? page.value : []);
  for (const id of ["download_zh-CN", "download_zh-TW"]) {
    for (const url of new Set(links.filter(link => link.id === id).map(link => link.url))) {
      try {
        const cues = parseSubtitles(await fetchSubtitleCat(url, deadline));
        if (cues.length) {
          return { status: "found", code, cues };
        }
      } catch {
        failed = true;
      }
    }
  }
  if (failed) {
    throw new Error("Subtitle Cat lookup failed");
  }
  return { status: "missing", code };
}

async function lookupSubtitles(sender) {
  if (sender.tab?.id === undefined || sender.frameId === undefined) {
    return { status: "disabled" };
  }
  const page = await chrome.tabs.sendMessage(
    sender.tab.id, { type: "quiet-play:subtitle-page" }, { frameId: 0 }
  );
  const site = page?.site;
  if (!site || siteFromUrl("https://" + site) !== site) {
    return { status: "disabled" };
  }
  const key = subtitleSettingPrefix + site;
  if ((await chrome.storage.local.get(key))[key] !== true) {
    return { status: "disabled" };
  }
  const code = page.code;
  if (typeof code !== "string" || !/^(?:[A-Z]{2,10}-\d{2,6}|FC2-PPV-\d{5,10})$/.test(code)) {
    return { status: "no-code" };
  }

  const cached = subtitleSearches.get(code);
  if (cached?.expires > Date.now()) {
    return cached.result;
  }
  const result = searchChineseSubtitles(code).catch(() => {
    if (subtitleSearches.get(code)?.result === result) {
      subtitleSearches.delete(code);
    }
    return { status: "error", code };
  });
  if (subtitleSearches.size >= 12) {
    subtitleSearches.delete(subtitleSearches.keys().next().value);
  }
  subtitleSearches.set(code, { result, expires: Date.now() + 10 * 60 * 1000 });
  return result;
}
