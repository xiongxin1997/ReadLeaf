// Run from the project root with Node, Playwright, pdf-lib and a local desktop Chrome.
// Uses a fresh, temporary browser profile. All HTTP fixtures bind to loopback.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

async function samplePDF() {
  const doc = await PDFDocument.create();
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const title = await doc.embedFont(StandardFonts.TimesRomanBold);
  const heading = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = rgb(.12, .16, .16), green = rgb(.08, .35, .3);
  for (let index = 1; index <= 30; index++) {
    const p = doc.addPage([595, 842]);
    if (index === 2) continue; // Test a page without selectable text.
    const line = (s, y, font = serif, size = 13, color = text, x = 56) =>
      p.drawText(s, {x, y, size, font, color});
    line('READING SAMPLE     /     COMPUTING', 795, heading, 8.5, green);
    line(String(index).padStart(2, '0'), 795, heading, 8.5, green, 526);
    p.drawLine({start:{x:56, y:783}, end:{x:539, y:783}, thickness:.65, color:rgb(.7,.8,.77)});
    line('Measuring inference on small devices', 730, title, 27);
    line('Abstract', 689, heading, 12, green);
    const lines = [
      'A model can reach the same accuracy on two devices and still take very different amounts',
      'of time to answer a question. The architecture of a processor affects how quickly it can',
      'move data between memory and its computing units. We describe a simple experiment',
      'for measuring this difference while keeping the model and its input fixed.'
    ];
    lines.forEach((s, n) => line(s, 662 - n * 19));
    line('1     Experimental design', 544, title, 18);
    line('Begin with a small set of documents. Measure how long the device takes to process each', 516);
    line('document, and record both the waiting time and the number of words processed.', 497);
    line('2     Interpretation', 445, title, 18);
    line('A rise in throughput may come at the cost of a longer wait for the first result. Report', 417);
    line('both numbers so that the reader can compare the same task across devices.', 398);
  }
  return Buffer.from(await doc.save());
}

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<style>
body{font:22px/1.8 Georgia,serif;margin:48px auto;padding:0 16px;max-width:730px;color:#292e31}
h1{font:bold 34px/1.3 Georgia;margin:22px 0}small{font:600 12px Arial;letter-spacing:2px;color:#326f61}
input{font:18px Arial}#edge{position:fixed;bottom:0;right:3px}
</style></head><body>
<small>READING SAMPLE &nbsp; / &nbsp; COMPUTING</small>
<h1>Measuring inference on small devices</h1>
A model can reach the same accuracy on two devices and still take very different amounts of time to answer a question. The <span id="word">architecture</span> of a processor affects how quickly it can move data between memory and its computing units.
<p>For an <span id="other">algorithm</span> used in <span id="phrase">machine learning</span>, recent <span id="plural">studies</span> suggest that memory access can affect performance.</p>
<div style="margin-top:380px"><input value="abstract"><div contenteditable="true">architecture</div>
<span id="cn">中文内容</span> <span id="miss">qzxqzzxyz</span><span id="edge">throughput</span></div></body></html>`;

async function main() {
  const pdf = await samplePDF();
  const files = 'tmp/qa';
  fs.mkdirSync(files, {recursive:true});
  fs.writeFileSync(files + '/inference.pdf', pdf);
  const hits = [];
  const server = http.createServer((req,res) => {
    hits.push(req.url);
    const isPdf = req.url.startsWith('/article');
    res.setHeader('Content-Type', isPdf ? 'application/pdf' : 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none';style-src 'unsafe-inline'");
    res.end(isPdf ? pdf : html);
  });
  await new Promise(ok => server.listen(0,'127.0.0.1',ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  const ctx = await chromium.launchPersistentContext('', {
    executablePath:process.env.CHROME || '/usr/bin/google-chrome',
    ignoreDefaultArgs:['--disable-extensions'], args:['--enable-unsafe-extension-debugging'],
    headless:true, viewport:{width:1090, height:740}
  });
  try {
    const errors = [], remote = [];
    ctx.on('weberror', e=>errors.push(String(e.error())));
    ctx.on('request', r=>{ if (/^https?:/.test(r.url()) && !r.url().startsWith(base+'/')) remote.push(r.url()); });
    const browser = await ctx.browser().newBrowserCDPSession();
    const {id} = await browser.send('Extensions.loadUnpacked', {path:path.resolve(process.env.EXT_DIR || 'extension')});
    const prefix = 'chrome-extension://' + id + '/';
    const reader = prefix + 'reader.html';
    const page = ctx.pages()[0];
    page.setDefaultTimeout(4500);
    const cdp = await ctx.newCDPSession(page);
    const card = page.locator('leaf-lookup:popover-open');
    const expectCard = async pattern => {
      await card.waitFor({state:'visible'});
      const labels = (await cdp.send('Accessibility.getFullAXTree')).nodes
        .filter(n=>n.role.value==='StaticText').map(n=>n.name.value).join(' ');
      assert.match(labels, pattern);
      const r = await card.boundingBox(), size = page.viewportSize();
      assert.ok(r.x>=0 && r.y>=0 && r.x+r.width<=size.width+1 && r.y+r.height<=size.height+1);
    };
    const noCard = async () => {
      await page.waitForTimeout(140);
      assert.equal(await card.count(),0);
    };
    const drag = async sel => {
      const r = await page.locator(sel).boundingBox();
      await page.mouse.move(r.x+1,r.y+r.height/2);
      await page.mouse.down();
      await page.mouse.move(r.x+r.width-1,r.y+r.height/2,{steps:7});
      await page.mouse.up();
    };
    const snap = async name => page.screenshot({path:files+'/'+name+'.png'});
    await page.goto(base);
    await ctx.setOffline(true);
    const before = hits.length;
    await drag('#word');
    await expectCard(/架构/);
    await snap('web');
    await page.keyboard.press('Escape');
    await noCard();
    await page.dblclick('#other');
    await expectCard(/算法/);
    await page.mouse.click(5,5);
    await noCard();
    await drag('#phrase');
    await expectCard(/机器学习/);
    await page.dblclick('#plural');
    await expectCard(/研究/);
    await page.dblclick('#edge');
    await expectCard(/吞吐量/);
    await page.dblclick('#miss');
    await expectCard(/未收录/);
    for (const selector of ['input','[contenteditable]','#cn']) {
      await page.dblclick(selector); await noCard();
    }
    console.log('PASS offline drag, double-click, word forms, phrase, edge placement, dismiss, editable exclusions');
    const popup = await ctx.newPage();
    await popup.setViewportSize({width:348,height:366});
    await popup.goto(prefix+'popup.html');
    await popup.screenshot({path:files+'/popup.png'});
    await popup.dblclick('em');
    await popup.locator('leaf-lookup:popover-open').waitFor();
    await popup.keyboard.press('Escape');
    await popup.uncheck('#enabled');
    await page.bringToFront();
    await page.dblclick('#word'); await noCard();
    await popup.check('#enabled');
    await page.dblclick('#word'); await expectCard(/架构/);
    await popup.close();
    await page.goto(reader);
    await snap('open');
    await page.setInputFiles('#file',files+'/inference.pdf');
    const span = page.locator('.page[data-page="1"] .textLayer span').filter({hasText:'architecture'}).first();
    const pick = async () => {
      await span.waitFor();
      // Compute a physical click position using the original PDF coordinates,
      // independent of the overlay, so an offset text layer fails this test.
      const paper = await page.locator('.page[data-page="1"] canvas').boundingBox();
      const xy = [paper.x + paper.width * 265 / 595, paper.y + paper.height * (842-647) / 842];
      await page.mouse.dblclick(...xy);
      await expectCard(/架构/);
    };
    await pick();
    await snap('pdf');
    await page.click('#next');
    await page.waitForSelector('.page[data-page="2"] .page-note');
    await page.fill('#number','24'); await page.press('#number','Enter');
    await page.waitForSelector('.page[data-page="24"] .textLayer span');
    await page.click('#plus'); await page.click('#minus'); await page.click('#fit');
    await page.waitForSelector('.page[data-page="24"] .textLayer span');
    assert.ok(await page.locator('canvas').count() < 8);
    assert.equal(before,hits.length);
    console.log('PASS popup, activation toggle, offline PDF, blank page, zoom, long PDF, no HTTP requests during offline use');
    await ctx.setOffline(false);
    const link=base+'/article?id=37&lang=en';
    await page.goto(link,{waitUntil:'commit'});
    await page.waitForURL(u=>u.href.startsWith(reader+'#url='));
    await pick();
    await page.click('#original');
    await page.waitForURL(link);await page.waitForTimeout(260);
    assert.equal(page.url(),link);
    await page.goto(reader);
    await page.fill('#url',link);
    await page.press('#url','Enter');
    await pick();
    await page.click('#original'); await page.waitForURL(link);
    await page.waitForTimeout(200);
    assert.equal(page.url(),link);
    console.log('PASS automatic PDF, original reader fallback, pasted link');
    assert.deepEqual(errors,[]);assert.deepEqual(remote,[]);
    console.log('PASS no browser errors or external HTTP traffic');
  } finally {
    await ctx.close();
    server.close();
  }
}
main().catch(err=>{console.error(err);process.exit(1)});
