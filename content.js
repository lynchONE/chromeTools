(() => {
  const isTop = window === window.top;
  if (isTop) {
    chrome.runtime.onMessage.addListener((message, _sender, respond) => {
      if (message === topSiteMessage) {
        respond(siteFromUrl(location.href));
      }
      if (message === "quiet-play:guard-available") {
        const probe = new Event("quiet-play:guard-probe", { cancelable: true });
        respond(!window.dispatchEvent(probe));
      }
      if (message?.type === "quiet-play:subtitle-page") {
        respond({
          site: siteFromUrl(location.href),
          code: videoCodeFromPage(location.href, document.title)
        });
      }
    });
  }

  async function syncGuard() {
    const ancestors = location.ancestorOrigins;
    const topUrl = isTop ? location.href : ancestors[ancestors.length - 1];
    // Chrome can hide the top origin from a cross-origin iframe.
    const site = siteFromUrl(topUrl) ??
      (isTop ? null : await chrome.runtime.sendMessage(topSiteMessage));
    if (!site) {
      return;
    }

    const { key, isDefault } = siteSetting(site);
    const settingKeys = playbackSettingKeys(site);
    let applied = {};
    const applySettings = () => {
      const guard = settings[key] ?? isDefault;
      const ads = adsEnabledForSite(site, settings);
      const subtitles = subtitlesEnabledForSite(site, settings);
      if (guard !== applied.guard) {
        window.dispatchEvent(new CustomEvent(siteSettingEvent, { detail: guard }));
      }
      if (ads !== applied.ads) adHiding.setEnabled(ads);
      if (subtitles !== applied.subtitles) playbackSubtitles.setEnabled(subtitles);
      applied = { guard, ads, subtitles };
    };

    // Keep changes that arrive while the initial storage read is in flight.
    let pendingChanges = {};
    let settings = null;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      let changed = false;
      for (const changedKey of settingKeys) {
        if (!changes[changedKey]) continue;
        (settings ?? pendingChanges)[changedKey] = changes[changedKey].newValue;
        changed = true;
      }
      if (settings && changed) applySettings();
    });
    settings = Object.assign(await chrome.storage.local.get(settingKeys), pendingChanges);
    pendingChanges = null;
    applySettings();
  }

  // A frame may disappear or have no accessible top frame.
  syncGuard().catch(() => {});
})();
