import { normalizeWord } from "./lookup.js";

const MiB = 1024 * 1024;
const MAX_ROWS = 100000;
const ROW_LIMIT = "单次最多导入 10 万行，请拆分文件。";
const MAX_COLUMNS = 16384; // Excel's XFD
const LIMIT = "文件内容过多。请拆成较小的 CSV 文件后分批导入。";
const BAD_XLSX = "无法读取 Excel 工作簿。请另存为未加密的 .xlsx 或 CSV 文件。";

function header(row) {
  const keys = row.map(cell => typeof cell === "string" && cell.length < 80
    ? cell.normalize("NFKC").toLowerCase().replace(/[\s_*-]/g, "").replace(/\((?:可选|选填|optional)\)$/, "")
    : "");
  const word = keys.findIndex(s => /^(?:word|headword|term|english(?:word|term|phrase)?|source|en|英文(?:单词|术语|词条|词组|词汇|短语|原文)?|英语|单词|短语|词语|词汇|术语|词条|词头|原文)$/.test(s));
  let translation = keys.findIndex(s => /^(?:translation|chinese(?:meaning|definition|translation)?|zh(?:cn)?|简体中文|中文(?:译文|释义|解释|翻译|含义|意思|词义)?)$/.test(s));
  if (translation === -1) translation = keys.findIndex(s => /^(?:definition|meaning|target|译文|释义|翻译|解释|含义|意思|词义)$/.test(s));
  const phonetic = keys.findIndex(s => /^(?:phonetics?|phoneticsymbol|pronunciation|ipa|(?:英式|美式|国际|英文)?音标|发音|读音)$/.test(s));
  return word >= 0 && translation >= 0 ? [word, translation, phonetic] : null;
}

function collect(rows) {
  const words = new Map();
  let columns, invalid = 0, duplicates = 0, count = 0;
  for (const row of rows) {
    if (!row.some(v => v === null || v.trim())) continue;
    if (!columns) {
      columns = header(row);
      if (columns) continue;
      columns = [0, 1, 2];
    }
    if (++count > MAX_ROWS) throw new Error(ROW_LIMIT);
    const [w, t, p] = columns;
    const word = normalizeWord(row[w]);
    const translation = row[t]?.trim() ?? "";
    const phonetic = row[p]?.trim() ?? "";
    if (!word || !translation || translation.length > 2000 || phonetic.length > 120 ||
        row[p] === null || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(translation + phonetic)) {
      invalid++;
      continue;
    }
    if (words.has(word)) duplicates++;
    words.set(word, { word, translation, phonetic });
  }
  return { entries: [...words.values()], invalid, duplicates };
}

function decode(bytes) {
  const bom = bytes[0] * 256 + bytes[1];
  const encoding = bom === 0xfffe ? "utf-16le" : bom === 0xfeff ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("无法识别文本编码。请将文件另存为 UTF-8 格式。");
    }
  }
}

// Decide once, outside quoted fields. A full-width comma inside ordinary CSV is punctuation.
function separator(text) {
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && ",，\t;".includes(c)) return c;
  }
  return ",";
}

function* delimited(text, tsv) {
  const hint = text.match(/^sep=([,，;\t])(?:\r\n?|\n)/i);
  const sep = tsv ? "\t" : hint?.[1] ?? separator(text);
  if (hint) text = text.slice(hint[0].length);
  let row = [], start = 0, quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (i === start && c === '"') {
      quoted = true;
      continue;
    }
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else quoted = false;
      }
      continue;
    }
    if (i !== text.length && c !== sep && c !== "\r" && c !== "\n") continue;
    if (row.length >= MAX_COLUMNS) throw new Error(LIMIT);
    let value = text.slice(start, i);
    if (value.startsWith('"')) {
      value = value.trimEnd();
      if (!value.endsWith('"')) throw new Error("字段的引号格式有误，请检查 CSV 或 TSV 文件。");
      value = value.slice(1, -1).replaceAll('""', '"');
    }
    row.push(value);
    if (c !== sep) {
      yield row;
      row = [];
      if (c === "\r" && text[i + 1] === "\n") i++;
    }
    start = i + 1;
  }
  if (quoted) throw new Error("有字段的双引号没有闭合，请检查 CSV 或 TSV 文件。");
}

// Check the ZIP checksum for the parts we consume, including uncompressed parts.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(bytes) {
  let n = -1;
  for (let i = 0; i < bytes.length; i++) n = (n >>> 8) ^ crcTable[(n ^ bytes[i]) & 255];
  return ~n >>> 0;
}

