// SIMULATED wire test: a fake WebSocket, fetch and XHR, fed with hand-written
// frames in the shapes of the PageSpy protocol. It does not load the SDK
// bundle, so it says nothing about what the real SDK sends.
import assert from 'node:assert/strict';

const JWT =
  'eyJhbGciOiJGQUtFIn0.eyJzdWIiOiJmYWtlLXVzZXIifQ.ZmFrZS1zaWduYXR1cmU';
const PASS = 'fake-pass-9137';

const sent = [];
const requested = [];
class FakeSocket extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 1;
  }
  send(data) {
    sent.push(data);
  }
}
class FakeXhr {
  open(method, url) {
    requested.push(url);
  }
}
globalThis.WebSocket = FakeSocket;
globalThis.XMLHttpRequest = FakeXhr;
globalThis.fetch = async (url) => {
  requested.push(String(url));
  return new Response(
    JSON.stringify({ success: true, data: { version: 5, keys: ['iban'] } }),
  );
};

await import('./privacy.js');
const P = globalThis.PageSpyPrivacyCore;
P.install();

const socket = new WebSocket('wss://panel.test/api/v1/ws/room/join?address=a');
assert.ok(socket instanceof FakeSocket);
const send = (type, data, envelope = 'broadcast') =>
  socket.send(
    JSON.stringify({
      type: envelope,
      content: { data: { role: 'client', type, data } },
    }),
  );
const ask = (type, data) =>
  socket.dispatchEvent(
    new MessageEvent('message', {
      data: JSON.stringify({
        type: 'message',
        content: { data: { type, data } },
      }),
    }),
  );
const str = (value) => ({ id: 'i', type: 'string', value });
const prop = (value) => ({
  id: 'n',
  type: 'atom',
  value: { value: str(value), writable: true },
});

socket.send(
  JSON.stringify({
    type: 'updateRoomInfo',
    content: { info: { name: 'd', tags: {} } },
  }),
);
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(requested[0], 'https://panel.test/api/v1/privacy-policy');
assert.equal(JSON.parse(sent.at(-1)).content.info.tags.privacy, '5');

const headers = { Authorization: `Bearer ${JWT}`, 'X-Api-Key': PASS };
const user = { password: PASS, note: `token ${JWT}`, iban: PASS };
const own = structuredClone(user);

send('console', { logType: 'log', logs: [str(`password=${PASS} ${JWT}`)] });
send('console', { logType: 'log', logs: [str('token:'), str(PASS)] });
send('console', {
  logs: [
    str('auth.token='),
    { id: 'o', type: 'atom', __atomId: 'keep-out', value: `Object {${PASS}}` },
  ],
});
assert.ok(
  !sent.at(-1).includes('__atomId'),
  'a hidden object can still be expanded',
);
send('console', { logs: [str('user %s otp: %s'), str('ali'), str(PASS)] });
send('console', { logType: 'error', logs: [str(`Error: ${JWT}\n at x`)] });
send('console', { logs: [str(JSON.stringify(user))] });
send('network', {
  id: '1',
  url: `https://u:${PASS}@api.test/a?access_token=${PASS}&t=${JWT}#x`,
  requestHeader: Object.entries(headers),
  responseHeader: headers,
  getData: [['password', PASS]],
  requestPayload: [['password', PASS]],
  response: user,
});
send('network', {
  id: '2',
  url: '/b',
  requestPayload: `user=a&password=${PASS}`,
  response: `data: ${JWT}\n\ndata: {"token":"${PASS}"}`,
});
send('storage', { type: 'cookie', action: 'set', name: 'token', value: PASS });
send('storage', {
  type: 'localStorage',
  name: 'u',
  value: JSON.stringify(user),
});
send('database', { action: 'get', data: [{ key: 'password', value: PASS }] });
send('page', {
  html: `<input type="password" value="${PASS}"><script>var t="${JWT}"</script>`,
  location: { href: `https://a.test/?password=${PASS}` },
});
send('system', { ua: `x ${JWT}` }, 'message');
send('atom-detail-k', { password: prop(PASS), other: prop(JWT) }, 'message');
send('atom-detail-m', { key: prop('password'), value: prop(PASS) }, 'message');
send('atom-detail-a', { 0: prop('token'), 1: prop(PASS) }, 'message');
ask('atom-getter', { id: 'g1', key: 'password' });
send('atom-getter-g1', str(PASS), 'message');
send('atom-getter-unknown', str(PASS), 'message');
ask('atom-getter', { id: 'g2', key: 'title' });
send('atom-getter-g2', str('Hello'), 'message');
assert.equal(JSON.parse(sent.at(-1)).content.data.data.value, 'Hello');

const recorded = JSON.stringify(
  P.message({ type: 'network', data: { url: '/c', response: user } }),
);
new XMLHttpRequest().open(
  'POST',
  `https://panel.test/api/v1/log/upload?title=${
    PASS && 'T'
  }&password=${PASS}&u=${JWT}`,
);
await fetch(`https://panel.test/api/v1/log/upload?remark=password%3D${PASS}`);

// Room create: patterns only, so group and name stay as the panel expects
const room =
  'https://panel.test/api/v1/room/create?name=os%3Aios%20x&group=token-app&title=';
new XMLHttpRequest().open('POST', `${room}${JWT}`);
assert.equal(requested.at(-1), `${room}%3Credacted%3E`);
await fetch(`${room}password%3D${PASS}`, { method: 'POST' });
await fetch(
  new URL(`https://panel.test/api/v1/room/create?group=g&title=${JWT}`),
);
send('network', {
  id: '4',
  url: '/blob',
  responseType: 'blob',
  response: `data:application/octet-stream;base64,${btoa(
    JSON.stringify({ password: PASS }),
  )}`,
});
const blob = JSON.parse(sent.at(-1)).content.data.data.response;
assert.equal(atob(blob.split(',')[1]), '{"password":"<redacted>"}');

const everything = [...sent, ...requested, recorded].join('\n');
for (const secret of [PASS, JWT]) {
  const at = everything.indexOf(secret);
  assert.ok(
    at < 0,
    `leaked: ${everything.slice(Math.max(0, at - 200), at + 80)}`,
  );
}
assert.deepEqual(user, own, 'the page object changed');

// A 50 MB JSON response: little is sent, the source object stays whole.
const big = { rows: 'word '.repeat(10 * 1024 * 1024) };
sent.length = 0;
let started = performance.now();
send('network', { id: '3', url: '/big', response: big });
console.log(
  `50 MB response frame: ${(performance.now() - started).toFixed(0)} ms`,
);
assert.ok(sent[0].length < 210000, `sent ${sent[0].length}`);
const cut = JSON.parse(sent[0]).content.data.data;
// The size of an object is not worked out once the limit is passed.
assert.equal(cut.responseTruncated.total, null);
assert.match(cut.responseReason, /^First 200 KB$/);
assert.equal(big.rows.length, 50 * 1024 * 1024);

const two = { url: '/two', response: 'field=1; '.repeat(233016) };
started = performance.now();
send('network', two);
console.log(
  `2 MB response frame: ${(performance.now() - started).toFixed(0)} ms`,
);
console.log('privacy wire self-test ok (simulated, not the real SDK)');
