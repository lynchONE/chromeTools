const defaultSites = new Set(["missav.com", "missav.ws", "missav.ai", "missav.live"]);
const siteSettingEvent = "quiet-play:enabled";
const topSiteMessage = "quiet-play:top-site";
const adSettingPrefix = "ads:";
const setAdsMessage = "quiet-play:set-ads";
const subtitleSettingPrefix = "subtitles:";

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

function siteFromUrl(url) {
  const parsed = safeParseUrl(url ?? "");
  if (parsed?.protocol !== "http:" && parsed?.protocol !== "https:") {
    return null;
  }
  return parsed.hostname.replace(/^www\./, "").replace(/\.$/, "");
}

function isDefaultGuardSite(site) {
  if (!site) return false;
  if (defaultSites.has(site)) return true;
  return /(?:^|\.)missav\d*\.[a-z0-9.-]+$/i.test(site);
}

function siteSetting(site) {
  return { key: "enabled:" + site, isDefault: isDefaultGuardSite(site) };
}

function adSiteSettings(settings) {
  const sites = {};
  for (const [key, value] of Object.entries(settings ?? {})) {
    if (key.startsWith(adSettingPrefix) && typeof value === "boolean") {
      sites[key.slice(adSettingPrefix.length)] = value;
    }
  }
  return sites;
}

function adSettingKeysForSite(site) {
  const keys = [];
  while (site) {
    keys.push(adSettingPrefix + site);
    const separator = site.indexOf(".");
    if (separator === -1) break;
    site = site.slice(separator + 1);
  }
  return keys;
}

function playbackSettingKeys(site) {
  return [siteSetting(site).key, subtitleSettingPrefix + site, ...adSettingKeysForSite(site)];
}

function adsEnabledForSite(site, settings) {
  for (const key of adSettingKeysForSite(site)) {
    if (typeof settings?.[key] === "boolean") return settings[key];
  }
  return true;
}

function subtitlesEnabledForSite(site, settings) {
  return settings?.[subtitleSettingPrefix + site] ?? true;
}

function compareMiniPlayers(left, right) {
  return Number(right.active) - Number(left.active) ||
    Number(right.area > 0) - Number(left.area > 0) ||
    Number(right.playing) - Number(left.playing) || right.area - left.area;
}
