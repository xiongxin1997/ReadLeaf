(() => {
  'use strict';
  if (document.contentType === 'application/pdf') {
    // Chrome's PDF text lives inside its protected viewer, not this document.
    if (window === top && performance.getEntriesByType('navigation')[0]?.type !== 'back_forward') {
      const open = () => chrome.runtime.sendMessage({ type: 'pdfDocument' }).catch(() => {});
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open, { once: true });
      else open();
    }
    return;
  }
  if (!['text/html', 'application/xhtml+xml', 'text/plain'].includes(document.contentType)) return;

  let enabled = true, dragging = false, timer, card, ticket = 0;
  let ignoreSelection = false;
  const editable = node => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return el?.isContentEditable || !!el?.closest('input,textarea,select,[role="textbox"],[contenteditable="true"]');
  };
  function close() {
    clearTimeout(timer);
    ticket++;
    card?.host.remove();
    card = null;
  }
  function setEnabled(on) {
    enabled = on;
    if (!enabled) close();
  }
  chrome.storage.local.get({ enabled: true }).then(p => setEnabled(p.enabled));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) setEnabled(changes.enabled.newValue !== false);
  });

  // Only inspect explicitly selected short English text. Never read form values,
  // the clipboard or surrounding sentences.
  function selected() {
    const s = getSelection();
    if (!s?.rangeCount || s.isCollapsed || editable(s.anchorNode) || editable(s.focusNode) ||
        editable(document.activeElement)) return;
    const raw = s.toString().trim();
    if (!raw || raw.length > 256) return;
    const word = raw.normalize('NFKC').replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
      .replace(/[‐‑‒–−]/g, '-').replace(/[’‘ʼ]/g, "'")
      .replace(/-\s*\n\s*/g, '-').replace(/\s+/g, ' ')
      .replace(/^[\s"'“”‘’.,:;?!()\[\]{}<>«»，。；：！？（）]+|[\s"'“”‘’.,:;?!()\[\]{}<>«»，。；：！？（）]+$/g, '');
    if (word.length > 90 || !/[A-Za-z]/.test(word) || !/^[A-Za-z0-9][A-Za-z0-9'-]*(?: [A-Za-z0-9][A-Za-z0-9'-]*){0,3}$/.test(word)) return;
    const rect = [...s.getRangeAt(0).getClientRects()].find(r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight);
    if (rect) return { word, rect };
  }
  async function read() {
    if (!enabled || dragging || ignoreSelection || !chrome.runtime.id) return;
    const data = selected();
    if (!data) return close();
    const mine = ++ticket;
    try {
      const response = await chrome.runtime.sendMessage({ type: 'lookup', word: data.word });
      if (mine !== ticket || selected()?.word !== data.word) return;
      show(data, response);
    } catch {
      // Old content scripts are invalidated by Chrome after a manual reload.
      if (mine === ticket && chrome.runtime.id) show(data, { error: true });
    }
  }
  function queue() {
    clearTimeout(timer);
    if (enabled && !dragging && !ignoreSelection) timer = setTimeout(read, 44);
  }

  function inside(e) {
    return card && e.composedPath().includes(card.host);
  }
  function interact() {
    // Editing the form clears the document selection and may create another one.
    // Keep its original word stable and cancel any pending selection lookup.
    clearTimeout(timer);
    ticket++;
    ignoreSelection = true;
    dragging = false;
  }
  document.addEventListener('pointerdown', e => {
    if (inside(e)) return interact();
    ignoreSelection = false;
    close();
    dragging = true;
  }, true);
  document.addEventListener('pointerup', e => {
    dragging = false;
    if (e.button === 0 && !editable(e.target)) queue();
  }, true);
  document.addEventListener('pointercancel', () => { dragging = false; }, true);
  document.addEventListener('selectionchange', () => {
    if (dragging || ignoreSelection || !enabled) return;
    if (getSelection()?.isCollapsed) close();
    else queue();
  });
  window.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) {
      if (inside(e)) e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'Escape' && card) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (card.cancel) card.cancel();
      else close();
    } else if (inside(e)) {
      // Page-level hotkeys (including arrows and Space) must not steal typing.
      e.stopImmediatePropagation();
      if (e.isTrusted && (e.ctrlKey || e.metaKey) && e.key === 'Enter' && card.submit) {
        e.preventDefault();
        card.submit();
      }
    } else if (e.shiftKey && e.key.startsWith('Arrow')) {
      ignoreSelection = dragging = false;
    }
  }, true);
  for (const event of ['keyup','keypress','beforeinput','input','compositionstart','compositionupdate','compositionend']) {
    window.addEventListener(event, e => {
      if (!inside(e)) return;
      e.stopImmediatePropagation();
      if (e.type === 'input' && card.message.textContent) {
        card.message.textContent = '';
        card.place();
      }
    }, true);
  }
  document.addEventListener('scroll', e => {
    if (inside(e) || card?.cancel) return;
    if (card || !dragging) close();
  }, true);
  window.addEventListener('resize', () => card?.cancel ? card.place() : close());
  window.addEventListener('pagehide', close);
  document.addEventListener('visibilitychange', () => { if (document.hidden && !card?.cancel) close(); });

  function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    parent.append(el);
    return el;
  }
  function button(parent, text, fn, cls) {
    const el = add(parent, 'button', text, cls);
    el.type = 'button';
    el.addEventListener('click', fn);
    return el;
  }
  const plainIPA = value => (value || '').trim().replace(/^\/+|\/+$/g, '').trim();
  const sources = { base: '基础词库', professional: '专业词库', personal: '个人词库' };
  function show({word, rect}, response) {
    card?.host.remove();
    const host = document.createElement('leaf-lookup');
    card = {host, place};
    host.setAttribute('popover', 'manual');
    host.setAttribute('lang', 'zh-CN');
    const shadow = host.attachShadow({ mode: 'closed' });
    const css = new CSSStyleSheet();
    css.replaceSync(styles);
    shadow.adoptedStyleSheets = [css];
    shadow.addEventListener('focusin', interact);
    for (const event of ['click','dblclick','mousedown','mouseup','pointerdown','pointerup','copy','cut','paste']) {
      shadow.addEventListener(event, e => e.stopPropagation());
    }
    const box = add(shadow, 'section');
    const head = add(box, 'header');
    add(head, 'strong', word);
    const x = button(head, '×', close, 'close');
    x.title = '关闭 (Esc)';
    x.setAttribute('aria-label', '关闭释义');
    const body = add(box, 'div');
    const message = add(box, 'div', '', 'error');
    message.setAttribute('role', 'alert');
    card.message = message;
    const footer = add(box, 'footer');
    document.documentElement.append(host);
    host.showPopover();
    let busy = false;

    function place() {
      const {width, height} = host.getBoundingClientRect();
      const pad = 8;
      const x0 = rect.left + (rect.width - width) / 2;
      const down = rect.bottom + pad;
      const up = rect.top - height - pad;
      const y0 = down + height <= innerHeight - pad || (up < pad && rect.top < innerHeight - rect.bottom) ? down : up;
      const clamp = (v, limit) => Math.round(Math.max(pad, Math.min(v, limit - pad))) + 'px';
      host.style.setProperty('left', clamp(x0, innerWidth - width), 'important');
      host.style.setProperty('top', clamp(y0, innerHeight - height), 'important');
    }
    function reset(editing) {
      card.cancel = editing ? () => { if (!busy) display(); } : null;
      card.submit = null;
      body.replaceChildren();
      footer.replaceChildren();
      message.textContent = '';
      box.scrollTop = 0;
    }
    function display() {
      reset(false);
      const {result, error} = response;
      const notes = [];
      if (result && result.word.toLowerCase() !== word.toLowerCase()) notes.push('词条 ' + result.word);
      const ipa = plainIPA(result?.phonetic);
      if (ipa) notes.push('/' + ipa + '/');
      if (notes.length) add(body, 'div', notes.join('  ·  '), 'sound');
      const defs = add(body, 'main');
      defs.setAttribute('role', 'status');
      if (error) {
        add(defs, 'div', typeof error === 'string' ? error : '词典读取失败，请刷新页面后重试。', 'absent');
        return place();
      }
      if (result) {
        for (const line of result.translation.split(/\n+/)) {
          const row = add(defs, 'p');
          const m = line.trim().match(/^((?:n|a|s|adj|adv|ad|v[ti]?|prep|pron|conj|num|art|int|interj|aux|abbr|pl|det|phr|pref)\.)\s*(.+)$/i);
          if (m) add(row, 'b', m[1]);
          add(row, 'span', m ? m[2] : line.trim());
        }
      } else {
        add(defs, 'div', '离线词典暂未收录。', 'absent');
      }
      if (result) add(footer, 'small', sources[result.source] || sources.base, 'source');
      else add(footer, 'small', '可添加到个人词库');
      if (result?.source === 'personal') button(footer, '移除', confirmRemove, 'remove');
      button(footer, result ? '修改释义' : '新增释义', edit, 'edit');
      place();
    }
    function fail(reason) {
      message.textContent = reason;
      place();
    }
    async function persist(changes) {
      if (busy) return;
      busy = true;
      message.textContent = '';
      const controls = box.querySelectorAll('input,textarea,footer button');
      controls.forEach(el => el.disabled = true);
      try {
        // Personal entries are keyed by the selection, even for an inflected
        // word initially resolved through the base dictionary's headword.
        const reply = await chrome.runtime.sendMessage({word, ...changes});
        if (card?.host !== host) return;
        if (!reply || reply.error) {
          fail(typeof reply?.error === 'string' ? reply.error : '写入失败，请重试。');
        } else {
          response = reply;
          display();
        }
      } catch {
        if (card?.host === host) fail('写入失败，请检查扩展是否已重新加载。');
      } finally {
        busy = false;
        controls.forEach(el => el.disabled = false);
      }
    }
    function confirmRemove() {
      reset(true);
      add(body, 'div', '移除个人释义后，会重新查询专业词库和基础词库。', 'confirm');
      button(footer, '取消', card.cancel);
      button(footer, '确认移除', () => persist({type:'removePersonal'}), 'remove');
      place();
    }
    function edit() {
      reset(true);
      const field = (label, tag, value, limit, hint) => {
        const row = add(body, 'label', label);
        const el = add(row, tag);
        el.setAttribute('aria-label', label);
        el.maxLength = limit;
        el.autocomplete = 'off';
        el.spellcheck = false;
        el.placeholder = hint;
        el.value = value || '';
        return el;
      };
      const meaning = field('中文释义', 'textarea', response.result?.translation, 2000, '输入释义，可分行填写');
      const ipa = field('音标', 'input', plainIPA(response.result?.phonetic), 120, '选填');
      card.submit = () => {
        const translation = meaning.value.trim();
        if (!translation || translation.length > 2000) {
          fail(translation ? '释义不能超过 2000 个字符。' : '请填写释义。');
          return meaning.focus();
        }
        const phonetic = plainIPA(ipa.value);
        if (phonetic.length > 120) {
          fail('音标不能超过 120 个字符。');
          return ipa.focus();
        }
        persist({type:'savePersonal', translation, phonetic});
      };
      add(footer, 'small', '保存到个人词库');
      button(footer, '取消', card.cancel);
      button(footer, '保存', card.submit, 'save').title = 'Ctrl / ⌘ + Enter';
      place();
      meaning.focus({preventScroll:true});
      meaning.select();
    }
    display();
  }

  const styles = `
    :host {
      all: initial; display: block !important; position: fixed !important; inset: auto;
      box-sizing: border-box !important; margin: 0 !important; padding: 0 !important;
      background: transparent !important; border: none !important; overflow: visible !important;
      width: min(324px, calc(100vw - 16px)) !important; height: auto !important;
      pointer-events: auto !important; direction: ltr; color-scheme: light dark;
      --ink:#172e29; --soft:#607571; --green:#0b6651; --border:#30746326;
      --base:rgba(253,255,254,.96); --shade:#e3f3eb; --danger:#a43e30;
    }
    :host::backdrop { background: transparent !important; pointer-events: none !important; }
    @media(prefers-color-scheme:dark) {
      :host { --ink:#f6faf7; --soft:#a6bdb4; --green:#92e1c2; --border:#a2d0bf42;
        --base:rgba(25,40,36,.97); --shade:#264b40; --danger:#ffa899; }
    }
    * { box-sizing:border-box }
    section {
      background:var(--base); backdrop-filter:blur(18px) saturate(130%); color:var(--ink);
      border:1px solid var(--border); border-radius:15px;
      box-shadow:0 9px 36px #092e2529,0 2px 6px #092e2512;
      padding:14px 16px 10px; text-align:left; cursor:auto; user-select:text;
      font: 14px/1.62 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
      overflow-wrap:anywhere; max-height:min(350px,calc(100vh - 16px)); overflow:auto;
      overscroll-behavior:contain; scrollbar-width:thin;
    }
    header {display:flex;justify-content:space-between;align-items:flex-start;gap:8px}
    strong {font:600 21px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;letter-spacing:-.45px;color:var(--green)}
    button {display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer;user-select:none;
      background:transparent;color:var(--soft);border:0;padding:5px 8px;border-radius:7px;font-weight:500;font-family:inherit;font-size:12px;line-height:1.6}
    .close {display:grid;place-items:center;width:23px;height:23px;flex:none;margin:-1px -4px 0 0;border:0;padding:0;border-radius:8px;cursor:pointer;background:transparent;color:var(--soft);font:18px/1 Arial;user-select:none}
    button:hover {background:var(--shade);color:var(--green)}
    .sound {margin-top:3px;font-size:13px;line-height:1.45;color:var(--soft)}
    main {margin-top:10px;display:grid;gap:5px;max-height:clamp(60px,calc(100vh - 200px),165px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
    p {display:flex;gap:8px;margin:0}
    b {flex:none;align-self:start;min-width:27px;color:var(--green);background:var(--shade);text-align:center;border-radius:5px;padding:1px 5px;font:600 12px/1.55 Arial;margin-top:1px}
    .absent {color:var(--soft)}
    footer {display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap;
      padding-top:8px;margin-top:11px;border-top:1px solid var(--border)}
    footer:empty,.error:empty {display:none}
    small {color:var(--soft);font-size:12px;margin-right:auto;user-select:none}
    .source {display:flex;align-items:center;gap:6px}
    .source:before {content:'';display:inline-block;width:6px;height:6px;border-radius:50%;background:#47a887}
    .edit {color:var(--green);background:var(--shade);font-weight:600;padding-inline:10px}
    .edit:hover {box-shadow:inset 0 0 0 1px var(--green)}
    .save,.save:hover {color:white;background:#10624f;padding-inline:14px;font-weight:600}
    .save:hover {background:#0a5141}
    .remove,.remove:hover,.error {color:var(--danger)}
    .error {font-size:12px;margin-top:8px}
    .confirm {margin-top:10px}
    label {display:block;font-size:12px;font-weight:500;color:var(--soft);margin-top:10px}
    textarea,input {display:block;width:100%;font-weight:400;font-family:inherit;font-size:14px;line-height:1.45;
      border:1px solid var(--border);border-radius:8px;color:var(--ink);background:transparent;
      padding:6px 9px;margin:4px 0 0;user-select:text;caret-color:var(--green)}
    textarea {height:76px;resize:none;overscroll-behavior:contain}
    button:focus-visible,textarea:focus,input:focus {outline:2px solid #3d9d8199;outline-offset:0}
    button:disabled {cursor:wait;opacity:.6}
  `;
})();
