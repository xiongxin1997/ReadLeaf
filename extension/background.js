import { handleWord } from './dictionaries.js';

const reader = chrome.runtime.getURL('reader.html');
const supported = url => /^(https?:\/\/|file:\/\/\/)/i.test(url);
const withoutHash = url => url?.split('#', 1)[0];

// A PDF's outer document sends this once. Recheck the tab before navigating
// so that a slow extension wake-up never displaces a newer document.
async function openPdf(sender) {
  const id = sender.tab.id;
  const key = 'native-' + id;
  const [prefs, skip, tab] = await Promise.all([
    chrome.storage.local.get({ autoPdf: true, enabled: true }),
    chrome.storage.session.get(key),
    chrome.tabs.get(id)
  ]);
  if (skip[key]) {
    await chrome.storage.session.remove(key);
    if (skip[key] > Date.now()) return;
  }
  const url = tab.pendingUrl || tab.url;
  if (!prefs.enabled || !prefs.autoPdf || !url || withoutHash(url) !== withoutHash(sender.url)) return;
  await chrome.tabs.update(id, { url: reader + '#url=' + encodeURIComponent(url) });
}

async function openOriginal(sender) {
  const id = sender.tab.id;
  // History.replaceState updates the reader link without changing sender.url.
  const current = await chrome.tabs.get(id);
  if (current.pendingUrl || !current.url?.startsWith(reader + '#url=')) return;
  const url = new URLSearchParams(new URL(current.url).hash.slice(1)).get('url');
  if (!url || !supported(url)) return;
  // No browsing history is retained. Bypass the viewer once for this tab.
  await chrome.storage.session.set({ ['native-' + id]: Date.now() + 15000 });
  await chrome.tabs.update(id, { url });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (['lookup', 'savePersonal', 'removePersonal'].includes(message?.type)) {
    handleWord(message).then(reply).catch(() => {
      reply({ error: message.type === 'lookup' ? '无法读取本地词库。' : '无法写入个人词库，请检查可用空间后重试。' });
    });
    return true;
  }
  if (!sender.tab || sender.frameId !== 0) return;
  if (message?.type === 'pdfDocument' && supported(sender.url)) {
    openPdf(sender).catch(() => {}); // The tab may already have closed.
  }
  if (message?.type === 'openOriginal' && withoutHash(sender.url) === reader) {
    openOriginal(sender).catch(() => {});
  }
});
