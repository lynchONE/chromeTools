const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const repo = path.resolve(__dirname, '..');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiet-play-image-'));
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>Capture fixture</title><style>html,body{margin:0;height:100%;background:rgb(200,50,30)}#green{position:absolute;left:50%;top:0;right:0;bottom:0;background:rgb(24,150,85)}</style><div id="green"></div>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const context = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true,
    args: ['--enable-unsafe-extension-debugging', '--disable-extensions-except=' + repo, '--load-extension=' + repo],
    viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2
  });
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const uploads = [];
  let googleChallenge = false;
  let slowBing = false;
  const thumb = 'https://images.example/thumbnail.png';
  await context.route('https://images.example/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#55876c"/></svg>' }));
  await context.route('https://source.example/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Source page</title>Image source' }));
  await context.route(/^https:\/\/(?:www\.bing\.com|www\.google\.com|yandex\.com|lens\.google\.com|saucenao\.com)\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST') {
      uploads.push({ host: url.hostname, data: request.postDataBuffer(), contentType: request.headers()['content-type'] });
      if (url.hostname === 'lens.google.com') { await route.fulfill({ status: 303, headers: { location: 'https://www.google.com/search?fixture=google' } }); return; }
      if (url.hostname === 'yandex.com') { await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ blocks: [{ params: { cbirId: 'test/image', originalImageUrl: 'https://images.example/query.jpg' } }] }) }); return; }
      if (url.hostname === 'www.bing.com') { await route.fulfill({ body: 'ok' }); return; }
    }
    let html = '';
    if (url.hostname === 'www.bing.com') {
      html = url.pathname.endsWith('/search')
        ? ['shared?utm_source=bing', 'bing'].map(key => `<div class="b_algo"><h2><a href="https://source.example/${key}">Fixture ${key}</a></h2><img src="${thumb}"></div>`).join('')
        : slowBing ? '<p>Loading</p>' : `<button id="sb_sbi">Image search</button><input type="file" id="sb_fileinput"><script>document.querySelector('input').addEventListener('change',async e=>{await fetch('/fixture-upload',{method:'POST',body:e.target.files[0]});location.href='/images/search?fixture=bing';});</script>`;
    } else if (url.hostname === 'www.google.com') {
      html = googleChallenge ? '<noscript><a href="/httpservice/retry/enablejs">Enable JavaScript</a></noscript>'
        : ['shared?utm_source=google', 'google'].map(key => `<a href="https://source.example/${key}"><img src="${thumb}"><span>Fixture ${key}</span></a>`).join('') + '<a href="javascript:alert(1)"><img src="https://images.example/thumbnail.png">Unsafe</a>';
    } else if (url.hostname === 'yandex.com') {
      html = ['shared?utm_source=yandex', 'yandex'].map(key => `<div class="CbirSites-Item"><div class="CbirSites-ItemTitle"><a href="https://source.example/${key}">Fixture ${key}</a></div><img src="${thumb}"></div>`).join('');
    } else if (url.hostname === 'saucenao.com') {
      html = ['shared?utm_source=saucenao', 'saucenao'].map(key => `<div class="result"><div class="resulttitle">Fixture ${key}</div><div class="resultsimilarityinfo">96.2%</div><div class="resultcontentcolumn"><a href="https://source.example/${key}">Original</a></div><div class="resultimage"><img src="${thumb}"></div></div>`).join('');
    }
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fixture results</title>' + html });
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const id = worker.url().split('/')[2];
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    const browserCdp = await context.browser().newBrowserCDPSession();
    const sourceTarget = (await browserCdp.send('Target.getTargets', { filter: [{ type: 'tab', exclude: false }] })).targetInfos.find(t => t.url === page.url());
    await browserCdp.send('Extensions.triggerAction', { id, targetId: sourceTarget.targetId });
    let target;
    for (let i = 0; i < 30; i++) {
      target = (await browserCdp.send('Target.getTargets')).targetInfos.find(t => t.url === `chrome-extension://${id}/popup.html`);
      if (target) break;
      await page.waitForTimeout(100);
    }
    assert.ok(target, 'The extension action did not open its popup');
    const { sessionId } = await browserCdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
    const pending = new Map();
    let seq = 0;
    browserCdp.on('Target.receivedMessageFromTarget', event => {
      if (event.sessionId !== sessionId) return;
      const message = JSON.parse(event.message);
      const callback = pending.get(message.id);
      if (callback) { pending.delete(message.id); callback(message); }
    });
    async function popupEval(expression) {
      const requestId = ++seq;
      const response = new Promise(resolve => pending.set(requestId, resolve));
      await browserCdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: requestId, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }) });
      const message = await response;
      if (message.error) throw new Error(message.error.message);
      if (message.result.exceptionDetails) {
        const { exception, text } = message.result.exceptionDetails;
        throw new Error(exception?.description || text);
      }
      return message.result.result.value;
    }
    const captureButton = '[data-action="image-search"]';
    const captureReady = await popupEval(`(async () => {
      for (let attempt = 0; attempt < 300; attempt++) {
        if (document.querySelector(${JSON.stringify(captureButton)})?.disabled === false) return true;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return false;
    })()`);
    assert.ok(captureReady, 'The screenshot button did not become available');
    const previewOpened = context.waitForEvent('page', { predicate: candidate => candidate !== page });
    await popupEval(`document.querySelector(${JSON.stringify(captureButton)}).click(); true`);
    const preview = await previewOpened;
    await preview.waitForURL(`chrome-extension://${id}/image-search.html#*`);
    await preview.locator('#frame').waitFor({ state: 'visible' });
    console.log('PASS actual toolbar action, activeTab screenshot and local preview');
    assert.equal(uploads.length, 0, 'Capture uploaded without a search action');
    assert.ok(await preview.locator('#capture').evaluate(img => img.naturalWidth >= 1280));
    const rect = await preview.locator('#frame').boundingBox();
    const drag = async (x1, y1, x2, y2) => {
      await preview.mouse.move(rect.x + rect.width * x1, rect.y + rect.height * y1);
      await preview.mouse.down();
      await preview.mouse.move(rect.x + rect.width * x2, rect.y + rect.height * y2, { steps: 8 });
      await preview.mouse.up();
    };
    // Reverse-direction drag, high-DPI crop, and an explicit drag-to-move.
    await drag(.9, .6, .6, .2);
    assert.equal(await preview.locator('#preview').isVisible(), true);
    const dimensions = await preview.locator('#dimensions').innerText();
    await drag(.75, .4, .78, .42);
    assert.equal(await preview.locator('#dimensions').innerText(), dimensions);
    const corner = await preview.locator('[data-corner="se"]').boundingBox();
    await preview.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
    await preview.mouse.down();
    await preview.mouse.move(corner.x + corner.width / 2 - 30, corner.y + corner.height / 2 - 25, { steps: 5 });
    await preview.mouse.up();
    assert.notEqual(await preview.locator('#dimensions').innerText(), dimensions);
    const cropDetails = await preview.locator('#preview').evaluate(async img => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
      return { width: canvas.width, height: canvas.height, pixels: [ctx.getImageData(0,0,1,1).data,ctx.getImageData(canvas.width-1,canvas.height-1,1,1).data].map(p=>Array.from(p)) };
    });
    assert.ok(cropDetails.width > 300 && cropDetails.height > 300);
    for (const pixel of cropDetails.pixels) {
      assert.ok(Math.abs(pixel[0] - 24) < 8 && Math.abs(pixel[1] - 150) < 8 && Math.abs(pixel[2] - 85) < 8, 'Crop contains content outside the selected green region');
    }
    const downloadEvent = preview.waitForEvent('download');
    await preview.locator('#save').click();
    const download = await downloadEvent;
    await download.saveAs(path.join(dir, 'crop.png'));
    assert.match(download.suggestedFilename(), /\.png$/);
    await preview.screenshot({ path: path.join(dir, 'image-search.png') });
    console.log('PASS reverse drag, moving, resizing, high-DPI pixel boundaries, PNG save and no early upload');

    await preview.locator('#all').click();
    assert.equal(await preview.locator('#engines input:checked').count(), 4);
    assert.equal(await preview.locator('#engines input[value="baidu"]').count(), 0);
    const tabCount = context.pages().length;
    const previewUrl = preview.url();
    await preview.locator('#search').click();
    await preview.waitForFunction(() => !document.querySelector('#search').disabled, { timeout: 15000 });
    assert.deepEqual(uploads.map(item => item.host).sort(), ['www.bing.com','saucenao.com','lens.google.com','yandex.com'].sort());
    const google = uploads.find(item => item.host === 'lens.google.com');
    assert.match(google.contentType, /multipart\/form-data/);
    assert.ok(google.data.includes(Buffer.from('name="encoded_image"')));
    const rawUpload = uploads.find(item => item.host === 'www.bing.com').data;
    for (const upload of uploads) assert.ok(upload.data.includes(rawUpload), 'Platforms did not receive the same crop');
    const stored = await worker.evaluate(() => chrome.storage.local.get('quiet-play:image-engines'));
    assert.equal(stored['quiet-play:image-engines'].length, 4);
    assert.equal(context.pages().length, tabCount, 'Search opened additional tabs');
    assert.equal(preview.url(), previewUrl, 'Search navigated away from the preview');
    assert.equal(await preview.locator('.result-card').count(), 5, 'Expected cross-engine deduplication');
    assert.equal(await preview.locator('iframe.search-worker').count(), 0);
    assert.equal(await preview.locator('.result-card[href^="javascript:"]').count(), 0);
    await preview.screenshot({ path: path.join(dir, 'results.png') });
    await preview.getByRole('button', { name: 'Google Lens · 2', exact: true }).click();
    assert.equal(await preview.locator('.result-card').count(), 2);
    await preview.getByRole('button', { name: '全部', exact: true }).click();
    console.log('PASS inline four-engine results, same crop, deduplication, filtering and no new tabs');

    const delivery = await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const jobKey = 'quiet-play:image:security-test';
      const ownerKey = 'quiet-play:image:owner:' + tab.id;
      const expires = Date.now() + 60000;
      await chrome.storage.session.set({ [jobKey]: { dataUrl: 'test-crop', owner: tab.id, engines: ['bing'], expires }, [ownerKey]: { id: 'security-test', expires } });
      const allowed = await imageFrameTask({ tab, frameId: 100, url: 'https://www.bing.com/images' });
      const rejected = await Promise.all([
        imageFrameTask({ tab, frameId: 0, url: 'https://www.bing.com/images' }),
        imageFrameTask({ tab, frameId: 101, url: 'https://attacker.example/images' }),
        imageFrameTask({ tab, frameId: 102, url: 'https://www.bing.com/unrelated' }),
        imageFrameTask({ tab: { id: -1 }, frameId: 100, url: 'https://www.bing.com/images' }),
        takeImageCapture({ tab, frameId: 0, url: 'https://attacker.example/' })
      ]);
      await chrome.storage.session.set({ [jobKey]: { dataUrl: 'test-crop', owner: tab.id, engines: ['bing'], expires: 0 } });
      rejected.push(await imageFrameTask({ tab, frameId: 100, url: 'https://www.bing.com/images' }));
      await cancelImageSearch(tab.id);
      return { allowed: allowed?.dataUrl, rejected };
    });
    assert.equal(delivery.allowed, 'test-crop');
    assert.deepEqual(delivery.rejected, [null, null, null, null, null, null]);
    await page.waitForTimeout(200);
    const session = await worker.evaluate(() => chrome.storage.session.get(null));
    assert.equal(Object.keys(session).filter(key => key.startsWith('quiet-play:image:')).length, 0);
    console.log('PASS restricted delivery and session cleanup after handoff');
    googleChallenge = true;
    for (const input of await preview.locator('#engines input').all()) await input.setChecked(await input.inputValue() === 'google');
    await preview.locator('#search').click();
    await preview.waitForFunction(() => !document.querySelector('#search').disabled);
    assert.match(await preview.locator('#engine-states').innerText(), /验证/);
    assert.equal(await preview.locator('.result-card').count(), 0);
    assert.equal(context.pages().length, tabCount);
    console.log('PASS Google JavaScript verification is reported, without opening a page');
    slowBing = true;
    for (const input of await preview.locator('#engines input').all()) await input.setChecked(await input.inputValue() === 'bing');
    await preview.locator('#search').click();
    await preview.locator('iframe.search-worker').waitFor({ state: 'attached' });
    await preview.locator('#stop-search').click();
    await preview.waitForFunction(() => !document.querySelector('#search').disabled);
    assert.equal(await preview.locator('iframe.search-worker').count(), 0);
    assert.match(await preview.locator('#engine-states').innerText(), /已停止/);
    assert.equal(context.pages().length, tabCount);
    console.log('PASS cancellation removes workers and cannot append stale results');
    await preview.bringToFront();
    await preview.keyboard.press('Escape');
    await preview.keyboard.press('Escape');
    assert.equal(await preview.locator('#preview').isVisible(), false);
    assert.equal(await preview.locator('#search').isDisabled(), true);
    await preview.locator('#whole').click();
    assert.equal(await preview.locator('#preview').isVisible(), true);
    await preview.reload();
    await preview.getByText('截图已失效', { exact: false }).waitFor();
    assert.equal(await preview.locator('#search').isDisabled(), true);
    assert.deepEqual(errors, []);
    console.log('PASS cancel, full-frame selection and expired preview');
    console.log('ALL IMAGE SEARCH CHECKS PASSED', dir);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
