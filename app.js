'use strict';
const VERSION = '1.0.4';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ============ الإعدادات ============ */
const DEFAULTS = { key: '', model: 'claude-sonnet-5-5', ar: 'ar-SY', out: 'fusha', theme: 'auto', size: '17', lang: 'ar' };
const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('diary.settings') || '{}'));
const saveSettings = () => localStorage.setItem('diary.settings', JSON.stringify(S));

function applyTheme() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--fs', S.size + 'px');
  $('meta[name=theme-color]').content = dark ? '#17191c' : '#f6f3ec';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

/* ============ قاعدة البيانات (IndexedDB) ============ */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('diary', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('days', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction('days', mode);
      const st = t.objectStore('days');
      const req = fn(st);
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  },
  get(id) { return this.tx('readonly', (s) => s.get(id)); },
  put(rec) { return this.tx('readwrite', (s) => s.put(rec)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); },
  all() { return this.tx('readonly', (s) => s.getAll()); },
  keys() { return this.tx('readonly', (s) => s.getAllKeys()); }
};

/* ============ التواريخ ============ */
const pad = (n) => String(n).padStart(2, '0');
const idOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (id) => { const [y, m, d] = id.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const todayId = () => idOf(new Date());
const fG = new Intl.DateTimeFormat('ar-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fGshort = new Intl.DateTimeFormat('ar-u-ca-gregory-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const fH = new Intl.DateTimeFormat('ar-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const fHday = new Intl.DateTimeFormat('ar-u-ca-islamic-umalqura-nu-latn', { day: 'numeric' });
const fHmonth = new Intl.DateTimeFormat('ar-u-ca-islamic-umalqura-nu-latn', { month: 'long', year: 'numeric' });
const fMonth = new Intl.DateTimeFormat('ar-u-ca-gregory-nu-latn', { month: 'long', year: 'numeric' });
const addDays = (id, n) => { const d = dateOf(id); d.setDate(d.getDate() + n); return idOf(d); };

/* ============ أدوات ============ */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let toastTimer;
function toast(msg, btnText, btnFn, ms = 3500) {
  $('#toastMsg').textContent = msg;
  const b = $('#toastBtn');
  b.hidden = !btnText;
  if (btnText) { b.textContent = btnText; b.onclick = () => { $('#toast').hidden = true; btnFn(); }; }
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, btnText ? Math.max(ms, 6000) : ms);
}
const textToHtml = (t) => t.trim().split(/\n\s*\n|\n/).filter((x) => x.trim()).map((x) => `<p>${esc(x.trim())}</p>`).join('');

/* ============ طبقات الواجهة وزر الرجوع في أندرويد ============ */
const layers = [];
function pushLayer(close) { layers.push(close); history.pushState({ l: layers.length }, ''); }
function popLayer() { if (layers.length) history.back(); }
window.addEventListener('popstate', () => { const f = layers.pop(); if (f) f(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) popLayer(); });

/* ============ Claude API ============ */
async function claude(system, user, maxTokens = 4000) {
  if (!S.key) { const e = new Error('أدخل مفتاح Claude API في الإعدادات أولاً.'); e.noKey = true; throw e; }
  if (!navigator.onLine) throw new Error('لا يوجد اتصال بالإنترنت.');
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': S.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: S.model || DEFAULTS.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] })
    });
  } catch (e) { throw new Error('تعذّر الاتصال بالخادم. تحقق من الإنترنت.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || '';
    if (r.status === 401) throw new Error('المفتاح غير صحيح. راجعه في الإعدادات.');
    if (r.status === 404 || /model/i.test(m)) throw new Error('اسم النموذج غير متاح: ' + (S.model || '') + ' — راجعه في الإعدادات.');
    if (r.status === 429 || r.status === 529 || r.status >= 500) throw new Error('الخدمة مشغولة الآن، حاول بعد قليل.');
    if (/credit|billing/i.test(m)) throw new Error('رصيد حساب Anthropic غير كافٍ.');
    throw new Error('خطأ ' + r.status + (m ? ': ' + m : ''));
  }
  return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

const TAGS_RULE = `صيغة الإخراج: أعد HTML فقط، دون أي شرح أو مقدمة أو علامات \`\`\`، مستخدماً هذه الوسوم فقط:
<p> للفقرات، <h2> للعناوين، <strong> للخط العريض، <u> للتسطير، <ul><li> للنقاط، <ol><li> للترقيم.
للألوان أضف class على العنصر: c-blue (أزرق) أو c-red (أحمر) أو c-green (أخضر) أو c-black (أسود)، مثل <h2 class="c-blue"> أو <span class="c-red">…</span>.`;

function rewritePrompt() {
  const lang = S.out === 'same'
    ? 'اترك كل مقطع بلغته كما قيل (عربي، إنجليزي، ألماني) وصحّح أخطاءه فقط.'
    : 'اكتب بالعربية البسيطة القريبة من كلامه هو، كما يكتب الإنسان لنفسه. إن كانت الكلمة عامية فاستبدلها بأقرب كلمة عربية بسيطة شائعة، لا بكلمة أدبية. الكلمات الإنجليزية أو الألمانية القليلة التي تأتي وسط الكلام اترجمها ببساطة، وأبقِ الأسماء والمصطلحات كما هي.';
  return `أنت تصحّح مذكرات يومية شخصية يكتبها صاحبها لنفسه ليرجع إليها لاحقاً، وليست للنشر. يصلك نص مُفرَّغ آلياً من كلامه، وقد يكون بالعامية الشامية، وقد يخلط العربية بالإنجليزية والألمانية، وفيه أخطاء تعرّف صوتي ولا ترقيم فيه.

المطلوب تصحيح خفيف فقط، وليس تحريراً أدبياً:
- صحّح أخطاء التعرف الصوتي والإملاء والقواعد الواضحة، وأضف الترقيم.
- احذف كلمات الحشو والتكرار غير المقصود (مثل: يعني، هيك، إمم، آه، so, like, halt, äh).
- أبقِ كلماته وتعابيره وترتيب جمله كما هي قدر الإمكان. لا تستبدل كلمة عادية بكلمة أفخم، ولا تُنمّق، ولا تُضف تشبيهات أو عبارات إنشائية أو ربطاً بلاغياً.
- إن كانت الجملة مفهومة وصحيحة فاتركها كما هي.
- لا تضف أي فكرة أو معلومة أو تعليق أو خاتمة، ولا تختصر المحتوى. حافظ على صيغة المتكلم.
- ${lang}
- قسّم النص إلى فقرات حيث يتغير الموضوع.

أوامر التنسيق: قد يتضمن الكلام أوامر موجّهة إليك، مثل: «اعمل هذا عنوان»، «خط عريض»، «حط تحته خط»، «عنوان باللون الأزرق/الأحمر/الأخضر»، «لوّنه بالأحمر»، «اعمل هذه نقاط»، «احذف آخر جملة»، «امسح هذا». نفّذ كل أمر على المقطع المقصود (عادةً الجملة أو الجمل التي قبله مباشرة، أو ما بعده إن قال مثلاً «العنوان: …» أو «بالعريض: …»). لا تُظهر الأوامر نفسها في الناتج أبداً.
لا تستخدم العناوين أو العريض أو التسطير أو الألوان أو النقاط إلا بأمر صريح.

${TAGS_RULE}`;
}

const COMMAND_PROMPT = `أنت مساعد تنسيق لمذكرات يومية. يصلك محتوى مذكرة اليوم بصيغة HTML وأمرٌ من صاحبها (قد يكون بالعامية الشامية أو بالإنجليزية أو الألمانية).
نفّذ الأمر بدقة وأعد المحتوى كاملاً بعد التعديل.
- غيّر فقط ما يتطلبه الأمر، واترك كل ما عداه حرفياً كما هو.
- العناصر <figure data-i="…"></figure> صور: أبقها كما هي في مواضعها، ولا تنقلها أو تحذفها إلا إن طلب الأمر ذلك صراحة.
- «آخر جملة» و«هذا» تعني غالباً آخر ما كُتب في المحتوى.
- إن طلب الأمر إضافة أو كتابة شيء فاكتبه بعربية بسيطة كما يتكلم صاحب المذكرات، بصيغة المتكلم.

${TAGS_RULE}
ويجوز لك أيضاً إبقاء وسوم <figure data-i="…"></figure> كما هي.`;

const TITLE_PROMPT = 'اقترح عنواناً قصيراً جداً (من كلمتين إلى خمس كلمات) بالعربية يلخّص يوم صاحب المذكرات التالية. أعد العنوان وحده دون علامات تنصيص أو نقطة أو أي شرح.';

/* ============ تنظيف HTML القادم من Claude ============ */
const COLOR_CLASSES = ['c-blue', 'c-red', 'c-green', 'c-black'];
function colorToClass(c) {
  if (!c) return null;
  const el = document.createElement('i');
  el.style.color = c;
  document.body.appendChild(el);
  const m = getComputedStyle(el).color.match(/\d+/g);
  el.remove();
  if (!m) return null;
  const [r, g, b] = m.map(Number);
  const opts = { 'c-blue': [31, 95, 174], 'c-red': [192, 57, 43], 'c-green': [46, 125, 79], 'c-black': [30, 30, 30] };
  let best = null, bd = Infinity;
  for (const [k, v] of Object.entries(opts)) {
    const d = (r - v[0]) ** 2 + (g - v[1]) ** 2 + (b - v[2]) ** 2;
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}
const KEEP = new Set(['P', 'H2', 'H3', 'STRONG', 'U', 'EM', 'SPAN', 'UL', 'OL', 'LI', 'BR', 'FIGURE']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'LINK', 'META', 'INPUT', 'BUTTON', 'FORM', 'TEXTAREA', 'SELECT']);
const RENAME = { B: 'STRONG', I: 'EM', H1: 'H2', H4: 'H3', H5: 'H3', H6: 'H3', DIV: 'P' };

function sanitize(html) {
  html = String(html).replace(/^\s*```(?:html)?\s*/i, '').replace(/\s*```\s*$/, '');
  const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
  const walk = (node) => {
    for (let el of [...node.children]) {
      if (DROP.has(el.tagName)) { el.remove(); continue; }
      if (RENAME[el.tagName]) {
        const n = doc.createElement(RENAME[el.tagName]);
        for (const a of el.attributes) n.setAttribute(a.name, a.value);
        n.append(...el.childNodes);
        el.replaceWith(n);
        el = n;
      }
      walk(el);
      if (el.tagName === 'FIGURE') {
        const i = el.getAttribute('data-i');
        if (i == null) { el.replaceWith(...el.childNodes); continue; }
        el.innerHTML = '';
        for (const a of [...el.attributes]) if (a.name !== 'data-i') el.removeAttribute(a.name);
        continue;
      }
      if (el.tagName === 'FONT') {
        const s = doc.createElement('span');
        const c = colorToClass(el.getAttribute('color'));
        if (c) s.className = c;
        s.append(...el.childNodes);
        el.replaceWith(s);
        continue;
      }
      if (!KEEP.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      let cls = [...el.classList].find((c) => COLOR_CLASSES.includes(c)) || colorToClass(el.style && el.style.color);
      const isB = el.style && (el.style.fontWeight === 'bold' || +el.style.fontWeight >= 600);
      const isU = el.style && /underline/.test(el.style.textDecoration || '');
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      if (cls) el.className = cls;
      if (isB || isU) {
        let inner = el;
        if (isB) { const s = doc.createElement('strong'); s.append(...inner.childNodes); inner.append(s); inner = s; }
        if (isU) { const u = doc.createElement('u'); u.append(...inner.childNodes); inner.append(u); }
      }
      if (el.tagName === 'SPAN' && !el.className) el.replaceWith(...el.childNodes);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML.trim();
}

/* ============ اليوم الحالي والمحرر ============ */
const editor = $('#editor');
let cur = null;          // سجل اليوم المفتوح
let dayIds = new Set();  // الأيام التي فيها مذكرات
let saveTimer = null;

function isEditorEmpty() {
  return !editor.textContent.trim() && !editor.querySelector('img');
}
function refreshEmpty() { editor.classList.toggle('empty', isEditorEmpty()); }

async function loadDay(id) {
  if (cur) await saveNow();
  const rec = (await DB.get(id)) || { id, html: '', title: '', titleManual: false };
  cur = rec;
  editor.innerHTML = rec.html || '';
  hydrateFigures(editor);
  $('#dayTitle').value = rec.title || '';
  const d = dateOf(id);
  $('#dateG').textContent = fG.format(d);
  $('#dateH').textContent = fH.format(d).replace(/\s+(?=هـ)/, '\u00A0');
  $('#nextDay').disabled = id >= todayId();
  $('#todayChip').hidden = id === todayId();
  setHdr();
  refreshEmpty();
  window.scrollTo(0, 0);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
  refreshEmpty();
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!cur) return;
  const clone = editor.cloneNode(true);
  clone.querySelectorAll('.figDel').forEach((b) => b.remove());
  cur.html = isEditorEmpty() ? '' : clone.innerHTML;
  cur.title = $('#dayTitle').value.trim();
  if (!cur.html && !cur.title) {
    if (dayIds.has(cur.id)) { await DB.del(cur.id); dayIds.delete(cur.id); }
    return;
  }
  cur.updated = Date.now();
  await DB.put(cur);
  dayIds.add(cur.id);
}

function appendToDay(html) {
  if (isEditorEmpty()) editor.innerHTML = html;
  else editor.insertAdjacentHTML('beforeend', html);
  hydrateFigures(editor);
  refreshEmpty();
  saveNow();
  setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }), 50);
}

