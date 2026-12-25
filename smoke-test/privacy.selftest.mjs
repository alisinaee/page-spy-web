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

// Parts of one log call, as raw arguments and as console atoms
P.configure({});
const atom = (value, index) => {
  if (value === null) return { id: `a${index}`, type: 'null', value: null };
  if (typeof value === 'object') {
    return {
      id: `a${index}`,
      type: 'atom',
      __atomId: `o${index}`,
      value: 'Object {...}',
    };
  }
  return { id: `a${index}`, type: typeof value, value };
};
const partVectors = JSON.parse(
  fs.readFileSync(new URL('./privacy.vectors_parts.json', import.meta.url)),
);
for (const vector of partVectors) {
  const input = structuredClone(vector.in);
  const label = JSON.stringify(vector.in);
  assert.deepEqual(P.redact(P.parts(vector.in)), vector.out, label);
  assert.deepEqual(vector.in, input, 'arguments changed');
  const logs = P.payload('console', {
    logType: 'log',
    logs: vector.in.map(atom),
  }).logs;
  vector.out.forEach((expected, index) => {
    const hidden =
      expected === '<redacted>' && typeof vector.in[index] !== 'undefined';
    if (hidden) {
      assert.deepEqual(
        logs[index],
        { id: `a${index}`, type: 'string', value: '<redacted>' },
        label,
      );
    } else if (typeof expected === 'string') {
      assert.equal(logs[index].value, expected, label);
    } else {
      assert.deepEqual(logs[index], atom(vector.in[index], index), label);
    }
  });
  // The serialised public-data copy may hold bare values instead of atoms.
  assert.deepEqual(
    P.payload('console', { logs: vector.in }).logs,
    vector.out,
    label,
  );
}
assert.equal(
  P.text(`x.${'y'.repeat(90)}.token=abc`).endsWith('token=<redacted>'),
  true,
);
console.log(`part vectors ok: ${partVectors.length}`);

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
assert.equal(
  P.body('data: {"token":"t9"}\n\n', '/s').body.includes('t9'),
  false,
);
assert.equal(
  P.body('data:image/png;base64,AAAA', '/i').body,
  'data:image/png;base64,AAAA',
);
console.log('limits ok');

// Text inside data URLs
const url64 = (type, data) =>
  `data:${type};base64,${Buffer.from(data).toString('base64')}`;
const inside = (value) =>
  Buffer.from(value.slice(value.indexOf(',') + 1), 'base64').toString();
const secretJson = '{"password":"pw-55","n":"سلام"}';
for (const type of [
  'application/vnd.api+json',
  'application/octet-stream',
  'application/json; charset=utf-8',
  'text/plain;charset=utf-8',
  '',
]) {
  const out = P.body(url64(type, secretJson), '/d').body;
  assert.ok(out.startsWith(`data:${type};base64,`), `${type}: ${out}`);
  assert.equal(inside(out), '{"password":"<redacted>","n":"سلام"}', type);
}
for (const same of [
  url64('image/png', secretJson),
  url64('application/pdf', secretJson),
  url64('application/octet-stream', Buffer.from([0xff, 0xfe, 0, 1, 2])),
  url64('application/octet-stream', Buffer.from('PK\u0003\u0004 password=x')),
  url64('application/json', '{"ok":1}'),
]) {
  assert.equal(P.body(same, '/d').body, same);
}
assert.equal(
  P.body('data:text/plain,password%3Dpw-55', '/d').body.includes('pw-55'),
  false,
);

// Over the limit: only the start is decoded, and a preview comes back
P.configure({ maxBodyBytes: 1000, bodyPreviewBytes: 60 });
const long = 'password=pw-55 ' + 'سلام '.repeat(5000);
const nativeAtob = globalThis.atob;
let decoded = 0;
globalThis.atob = (text) => {
  decoded = text.length;
  return nativeAtob(text);
};
for (const type of ['application/json', 'application/octet-stream']) {
  const big = P.body(url64(type, long), '/d');
  assert.equal(big.truncated.total, Buffer.byteLength(long), type);
  assert.ok(big.truncated.kept <= 60);
  assert.ok(inside(big.body).startsWith('password=<redacted> '), big.body);
  assert.ok(decoded <= 1336, `decoded ${decoded}`);
}
globalThis.atob = nativeAtob;
console.log('data URLs ok');

// A cut never leaves part of a marker, at any preview size
for (let preview = 1; preview <= 90; preview += 1) {
  P.configure({ maxBodyBytes: 100, bodyPreviewBytes: preview });
  const object = {
    password: 'pw-55',
    list: [{ name: 'token', value: 'tk-66' }],
    pairs: [['otp', 'ot-77']],
    fill: 'x '.repeat(100),
  };
  const frame = P.frame(
    JSON.stringify({
      type: 'broadcast',
      content: {
        data: { type: 'network', data: { url: '/o', response: object } },
      },
    }),
  );
  for (const out of [
    JSON.parse(frame).content.data.data.response,
    P.body(object, '/o').body,
    P.body('token=abc '.repeat(30), '/o').body,
  ]) {
    assert.equal(
      out.replaceAll('<redacted>', '').includes('<'),
      false,
      `${preview}: ${out}`,
    );
    assert.doesNotMatch(out, /pw-55|tk-66|ot-77|abc/);
  }
}
console.log('marker cuts ok');

// A big object is given up on at the limit, and still hidden
P.configure({});
let read = 0;
const rows = Array.from({ length: 100000 }, (_, i) => ({
  token: 'tk-88',
  get note() {
    read += 1;
    return `row ${i} `.repeat(10);
  },
}));
const huge = P.body({ rows }, '/o');
assert.equal(huge.truncated.total, null);
assert.ok(huge.truncated.kept > 190000 && huge.truncated.kept <= 204800);
assert.ok(read < 30000, `read ${read} rows`);
assert.doesNotMatch(huge.body, /tk-88/);
const nested = {
  a: [1, undefined, () => 1],
  b: undefined,
  c: new Date(0),
  d: 'x'.repeat(90),
};
P.configure({ maxBodyBytes: 100 });
const just = P.body(nested, '/o');
assert.equal(JSON.stringify(nested).startsWith(just.body), true);
console.log('big object ok');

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

const reply =
  (text, ok = true) =>
  () =>
    Promise.resolve(new Response(text, { status: ok ? 200 : 500 }));
const good = JSON.stringify({
  success: true,
  data: { version: 7, keys: ['z'] },
});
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
const own = {
  user: { password: 'p1' },
  list: [{ name: 'token', value: 't1' }],
};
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
