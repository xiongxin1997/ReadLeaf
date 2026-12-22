// Imported by the management page's dedicated worker. Called only on request.
// Remote files are data, never modules. All code and local corrections ship here.
import { BUNDLED, BLOCK_SIZE, FORM_ONLY, IPA, TERMS, VALID } from './dict/baseline.js';
import { baseInfo, installBase } from './store.js';

const META = 'https://api.github.com/repos/skywind3000/ECDICT/contents/ecdict.csv';
const DATA = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv';
const BAD_DATA = '词典文件不完整或格式已变化，未更换原词库。';
const NETWORK = '无法连接 GitHub，请检查网络后重试。';

async function download(url, size, progress) {
  // Bound both the metadata and decoded file even when Content-Length is absent.
  const check = url === META;
  const header = check ? new Uint8Array() : new TextEncoder().encode('blob ' + size + '\0');
  const data = new Uint8Array(header.length + size);
  data.set(header);
  let offset = header.length, reported = 0;
  const signal = AbortSignal.timeout(check ? 15000 : 240000);
  try {
    const response = await fetch(url, {
      headers: check ? { Accept: 'application/vnd.github.object+json' } : {},
      signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error'
    });
    if ([403, 429].includes(response.status)) throw new Error('GitHub 暂时限制了访问，请稍后再试。');
    if (!response.ok || !response.body) throw new Error(NETWORK);
    for await (const chunk of response.body) {
      if (offset + chunk.length > data.length) throw new Error(BAD_DATA);
      data.set(chunk, offset);
      offset += chunk.length;
      if (!check) {
        const percent = Math.floor((offset - header.length) * 100 / size);
        if (percent >= reported + 2) {
          progress('正在下载 ECDICT 词库 ' + percent + '%');
          reported = percent;
        }
      }
    }
  } catch (error) {
    if (signal.aborted) throw new Error('访问 GitHub 超时，请稍后重试。');
    if (error instanceof TypeError || error instanceof DOMException) throw new Error(NETWORK);
    throw error;
  }
  if (check) return data.subarray(0, offset);
  if (offset !== data.length) throw new Error(BAD_DATA);
  return data;
}

async function sourceInfo() {
  const raw = await download(META, 16384);
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(raw)); }
  catch { throw new Error('无法识别 GitHub 返回的词库信息，请稍后重试。'); }
  if (meta?.type !== 'file' || meta.path !== 'ecdict.csv' || typeof meta.sha !== 'string' ||
      !/^[a-f0-9]{40}$/.test(meta.sha) ||
      !Number.isSafeInteger(meta.size) || meta.size < 40000000 || meta.size > 100 * 1024 * 1024) {
    throw new Error('ECDICT 文件信息异常，请稍后重试。');
  }
  return { version: meta.sha, size: meta.size };
}

async function verifiedBytes({ version, size }, progress) {
  progress('正在下载 ECDICT 词库，约 ' + Math.round(size / 1000000) + ' MB');
  const file = await download(DATA, size, progress);
  progress('正在核对词库版本和完整性…');
  // GitHub's contents endpoint returns a Git blob identifier, not a raw-file hash.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', file));
  const id = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (id !== version) throw new Error('下载的文件与 GitHub 公布的版本不一致，请稍后再试。');
  return file.subarray(file.length - size);
}

// Parse one CSV record at a time, including quoted commas, doubled quotes and
// embedded line breaks. Avoid a second full UTF-16 copy of the ~66 MB CSV.
function* records(bytes) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|$)/y;
  let start = 0, quoted = false;
  for (let pos = 0; pos <= bytes.length; pos++) {
    if (pos - start > 65536) throw new Error(BAD_DATA);
    if (bytes[pos] === 34) quoted = !quoted;
    if (pos < bytes.length && (bytes[pos] !== 10 || quoted)) continue;
    if (quoted) throw new Error(BAD_DATA);
    const end = bytes[pos - 1] === 13 ? pos - 1 : pos;
    if (end > start) {
      const line = decoder.decode(bytes.subarray(start, end));
      const fields = [];
      cell.lastIndex = 0;
      while (true) {
        const m = cell.exec(line);
        if (!m || fields.length >= 64) throw new Error(BAD_DATA);
        fields.push(m[1] === undefined ? m[2] : m[1].replaceAll('""', '"'));
        if (!m[3]) break;
      }
      yield fields;
    }
    start = pos + 1;
  }
}

const normalize = value => value.normalize('NFKC').toLowerCase().replaceAll('’', "'").trim().replace(/\s+/g, ' ');
const usable = value => value.length <= 96 && VALID.test(value) && /[a-z]/.test(value);