editor.addEventListener('input', scheduleSave);
document.addEventListener('focusin', (e) => { if (e.target === editor || editor.contains(e.target) || e.target.id === 'dayTitle') document.body.classList.add('typing'); });
document.addEventListener('focusout', () => setTimeout(() => {
  const a = document.activeElement;
  if (!(a === editor || editor.contains(a) || (a && a.id === 'dayTitle'))) document.body.classList.remove('typing');
}, 120));
editor.addEventListener('paste', (e) => {
  e.preventDefault();
  const t = (e.clipboardData || window.clipboardData).getData('text/plain');
  document.execCommand('insertText', false, t);
});
$('#dayTitle').addEventListener('input', () => {
  cur.titleManual = !!$('#dayTitle').value.trim();
  scheduleSave();
});

/* ---------- حفظ موضع المؤشر ---------- */
let savedRange = null;
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  if (s.rangeCount && editor.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange();
});
function restoreSel() {
  editor.focus({ preventScroll: true });
  const s = getSelection();
  if (savedRange && editor.contains(savedRange.startContainer)) {
    s.removeAllRanges(); s.addRange(savedRange);
  } else {
    const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false);
    s.removeAllRanges(); s.addRange(r);
  }
}

/* ---------- شريط التنسيق ---------- */
function blockOf(node) {
  while (node && node !== editor) {
    if (node.nodeType === 1 && /^(P|H2|H3|LI|DIV)$/.test(node.tagName)) return node;
    node = node.parentNode;
  }
  return null;
}
$('#toolbar').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
$('#toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.id === 'btnCamera' || b.id === 'btnGallery') return;
  restoreSel();
  const f = b.dataset.fmt;
  if (f === 'h2') {
    const blk = blockOf(getSelection().anchorNode);
    document.execCommand('formatBlock', false, blk && blk.tagName === 'H2' ? '<p>' : '<h2>');
  } else if (f === 'bold') document.execCommand('bold');
  else if (f === 'underline') document.execCommand('underline');
  else if (f === 'list') document.execCommand('insertUnorderedList');
  else if (b.dataset.color) applyColor(b.dataset.color);
  normalizeEditor();
  scheduleSave();
});

