// REAL leak test: the patched SDK bundle in a headless browser, with a fake
// WebSocket and a local fake server. Every channel must actually produce data
// (a step that captures nothing fails), and none may leak any secret.
//
// Steps (from the repo root):
//   1. yarn install --frozen-lockfile
//   2. bash scripts/public-files.sh      # must print "patched ...index.min.js"
//   3. In a temp folder outside the repo:
//        npm i playwright && npx playwright install chromium
//   4. PLAYWRIGHT=<temp>/node_modules/playwright/index.mjs \
//        node smoke-test/privacy-browser.mjs
//      (Set CHROMIUM_PATH to use an existing Chrome/Chromium binary.)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sdkDir = path.join(root, 'public', 'page-spy');
assert.ok(
  fs
    .readFileSync(path.join(sdkDir, 'index.min.js'), 'utf8')
    .startsWith('/*page-spy-privacy:start*/'),
  'run scripts/public-files.sh first',
);
assert.ok(process.env.PLAYWRIGHT, 'set PLAYWRIGHT to playwright/index.mjs');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT).href);

const JWT =
  'eyJhbGciOiJGQUtFIn0.eyJzdWIiOiJmYWtlLXVzZXIifQ.ZmFrZS1zaWduYXR1cmU';
const PASS = 'fake-pass-9137';
const BIG = 50 * 1024 * 1024;
const outbound = []; // every URL and body the page sent, as text

const page_ = `<!doctype html><title>leak</title>
<input type="password" id="pw" value="${PASS}">
<script src="/page-spy/index.min.js"></script>`;

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    const send = (body, type = 'application/json') => {
      res.writeHead(200, { 'content-type': type });
      res.end(body);
    };
    const json = (data) =>
      send(JSON.stringify({ code: 'success', success: true, data }));
    if (url.pathname === '/') return send(page_, 'text/html');
    if (url.pathname.startsWith('/page-spy/')) {
      const file = path.join(sdkDir, path.basename(url.pathname));
      return fs.existsSync(file)
        ? send(fs.readFileSync(file), 'text/javascript')
        : (res.writeHead(404), res.end());
    }
    if (url.pathname === '/api/v1/privacy-policy') return json({ version: 2 });
    if (url.pathname === '/api/v1/room/create') {
      outbound.push(req.url);
      return json({ address: 'room1', name: url.searchParams.get('name') });
    }
    if (url.pathname === '/api/v1/log/upload') {
      outbound.push(req.url);
      const raw = Buffer.concat(chunks).toString('utf8');
      const items = JSON.parse(
        raw.slice(raw.indexOf('[{'), raw.lastIndexOf('}]') + 2),
      );
      for (const item of items) {
        outbound.push(
          typeof item.data === 'string'
            ? zlib
                .inflateSync(Buffer.from(item.data, 'latin1'))
                .toString('utf8')
            : JSON.stringify(item.data),
        );
      }
      return json({});
    }
    // Endpoints the page calls: they echo secrets back.
    if (url.pathname === '/big')
      return send(JSON.stringify({ rows: 'a '.repeat(BIG / 2) }));
    if (url.pathname === '/blob') {
      return send(
        JSON.stringify({ password: PASS }),
        url.searchParams.get('type'),
      );
    }
    if (url.pathname === '/sse') {
      return send(`data: {"token":"${PASS}"}\n\n`, 'text/event-stream');
    }
    return send(JSON.stringify({ password: PASS, note: JWT }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const host = `127.0.0.1:${server.address().port}`;

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : {},
);
const page = await browser.newPage();
page.on('pageerror', (error) => console.log('page error:', error.message));
await page.addInitScript(() => {
  window.__sent = [];
  const self = { address: 'me', userId: 'Client', name: 'c' };
  const debug = { address: 'dbg', userId: 'Debugger', name: 'd' };
  window.WebSocket = class extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      window.__socket = this;
      setTimeout(() => {
        this.readyState = 1;
        this.emit('open', new Event('open'));
        this.server({
          type: 'connect',
          content: { selfConnection: self, roomConnections: [self] },
        });
        this.server({ type: 'join', content: { connection: debug } });
      }, 50);
    }
    emit(name, event) {
      this.dispatchEvent(event);
      this['on' + name]?.(event);
    }
    server(frame) {
      this.emit(
        'message',
        new MessageEvent('message', { data: JSON.stringify(frame) }),
      );
    }
    send(data) {
      window.__sent.push(String(data));
    }
    close() {
      this.readyState = 3;
    }
  };
  // A panel request.
  window.__ask = (type, data) =>
    window.__socket.server({
      type: 'message',
      content: { data: { type, data }, from: debug, to: self },
    });
});

