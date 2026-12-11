const maxSubtitleBytes = 2 * 1024 * 1024;
const videoCodePattern = /(?:^|[^a-z0-9])((?:fc2[-_. ]?ppv[-_. ]?\d{5,10})|(?:[a-z]{2,10}[-_. ]?\d{2,6}))(?=$|[^a-z0-9])/gi;

function normalizeVideoCode(value) {
  return value.toUpperCase().replace(/[-_. ]/g, "")
    .replace(/^FC2PPV(\d+)$/, "FC2-PPV-$1")
    .replace(/^([A-Z]+)(\d+)$/, "$1-$2");
}

function videoCodesIn(value) {
  return [...value.matchAll(videoCodePattern)].map(match => normalizeVideoCode(match[1]));
}

function videoCodeFromPage(url, title) {
  const path = (safeParseUrl(url)?.pathname ?? "").split("/").reverse();
  for (const segment of path) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      continue;
    }
    const code = videoCodesIn(decoded)[0];
    if (code) {
      return code;
    }
  }
  // Require a separator in titles to avoid identifiers like "Season02".
  const match = [...title.matchAll(videoCodePattern)].find(item => /[-_. ]/.test(item[1]));
  return match ? normalizeVideoCode(match[1]) : null;
}

function decodeSubtitle(bytes) {
  const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
  if (header[0] === 0xff && header[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (header[0] === 0xfe && header[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

function subtitleTime(value) {
  const parts = value.replace(",", ".").split(":").map(Number);
  return parts.reduce((seconds, part) => seconds * 60 + part, 0);
}

function parseSubtitles(source) {
  const cues = [];
  const clean = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const time = /(?:\d{1,3}:)?\d{1,2}:[0-5]\d[.,]\d{1,3}/.source;
  const timing = new RegExp("^\\s*(" + time + ")\\s*-->\\s*(" + time + ")(?:\\s.*)?$");
  const assTiming = new RegExp("^" + time + "$");
  const entities = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', "#39": "'" };
  const add = (start, end, value) => {
    const text = value.replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?(?:b|i|u|font|c|v|ruby|rt|lang)(?=[\s.>])[^>\n]*>/gi, "")
      .replace(/&(amp|lt|gt|nbsp|quot|#39);/g, (_, entity) => entities[entity]).trim();
    if (end > start && text && cues.length < 10000) {
      cues.push({ start, end, text: text.slice(0, 1000) });
    }
  };

  if (/^\[Events\]\s*$/im.test(clean)) {
    let fields = [];
    let inEvents = false;
    for (const line of clean.split("\n")) {
      if (line.startsWith("[")) {
        inEvents = line.trim().toLowerCase() === "[events]";
      } else if (inEvents && /^format:/i.test(line)) {
        fields = line.slice(7).split(",").map(field => field.trim().toLowerCase());
      } else if (inEvents && /^dialogue:/i.test(line) && fields.at(-1) === "text") {
        const values = line.slice(9).split(",");
        const start = values[fields.indexOf("start")]?.trim();
        const end = values[fields.indexOf("end")]?.trim();
        if (assTiming.test(start ?? "") && assTiming.test(end ?? "")) {
          add(subtitleTime(start), subtitleTime(end), values.slice(fields.length - 1).join(",")
            .replace(/\{\\[^}]*\}/g, "").replace(/\\[Nn]/g, "\n").replace(/\\h/g, " "));
        }
      }
    }
  } else {
    for (const block of clean.split(/\n[ \t]*\n/)) {
      const lines = block.trim().split("\n");
      const index = timing.test(lines[0]) ? 0 : 1;
      const match = lines[index]?.match(timing);
      if (match && !/^(?:NOTE(?:\s|$)|STYLE$|REGION$|WEBVTT(?:\s|$))/.test(lines[0])) {
        add(subtitleTime(match[1]), subtitleTime(match[2]), lines.slice(index + 1).join("\n"));
      }
    }
  }
  return cues.sort((left, right) => left.start - right.start);
}