function applyColor(cls) {
  const s = getSelection();
  if (s.isCollapsed) {
    // بلا تحديد: لوّن السطر/العنوان الحالي كله
    const blk = blockOf(s.anchorNode);
    if (blk) { COLOR_CLASSES.forEach((c) => blk.classList.remove(c)); if (cls !== 'c-black') blk.classList.add(cls); blk.querySelectorAll('span[class^="c-"]').forEach((sp) => sp.replaceWith(...sp.childNodes)); }
    return;
  }
  const hex = { 'c-blue': '#1f5fae', 'c-red': '#c0392b', 'c-green': '#2e7d4f', 'c-black': '#1e1e1e' }[cls];
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('foreColor', false, hex);
  document.execCommand('styleWithCSS', false, false);
}

// تحويل الألوان المكتوبة كأنماط إلى أصناف تتبع الوضع الليلي، وتوحيد الوسوم
function normalizeEditor() {
  editor.querySelectorAll('[style]').forEach((el) => {
    const c = colorToClass(el.style.color);
    const bold = el.style.fontWeight === 'bold' || +el.style.fontWeight >= 600;
    el.removeAttribute('style');
    if (c) { COLOR_CLASSES.forEach((k) => el.classList.remove(k)); if (c !== 'c-black') el.classList.add(c); }
    if (bold && el.tagName === 'SPAN') { const s = document.createElement('strong'); s.append(...el.childNodes); el.append(s); }
    if (el.tagName === 'SPAN' && !el.className) el.replaceWith(...el.childNodes);
  });
  editor.querySelectorAll('font').forEach((f) => {
    const s = document.createElement('span'); const c = colorToClass(f.getAttribute('color'));
    if (c && c !== 'c-black') s.className = c; s.append(...f.childNodes); f.replaceWith(s);
  });
  editor.querySelectorAll('div').forEach((d) => { if (!d.closest('figure')) { const p = document.createElement('p'); p.append(...d.childNodes); d.replaceWith(p); } });
}