await page.goto(`http://${host}/?access_token=${PASS}`);
await page.evaluate((api) => {
  document.title = 'leak password=fake-pass-9137';
  window.$pageSpy = new PageSpy({
    api,
    clientOrigin: location.origin,
    project: 'leak',
    title: 'leak',
    enableSSL: false,
  });
}, host);
await page.waitForFunction(
  () => window.__socket?.readyState === 1 && window.PageSpyClientLogs,
);

await page.evaluate(
  async ({ JWT, PASS }) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    window.__getterHits = { password: 0, note: 0 };
    class Account {
      get password() {
        window.__getterHits.password += 1;
        return PASS;
      }
      get note() {
        window.__getterHits.note += 1;
        return JWT;
      }
    }
    window.__own = {
      user: { password: PASS, note: JWT },
      account: new Account(),
    };
    console.log(window.__own.user);
    console.log(window.__own.account);
    console.log(`password=${PASS} ${JWT}`);
    console.log('token:', PASS);
    console.log('auth.token=', { value: PASS });
    console.log('user %s otp: %s', 'ali', PASS);
    console.error(new Error(`bad token ${JWT}`));
    setTimeout(() => {
      throw new Error(`uncaught ${JWT}`);
    });
    Promise.reject(new Error(`rejected password=${PASS}`));

    localStorage.setItem('token', PASS);
    localStorage.setItem('user', JSON.stringify(window.__own.user));
    sessionStorage.setItem('password', PASS);
    document.cookie = `access_token=${PASS}`;
    await new Promise((resolve) => {
      const open = indexedDB.open('leak');
      open.onupgradeneeded = () =>
        open.result.createObjectStore('s', { keyPath: 'k' });
      open.onsuccess = () => {
        const tx = open.result.transaction('s', 'readwrite');
        tx.objectStore('s').put({ k: 1, password: PASS, note: JWT });
        tx.oncomplete = resolve;
      };
    });

    const headers = { Authorization: `Bearer ${JWT}`, 'X-Api-Key': PASS };
    const form = new FormData();
    form.append('password', PASS);
    const bodies = [
      JSON.stringify({ password: PASS }),
      new URLSearchParams({ password: PASS }),
      form,
      new Blob([JSON.stringify({ password: PASS })]),
      new TextEncoder().encode(`password=${PASS}`),
    ];
    for (const body of bodies) {
      await (
        await fetch(`/echo?token=${PASS}`, { method: 'POST', headers, body })
      ).text();
    }
    for (const responseType of ['', 'json', 'blob', 'arraybuffer']) {
      await new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `/echo?jwt=${JWT}`);
        xhr.responseType = responseType;
        xhr.setRequestHeader('Authorization', `Bearer ${JWT}`);
        xhr.onloadend = resolve;
        xhr.send(JSON.stringify({ password: PASS }));
      });
    }
    for (const type of [
      'application/vnd.api+json',
      'application/octet-stream',
    ]) {
      await (await fetch(`/blob?type=${encodeURIComponent(type)}`)).blob();
    }
    await (await fetch('/sse')).text();
    navigator.sendBeacon(
      `/echo?token=${PASS}`,
      JSON.stringify({ password: PASS }),
    );
    window.__bigLength = (await (await fetch('/big')).text()).length;
    await wait(1500);
  },
  { JWT, PASS },
);

