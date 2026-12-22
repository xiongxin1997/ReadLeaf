// Node 24+. node tests/base.mjs [--live] [path/to/original/ecdict.csv]
// Verifies every generated definition and alias against the packaged snapshot.
// With no CSV argument the pinned original is read from GitHub (66 MB).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { BUNDLED } from '../extension/dict/baseline.js';
import keys from '../extension/dict/index.js';

const source = 'https://raw.githubusercontent.com/skywind3000/ECDICT/';
const url = source + 'master/ecdict.csv';
const meta = 'https://api.github.com/repos/skywind3000/ECDICT/contents/ecdict.csv';
const sha = file => createHash('sha1').update('blob ' + file.length + '\0').update(file).digest('hex');
const args = process.argv.slice(2).filter(a => a !== '--live');
const csv = args.length ? await readFile(args[0]) :
  Buffer.from(await (await fetch(source + '39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv')).arrayBuffer());
assert.equal(sha(csv), BUNDLED.version);

let installs = 0, saved = null;
globalThis.testStore = {
  async baseInfo() { return saved?.info || null; },
  async installBase(info, blocks) { installs++; saved = {info, blocks}; }
};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './store.js') return {
    url: 'data:text/javascript,export const {baseInfo,installBase}=globalThis.testStore',
    shortCircuit: true
  };
  return next(specifier, context);
}});
const { updateBase } = await import('../extension/base-update.js');
if (process.argv.includes('--live')) console.log('GitHub', await updateBase(console.log));
saved = null;
installs = 0;
const info = { type: 'file', path: 'ecdict.csv', size: csv.length, sha: BUNDLED.version };
let downloads = 0, file = csv;
function mock() {
  globalThis.fetch = async (request, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (request === meta) return Response.json(info);
    assert.equal(request, url);
    downloads++;
    return new Response(file);
  };
}
mock();
assert.deepEqual(await updateBase(), {changed:false, ...BUNDLED});
assert.equal(downloads, 0);
for (const status of [403, 429, 500]) {
  globalThis.fetch = async () => new Response(null, { status });
  await assert.rejects(updateBase(), /GitHub/);
}
mock();
info.sha = 'a'.repeat(40);
file = csv.slice(0, 128);
await assert.rejects(updateBase(), /不完整/);
file = csv;
await assert.rejects(updateBase(), /版本不一致/);
const first = csv[0];
csv[0] = 120;
info.sha = sha(csv);
await assert.rejects(updateBase(), /格式/);
csv[0] = first;
assert.equal(installs, 0);

// Newline + comma + double quotes in a quoted CSV field, beyond the last key.
file = Buffer.concat([csv, Buffer.from('zzzzzzzzreadleaf,,,"n. 新版词库, ""校验""\n更新",,,,,0,0,,,\r\n')]);
Object.assign(info, {sha:sha(file), size:file.length});
const result = await updateBase();
assert.deepEqual(result, { changed:true, version:info.sha, count:BUNDLED.count + 1 });
assert.equal(installs, 1);
assert.equal(saved.info.keys.length, keys.length);
assert.equal(saved.info.keys.at(-1), 'zzzzzzzzreadleaf');
for (let i = 0; i < saved.blocks.length; ++i) {
  const raw = await readFile(new URL('../extension/dict/block-' + i + '.gz', import.meta.url));
  const expected = JSON.parse(gunzipSync(raw));
  const actual = JSON.parse(gunzipSync(saved.blocks[i]));
  if (i === keys.length - 1) expected.zzzzzzzzreadleaf = ['', 'n. 新版词库, "校验"\n更新'];
  else assert.equal(saved.info.keys[i], keys[i]);
  for (const [k, value] of Object.entries(expected)) assert.deepEqual(actual[k], value, k);
  assert.equal(Object.keys(actual).length, Object.keys(expected).length);
}
const before = downloads;
assert.deepEqual(await updateBase(), { ...result, changed:false });
assert.equal(downloads, before);
assert.equal(installs, 1);
console.log('Passed. Verified', result.count, 'entries in', keys.length, 'blocks. Exactly one install.');