/* ============ الصور ============ */
$('#btnCamera').addEventListener('click', () => { restoreSel(); $('#fileCamera').click(); });
$('#btnGallery').addEventListener('click', () => { restoreSel(); $('#fileGallery').click(); });
$('#fileCamera').addEventListener('change', (e) => addImages(e.target.files, e.target));
$('#fileGallery').addEventListener('change', (e) => addImages(e.target.files, e.target));

async function compressImage(file) {
  const MAX = 1400;
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { bmp = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
  const w = bmp.width, h = bmp.height, k = Math.min(1, MAX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

function figureHtml(src) {
  return `<figure contenteditable="false"><img src="${src}" alt=""><figcaption contenteditable="true"></figcaption></figure>`;
}
function hydrateFigures(root) {
  root.querySelectorAll('figure').forEach((f) => {
    f.setAttribute('contenteditable', 'false');
    const cap = f.querySelector('figcaption'); if (cap) cap.setAttribute('contenteditable', 'true');
    if (!f.querySelector('.figDel')) {
      const b = document.createElement('button');
      b.className = 'figDel'; b.type = 'button'; b.setAttribute('aria-label', 'حذف الصورة');
      b.innerHTML = '<svg><use href="#i-x"/></svg>';
      f.appendChild(b);
    }
  });
}
editor.addEventListener('click', (e) => {
  const del = e.target.closest('.figDel');
  if (!del) return;
  const fig = del.closest('figure');
  const html = fig.outerHTML, next = fig.nextSibling, parent = fig.parentNode;
  fig.remove(); scheduleSave(); refreshEmpty();
  toast('حُذفت الصورة', 'تراجع', () => {
    const t = document.createElement('template'); t.innerHTML = html;
    parent.insertBefore(t.content.firstChild, next); hydrateFigures(editor); scheduleSave(); refreshEmpty();
  });
});

async function addImages(files, input) {
  if (!files || !files.length) return;
  toast('جارٍ إضافة الصورة…');
  for (const f of files) {
    try {
      const src = await compressImage(f);
      insertFigureAtCursor(src);
    } catch (e) { toast('تعذّرت قراءة الصورة'); }
  }
  input.value = '';
  hydrateFigures(editor); refreshEmpty(); saveNow();
  $('#toast').hidden = true;
}
function insertFigureAtCursor(src) {
  const t = document.createElement('template');
  t.innerHTML = figureHtml(src) + '<p><br></p>';
  const nodes = [...t.content.childNodes];
  let blk = null;
  if (savedRange && editor.contains(savedRange.startContainer)) {
    blk = savedRange.startContainer;
    while (blk && blk.parentNode !== editor) blk = blk.parentNode;
  }
  if (isEditorEmpty()) editor.innerHTML = '';
  if (blk && blk !== editor) blk.after(...nodes);
  else editor.append(...nodes);
  const p = nodes[1];
  const r = document.createRange(); r.setStart(p, 0); r.collapse(true); savedRange = r;
}

/* ============ التعرّف على الكلام ============ */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isAndroid = /Android/i.test(navigator.userAgent);
const join = (...p) => p.map((x) => (x || '').trim()).filter(Boolean).join(' ');
const langCode = () => ({ ar: S.ar, en: 'en-US', de: 'de-DE' }[S.lang] || S.ar);

const Rec = {
  sr: null, active: false, base: '', target: null, onState: null, wake: null,
  start(target, onState) {
    if (!SR) { toast('هذا المتصفح لا يدعم التعرّف على الكلام. استخدم Chrome.'); return false; }
    this.stop(true);
    this.target = target; this.onState = onState;
    this.base = target.value.trim();
    this.active = true;
    this._go();
    this._lock();
    onState && onState(true);
    return true;
  },
  _go() {
    const r = new SR();
    r.lang = langCode();
    r.interimResults = true;
    r.continuous = !isAndroid;   // على أندرويد: جلسات قصيرة تُستأنف تلقائياً (أكثر ثباتاً)
    r.maxAlternatives = 1;
    let fin = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin = join(fin, t); else interim = join(interim, t);
      }
      this.target.value = join(this.base, fin, interim);
      this.target.scrollTop = this.target.scrollHeight;
      saveDraft();
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'language-not-supported' && S.lang === 'ar' && S.ar !== 'ar-JO') { S.ar = 'ar-JO'; saveSettings(); return; }
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('اسمح للتطبيق باستخدام الميكروفون من إعدادات المتصفح.');
      else if (e.error === 'network') toast('التعرّف على الكلام يحتاج اتصالاً بالإنترنت. يمكنك الكتابة الآن.');
      else toast('توقف التعرّف على الكلام (' + e.error + ')');
      this.stop();
    };
    r.onend = () => {
      if (r !== this.sr) return;
      this.base = join(this.base, fin);
      if (this.target) this.target.value = this.base;
      saveDraft();
      if (this.active) setTimeout(() => { if (this.active && r === this.sr) this._go(); }, 80);
    };
    this.sr = r;
    try { r.start(); } catch (e) { /* يبدأ مع الجلسة التالية */ }
  },
  restart() { if (this.active && this.sr) { try { this.sr.stop(); } catch {} } },
  stop(silent) {
    const was = this.active;
    this.active = false;
    if (this.sr) { try { this.sr.stop(); } catch {} }
    if (this.wake) { this.wake.release().catch(() => {}); this.wake = null; }
    if (was && !silent && this.onState) this.onState(false);
  },
  async _lock() { try { this.wake = await navigator.wakeLock.request('screen'); } catch {} }
};

