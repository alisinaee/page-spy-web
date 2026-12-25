// Runs the patch script on a stand-in bundle that holds only its anchors. It
// checks the privacy anchor counts, the exit code and a second run. It is not a
// test against the real SDK bundle.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'patch-sdk-network.mjs');
const code = fs.readFileSync(script, 'utf8');

// Read an anchor constant straight from the patch script.
const constant = (name) => {
  const found = new RegExp(
    `const ${name} =\\s*('(?:[^'\\\\\\n]|\\\\.)*')`,
  ).exec(code);
  assert.ok(found, name);
  return new Function(`return ${found[1]}`)();
};
const dispatch = `${constant('PUBLIC_DATA_ANCHOR')}a:b}`;
const fixture = [
  'async function getFormattedBody(e){',
  constant('OLD_BODY_BRANCHES'),
  constant('XHR_OLD'),
  constant('FETCH_OLD'),
  constant('PAGE_PLUGIN_OLD'),
  constant('SDK_TARGET'),
  dispatch,
  constant('MODAL_SHOW'),
  constant('LOGO_RESTORE'),
  constant('flushOld'),
].join('\n');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psp-'));
const file = path.join(dir, 'index.min.js');
const run = (source) => {
  if (source !== undefined) fs.writeFileSync(file, source);
  return spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
};

let result = run(fixture);
assert.equal(result.status, 0, result.stderr);
const once = fs.readFileSync(file, 'utf8');
assert.ok(once.startsWith('/*page-spy-privacy:start*/'));
assert.ok(once.includes('t=globalThis.PageSpyPrivacyCore.message(t)'));
assert.ok(fs.existsSync(path.join(dir, 'privacy.js')));
result = run();
assert.equal(result.status, 0, result.stderr);
assert.equal(
  fs.readFileSync(file, 'utf8'),
  once,
  'second run changed the file',
);

for (const [label, broken] of [
  ['missing', fixture.replace(dispatch, '')],
  [
    'twice',
    `${fixture}\nif("public-data"===e)try{window.PageSpyClientLogs}catch(x){}`,
  ],
]) {
  result = run(broken);
  assert.notEqual(result.status, 0, label);
  assert.match(result.stderr, /privacy anchor|anchor not found/, label);
}
fs.rmSync(dir, { recursive: true });
console.log('patch privacy self-test ok');
