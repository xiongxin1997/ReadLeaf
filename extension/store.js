// IndexedDB is shared only by this extension's pages and service worker.
// Lookups never need the network. Only the explicit update worker writes blocks.
let connection;
function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const req = indexedDB.open('readleaf', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('personal', { keyPath: 'word' });
      db.createObjectStore('professional', { keyPath: 'word' });
      db.createObjectStore('meta');
      db.createObjectStore('blocks');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); connection = null; };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
    req.onerror = () => { connection = null; reject(req.error); };
  });
  return connection;
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transact(stores, mode, run) {
  const tx = (await database()).transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('本次操作已取消'));
  });
  try {
    const result = await run(name => tx.objectStore(name));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* May already have aborted. */ }
    await done.catch(() => {});
    throw error;
  }
}

export function baseInfo() {
  return transact('meta', 'readonly', async get => (await request(get('meta').get('base'))) ?? null);
}

// Commit the complete snapshot in a single transaction. A cancelled download,
// a full disk or a closed tab cannot expose a partially replaced dictionary.
export async function installBase(meta, blocks) {
  if (!meta?.version || !Number.isSafeInteger(meta.count) || meta.count < 1 ||
      !Array.isArray(meta.keys) || !meta.keys.length || meta.keys.length !== blocks.length ||
      !meta.keys.every((k, i) => typeof k === 'string' && k && (!i || k > meta.keys[i-1])) ||
      !blocks.every(b => b instanceof Uint8Array && b.byteLength > 0)) throw new Error('词库索引或数据不完整');
  await transact(['meta','blocks'], 'readwrite', get => {
    const store = get('blocks');
    store.clear();
    blocks.forEach((bytes, index) => store.put(bytes, index));
    get('meta').put(meta, 'base');
  });
}
export function resetBase() {
  return transact(['meta','blocks'], 'readwrite', get => {
    get('blocks').clear();
    get('meta').delete('base');
  });
}
export function readBlock(version, number) {
  return transact(['meta','blocks'], 'readonly', async get => {
    const [meta, bytes] = await Promise.all([
      request(get('meta').get('base')), request(get('blocks').get(number))
    ]);
    if (meta?.version !== version || !bytes) throw new Error('词库版本发生变化');
    return bytes;
  });
}

export function layers(word) {
  return transact(['personal','professional','meta'], 'readonly', get => Promise.all([
    request(get('personal').get(word)),
    request(get('professional').get(word)),
    request(get('meta').get('base'))
  ]));
}

export function summary() {
  return transact(['personal','professional','meta'], 'readonly', async get => {
    const [personal, professional, base] = await Promise.all([
      request(get('personal').count()), request(get('professional').count()),
      request(get('meta').get('base'))
    ]);
    return { personal, professional, base };
  });
}
export function savePersonal(entry) {
  return transact('personal', 'readwrite', get => { get('personal').put(entry); });
}
export function removeEntry(layer, word) {
  return transact(layer, 'readwrite', get => { get(layer).delete(word); });
}
export function pageOf(layer, prefix, after, limit) {
  const range = IDBKeyRange.bound(after || prefix, prefix + '\uffff', !!after, false);
  return transact(layer, 'readonly', get => request(get(layer).getAll(range, limit)));
}
export function allEntries(layer) {
  return transact(layer, 'readonly', get => request(get(layer).getAll()));
}
export function mergeEntries(layer, entries, overwrite) {
  // Read the current keys and enqueue inserts in the same transaction so an
  // edit from another tab cannot slip between checking and merging.
  return transact(layer, 'readwrite', async get => {
    const store = get(layer);
    const keys = new Set(await request(store.getAllKeys()));
    let added = 0, replaced = 0;
    for (const entry of entries) {
      if (keys.has(entry.word)) {
        if (!overwrite) continue;
        replaced++;
      } else added++;
      store.put(entry);
    }
    return { added, replaced };
  });
}