// Only the workbook, relationships, shared strings and first worksheet are read.
// Validate the directory and bound actual decompressed bytes before parsing XML.
function openWorkbook(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const check = ok => { if (!ok) throw new Error(BAD_XLSX); };
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) &&
         (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  check(end >= Math.max(0, bytes.length - 65557) && !u32(end + 4));
  const count = u16(end + 10), central = u32(end + 16);
  check(count > 0 && count <= 4096 && u16(end + 8) === count && central + u32(end + 12) === end);
  const parts = new Map();
  let pos = central;
  for (let n = 0; n < count; n++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50);
    const length = u16(pos + 28);
    const next = pos + 46 + length + u16(pos + 30) + u16(pos + 32);
    check(next <= end);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + length));
    check(!parts.has(name));
    parts.set(name, pos);
    pos = next;
  }
  check(pos === end);

  let remaining = 32 * MiB, tagsLeft = 3000000;
  return async function xml(name, root) {
    const part = parts.get(name);
    check(part !== undefined && !(u16(part + 8) & 1));
    const method = u16(part + 10), length = u32(part + 20), size = u32(part + 24);
    const local = u32(part + 42);
    check(local + 30 <= central && u32(local) === 0x04034b50 && u16(local + 8) === method);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    check(start + length <= central && (method === 0 || method === 8));
    check(name === decoder.decode(bytes.subarray(local + 30, local + 30 + u16(local + 26))));
    if (size > remaining) throw new Error(LIMIT);
    remaining -= size;
    let data = bytes.subarray(start, start + length);
    if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const output = new Uint8Array(size);
      let written = 0;
      for await (const chunk of stream) {
        check(written + chunk.length <= size);
        output.set(chunk, written);
        written += chunk.length;
      }
      check(written === size);
      data = output;
    }
    check(data.length === size && crc32(data) === u32(part + 16));
    const text = decoder.decode(data);
    check(!/<!DOCTYPE|<!ENTITY/i.test(text));
    // Guard against pathological numbers of tiny XML elements before allocating a DOM.
    for (let i = text.indexOf("<"); i >= 0; i = text.indexOf("<", i + 1)) {
      if (--tagsLeft < 0) throw new Error(LIMIT);
    }
    const doc = new DOMParser().parseFromString(text, "application/xml");
    check(doc.documentElement.localName === root && !doc.getElementsByTagName("parsererror").length);
    return doc;
  };
}

const tags = (node, name) => node.getElementsByTagNameNS("*", name);
function cellText(node) {
  let value = "";
  for (const text of tags(node, "t")) {
    if (text.children.length) throw new Error(BAD_XLSX);
    if (text.parentElement.localName !== "rPh") value += text.textContent;
  }
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

async function workbook(bytes) {
  const xml = openWorkbook(bytes);
  const book = await xml("xl/workbook.xml", "workbook");
  const rels = await xml("xl/_rels/workbook.xml.rels", "Relationships");
  const sheet = tags(book, "sheet")[0];
  const id = sheet && [...sheet.attributes].find(attr => attr.localName === "id")?.value;
  let page, strings;
  for (const rel of tags(rels, "Relationship")) {
    if (rel.getAttribute("TargetMode") === "External") continue;
    const target = rel.getAttribute("Target") || "";
    if (!target || target.includes("..") || target.includes(":")) continue;
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
    const type = rel.getAttribute("Type") || "";
    if (type.endsWith("/worksheet") && rel.getAttribute("Id") === id) page = path;
    if (type.endsWith("/sharedStrings")) strings = path;
  }
  if (!page) throw new Error(BAD_XLSX);
  const shared = [];
  if (strings) {
    const sst = await xml(strings, "sst");
    for (const item of sst.documentElement.children) {
      if (item.localName === "si") shared.push(cellText(item));
    }
  }
  const worksheet = await xml(page, "worksheet");
  return sheetRows(worksheet, shared);
}

function* sheetRows(doc, shared) {
  let remaining = 32 * MiB;
  const data = tags(doc, "sheetData")[0];
  if (!data) throw new Error(BAD_XLSX);
  for (const row of data.children) {
    if (row.localName !== "row") continue;
    const values = [];
    let column = 0;
    for (const cell of row.children) {
      if (cell.localName !== "c") continue;
      const ref = cell.getAttribute("r");
      if (ref) {
        const letters = ref.match(/^([A-Z]{1,3})\d+$/)?.[1];
        if (!letters) throw new Error(BAD_XLSX);
        column = 0;
        for (const c of letters) column = column * 26 + c.charCodeAt(0) - 64;
        column--;
      }
      if (column >= MAX_COLUMNS) throw new Error(BAD_XLSX);
      const type = cell.getAttribute("t");
      let value = tags(cell, "v")[0]?.textContent ?? "";
      // Never use even cached results of formulas. A null invalidates the selected field.
      if (tags(cell, "f").length || type === "e") value = null;
      else if (type === "inlineStr") value = cellText(cell);
      else if (type === "s") value = /^\d+$/.test(value) ? shared[Number(value)] ?? null : null;
      remaining -= value?.length ?? 0;
      if (remaining < 0) throw new Error(LIMIT);
      values[column++] = value;
    }
    if (values.length) yield values;
  }
}

export async function parseGlossary(file) {
  const ext = file?.name?.split(".").pop().toLowerCase();
  if (!["csv", "tsv", "xlsx"].includes(ext)) throw new Error("请选择 .csv、.tsv 或 .xlsx 格式的词库文件。");
  if (!file.size) throw new Error("文件为空，请选择有词条的文件。");
  if (file.size > 20 * MiB) throw new Error("单个文件请控制在 20 MB 以内，较大的词库可以拆分导入。");
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch { throw new Error("未能读取文件，请重新选择文件后再试。"); }
  if (ext !== "xlsx") return collect(delimited(decode(bytes), ext === "tsv"));
  try {
    return collect(await workbook(bytes));
  } catch (error) {
    if (error.message === LIMIT || error.message === ROW_LIMIT) throw error;
    throw new Error(BAD_XLSX);
  }
}
