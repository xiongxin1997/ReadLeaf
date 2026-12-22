// Run with Node 22.12+ from any directory. No network and no npm packages.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { lookup } from "../extension/lookup.js";
import lastKeys from "../extension/dict/index.js";

const extension = new URL("../extension/", import.meta.url);
let reads = 0;
let failRead = false;
globalThis.chrome = { runtime: { getURL: path => new URL(path, extension) } };
globalThis.fetch = async url => {
  assert.equal(url.protocol, "file:");
  assert.match(url.pathname, /\/dict\/block-\d+\.gz$/);
  reads++;
  if (failRead) throw new Error("test read failure");
  return new Response(await readFile(url));
};

for (const key of [null, undefined, {}, "", "中文", "1 2 3", "A".repeat(512), "this is a long sentence"]) {
  assert.equal(await lookup(key), null);
}
assert.equal(reads, 0);
failRead = true;
await assert.rejects(lookup("architecture"), /test read failure/);
failRead = false;
const repeated = await Promise.all(Array.from({ length: 20 }, () => lookup("architecture")));
assert.equal(reads, 2);
assert.equal(repeated[0].phonetic, "ˈɑːkɪtektʃə");
assert.ok(repeated.every(item => item.translation.includes("架构")));

const examples = [
  ["power transformers", "变压器"], ["partial discharge", "局部放电"], ["frequency domain", "频域"],
  ["Architecture’s", "架构"], ["  ALGORITHMS. ", "算法", "algorithm"],
  ["ﬁne‑tuning", "微调"], ["eﬃciency", "效率"], ["in\u00adference", "推理"],
  ["Hetero-\ngeneous", "异构"], ["throughput", "吞吐量"],
  ["studies", "研究", "study"], ["running", "跑步"], ["analyses", "分析", "analysis"],
  ["went", "去", "go"], ["written", "书面"], ["taken", "拿", "take"],
  ["children", "孩子"], ["hypotheses", "假设"], ["transformers", "注意力"],
  ["machine\nlearning", "机器学习"], ["machine-learning", "机器学习"],
  ["convolutional neural networks", "卷积神经网络"], ["state–of–the–art", "最先进"],
  ["datasets", "数据集"], ["methodology", "方法论"], ["PDF", "文档"],
  ["API", "接口"], ["criterion", "标准"], ["biology", "生物"],
  ["international", "国际"], ["constructor", "构造"], ["Oxford", "牛津"]
];
for (const [input, translation, headword] of examples) {
  const item = await lookup(input);
  assert.ok(item?.translation.includes(translation), input + " => " + JSON.stringify(item));
  if (headword) assert.equal(item.word, headword);
}
assert.match((await lookup("study")).translation, /\nv\./);
assert.equal(await lookup("zzqxqtnonsense"), null);

let count = 0;
let previous = "";
const aliases = [];
const headwords = new Set();
for (const [id, endKey] of lastKeys.entries()) {
  const data = await readFile(new URL("dict/block-" + id + ".gz", extension));
  const block = JSON.parse(gunzipSync(data));
  // Integer-like object keys are reordered by JS, so check lexical ordering explicitly.
  for (const key of Object.keys(block).sort()) {
    assert.ok(key > previous && key <= endKey, key);
    previous = key;
    const item = block[key];
    if (typeof item === "string") aliases.push([key, item]);
    else {
      assert.equal(typeof item[0], "string");
      assert.match(item[1], /\p{Script=Han}/u);
      headwords.add(key);
    }
    count++;
  }
  assert.equal(previous, endKey);
}
for (const [key, to] of aliases) assert.ok(headwords.has(to), key + " => " + to);
assert.ok(count > 700000);
console.log("Verified", count, "keys across", lastKeys.length, "blocks and", examples.length, "offline lookups.");
