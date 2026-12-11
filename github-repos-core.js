const githubRepos = (() => {
  const ownerPattern = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
  const namePattern = /^(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i;

  function listRoute(url) {
    if (url.origin !== "https://github.com") return null;
    const [, profile] = /^\/([^/]+)\/?$/.exec(url.pathname) || [];
    if (ownerPattern.test(profile || "") && url.searchParams.get("tab") === "repositories") {
      return { owner: profile, organization: false };
    }
    const [, organization] = /^\/orgs\/([^/]+)\/repositories\/?$/.exec(url.pathname) || [];
    return ownerPattern.test(organization || "") ? { owner: organization, organization: true } : null;
  }

  function repoName(fullName, owner) {
    if (typeof fullName !== "string") return false;
    const parts = fullName.split("/");
    return parts.length === 2 && ownerPattern.test(parts[0]) &&
      parts[0].toLowerCase() === owner.toLowerCase() && namePattern.test(parts[1]);
  }

  return {
    listRoute, repoName, batchPrefix: "quiet-play:github-repos-batch:",
    reviewPage: "github-repos-review.html",
    settingsUrl: name => `https://github.com/${name}/settings`
  };
})();
