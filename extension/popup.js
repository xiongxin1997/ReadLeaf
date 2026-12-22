'use strict';
const enabled = document.getElementById('enabled');
const autoPdf = document.getElementById('autoPdf');
const reader = document.getElementById('reader');
const hint = document.getElementById('hint');
function sync() {
  autoPdf.disabled = !enabled.checked;
  hint.textContent = enabled.checked ? '双击下方任一单词试试' : '选中即查已暂停';
}
chrome.storage.local.get({ enabled:true, autoPdf:true }).then(p => {
  enabled.checked = p.enabled;
  autoPdf.checked = p.autoPdf;
  sync();
});
for (const toggle of [enabled, autoPdf]) {
  toggle.addEventListener('change', () => {
    chrome.storage.local.set({ [toggle.id]: toggle.checked });
    sync();
  });
}

let source = '';
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (/^(?:https?:\/\/|file:\/\/\/).*\.pdf(?:[?#]|$)/i.test(tab?.url)) {
    source = tab.url;
    reader.querySelector('span').textContent = '打开当前 PDF';
  }
});
reader.addEventListener('click', async () => {
  const url = chrome.runtime.getURL('reader.html') + (source ? '#url=' + encodeURIComponent(source) : '');
  await chrome.tabs.create({url});
  window.close();
});

document.getElementById('manage').addEventListener('click', async () => {
  await chrome.runtime.openOptionsPage();
  window.close();
});
