import assert from 'node:assert/strict';
import fs from 'node:fs';
import './privacy.js';

const P = globalThis.PageSpyPrivacyCore;
const vectors = JSON.parse(
  fs.readFileSync(new URL('./privacy.vectors.json', import.meta.url)),
);
let failed = 0;
for (const vector of vectors) {
  P.configure({ patterns: vector.enable });
  const out = P.text(vector.in);
  if (out !== vector.out) {
    failed += 1;
    console.log('FAIL', JSON.stringify(vector.in), '->', JSON.stringify(out));
  }
}
assert.equal(failed, 0, `${failed} vectors failed`);
console.log(`vectors ok: ${vectors.length}`);

// Limits
P.configure({
  maxBodyBytes: 100,
  bodyPreviewBytes: 40,
  urlLimits: { '/big': 1000, '/never': 0 },
});
assert.equal(P.body('a'.repeat(100), '/x').truncated, null);
let cut = P.body('word '.repeat(30), '/x');
assert.deepEqual(cut.truncated, { kept: 40, total: 150 });
assert.equal(P.body('a '.repeat(400), '/big').truncated, null);
cut = P.body('secret body', '/never');
assert.deepEqual(cut, { body: '', truncated: { kept: 0, total: 11 } });
// no surrogate is split; a half token at the buffer edge is dropped
P.configure({ maxBodyBytes: 10, bodyPreviewBytes: 10 });
assert.equal(P.body('ab cd 😀😀😀', '/x').body, 'ab cd ');
assert.equal(P.body('ok eyJhbGciOiJGQUtFIn0', '/x').body, 'ok ');
// hidden first, then cut
P.configure({ maxBodyBytes: 1000, bodyPreviewBytes: 30 });
cut = P.body('password=hunter2 ' + 'x '.repeat(900), '/x');
assert.ok(cut.body.startsWith('password=<redacted>'));
P.configure({});
assert.equal(P.body('data: {"token":"t9"}\n\n', '/s').body.includes('t9'), false);
assert.equal(P.body('data:image/png;base64,AAAA', '/i').body, 'data:image/png;base64,AAAA');
console.log('limits ok');

// Policy: only ever stricter
P.configure({
  keys: ['mine'],
  disablePatterns: ['card'],
  maxBodyBytes: 1000,
  urlLimits: { '/big': 5000 },
});
P.setPolicy({
  version: 3,
  keys: ['iban', 'bad name!'],
  headers: ['x-foo'],
  patterns: ['phone', 'card', 'nope'],
  maxBodyBytes: 500,
});
assert.equal(P.policyVersion(), 3);
assert.deepEqual(P.redact({ iban: 'a', mine: 'b', password: 'c' }), {
  iban: '<redacted>',
  mine: '<redacted>',
  password: '<redacted>',
});
assert.deepEqual(P.redact([['X-Foo', 'v']]), [['X-Foo', '<redacted>']]);
assert.equal(P.text('4111111111111111, 09123456789'), '<redacted>, <redacted>');
assert.equal(P.limitFor('/x').max, 500);
assert.equal(P.limitFor('/big').max, 500);
P.setPolicy({ version: 4, maxBodyBytes: 2000000 });
assert.equal(P.limitFor('/x').max, 1000);

const reply = (text, ok = true) => () =>
  Promise.resolve(new Response(text, { status: ok ? 200 : 500 }));
const good = JSON.stringify({ success: true, data: { version: 7, keys: ['z'] } });
await P.fetchPolicy('http://h', reply(good));
assert.equal(P.policyVersion(), 7);
await P.fetchPolicy('http://h', reply('nope', false));
await P.fetchPolicy('http://h', reply('x'.repeat(70000)));
await P.fetchPolicy('http://h', () => Promise.reject(new Error('offline')));
assert.equal(P.policyVersion(), 7);
assert.ok(P.isSecret('z'));
console.log('policy ok');

// Copies, never mutates; redactor failures hide the value
P.setPolicy({ version: 0 });
P.configure({});
const own = { user: { password: 'p1' }, list: [{ name: 'token', value: 't1' }] };
own.self = own;
const before = own.user.password;
const copy = P.redact(own);
assert.equal(copy.user.password, '<redacted>');
assert.equal(copy.list[0].value, '<redacted>');
assert.equal(copy.self, '[Circular]');
assert.equal(own.user.password, before);
P.configure({
  redactor: () => {
    throw new Error('boom');
  },
});
assert.equal(P.text('anything'), '<redacted>');
P.configure({});
console.log('copy ok');

// Stream reading stops at the limit and the original stays whole
P.configure({});
const total = 50 * 1024 * 1024;
const chunk = new TextEncoder().encode('abcdefg '.repeat(8192));
let pulled = 0;
const stream = new ReadableStream({
  pull(controller) {
    if (pulled >= total) return controller.close();
    pulled += chunk.length;
    controller.enqueue(chunk);
  },
});
const response = new Response(stream, {
  headers: { 'content-length': String(total) },
});
const limited = await P.readBody(response.clone(), '/huge');
assert.ok(limited.body.length <= 204800);
assert.equal(limited.truncated.total, total);
assert.ok(pulled < 3 * 1024 * 1024, `pulled ${pulled}`);
assert.equal((await response.arrayBuffer()).byteLength, total);
console.log('stream limit ok');

// Timing, 2 MB per input; several hostile shapes
for (const [label, unit] of [
  ['prose', 'the quick brown fox 12345 '],
  ['json-like', '"token":"abc","n":1,'],
  ['separators', 'a:=:=:'],
  ['jwt-ish', 'eyJ'],
  ['digits', '1 '],
  ['schemes', '://a:'],
  ['bearer', 'Bearer '],
  ['word', 'a'],
  ['brackets', 'token={'],
  ['inputs', '<input '],
]) {
  const text = unit.repeat(Math.ceil(2097152 / unit.length));
  const started = performance.now();
  if (label === 'inputs') P.html(text);
  else P.text(text);
  const took = performance.now() - started;
  console.log(`2 MB ${label}: ${took.toFixed(0)} ms`);
  assert.ok(took < 3000, `${label} too slow`);
}
