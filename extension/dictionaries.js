import { normalizeWord, lookup } from './lookup.js';
import { layers, savePersonal, removeEntry, readBlock } from './store.js';

async function query(key) {
  let state;
  try { state = await layers(key); }
  catch { /* The bundled dictionary still works if local storage is unavailable. */ }
  const [personal, professional, meta] = state || [];
  if (personal) return { ...personal, source: 'personal' };
  if (professional) return { ...professional, source: 'professional' };
  const source = meta ? { ...meta, readBlock: id => readBlock(meta.version, id) } : null;
  let result;
  try { result = await lookup(key, source); }
  catch (err) {
    if (!source) throw err;
    result = await lookup(key);
  }
  return result ? { ...result, source: 'base' } : null;
}

export async function handleWord(message) {
  const word = normalizeWord(message.word);
  if (!word) return { error: '请输入英文单词或最多四个词的短语。' };
  if (message.type === 'savePersonal') {
    const translation = typeof message.translation === 'string' ? message.translation.trim() : '';
    const phonetic = typeof message.phonetic === 'string' ? message.phonetic.trim() : '';
    if (!translation || translation.length > 2000 || phonetic.length > 120) {
      return { error: '请填写释义，最多 2000 个字符，音标最多 120 个字符。' };
    }
    await savePersonal({word, translation, phonetic});
  } else if (message.type === 'removePersonal') {
    await removeEntry('personal', word);
  }
  return { result: await query(word) };
}
