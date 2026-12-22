// Values are [phonetic, Chinese definition] or a single reference to a headword.
import lastKeys from "./dict/index.js";

const blocks = new Map();
const KEEP_BLOCKS = 6;

function blockId(key, index) {
  let low = 0, high = index.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index[mid] < key) low = mid + 1;
    else high = mid;
  }
  return low;
}

async function loadBlock(id, source) {
  if (source) {
    const bytes = await source.readBlock(id);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  const url = chrome.runtime.getURL("dict/block-" + id + ".gz");
  const file = await fetch(url);
  if (!file.ok || !file.body) throw new Error("无法读取本地词典");
  return new Response(file.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

async function find(key, source) {
  const index = source?.keys ?? lastKeys;
  const number = blockId(key, index);
  if (number === index.length) return null;
  const id = (source?.version ?? 'bundled') + ':' + number;
  // Reuse in-flight reads, evict a failed request so a later lookup can retry.
  let pending = blocks.get(id);
  if (pending) blocks.delete(id);
  else pending = loadBlock(number, source).catch(error => {
    if (blocks.get(id) === pending) blocks.delete(id);
    throw error;
  });
  blocks.set(id, pending);
  if (blocks.size > KEEP_BLOCKS) blocks.delete(blocks.keys().next().value);
  const block = await pending;
  return Object.hasOwn(block, key) ? block[key] : null;
}

export function normalizeWord(text) {
  if (typeof text !== "string" || text.length > 256) return "";
  const key = text.trim().normalize("NFKC").toLowerCase()
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, "")
    .replace(/[‐‑‒–−]/g, "-").replace(/[’‘ʼ]/g, "'").replace(/\s+/g, " ");
  return key.length <= 90 && /[a-z]/.test(key) &&
    /^[a-z0-9][a-z0-9'-]*(?: [a-z0-9][a-z0-9'-]*){0,3}$/.test(key) ? key : "";
}

function clean(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, "")
    .replace(/[‐‑‒–−]/g, "-")
    .replace(/[’‘ʼ]/g, "'")
    .replace(/-\s*\n\s*/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

function* alternatives(word) {
  // Retain contractions and proper possessive phrases when present.
  yield word;
  if (word.endsWith("'s")) {
    word = word.slice(0, -2);
    yield word;
  }
  if (word.includes("-")) {
    yield word.replaceAll("-", " ");
    yield word.replaceAll("-", "");
  }
  if (word.includes(" ")) yield word.replaceAll(" ", "-");
  // The dictionary links known inflections. Only try suffix rules on a miss.
  if (word.length < 4) return;
  if (word.endsWith("ies")) yield word.slice(0, -3) + "y";
  if (/(?:ch|sh|[sxz])es$/.test(word)) yield word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss")) yield word.slice(0, -1);
  if (word.endsWith("ied")) yield word.slice(0, -3) + "y";
  if (/(?:ing|ed)$/.test(word)) {
    const stem = word.replace(/(?:ing|ed)$/, "");
    if (stem.length < 3) return;
    if (/([^aeiou])\1$/.test(stem)) yield stem.slice(0, -1);
    yield stem;
    yield stem + "e";
  }
}

export async function lookup(text, source) {
  if (typeof text !== "string" || text.length > 256) return null;
  const key = clean(text);
  if (key.length > 96 || !/[a-z]/.test(key) ||
      !/^[a-z0-9][a-z0-9'-]*(?: [a-z0-9][a-z0-9'-]*){0,3}$/.test(key)) return null;
  for (let word of alternatives(key)) {
    let result = await find(word, source);
    if (typeof result === "string") {
      word = result;
      result = await find(word, source);
    }
    if (Array.isArray(result)) {
      return { word, phonetic: result[0], translation: result[1] };
    }
  }
  return null;
}