/* ============ لوحة الإدخال ============ */
let sheetMode = null;      // dict | text | review | cmd
let lastRaw = '';
const raw = $('#raw');

function saveDraft() {
  if (sheetMode === 'dict' || sheetMode === 'text') localStorage.setItem('diary.draft', JSON.stringify({ id: cur.id, raw: raw.value }));
}
function clearDraft() { localStorage.removeItem('diary.draft'); }
function loadDraft() {
  const d = JSON.parse(localStorage.getItem('diary.draft') || 'null');
  return d && d.id === cur.id ? d.raw : '';
}

function openSheet(title) {
  $('#sheetTitle').textContent = title;
  if ($('#sheet').hidden) {
    $('#sheet').hidden = false; $('#sheetBack').hidden = false;
    pushLayer(closeSheet);
  }
}
function closeSheet() {
  Rec.stop(true);
  $('#sheet').hidden = true; $('#sheetBack').hidden = true;
  sheetMode = null;
  setRecUi(false);
}
$('#sheetBack').addEventListener('click', popLayer);
function showPane(id) { ['#pDict', '#pReview', '#pCmd'].forEach((p) => { $(p).hidden = p !== id; }); }

function setRecUi(on) {
  const st = $('#recStatus');
  st.className = on ? 'live' : '';
  st.textContent = on ? 'يستمع…' : (sheetMode === 'dict' ? 'متوقف مؤقتاً' : '');
  raw.readOnly = on;
  $('#btnPause').innerHTML = on ? '<svg><use href="#i-pause"/></svg><span>إيقاف مؤقت</span>' : '<svg><use href="#i-mic"/></svg><span>متابعة الكلام</span>';
  $('#btnMic').classList.toggle('rec', on);
}
function markLang() { $$('#langs button').forEach((b) => b.classList.toggle('on', b.dataset.lang === S.lang)); }

function openDictation(keep) {
  sheetMode = 'dict';
  openSheet('سجّل يومك');
  showPane('#pDict');
  $('#langs').hidden = false;
  if (!keep) raw.value = loadDraft();
  markLang();
  if (!Rec.start(raw, setRecUi)) { sheetMode = 'text'; setRecUi(false); raw.readOnly = false; raw.focus(); }
}
function openWriting() {
  sheetMode = 'text';
  openSheet('اكتب يومك');
  showPane('#pDict');
  $('#langs').hidden = true;
  raw.value = loadDraft();
  raw.readOnly = false;
  $('#btnPause').innerHTML = '<svg><use href="#i-mic"/></svg><span>تكلّم</span>';
  setTimeout(() => raw.focus(), 50);
}

$('#btnMic').addEventListener('click', () => openDictation(false));
$('#btnWrite').addEventListener('click', openWriting);
raw.addEventListener('input', saveDraft);
$('#langs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-lang]'); if (!b) return;
  S.lang = b.dataset.lang; saveSettings(); markLang(); Rec.restart();
});
$('#btnPause').addEventListener('click', () => {
  if (Rec.active) { Rec.stop(); return; }
  if (sheetMode === 'text') { sheetMode = 'dict'; $('#langs').hidden = false; markLang(); }
  Rec.start(raw, setRecUi);
});

