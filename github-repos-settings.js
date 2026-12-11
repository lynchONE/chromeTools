(() => {
  const dialogs = "#repo-delete-menu-dialog, dialog[open], [role=dialog], [role=alertdialog]";
  const deleteLabel = /^(?:delete this repository|删除仓库|删除此仓库|删除此存储库)$/i;
  const proceedId = "repo-delete-proceed-button";
  let submitted = false;

  function visible(node) {
    return node.getClientRects().length && getComputedStyle(node).visibility === "visible" &&
      !node.closest('[hidden], [inert], [aria-hidden="true"]');
  }

  function button(scope, label, inDialog) {
    const matches = [...scope.querySelectorAll('button, input[type="submit"], [role=button], summary')]
      .filter(node => Boolean(node.closest(dialogs)) === inDialog && visible(node) &&
        [node.getAttribute("aria-label"), node.innerText, node.value].some(text => label.test(text?.trim() || "")));
    return matches.length === 1 ? matches[0] : null;
  }

  function enabled(node) {
    return node && !node.matches(':disabled, [aria-disabled="true"]');
  }

  function authenticating() {
    if (/^\/(?:login|session|sessions|sudo|two-factor)(?:\/|$)|^\/orgs\/[^/]+\/sso(?:\/|$)/i.test(location.pathname)) {
      return true;
    }
    return [...document.querySelectorAll('h1, h2, [role=heading]')].some(heading => visible(heading) &&
      /^(?:confirm (?:access|your password|password to continue)|verify your identity|two-factor authentication|single sign-on)$/i
        .test(heading.textContent.trim()));
  }

  function onSettings(name) {
    const actual = location.origin + location.pathname.replace(/\/$/, "");
    const pageRepo = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]')?.content;
    return actual.toLowerCase() === githubRepos.settingsUrl(name).toLowerCase() &&
      (!pageRepo || pageRepo.toLowerCase() === name.toLowerCase());
  }

  function confirmation(name) {
    const dialog = document.getElementById("repo-delete-menu-dialog");
    const nativeInput = dialog?.querySelector("input#verification_field[data-repo-nwo]");
    if (nativeInput && visible(nativeInput)) {
      const { repoNwo } = nativeInput.dataset;
      if (repoNwo.toLowerCase() !== name.toLowerCase()) return null;
      return { input: nativeInput, expected: repoNwo, action: dialog.querySelector(`button#${proceedId}, input#${proceedId}[type=submit]`) };
    }
    const matches = [];
    for (const input of document.querySelectorAll('input[type="text"], input:not([type])')) {
      const dialog = input.closest(dialogs);
      if (!dialog || !visible(input)) continue;
      const prompt = /to confirm,?\s+type\s+["“'‘]?([\w.-]+\/[\w.-]+)["”'’]?\s+in the box below/i.exec(dialog.innerText);
      if (prompt?.[1].toLowerCase() === name.toLowerCase()) matches.push({ input, expected: prompt[1] });
    }
    if (matches.length !== 1) return null;
    const [{ input, expected }] = matches;
    return { input, expected, action: button(input.closest(dialogs), deleteLabel, true) };
  }

  async function waitForControl(name, find, failure) {
    const deadline = Date.now() + 4000;
    do {
      if (authenticating()) return { state: "auth" };
      if (!onSettings(name)) return { state: "wrong-page" };
      const control = find();
      if (control) return { control };
      await new Promise(resolve => setTimeout(resolve, 125));
    } while (Date.now() < deadline);
    return { state: failure };
  }

  async function prepare(name) {
    const start = await waitForControl(name, () => {
      const action = document.getElementById("dialog-show-repo-delete-menu-dialog") || button(document, deleteLabel, false);
      return enabled(action) && visible(action) ? action : null;
    }, "no-entry");
    if (!start.control) return start.state;
    start.control.click();

    const steps = [
      /^i want to delete this repository$/i,
      /^i(?: have|['’]ve) read and understand these effects$/i
    ];
    let previousText;
    for (const label of steps) {
      const step = await waitForControl(name, () => {
        const final = confirmation(name);
        if (final) return final;
        const dialog = document.getElementById("repo-delete-menu-dialog");
        const proceed = dialog?.querySelector(`button#${proceedId}`);
        const text = proceed?.textContent.trim();
        if (enabled(proceed) && visible(proceed) && text && text !== previousText &&
            !deleteLabel.test(text) && (label.test(text) || proceed.type === "button") &&
            ![...dialog.querySelectorAll("input#verification_field")].some(visible)) return proceed;
        const control = button(document, label, true);
        return enabled(control) ? control : null;
      }, "no-warning");
      if (!step.control) return step.state;
      if (step.control.input) break;
      previousText = step.control.textContent.trim();
      step.control.click();
    }
    const final = await waitForControl(name, () => confirmation(name), "no-verification");
    if (!final.control) return final.state;
    const { input, expected } = final.control;
    // GitHub installs its input handler when the verification field receives focus.
    input.focus({ preventScroll: true });
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, expected);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    // An inactive Chrome tab can set activeElement before delivering native focus.
    // Let GitHub register and run its own validator before waiting for the button.
    if (input.value === expected && final.control.action?.matches(":disabled")) {
      input.dispatchEvent(new FocusEvent("focus", { composed: true }));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const ready = await waitForControl(name, () => {
      const current = confirmation(name);
      return current && current.input.value === current.expected && enabled(current.action) && visible(current.action)
        ? current.action : null;
    }, "no-submit");
    return ready.control ? "ready" : ready.state;
  }

  function inspect(name) {
    if (authenticating()) return "auth";
    for (const banner of document.querySelectorAll('.flash, [role=alert], #js-flash-container')) {
      const match = /your repository\s+["“'‘]?([\w.-]+\/[\w.-]+)["”'’]?\s+was successfully deleted/i.exec(banner.textContent);
      if (visible(banner) && match?.[1].toLowerCase() === name.toLowerCase()) return "deleted";
    }
    return "pending";
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!sender.url?.startsWith(chrome.runtime.getURL(`${githubRepos.reviewPage}?`)) ||
        message?.type !== "quiet-play:github-repos-settings" || typeof message.name !== "string" ||
        !githubRepos.repoName(message.name, message.name.split("/")[0])) return;
    const { name, step } = message;
    if (step === "inspect") {
      respond({ state: inspect(name) });
    } else if (step === "prepare") {
      prepare(name).then(state => respond({ state }), () => respond({ state: "no-bridge" }));
      return true;
    } else if (step === "submit") {
      if (authenticating()) return respond({ state: "auth" });
      const final = !submitted && onSettings(name) && confirmation(name);
      if (!final || final.input.value !== final.expected || !enabled(final.action) || !visible(final.action)) {
        return respond({ state: "no-submit" });
      }
      submitted = true;
      respond({ state: "submitted" });
      final.action.click();
    }
  });
})();
