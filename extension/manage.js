import { BUNDLED } from './dict/baseline.js';
import { parseGlossary } from './import.js';
import { normalizeWord } from './lookup.js';
import { pageOf, allEntries, summary, mergeEntries, resetBase, removeEntry, layers } from './store.js';

const $ = id => document.getElementById(id);
const names = { personal: '个人词库', professional: '专业词库' };
const number = value => value.toLocaleString('zh-CN');
const pageSize = 12;
let layer = 'personal', previous = [''], serial = 0;
let pending = null, target, worker;

function notify(text, warning = false) {
  $('message').classList.toggle('warning', warning);
  $('message').querySelector('span').textContent = text;
  $('message').hidden = false;
}
$('dismiss').onclick = () => { $('message').hidden = true; };
function fail(error) {
  notify(error.name === 'QuotaExceededError' ? '本地空间不足，请清理磁盘后重试。' :
    error instanceof DOMException ? '无法访问本地词库，请刷新页面后重试。' : error.message, true);
}
function cell(row, text) {
  const td = row.insertCell();
  td.textContent = text;
  return td;
}
function action(parent, title, fn) {
  const b = document.createElement('button');
  b.className = 'text';
  b.textContent = title;
  b.onclick = fn;
  parent.append(b);
}

async function refresh() {
  const stamp = ++serial;
  const prefix = $('find').value.normalize('NFKC').trim().toLowerCase().replace(/[’‘]/g, "'");
  const [totals, items] = await Promise.all([summary(), pageOf(layer, prefix, previous.at(-1), pageSize + 1)]);
  if (stamp !== serial) return;
  if (!items.length && previous.length > 1) { previous.pop(); return refresh(); }
  const base = totals.base || BUNDLED;
  $('baseCount').textContent = number(base.count);
  $('version').textContent = 'ECDICT · ' + (totals.base ? '已更新 ' : '内置版 ') + base.version.slice(0, 8);
  $('version').title = base.version;
  $('reset').hidden = !totals.base;
  for (const key of Object.keys(names)) {
    $(key + 'Count').textContent = number(totals[key]);
    $(key).setAttribute('aria-pressed', key === layer);
  }
  const personal = layer === 'personal';
  $('restore').hidden = !personal;
  $('export').disabled = !totals[layer];
  $('list').hidden = !items.length;
  $('empty').hidden = !!items.length;
  $('empty').querySelector('h3').textContent = prefix ? '没有匹配的词条' : personal ? '还没有个人词条' : '还没有专业词条';
  $('empty').querySelector('p').textContent = prefix ? '试试更短的英文前缀。' : personal ?
    '在网页或 PDF 里选中单词，点击「修改释义」或「新增释义」，保存后就能在这里找到它。' :
    '点击「导入专业词库」，选择术语表。可先下载模板查看格式。';

  const rows = $('rows');
  rows.replaceChildren();
  for (const item of items.slice(0, pageSize)) {
    const tr = rows.insertRow();
    const word = cell(tr, item.word);
    if (item.phonetic) {
      const ipa = document.createElement('small');
      ipa.textContent = '/' + item.phonetic.replace(/^\/|\/$/g, '') + '/';
      word.append(ipa);
    }
    const text = document.createElement('div');
    text.textContent = text.title = item.translation;
    cell(tr, '').append(text);
    const controls = document.createElement('div');
    controls.className = 'end';
    cell(tr, '').append(controls);
    action(controls, personal ? '编辑' : '自定义释义', async () => {
      try {
        // Never prefill an older professional translation over a personal edit.
        const [existing] = await layers(item.word);
        edit(existing || item);
      } catch (error) { fail(error); }
    });
    action(controls, '移除', () => {
      const source = layer;
      ask('移除词条', '从' + names[source] + '移除「' + item.word + '」？其他词库中的释义会保留。', '确认移除', async () => {
        await removeEntry(source, item.word);
        notify('已从' + names[source] + '移除「' + item.word + '」。');
        await refresh();
      });
    });
  }
  $('pager').hidden = items.length <= pageSize && previous.length === 1;
  $('pager').querySelector('small').textContent = '第 ' + previous.length + ' 页';
  $('prev').disabled = previous.length === 1;
  $('next').disabled = items.length <= pageSize;
  $('next').onclick = () => {
    $('next').disabled = true;
    previous.push(items[pageSize-1].word);
    refresh().catch(fail);
  };
}
function switchTo(key, filter = '') {
  layer = key;
  previous = [''];
  $('find').value = filter;
  refresh().catch(fail);
}
for (const key of Object.keys(names)) $(key).onclick = () => switchTo(key);
$('prev').onclick = () => {
  if (previous.length > 1) previous.pop();
  refresh().catch(fail);
};
$('find').oninput = () => { previous = ['']; refresh().catch(fail); };
window.addEventListener('focus', () => refresh().catch(fail));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

function ask(title, text, label, fn) {
  const dialog = $('confirm');
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('p').textContent = text;
  $('proceed').textContent = label;
  $('proceed').onclick = () => {
    dialog.close();
    fn().catch(fail);
  };
  dialog.showModal();
}