async function doRewrite(again) {
  Rec.stop(true); setRecUi(false);
  const text = raw.value.trim();
  if (!text) { toast('لا يوجد نص بعد.'); return; }
  lastRaw = text;
  if (!S.key) { toast('أدخل مفتاح Claude API في الإعدادات لتفعيل الصياغة.', 'الإعدادات', openSettings); return; }
  sheetMode = 'review';
  $('#sheetTitle').textContent = 'مراجعة النص';
  showPane('#pReview');
  $('#loading').hidden = false; $('#reviewBody').hidden = true; $('#reviewErr').hidden = true;
  $('#btnAccept').disabled = true; $('#btnAgain').disabled = true;
  $('#origText').textContent = text;
  try {
    const user = 'النص المفرَّغ:\n<<<\n' + text + '\n>>>' + (again ? '\n\n(أعطني صياغة أخرى مختلفة قليلاً مع الالتزام بالقواعد نفسها.)' : '');
    const out = sanitize(await claude(rewritePrompt(), user, 6000));
    if (sheetMode !== 'review') return;
    $('#fmt').innerHTML = out || textToHtml(text);
    $('#reviewBody').hidden = false;
    $('#btnAccept').disabled = false;
  } catch (e) {
    if (sheetMode !== 'review') return;
    $('#reviewErr').textContent = e.message + ' — يمكنك حفظ النص الأصلي كما هو الآن وصياغته لاحقاً بأمر.';
    $('#reviewErr').hidden = false;
  } finally {
    $('#loading').hidden = true; $('#btnAgain').disabled = false;
  }
}
$('#btnRewrite').addEventListener('click', () => doRewrite(false));
$('#btnAgain').addEventListener('click', () => doRewrite(true));
$('#btnAccept').addEventListener('click', () => {
  const html = sanitize($('#fmt').innerHTML);
  if (!html) return;
  appendToDay(html);
  clearDraft(); raw.value = '';
  popLayer();
  toast('حُفظت في مذكرة اليوم');
  autoTitle();
});
function saveAsIs() {
  const t = (raw.value || lastRaw).trim();
  if (!t) return;
  appendToDay(textToHtml(t));
  clearDraft(); raw.value = '';
  popLayer();
  toast('حُفظ النص كما هو');
  autoTitle();
}
$('#btnAsIs').addEventListener('click', () => { Rec.stop(true); saveAsIs(); });
$('#btnAsIs2').addEventListener('click', saveAsIs);
$('#btnMore').addEventListener('click', () => { raw.value = lastRaw; openDictation(true); });

/* ---------- الأوامر ---------- */
let undoHtml = null;
function openCommand() {
  if (isEditorEmpty()) { toast('المذكرة فارغة بعد. سجّل أو اكتب شيئاً أولاً.'); return; }
  sheetMode = 'cmd';
  openSheet('أمر تنسيق أو تعديل');
  showPane('#pCmd');
  $('#cmdText').value = '';
  $('#cmdBusy').hidden = true;
  setTimeout(() => $('#cmdText').focus(), 50);
}
$('#btnCommand').addEventListener('click', openCommand);
$('#btnCmdMic').addEventListener('click', () => {
  if (Rec.active) { Rec.stop(); return; }
  Rec.start($('#cmdText'), (on) => {
    $('#btnCmdMic').innerHTML = on ? '<svg><use href="#i-pause"/></svg><span>إيقاف</span>' : '<svg><use href="#i-mic"/></svg><span>قُل الأمر</span>';
    $('#cmdText').readOnly = on;
  });
});
$('#btnCmdRun').addEventListener('click', async () => {
  Rec.stop();
  const cmd = $('#cmdText').value.trim();
  if (!cmd) return;
  await saveNow();
  // استبدال الصور بعناصر مرجعية حتى لا تُرسل
  const clone = editor.cloneNode(true);
  const figs = [];
  clone.querySelectorAll('figure').forEach((f, i) => {
    const real = f.cloneNode(true); real.querySelectorAll('.figDel').forEach((b) => b.remove());
    figs.push(real.outerHTML);
    const ph = document.createElement('figure'); ph.setAttribute('data-i', i); f.replaceWith(ph);
  });
  $('#cmdBusy').hidden = false; $('#btnCmdRun').disabled = true;
  try {
    const out = sanitize(await claude(COMMAND_PROMPT, 'المحتوى:\n' + clone.innerHTML + '\n\nالأمر: ' + cmd, 12000));
    if (!out) throw new Error('لم يصل رد.');
    const t = document.createElement('template'); t.innerHTML = out;
    const used = new Set();
    t.content.querySelectorAll('figure[data-i]').forEach((ph) => {
      const i = +ph.getAttribute('data-i');
      if (figs[i] && !used.has(i)) { used.add(i); const r = document.createElement('template'); r.innerHTML = figs[i]; ph.replaceWith(r.content.firstChild); }
      else ph.remove();
    });
    const wantsImgDelete = /صور|صوره|صورة|photo|image|bild|foto/i.test(cmd);
    if (!wantsImgDelete) figs.forEach((f, i) => { if (!used.has(i)) { const r = document.createElement('template'); r.innerHTML = f; t.content.appendChild(r.content.firstChild); } });
    undoHtml = cur.html;
    editor.innerHTML = '';
    editor.appendChild(t.content);
    hydrateFigures(editor); refreshEmpty();
    await saveNow();
    popLayer();
    toast('تم تنفيذ الأمر', 'تراجع', async () => {
      editor.innerHTML = undoHtml; hydrateFigures(editor); refreshEmpty(); await saveNow();
    });
  } catch (e) {
    toast(e.message, e.noKey ? 'الإعدادات' : null, e.noKey ? openSettings : null);
  } finally {
    $('#cmdBusy').hidden = true; $('#btnCmdRun').disabled = false;
  }
});

