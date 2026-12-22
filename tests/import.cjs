// Run from the project root. Requires Playwright, Chrome and Python with openpyxl & xlsxwriter.
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path");
const assert = require("node:assert/strict");

async function main() {
  execFileSync(process.env.PYTHON || "python3", ["tests/import_samples.py"]);
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging"],
    headless: true,
  });
  try {
    const cdp = await ctx.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: path.resolve(process.env.EXT_DIR || "extension") });
    const page = ctx.pages()[0];
    const external = [];
    ctx.on("request", r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
    await page.goto("chrome-extension://" + id + "/reader.html");
    const parse = (name, bytes) => page.evaluate(async ([name, data]) => {
      const { parseGlossary } = await import("./import.js");
      const file = new File([typeof data === "string" ? data : new Uint8Array(data)], name);
      return parseGlossary(file);
    }, [name, typeof bytes === "string" ? bytes : Array.from(bytes ?? fs.readFileSync("tmp/import/" + name))]);

    assert.deepEqual(await parse("test.CSV", '\ufeff\r\n英文,中文释义,音标（可选）\r\n' +
      'Key,"主键，关键字",\r\nBayes,"贝叶斯, ""统计""\n定理",/b/\r\nkey,键\n\n' +
      'bad!,标点\n,无单词\nmissing,,音标\n***,星号\nlong,'+"义".repeat(2001)+"\nipa,音标,"+"A".repeat(121)),
    { entries: [{ word:"key", translation:"键", phonetic:"" },
                { word:"bayes", translation:'贝叶斯, "统计"\n定理', phonetic:"/b/" }], invalid:6, duplicates:1 });
    assert.deepEqual((await parse("test.tsv", 'Four Word Entry Here\t含义，补充\t/音标/\n')).entries,
      [{word:"four word entry here", translation:"含义，补充", phonetic:"/音标/"}]);
    assert.deepEqual((await parse("cn.csv")).entries, [{word:"speed", translation:"速度", phonetic:"/spiːd/"}]);
    assert.deepEqual(await parse("inline.xlsx"), {
      entries:[{word:"deep learning", translation:"深度学习", phonetic:""},
               {word:"term", translation:"术语", phonetic:"/tɜːm/"}],
      invalid:2, duplicates:1
    });
    assert.deepEqual(await parse("ordered.xlsx"), {
      entries:[{word:"signal", translation:"信号", phonetic:"/sɪgnəl/"}], invalid:1, duplicates:0
    });
    assert.equal((await parse("shared.xlsx")).entries[0].word, "ignore");
    await assert.rejects(parse("bad.xls", "invalid"), /请选择/);
    await assert.rejects(parse("bad.csv", 'word,"unclosed'), /引号/);
    await assert.rejects(parse("bad.xlsx", "invalid"), /Excel/);
    await assert.rejects(parse("huge.csv", "term,字\n".repeat(100001)), /10 万/);
    const malformed = fs.readFileSync("tmp/import/inline.xlsx");
    const index = malformed.indexOf("xl/workbook.xml", malformed.indexOf(Buffer.from([0x50,0x4b,1,2]))) - 46;
    assert.ok(index > 0);
    malformed.writeUInt32LE(33 * 1024 ** 2, index + 24);
    await assert.rejects(parse("large.xlsx", malformed), /文件内容过多/);
    malformed.writeUInt32LE(1, index + 24);
    await assert.rejects(parse("short.xlsx", malformed), /Excel/);
    assert.deepEqual(external, []);
    console.log("Offline CSV, TSV, Excel, duplicate handling and import limits passed.");
  } finally {
    await ctx.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
