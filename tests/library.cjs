// Runs against the real extension in a disposable profile. Optional --live
// exercises the management page's one-click update with the official source.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const http = require('node:http');

async function main() {
  const extension = path.resolve(process.env.EXT_DIR || 'extension');
  const dir = 'tmp/qa/';
  const live = process.argv.includes('--live');
  fs.mkdirSync(dir,{recursive:true});
  const server = http.createServer((req,res) => {
    res.setHeader('Content-Type','text/html;charset=utf-8');
    res.end('<!doctype html><html><body style="font:22px/1.65 Georgia;margin:60px auto;max-width:680px"><h2>Reading a technical paper</h2><p>The <span id="term">architecture</span> of this model determines how each component processes incoming data. Its name is <span id="new">leafsignal</span>.</p></body></html>');
  });
  await new Promise(ok => server.listen(0,'127.0.0.1',ok));
  const ctx = await chromium.launchPersistentContext('', {
    executablePath:process.env.CHROME || '/usr/bin/google-chrome',
    ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging'],
    headless:true, viewport:{width:1130,height:780}
  });
  try {
    const errors = [];
    ctx.setDefaultTimeout(5000);
    ctx.on('weberror',e=>errors.push(String(e.error())));
    const browser = await ctx.browser().newBrowserCDPSession();
    const {id} = await browser.send('Extensions.loadUnpacked',{path:extension});
    const prefix = 'chrome-extension://'+id+'/';
    const page = ctx.pages()[0];
    const cdp = await ctx.newCDPSession(page);
    const ax = async () => (await cdp.send('Accessibility.getFullAXTree')).nodes;
    async function press(name) {
      const b = (await ax()).find(n => n.role.value === 'button' && n.name.value === name);
      assert.ok(b, name);
      const {model:{content:[x,y,,,x2,y2]}} = await cdp.send('DOM.getBoxModel',{backendNodeId:b.backendDOMNodeId});
      await page.mouse.click((x+x2)/2,(y+y2)/2);
    }
    async function contains(text) {
      for(let n=0;n<40;n++){
        if ((await ax()).some(item=>item.name?.value?.includes(text))) return;
        await page.waitForTimeout(60);
      }
      assert.fail('Missing: '+text);
    }
    const lookup = async (selector,expect) => {
      await page.dblclick(selector);
      await page.locator('leaf-lookup:popover-open').waitFor();
      await contains(expect);
    };
    await page.goto('http://127.0.0.1:'+server.address().port);
    const popup = await ctx.newPage();
    await popup.goto(prefix+'popup.html');
    const createPage = ctx.waitForEvent('page');
    await popup.click('#manage');
    const manage = await createPage;
    await manage.waitForURL(prefix+'manage.html');
    const m = sel=>manage.locator(sel);
    const msg = async re=>{
      await m('#message').filter({hasText:re}).waitFor();
    };
    const snap = name => manage.screenshot({path:dir+name+'.png',fullPage:true});
    await m('#empty').waitFor();
    await snap('empty');
    await ctx.setOffline(true);
    await manage.click('#update');
    await msg(/现有词库仍可使用/);
    await page.bringToFront();
    await lookup('#term','基础词库');
    await manage.bringToFront();
    const upload = async (file,replace=false,preview=false)=>{
      const picker = manage.waitForEvent('filechooser');
      await manage.click('#import');
      await (await picker).setFiles(file);
      await m('#confirmImport').waitFor();
      if(preview) await snap('preview');
      if(replace) await manage.check('#overwrite');
      await manage.click('#apply');
      await msg(/专业词库已导入/);
    };
    const terms = lines=>({name:'工程术语.csv',mimeType:'text/csv',buffer:Buffer.from('英文,中文释义,音标\n'+lines)});
    await upload(terms('architecture,硬件体系结构,/a/\npartial discharge,局部放电\nBushing,绝缘套管\ntransformer,变压器\narchitecture,系统架构,/ɑː/\n,空词\n'),false,true);
    await msg(/新增 4 条/);
    await m('#rows').getByText('系统架构').waitFor();
    await upload(terms('architecture,系统整体架构'));
    await msg(/跳过同名 1 条/);
    await upload(terms('architecture,系统整体架构'),true);
    await msg(/覆盖 1 条/);
    await m('#rows').getByText('系统整体架构').waitFor();
    await page.bringToFront();
    await lookup('#term','专业词库');
    await contains('系统整体架构');
    await press('修改释义');
    await page.keyboard.insertText('软件架构，系统各模块之间的组织方式');
    await page.screenshot({path:dir+'edit.png'});
    await press('保存');
    await contains('个人词库');
    await lookup('#new','新增释义');
    await press('新增释义');
    await page.keyboard.insertText('自定义信号');
    await page.keyboard.press('Control+Enter');
    await contains('自定义信号');
    await ctx.setOffline(false); await page.reload(); await ctx.setOffline(true);
    await lookup('#term','软件架构');
    await manage.bringToFront();
    await manage.reload();
    await m('#personalCount').filter({hasText:'2'}).waitFor();
    await m('#rows').getByText('自定义信号').waitFor();
    await snap('manage');
    await manage.click('#professional');
    await m('#rows').getByText('绝缘套管').waitFor();
    await snap('professional');
    await m('#rows tr').filter({hasText:'architecture'}).getByText('自定义释义').click();
    await m('#editor').waitFor();
    assert.match(await m('#translation').inputValue(),/软件架构/);
    await manage.click('#editor [data-close]');
    for(const width of [840,740,390]) {
      await manage.setViewportSize({width,height:820});
      assert.ok(await manage.evaluate(()=>document.body.scrollWidth <= window.innerWidth));
    }
    await manage.setViewportSize({width:1130,height:780});
    await manage.click('#personal');
    const download = manage.waitForEvent('download');
    await manage.click('#export');
    await (await download).saveAs(dir+'saved.csv');
    assert.match(fs.readFileSync(dir+'saved.csv','utf8'),/软件架构/);
    await manage.fill('#find','leaf');
    await m('#rows').getByText('自定义信号').waitFor();
    await m('#rows').getByText('移除').click();
    await manage.click('#proceed');
    await msg(/已从个人词库移除/);
    const picker = manage.waitForEvent('filechooser');
    await manage.click('#restore');
    await (await picker).setFiles(dir+'saved.csv');
    await manage.click('#apply');await msg(/个人词库已导入。新增 1 条/);
    await manage.click('#add');
    await manage.fill('#word','Self check');
    await manage.fill('#translation','自检');
    await manage.click('#editor [type=submit]');
    await m('#rows').getByText('自检').waitFor();
    const xlsx = process.env.XLSX;
    if (xlsx) {
      await upload(xlsx);
      await m('#rows').getByText('深度学习').waitFor();
      const term = await manage.evaluate(()=>chrome.runtime.sendMessage({type:'lookup',word:'deep learning'}));
      assert.equal(term.result.source,'professional');
      console.log('PASS XLSX import through file picker');
    }
    console.log('PASS management, offline update fallback, import preview and merge, card editing, new word, restore');
    const query = word => manage.evaluate(word=>chrome.runtime.sendMessage({type:'lookup',word}), word);
    if (live) {
      await ctx.setOffline(false);
      await manage.click('#update');
      await m('#message').waitFor({timeout:300000});
      console.log('Initial check',await m('#message').innerText());
      assert.match(await m('#message').innerText(),/最新版本|基础词库已更新/);
      await manage.evaluate(async()=>{
        const {installBase} = await import('./store.js');
        const block = new Blob([JSON.stringify({architecture:['','旧版词条'],algorithm:['','旧版算法']})]).stream().pipeThrough(new CompressionStream('gzip'));
        await installBase({version:'temporary-test',count:2,keys:['zzzz'],updatedAt:1},[new Uint8Array(await new Response(block).arrayBuffer())]);
      });
      assert.equal((await query('algorithm')).result.translation,'旧版算法');
      await manage.click('#update');
      await m('#progress').waitFor();
      await manage.click('#stop');
      await msg(/已停止/);
      assert.equal((await query('algorithm')).result.translation,'旧版算法');
      await manage.click('#update');
      await m('#message').waitFor({timeout:300000});
      console.log('Full update',await m('#message').innerText());
      assert.match(await m('#message').innerText(),/基础词库已更新/);
      await ctx.setOffline(true);
      assert.match((await query('algorithm')).result.translation,/算法/);
      assert.equal((await query('architecture')).result.source,'personal');
      assert.equal((await query('bushing')).result.source,'professional');
      await manage.click('#reset'); await manage.click('#proceed');
      await msg(/已恢复内置/);
      assert.match((await query('algorithm')).result.translation,/算法/);
      console.log('PASS live GitHub update through user button, cancel, active lookup switch, retention, reset');
    }
    await page.bringToFront();
    await lookup('#term','软件架构');
    await press('移除'); await press('确认移除'); await contains('系统整体架构');
    await manage.bringToFront(); await manage.click('#professional');
    await m('#rows tr').filter({hasText:'architecture'}).getByText('移除').click();
    await manage.click('#proceed');await msg(/已从专业词库移除/);
    assert.equal((await query('architecture')).result.source,'base');
    assert.deepEqual(errors,[]);
    console.log('PASS deleting upper layers restores both lower layers');
  } finally {await ctx.close();server.close();}
}
main().catch(error=>{ console.error(error); process.exit(1); });