/* ---------- العنوان التلقائي ---------- */
async function autoTitle(force) {
  if (!cur || (!force && cur.titleManual) || !S.key || !navigator.onLine) return;
  const id = cur.id;
  const text = editor.innerText.trim().slice(0, 6000);
  if (text.length < 15) { if (force) toast('اكتب شيئاً أولاً.'); return; }
  try {
    let t = await claude(TITLE_PROMPT, text, 60);
    t = t.split('\n')[0].replace(/["«»“”'.]/g, '').trim().slice(0, 60);
    if (!t || !cur || cur.id !== id || (!force && cur.titleManual)) return;
    $('#dayTitle').value = t;
    cur.titleManual = false;
    saveNow();
  } catch (e) { if (force) toast(e.message); }
}
$('#btnAutoTitle').addEventListener('click', () => autoTitle(true));

/* ============ التنقل بين الأيام ============ */
$('#prevDay').addEventListener('click', () => loadDay(addDays(cur.id, -1)));
$('#nextDay').addEventListener('click', () => { if (cur.id < todayId()) loadDay(addDays(cur.id, 1)); });
$('#todayChip').addEventListener('click', () => loadDay(todayId()));

/* ============ التقويم ============ */
let calMonth = null;
const WD = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
function openCal() {
  const d = dateOf(cur.id); calMonth = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  renderCal();
  $('#calView').hidden = false;
  pushLayer(() => { $('#calView').hidden = true; });
}
function renderCal() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1, 12), last = new Date(y, m + 1, 0, 12);
  $('#calMonth').textContent = fMonth.format(first);
  const h1 = fHmonth.format(first), h2 = fHmonth.format(last);
  $('#calHijri').textContent = h1 === h2 ? h1 : h1.replace(/\s*\d+\s*هـ?$/, '') + ' – ' + h2;
  const g = $('#calGrid'); g.innerHTML = '';
  WD.forEach((w) => { const e = document.createElement('div'); e.className = 'wd'; e.textContent = w; g.appendChild(e); });
  for (let i = 0; i < first.getDay(); i++) g.appendChild(document.createElement('div'));
  const t = todayId(); let count = 0;
  for (let day = 1; day <= last.getDate(); day++) {
    const dt = new Date(y, m, day, 12), id = idOf(dt);
    const b = document.createElement('button');
    b.className = 'cd' + (dayIds.has(id) ? ' has' : '') + (id === t ? ' today' : '') + (id === cur.id ? ' cur' : '') + (id > t ? ' future' : '');
    b.innerHTML = `<b>${day}</b><i>${fHday.format(dt)}</i>`;
    if (dayIds.has(id)) count++;
    if (id <= t) b.onclick = () => { popLayer(); loadDay(id); };
    g.appendChild(b);
  }
  $('#calCount').textContent = count ? `مذكرات هذا الشهر: ${count}` : 'لا مذكرات في هذا الشهر';
  $('#calNext').disabled = new Date(y, m + 1, 1) > new Date();
}
$('#calPrev').addEventListener('click', () => { calMonth.setMonth(calMonth.getMonth() - 1); renderCal(); });
$('#calNext').addEventListener('click', () => { calMonth.setMonth(calMonth.getMonth() + 1); renderCal(); });
$('#btnCal').addEventListener('click', openCal);
$('#dateBlock').addEventListener('click', openCal);

/* ============ البحث ============ */
let allDays = [];
const norm = (s) => {
  let out = '', map = [];
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (/[ً-ٰٟـ]/.test(c)) continue;
    if (/[أإآٱ]/.test(c)) c = 'ا'; else if (c === 'ى') c = 'ي'; else if (c === 'ة') c = 'ه'; else if (c === 'ؤ') c = 'و'; else if (c === 'ئ') c = 'ي';
    out += c.toLowerCase(); map.push(i);
  }
  return { out, map };
};
async function openSearch() {
  await saveNow();
  allDays = (await DB.all()).map((r) => {
    const d = document.createElement('div'); d.innerHTML = r.html || '';
    d.querySelectorAll('h2,h3,p,li,figcaption').forEach((e) => e.append(' '));
    return { id: r.id, title: r.title || '', text: d.textContent.replace(/\s+/g, ' ').trim() };
  }).sort((a, b) => (a.id < b.id ? 1 : -1));
  $('#searchView').hidden = false;
  pushLayer(() => { $('#searchView').hidden = true; });
  $('#searchInput').value = ''; renderSearch();
  setTimeout(() => $('#searchInput').focus(), 50);
}
function renderSearch() {
  const q = norm($('#searchInput').value.trim()).out;
  const box = $('#searchResults'); box.innerHTML = '';
  if (!q) {
    box.innerHTML = `<div class="empty">${allDays.length ? 'عدد الأيام المسجّلة: ' + allDays.length : 'لا توجد مذكرات بعد'}</div>`;
    return;
  }
  let n = 0;
  for (const d of allDays) {
    const full = d.title + ' — ' + d.text;
    const { out, map } = norm(full);
    const k = out.indexOf(q);
    if (k < 0) continue;
    n++;
    const s = map[k], e = map[k + q.length - 1] + 1;
    const a = Math.max(0, s - 60), b = Math.min(full.length, e + 80);
    const snip = (a ? '…' : '') + esc(full.slice(a, s)) + '<mark>' + esc(full.slice(s, e)) + '</mark>' + esc(full.slice(e, b)) + (b < full.length ? '…' : '');
    const btn = document.createElement('button'); btn.className = 'res';
    btn.innerHTML = `<div class="rd">${fGshort.format(dateOf(d.id))} · ${fH.format(dateOf(d.id))}</div>${d.title ? `<div class="rt">${esc(d.title)}</div>` : ''}<div class="rs">${snip}</div>`;
    btn.onclick = () => { popLayer(); loadDay(d.id); };
    box.appendChild(btn);
    if (n >= 100) break;
  }
  if (!n) box.innerHTML = '<div class="empty">لا نتائج</div>';
}
let sTimer;
$('#searchInput').addEventListener('input', () => { clearTimeout(sTimer); sTimer = setTimeout(renderSearch, 180); });
$('#btnSearch').addEventListener('click', openSearch);