const editor = $('editor');
function edit(item) {
  editor.querySelector('h2').textContent = item ? '自定义个人释义' : '新增个人词条';
  $('word').value = item?.word || '';
  $('word').readOnly = !!item;
  $('translation').value = item?.translation || '';
  $('phonetic').value = item?.phonetic.replace(/^\/|\/$/g, '') || '';
  $('editError').textContent = '';
  editor.showModal();
  (item ? $('translation') : $('word')).focus();
}
$('add').onclick = () => edit();
editor.querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const word = normalizeWord($('word').value);
  const error = $('editError');
  if (!word) { error.textContent = '请输入英文单词或最多四个词的短语。'; return; }
  try {
    if (!$('word').readOnly && (await layers(word))[0]) {
      error.textContent = '个人词库已有这个词，请在列表中找到它并点击「编辑」。';
      return;
    }
    const response = await chrome.runtime.sendMessage({
      type:'savePersonal', word, translation:$('translation').value,
      phonetic:$('phonetic').value.trim().replace(/^\/|\/$/g, '')
    });
    if (response.error) { error.textContent = response.error; return; }
    editor.close();
    notify('「' + word + '」已保存，下次划词会优先显示个人释义。');
    switchTo('personal');
  } catch { error.textContent = '保存失败，请检查存储空间或刷新页面后重试。'; }
};

function selectFile(key) {
  target = key;
  $('file').value = '';
  $('file').click();
}
$('import').onclick = () => selectFile('professional');
$('restore').onclick = () => selectFile('personal');
const preview = $('confirmImport');
preview.onclose = () => { pending = null; };
$('file').onchange = async () => {
  const file = $('file').files[0];
  if (!file) return;
  const to = target;
  $('import').disabled = $('restore').disabled = true;
  notify('正在本机读取词条…');
  try {
    const { entries, invalid, duplicates } = await parseGlossary(file);
    if (!entries.length) throw new Error('没有可导入的词条。请检查首张工作表或文本列，至少需要英文和中文释义。');
    pending = { to, entries };
    preview.querySelector('h2').textContent = '导入' + names[to];
    $('fileName').textContent = file.name + ' · 预览前 ' + Math.min(5, entries.length) + ' 条';
    $('overwrite').checked = false;
    const hasIPA = entries.some(item => item.phonetic);
    preview.querySelector('thead th:last-child').hidden = !hasIPA;
    const body = preview.querySelector('tbody');
    body.replaceChildren();
    for (const item of entries.slice(0,5)) {
      const row = body.insertRow();
      cell(row, item.word);
      cell(row, item.translation.slice(0,120) + (item.translation.length > 120 ? '…' : ''));
      if (hasIPA) cell(row, item.phonetic || '—');
    }
    $('stats').textContent = '有效 ' + number(entries.length) + ' 条，跳过无效行 ' + number(invalid)
      + ' 条。文件内重复 ' + number(duplicates) + ' 条，保留最后一个有效值。';
    $('policy').textContent = '默认保留已有词条。' + (to === 'professional' ? '不影响个人释义和基础词库。' : '导入后个人释义优先显示。');
    $('message').hidden = true;
    preview.showModal();
  } catch (error) { fail(error); }
  finally { $('import').disabled = $('restore').disabled = false; }
};
$('apply').onclick = async () => {
  const { to, entries } = pending;
  const replace = $('overwrite').checked;
  preview.close();
  $('import').disabled = $('restore').disabled = true;
  notify('正在写入' + names[to] + '…');
  try {
    const {added, replaced} = await mergeEntries(to, entries, replace);
    notify(names[to] + '已导入。新增 ' + number(added) + ' 条，覆盖 ' + number(replaced)
      + ' 条，跳过同名 ' + number(entries.length - added - replaced) + ' 条。');
    switchTo(to);
  } catch (error) { fail(error); }
  finally { $('import').disabled = $('restore').disabled = false; }
};

function csvCell(text) {
  // Keep Excel from interpreting user-supplied text as a formula.
  const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"','""') + '"';
}
$('export').onclick = async () => {
  const from = layer;
  try {
    const entries = await allEntries(from);
    const csv = entries.map(e => [e.word,e.translation,e.phonetic].map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff英文,中文释义,音标\r\n',csv], { type:'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '叶读-' + names[from] + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  } catch (error) { fail(error); }
};

function finishUpdate(message, warning = false) {
  worker?.terminate();
  worker = null;
  $('progress').hidden = true;
  $('update').disabled = $('reset').disabled = false;
  notify(message, warning);
  refresh().catch(fail);
}
$('update').onclick = () => {
  if (worker) return;
  $('update').disabled = $('reset').disabled = true;
  $('message').hidden = true;
  $('stop').disabled = false;
  $('progress').hidden = false;
  $('progress').querySelector('span').textContent = '正在检查基础词库…';
  try {
    worker = new Worker('update-worker.js', { type:'module' });
    worker.onmessage = ({ data }) => {
      if (data.error) return finishUpdate(data.error + ' 现有词库仍可使用。', true);
      if (data.result) return finishUpdate(data.result.changed
        ? '基础词库已更新，共 ' + number(data.result.count) + ' 条。个人和专业词库均已保留。'
        : '基础词库已经是最新版本，无需下载。');
      if (data.progress.startsWith('正在保存')) $('stop').disabled = true;
      $('progress').querySelector('span').textContent = data.progress + ' 请保持本页打开。';
    };
    worker.onerror = () => finishUpdate('未能完成更新，现有词库仍可使用。请重试。', true);
  } catch { finishUpdate('更新组件启动失败，请重新加载扩展。', true); }
};
$('stop').onclick = () => finishUpdate('已停止更新。');
$('reset').onclick = () => ask('恢复内置版', '删除已下载的基础词库并使用随扩展附带的版本？个人和专业词条均会保留。', '恢复内置版', async () => {
  await navigator.locks.request('readleaf-base-update', { ifAvailable:true }, async lock => {
    if (!lock) throw new Error('正在更新基础词库，请稍后再试。');
    await resetBase();
  });
  notify('已恢复内置基础词库。');
  await refresh();
});
refresh().catch(fail);
