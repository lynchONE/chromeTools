const adHiding = (() => {
  const marker = "data-quiet-play-ad";
  const adStyle = document.createElement("style");
  adStyle.textContent = `
    .adsbygoogle,
    [data-ad-slot],
    [data-ad-zone],
    [data-ad-placement],
    .ad-banner,
    .ad-overlay,
    .ad-container,
    .advertisement,
    [${marker}] {
      display: none !important;
    }
  `;
  let observer = null;

  function markAd(element) {
    const url = safeParseUrl(element.href || element.src || "", document.baseURI);
    const isAd = url && adDomains.some(domain =>
      url.hostname === domain || url.hostname.endsWith("." + domain)
    );
    element.toggleAttribute(marker, Boolean(isAd));
  }

  function scan(root) {
    if (root.nodeType === Node.ELEMENT_NODE && root.matches("a[href], iframe[src]")) {
      markAd(root);
    }
    root.querySelectorAll?.("a[href], iframe[src]").forEach(markAd);
  }

  function attachStyle() {
    if (!adStyle.isConnected && document.documentElement) {
      document.documentElement.appendChild(adStyle);
    }
  }

  return {
    setEnabled(enabled) {
      if (enabled === Boolean(observer)) {
        return;
      }
      if (!enabled) {
        observer.disconnect();
        observer = null;
        adStyle.remove();
        document.querySelectorAll(`[${marker}]`).forEach(element =>
          element.removeAttribute(marker)
        );
        return;
      }

      observer = new MutationObserver(records => {
        attachStyle();
        for (const record of records) {
          if (record.type === "attributes") {
            markAd(record.target);
          } else {
            record.addedNodes.forEach(scan);
          }
        }
      });
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href", "src"]
      });
      attachStyle();
      scan(document);
    }
  };
})();