/* ============ الإعدادات ============ */
function openSettings() {
  if (!$('#sheet').hidden) popLayer();
  setTimeout(() => {
    $('#sKey').value = S.key; $('#sModel').value = S.model; $('#sAr').value = S.ar;
    $('#sOut').value = S.out; $('#sTheme').value = S.theme; $('#sSize').value = S.size;
    $('#ver').textContent = VERSION;
    storageInfo();
    $('#setView').hidden = false;
    pushLayer(() => { $('#setView').hidden = true; });
  }, $('#sheet').hidden ? 0 : 60);
}
$('#btnSettings').addEventListener('click', openSettings);
$('#sKey').addEventListener('change', () => { S.key = $('#sKey').value.trim(); saveSettings(); });
$('#sModel').addEventListener('change', () => { S.model = $('#sModel').value.trim() || DEFAULTS.model; $('#sModel').value = S.model; saveSettings(); });
$('#sAr').addEventListener('change', () => { S.ar = $('#sAr').value; saveSettings(); });
$('#sOut').addEventListener('change', () => { S.out = $('#sOut').value; saveSettings(); });
$('#sTheme').addEventListener('change', () => { S.theme = $('#sTheme').value; saveSettings(); applyTheme(); });
$('#sSize').addEventListener('change', () => { S.size = $('#sSize').value; saveSettings(); applyTheme(); setHdr(); });
$('#btnShowKey').addEventListener('click', () => {
  const k = $('#sKey'); k.type = k.type === 'password' ? 'text' : 'password';
  $('#btnShowKey').textContent = k.type === 'password' ? 'إظهار' : 'إخفاء';
});
$('#btnTestKey').addEventListener('click', async () => {
  S.key = $('#sKey').value.trim(); saveSettings();
  const b = $('#btnTestKey'); b.disabled = true; b.textContent = 'جارٍ الاختبار…';
  try { await claude('أجب بكلمة واحدة.', 'قل: تم', 10); toast('المفتاح يعمل ✓'); }
  catch (e) { toast(e.message); }
  finally { b.disabled = false; b.textContent = 'اختبار المفتاح'; }
});

async function storageInfo() {
  const n = dayIds.size;
  let s = `عدد الأيام المسجّلة: ${n}`;
  try { const e = await navigator.storage.estimate(); s += ` · المساحة المستخدمة: ${(e.usage / 1048576).toFixed(1)} م.ب`; } catch {}
  $('#storageInfo').textContent = s;
}

$('#btnExport').addEventListener('click', async () => {
  await saveNow();
  const days = await DB.all();
  const blob = new Blob([JSON.stringify({ app: 'mudhakkirati', version: 1, exported: new Date().toISOString(), days })], { type: 'application/json' });
  const name = `mudhakkirati-backup-${todayId()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'نسخة احتياطية — مذكراتي' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('#btnImport').addEventListener('click', () => $('#fileImport').click());
$('#fileImport').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    await saveNow();
    const data = JSON.parse(await f.text());
    if (!data || !Array.isArray(data.days)) throw 0;
    let added = 0, updated = 0;
    for (const d of data.days) {
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.id)) continue;
      const ex = await DB.get(d.id);
      if (!ex) { await DB.put(d); added++; }
      else if ((d.updated || 0) > (ex.updated || 0)) { await DB.put(d); updated++; }
      dayIds.add(d.id);
    }
    toast(`تم الاستيراد: ${added} يوم جديد، ${updated} محدَّث`);
    cur = null; await loadDay(todayId()); storageInfo();
  } catch { toast('الملف غير صالح.'); }
});

/* ============ التثبيت والعمل دون إنترنت ============ */
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#btnInstall').hidden = false; });
$('#btnInstall').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btnInstall').hidden = true; });
window.addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update(); });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !navigator.serviceWorker.controller) return;
    reloaded = true;
    if (!layers.length && !Rec.active) saveNow().then(() => location.reload());
  });
}

function setHdr() { document.documentElement.style.setProperty('--hdr', $('#top').offsetHeight + 'px'); }
window.addEventListener('resize', setHdr);

// عند العودة للتطبيق بعد منتصف الليل: افتح اليوم الجديد إن كنت على "اليوم"
let lastToday = todayId();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { saveNow(); return; }
  const t = todayId();
  if (t !== lastToday) { const wasToday = cur && cur.id === lastToday; lastToday = t; if (wasToday && !layers.length) loadDay(t); else $('#nextDay').disabled = cur.id >= t; }
});
window.addEventListener('pagehide', () => saveNow());

/* ============ البدء ============ */
(async function init() {
  applyTheme();
  try { await navigator.storage?.persist?.(); } catch {}
  await DB.open();
  dayIds = new Set(await DB.keys());
  await loadDay(todayId());
  if (!S.key) setTimeout(() => toast('لتفعيل الصياغة أدخل مفتاح Claude API.', 'الإعدادات', openSettings, 8000), 800);
})();
