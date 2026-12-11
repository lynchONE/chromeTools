const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

async function test() {
  const extension = path.resolve(__dirname, "..");
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "quiet-play-github-"));
  const fixtureRepos = new Set(["sample/first", "sample/second", "sample/verify", "sample/keep", "sample-org/temporary"]);
  const calls = [];
  const profileUrl = "https://github.com/sample?tab=repositories";
  const orgUrl = "https://github.com/orgs/sample-org/repositories";
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      headless: true,
      args: [
        `--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
        "--no-proxy-server", "--host-resolver-rules=MAP github.com ~NOTFOUND, MAP api.github.com ~NOTFOUND"
      ]
    });
    context.setDefaultTimeout(15000);
    await context.addCookies([{ url: "https://github.com/", name: "mock-login", value: "fixture-session", httpOnly: true }]);
    await context.route("https://api.github.com/**", route => {
      calls.push({ api: route.request().url() });
      return route.abort();
    });
    await context.route("https://github.com/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      let body = `<main><a href="/sample/ignored">仓库列表之外的链接</a>`;
      const [, repo] = /^\/(sample\/[^/]+)\/settings$/.exec(url.pathname) || [];
      if (request.method() === "POST" && repo) {
        const loggedIn = /(?:^|; )mock-login=fixture-session/.test(await request.headerValue("cookie") || "");
        calls.push({ name: repo, loggedIn, value: new URLSearchParams(request.postData()).get("verify") });
        assert.equal(await request.headerValue("authorization"), null);
        if (!loggedIn) return route.fulfill({ status: 403 });
        if (repo === "sample/verify") {
          return fixtureRedirect(route, "/sessions/sudo");
        }
        assert.ok(fixtureRepos.delete(repo));
        return fixtureRedirect(route, `/sample?tab=repositories&removed=${repo}`);
      }
      if (repo && fixtureRepos.has(repo)) {
        body += repo === "sample/second"
          ? "<h1>Repository settings</h1><p>Deletion disabled.</p>"
          : deletePage(repo === "sample/keep" ? "sample/different-repository" : repo, repo !== "sample/verify");
      } else if (url.pathname === "/sessions/sudo") {
        body += '<h1>Confirm access</h1><form action="/fixture-verified"><button type="submit">模拟通过 GitHub 验证</button></form>';
      } else if (url.pathname === "/fixture-verified") {
        assert.ok(fixtureRepos.delete("sample/verify"));
        return fixtureRedirect(route, "/sample?tab=repositories&removed=sample/verify");
      } else if (url.pathname === "/sample" && url.searchParams.get("tab") === "repositories") {
        const removed = url.searchParams.get("removed");
        if (removed) body += `<div class="flash" role="alert">Your repository "${removed}" was successfully deleted.</div>`;
        const rows = [...fixtureRepos].filter(name => name.startsWith("sample/"));
        body += `<div id="user-repositories-list"><ul>${rows.map(profileRow).join("")}
          ${profileRow("other/ignore")}</ul></div>`;
      } else if (url.href === orgUrl) {
        body += `<react-app app-name="org-repos-list"><ul data-listview-component="items-list">
          <li><div data-listview-item-title-container><h3><a href="/sample-org/temporary">temporary</a></h3></div></li>
          </ul></react-app>`;
      }
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: `${body}</main>` });
    });

    const page = context.pages()[0];
    await page.goto(profileUrl);
    const first = page.getByRole("checkbox", { name: "选择仓库 sample/first" });
    const second = page.getByRole("checkbox", { name: "选择仓库 sample/second" });
    const all = page.getByRole("checkbox", { name: "全选本页" });
    const open = page.getByRole("button", { name: "批量删除…" });
    await first.waitFor();
    assert.equal(await page.getByRole("checkbox").count(), 5);
    assert.equal(await open.isDisabled(), true);
    await all.check();
    await page.getByText("已选 4 个仓库").waitFor();
    await page.locator('li:has(a[href="/sample/keep"])').evaluate(row => { row.hidden = true; });
    await page.getByText("已选 3 个仓库").waitFor();
    await page.locator('li:has(a[href="/sample/keep"])').evaluate(row => { row.hidden = false; });
    await page.getByRole("checkbox", { name: "选择仓库 sample/keep" }).waitFor();
    await all.check();
    await all.uncheck();
    await first.check();
    await second.check();
    await page.getByRole("checkbox", { name: "选择仓库 sample/verify" }).check();
    await page.getByRole("checkbox", { name: "选择仓库 sample/keep" }).check();
    await page.getByText("已选 4 个仓库").waitFor();
    await second.uncheck();
    assert.equal(await all.evaluate(input => input.indeterminate), true);
    await second.check();

    const [cancelled] = await Promise.all([context.waitForEvent("page"), open.click()]);
    await cancelled.getByRole("button", { name: "确认删除 4 个仓库" }).waitFor();
    assert.deepEqual(await cancelled.locator("li code").allTextContents(), ["sample/first", "sample/verify", "sample/keep", "sample/second"]);
    await Promise.all([cancelled.waitForEvent("close"), cancelled.getByRole("button", { name: "返回仓库列表" }).click()]);
    assert.deepEqual(calls, []);

    const [review] = await Promise.all([context.waitForEvent("page"), open.click()]);
    assert.deepEqual(calls, []);
    assert.equal(await review.locator("input").count(), 0);
    const [work] = await Promise.all([
      context.waitForEvent("page"), review.getByRole("button", { name: "确认删除 4 个仓库" }).click()
    ]);
    await review.getByRole("button", { name: "验证后继续" }).waitFor().catch(async error => {
      throw new Error(`Review: ${await review.locator("main").innerText()}; tab: ${work.url()}; requests: ${JSON.stringify(calls)}`, { cause: error });
    });
    assert.equal(await review.locator("li").filter({ hasText: "sample/first" }).locator("span").innerText(), "已删除");
    assert.equal(work.url(), "https://github.com/sessions/sudo");
    assert.ok(fixtureRepos.has("sample/verify"));
    await work.getByRole("button", { name: "模拟通过 GitHub 验证" }).click();
    await work.getByText(/was successfully deleted/).waitFor();
    await review.getByRole("button", { name: "验证后继续" }).click();
    await review.getByText("已删除 2 个仓库，2 个未确认删除。").waitFor();
    assert.equal(await review.getByText("设置页未提供可用的删除按钮，请检查仓库权限及组织策略").count(), 1);
    assert.equal(await review.getByText("插件未能核对 GitHub 弹窗中的仓库名，未提交删除").count(), 1);
    assert.deepEqual(calls, [
      { name: "sample/first", loggedIn: true, value: "sample/first" },
      { name: "sample/verify", loggedIn: true, value: "sample/verify" }
    ]);
    assert.deepEqual([...fixtureRepos], ["sample/second", "sample/keep", "sample-org/temporary"]);
    await Promise.all([review.waitForEvent("close"), review.getByRole("button", { name: "返回仓库列表" }).click()]);
    await first.waitFor({ state: "detached" });
    await second.waitFor();

    await page.goto(orgUrl);
    await page.getByRole("checkbox", { name: "选择仓库 sample-org/temporary" }).check();
    await page.getByText("已选 1 个仓库").waitFor();
    await page.evaluate(() => {
      history.pushState({}, "", "/sample-org/temporary/actions");
      document.dispatchEvent(new Event("turbo:render"));
    });
    await open.waitFor({ state: "detached" });
    assert.equal(calls.length, 2);
  } finally {
    await context?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

function profileRow(name) {
  return `<li><h3><a href="/${name}" itemprop="name codeRepository">${name.split("/")[1]}</a></h3></li>`;
}

function fixtureRedirect(route, path) {
  return route.fulfill({
    contentType: "text/html",
    body: `<script>location.replace(${JSON.stringify(path)})</script>`
  });
}

function deletePage(name, identifiedDialog) {
  if (identifiedDialog) {
    return `<h1>Repository settings</h1><h2>Danger Zone</h2>
      <button id="dialog-show-repo-delete-menu-dialog" type="button">Delete this repository</button>
      <dialog id="repo-delete-menu-dialog">
        <form method="post">
          <div id="verification" hidden>
            <label for="verification_field">To confirm, type "<div>${name}</div>" in the box below</label>
            <input id="verification_field" name="verification_field" type="text" data-repo-nwo="${name}">
          </div>
          <button id="repo-delete-proceed-button" type="button">I want to delete this repository</button>
        </form>
      </dialog>
      <script>
        const get = id => document.getElementById(id);
        get('dialog-show-repo-delete-menu-dialog').onclick = () => get('repo-delete-menu-dialog').showModal();
        const proceed = get('repo-delete-proceed-button');
        let step = 0;
        proceed.onclick = event => {
          if (step === 2) return;
          event.preventDefault();
          if (step++ === 0) {
            proceed.textContent = 'I have read and understand these effects';
          } else {
            get('verification').hidden = false;
            proceed.textContent = 'Delete this repository';
            proceed.type = 'submit';
            proceed.disabled = true;
          }
        };
        document.addEventListener('focus', event => {
          const input = event.target;
          if (input.id !== 'verification_field') return;
          // Model the background tab where GitHub has not received the initial focus.
          if (event.isTrusted) return;
          input.addEventListener('input', function validate() {
            proceed.disabled = input.value !== input.dataset.repoNwo;
            if (proceed.disabled) return;
            const verify = document.createElement('input');
            verify.type = 'hidden';
            verify.name = 'verify';
            verify.value = input.dataset.repoNwo;
            input.form.append(verify);
          }, { once: true });
        }, true);
      </script>`;
  }
  return `<h1>Repository settings</h1><h2>Danger Zone</h2>
    <button id="start">Delete this repository</button>
    <dialog id="steps">
      <button id="want">I want to delete this repository</button>
      <button id="read" hidden>I have read and understand these effects</button>
      <form id="confirm" method="post" hidden>
        <label>To confirm, type “${name}” in the box below <input name="verify" type="text"></label>
        <button id="submit" disabled>Delete this repository</button>
      </form>
    </dialog>
    <script>
      const get = id => document.getElementById(id);
      get('start').onclick = () => get('steps').showModal();
      get('want').onclick = () => { get('want').hidden = true; get('read').hidden = false; };
      get('read').onclick = () => { get('read').hidden = true; get('confirm').hidden = false; };
      get('confirm').addEventListener('input', event => { get('submit').disabled = event.target.value !== ${JSON.stringify(name)}; });
    </script>`;
}

test().then(() => console.log("GitHub 仓库批量删除回归验证通过"), error => {
  console.error(error);
  process.exitCode = 1;
});