function compile(bytes, progress) {
  const rows = records(bytes);
  const header = rows.next().value;
  if (!header || new Set(header).size !== header.length) throw new Error(BAD_DATA);
  const columns = ['word', 'phonetic', 'translation', 'exchange'].map(name => header.indexOf(name));
  if (columns.includes(-1)) throw new Error(BAD_DATA);
  const [wordAt, ipaAt, meaningAt, formsAt] = columns;
  const entries = new Map(), forms = new Map();
  let n = 0;
  for (const row of rows) {
    if (row.length !== header.length || ++n > 1500000) throw new Error(BAD_DATA);
    if (n % 50000 === 0) progress('正在整理词条，已处理 ' + (n / 10000) + ' 万行');
    const key = normalize(row[wordAt]);
    if (!usable(key)) continue;
    const lines = row[meaningAt].split(/\\n|[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]/)
      .map(line => line.replace(/\p{White_Space}+/gu, ' ').replace(/^ | $/g, '')).filter(Boolean);
    const translation = [...new Set(lines)].join('\n');
    if (!/[\u3400-\u9fff]/.test(translation)) continue;
    const ipa = row[ipaAt].replace(/^[ /[\]]+|[ /[\]]+$/g, '').split('/', 1)[0]
      .trim().replace(/[ә':.,є]/g, c => IPA[c]);
    if (ipa.length > 256 || translation.length > 8192 || row[formsAt].length > 2048) throw new Error(BAD_DATA);
    entries.set(key, [ipa, translation]);
    if (!row[formsAt]) continue;
    for (const pair of row[formsAt].split('/')) {
      const [code, raw] = pair.split(':');
      if (!raw) continue;
      const form = normalize(raw);
      if (!usable(form) || form === key) continue;
      if (code === '0' && FORM_ONLY.test(translation)) forms.set(key, form);
      else if (/^[spdi3rt]$/.test(code) && !forms.has(form)) forms.set(form, key);
    }
  }
  if (entries.size < BUNDLED.count * .95 || !['computer', 'biology', 'water', 'year'].every(k => entries.has(k))) {
    throw new Error(BAD_DATA);
  }
  for (const [form, base] of forms) {
    if (entries.has(base) && (!entries.has(form) || FORM_ONLY.test(entries.get(form)[1]))) entries.set(form, base);
  }
  // Local editorial corrections always take precedence over upstream senses.
  for (const [key, ipa, meaning, aliases] of TERMS) {
    const old = entries.get(key);
    entries.set(key, [ipa || (Array.isArray(old) ? old[0] : ''), meaning]);
    if (aliases) for (const alias of aliases.split(',')) entries.set(alias, key);
  }
  for (const [key, value] of entries) {
    if (typeof value !== 'string') continue;
    const seen = new Set([key]);
    let base = value;
    while (typeof entries.get(base) === 'string' && !seen.has(base)) {
      seen.add(base);
      base = entries.get(base);
    }
    if (Array.isArray(entries.get(base))) entries.set(key, base);
    else entries.delete(key);
  }
  return entries;
}

async function pack(entries, progress) {
  const words = [...entries.keys()].sort();
  const keys = [], blocks = [];
  for (let i = 0; i < words.length; i += BLOCK_SIZE) {
    const group = words.slice(i, i + BLOCK_SIZE);
    const block = Object.create(null);
    for (const key of group) block[key] = entries.get(key);
    const stream = new Blob([JSON.stringify(block)]).stream().pipeThrough(new CompressionStream('gzip'));
    blocks.push(new Uint8Array(await new Response(stream).arrayBuffer()));
    keys.push(group.at(-1));
    if (i % (BLOCK_SIZE * 10) === 0) progress('正在压缩词库 ' + Math.round(i / words.length * 100) + '%');
  }
  return { keys, blocks };
}

export async function updateBase(progress = () => {}) {
  let current;
  try { current = await baseInfo() || BUNDLED; }
  catch { throw new Error('无法读取当前词库信息，请重新打开词库管理页再试。'); }
  progress('正在检查 GitHub 上的 ECDICT 版本…');
  const remote = await sourceInfo();
  const version = remote.version;
  if (version === current.version) return { changed: false, version, count: current.count };
  const file = await verifiedBytes(remote, progress);
  progress('正在整理本地词库…');
  let entries;
  try { entries = compile(file, progress); }
  catch { throw new Error(BAD_DATA); }
  const count = entries.size;
  if (count < current.count * .95) throw new Error(BAD_DATA);
  try {
    const { keys, blocks } = await pack(entries, progress);
    progress('正在保存新版词库…');
    await installBase({ version, count, keys, updatedAt: Date.now() }, blocks);
  } catch (error) {
    if (error.name === 'QuotaExceededError') throw new Error('存储空间不足，请腾出空间后再试。');
    throw new Error('无法保存新版词库，原词库保持不变。请稍后重试。');
  }
  return { changed: true, version, count };
}