// Panel requests: history, page, storage, lazy object expansion, debug code.
await page.evaluate(
  async ({ PASS, JWT }) => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 300));
    const frames = () =>
      window.__sent.map((text) => JSON.parse(text).content?.data);
    window.__ask('debugger-online', { latestId: '' });
    for (const name of [
      'page',
      'system',
      'localStorage',
      'sessionStorage',
      'cookie',
      'indexedDB',
    ]) {
      window.__ask('refresh', name);
    }
    window.__ask('database-pagination', { db: 'leak', store: 's', page: 1 });
    window.__ask('debug', `({ password: '${PASS}', jwt: '${JWT}' })`);
    await wait();
    // Expand every object atom seen, then what is inside, three levels deep.
    const asked = new Set();
    const getters = new Set();
    for (let level = 0; level < 3; level += 1) {
      const refs = [];
      const visit = (node, key, parentId) => {
        if (!node || typeof node !== 'object') return;
        if (node.__atomId && typeof node.value === 'string')
          refs.push(node.__atomId);
        const property = node.value;
        if (
          parentId &&
          node.instanceId &&
          property &&
          typeof property === 'object' &&
          (key === 'password' || (key === 'note' && !('value' in property)))
        ) {
          getters.add(
            JSON.stringify({
              key,
              id: node.id,
              parentId,
              instanceId: node.instanceId,
            }),
          );
        }
        Object.entries(node).forEach(([name, child]) =>
          visit(child, name, parentId),
        );
      };
      frames().forEach((item) => {
        const match = /^atom-detail-(.*)$/.exec(String(item?.type || ''));
        visit(item?.data, '', match ? match[1] : '');
      });
      for (const id of refs) {
        if (!asked.has(id)) window.__ask('atom-detail', id);
        asked.add(id);
      }
      await wait();
    }
    getters.forEach((text) => window.__ask('atom-getter', JSON.parse(text)));
    window.__getterAsked = getters.size;
    await wait();
    await window.PageSpyClientLogs.uploadLogs('leak', 'leak test');
  },
  { PASS, JWT },
);
// The on-device viewer: inspect every tab and expand rows.
await page.evaluate(() => window.PageSpyClientLogs.openViewer());
await page.waitForTimeout(500);
const viewer = await page.evaluate(async () => {
  const root = document.getElementById('pagespy-log-viewer');
  if (!root) return '';
  const collect = () => {
    root.querySelectorAll('.log, .row').forEach((el) => el.click?.());
    return root.querySelector('.sheet')?.textContent || '';
  };
  let text = collect();
  for (const tab of root.querySelectorAll('.tabs button')) {
    tab.click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    text += '\n' + collect();
  }
  return text;
});

const sent = await page.evaluate(() => window.__sent);
const after = await page.evaluate(() => ({
  own: window.__own.user,
  token: localStorage.getItem('token'),
  input: document.getElementById('pw').value,
  big: window.__bigLength,
  getters: window.__getterAsked,
  getterHits: window.__getterHits,
}));
await browser.close();
server.close();

// Nothing was tested unless each channel actually produced a message.
const parsed = sent.map((text) => JSON.parse(text));
const types = parsed.map((frame) => String(frame.content?.data?.type));
for (const type of [
  'console',
  'network',
  'storage',
  'page',
  'database',
  'system',
  'atom-detail',
  'atom-getter',
]) {
  assert.ok(
    types.some((t) => t.startsWith(type)),
    `no ${type} frame: the step is not testing it`,
  );
}
assert.ok(
  parsed.some(
    (frame) =>
      frame.type === 'updateRoomInfo' &&
      frame.content?.info?.tags?.privacy === '2',
  ),
  'privacy policy version tag not reported in updateRoomInfo',
);
assert.ok(
  parsed.some(
    (frame) =>
      frame.content?.data?.type === 'database' &&
      frame.content?.data?.data?.action === 'get',
  ),
  'no database-pagination get frame: IndexedDB rows were not tested',
);
assert.ok(
  parsed.some(
    (frame) =>
      frame.content?.data?.type === 'storage' &&
      frame.content?.data?.data?.action === 'get',
  ),
  'no storage refresh get frame: storage snapshot was not tested',
);
assert.ok(after.getters > 0, 'no getter was requested');
assert.ok(
  after.getterHits.password > 0 && after.getterHits.note > 0,
  `getters did not execute: ${JSON.stringify(after.getterHits)}`,
);
assert.ok(
  outbound.some((text) => text.includes('/api/v1/log/upload')),
  'nothing uploaded',
);
assert.ok(viewer.length > 0, 'viewer text not found');

for (const [where, text] of [
  ...sent.map((t) => ['frame', t]),
  ...outbound.map((t) => ['request', t]),
  ['viewer', viewer],
]) {
  for (const secret of [PASS, JWT]) {
    // Raw, URL-encoded and base64 forms.
    for (const form of [
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret).toString('base64').slice(0, 16),
    ]) {
      const at = text.indexOf(form);
      assert.ok(
        at < 0,
        `${where} leaked: ${text.slice(Math.max(0, at - 200), at + 80)}`,
      );
    }
    for (const found of text.match(/data:[^"'\\]*;base64,[A-Za-z0-9+/=]+/g) ||
      []) {
      const inner = Buffer.from(found.split(',')[1], 'base64').toString();
      assert.ok(!inner.includes(secret), `${where} leaked inside a data URL`);
    }
  }
}
assert.deepEqual(after.own, { password: PASS, note: JWT });
assert.equal(after.token, PASS);
assert.equal(after.input, PASS);
assert.ok(after.big > BIG, 'the app did not get the whole 50 MB');
const largest = Math.max(...sent.map((text) => text.length));
assert.ok(largest < 400000, `largest frame ${largest}`);
console.log(
  `real browser leak test ok: ${sent.length} frames, largest ${largest}`,
);
