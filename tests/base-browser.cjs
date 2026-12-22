// Optional live test. Requires Playwright and Chrome, transfers ~66 MB.
// Puts a dummy old version only in an ephemeral profile to exercise a full
// GitHub -> dedicated worker -> IndexedDB -> offline lookup round trip.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');

async function main() {
  if (!process.argv.includes('--live')) {
    console.log('Use node tests/base-browser.cjs --live to test with GitHub.');
    return;
  }
  const context = await chromium.launchPersistentContext('', {
    executablePath: process.env.CHROME || '/usr/bin/google-chrome',
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
    headless: true
  });
  try {
    const browser = await context.browser().newBrowserCDPSession();
    const { id } = await browser.send('Extensions.loadUnpacked', {
      path: path.resolve(process.env.EXT_DIR || 'extension')
    });
    const page = context.pages()[0];
    await page.goto('chrome-extension://' + id + '/popup.html');
    const { updated, rechecked } = await page.evaluate(async () => {
      const store = await import('./store.js');
      await store.installBase({ version:'old', count:1, keys:['zzzz'], updatedAt:1 }, [new Uint8Array([0])]);
      function job() {
        return new Promise((resolve, reject) => {
          const worker = new Worker('update-worker.js', { type: 'module' });
          worker.onerror = error => reject(new Error(error.message));
          worker.onmessage = ({data}) => {
            if (data.progress) return;
            worker.terminate();
            if (data.error) reject(new Error(data.error));
            else resolve(data.result);
          };
        });
      }
      return { updated: await job(), rechecked: await job() };
    });
    assert.ok(updated.changed && updated.count > 700000);
    assert.deepEqual(rechecked, { ...updated, changed: false });
    await context.setOffline(true);
    const words = await page.evaluate(async () => {
      const { baseInfo, readBlock } = await import('./store.js');
      const { lookup } = await import('./lookup.js');
      const info = await baseInfo();
      const source = { ...info, readBlock: number => readBlock(info.version, number) };
      const samples = ['algorithms', 'wrote', 'partial discharge', 'architecture', 'neuroscience'];
      return Promise.all(samples.map(async word => (await lookup(word, source))?.translation));
    });
    [/算法/, /写/, /局部放电/, /架构/, /神经/].forEach((pattern, i) => assert.match(words[i], pattern));
    console.log('Verified full live update, recheck, and offline lookup', updated);
  } finally {
    await context.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
