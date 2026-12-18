'use strict';
/* المعلم الذكي – SMART TUTOR : الواجهة الأمامية (بدون أي إطار عمل). كل النصوص تُدرج عبر textContent لتفادي XSS. */

const root = document.getElementById('app');
let me = null, ai = false;
// إلحاق آمن: يسطّح المصفوفات ويتجاهل القيم الفارغة (append الأصلي يحوّلها إلى نص)
const put = (el, ...kids) => el.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
const fullName = u => [u.name, u.last_name].filter(Boolean).join(' ');

// ---------- أدوات ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}
function svg(markup) { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; }
const OWL = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="البومة الذكية">
  <ellipse cx="50" cy="60" rx="30" ry="32" fill="#0ea5e9"/><ellipse cx="50" cy="68" rx="19" ry="21" fill="#e0f2fe"/>
  <circle cx="37" cy="46" r="13" fill="#fff" stroke="#facc15" stroke-width="3"/><circle cx="63" cy="46" r="13" fill="#fff" stroke="#facc15" stroke-width="3"/>
  <circle cx="39" cy="47" r="6" fill="#0f172a"/><circle cx="61" cy="47" r="6" fill="#0f172a"/><circle cx="41" cy="45" r="2" fill="#fff"/><circle cx="63" cy="45" r="2" fill="#fff"/>
  <path d="M45 54 L55 54 L50 63 Z" fill="#facc15"/>
  <path d="M18 30 L50 14 L82 30 L50 42 Z" fill="#16a34a"/><rect x="36" y="38" width="28" height="7" fill="#15803d"/>
  <line x1="82" y1="30" x2="86" y2="46" stroke="#facc15" stroke-width="2.5"/><circle cx="86" cy="48" r="3.5" fill="#facc15"/>
  <path d="M30 88 l-4 6 M38 90 l-2 6 M62 90 l2 6 M70 88 l4 6" stroke="#eab308" stroke-width="3" stroke-linecap="round"/>
</svg>`;
const owl = () => svg(OWL);

let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
}
async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try { j = await r.json(); } catch { /* لا جسم */ }
  if (!r.ok) {
    if (r.status === 401 && path !== 'login') { me = null; render(); }
    throw new Error(j.error || 'حدث خطأ');
  }
  return j;
}
const go = p => { location.hash = '#/' + p; };
const route = () => location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
const KIND = { exercise: 'تمرين', quiz: 'اختبار', homework: 'واجب منزلي', bank: 'بنك الأسئلة' };
const GTYPE = { group: 'مجموعة تعليمية', cohort: 'فوج دراسي', branch: 'فرع تعليمي', section: 'قسم', support: 'دعم ومعالجة التعثرات', review: 'مراجعة واختبارات' };
const bandCls = p => (p === null || p === undefined ? '' : p >= 80 ? '' : p >= 50 ? 'm' : 'l');
const bandBadge = b => h('span', { class: 'badge ' + (b === 'ممتاز' ? 'g' : b === 'متوسط' ? 'y' : b === '—' ? '' : 'r') }, b);

// ---------- الهيكل العام ----------
function render() {
  root.replaceChildren();
  if (!me) return loginView();
  const admin = me.role === 'admin';
  const links = admin
    ? [['admin', 'الرئيسية'], ['admin/levels', 'المستويات'], ['admin/subjects', 'المواد'], ['admin/lessons', 'الدروس'], ['admin/questions', 'الأسئلة'], ['admin/groups', 'المجموعات'], ['admin/students', 'التلاميذ'], ['admin/reports', 'التقارير']]
    : [['', 'الرئيسية'], ['results', 'نتائجي']];
  const cur = route().slice(0, admin && route()[1] ? 2 : admin ? 1 : 1).join('/');
  const top = h('header', { class: 'topbar' }, h('div', { class: 'in' },
    h('a', { class: 'brand', href: '#/' + (admin ? 'admin' : '') }, owl(), h('span', {}, h('b', {}, 'المعلم الذكي'), h('small', {}, 'SMART TUTOR'))),
    h('nav', { class: 'tabs', 'aria-label': 'التنقل' }, links.map(([p, t]) => h('a', { class: 'btn small' + (cur === p || (p === '' && !route().length) ? ' on' : ''), href: '#/' + p }, t))),
    h('span', { class: 'who' }, fullName(me)),
    h('button', { class: 'btn small ghost', onclick: changePassword }, 'كلمة المرور'),
    h('button', { class: 'btn small ghost', onclick: async () => { await api('logout', { method: 'POST' }); me = null; go(''); render(); } }, 'خروج')));
  const main = h('main', { id: 'main' });
  root.append(top, main);
  admin ? adminRouter(main) : studentRouter(main);
}
window.addEventListener('hashchange', () => { if (me) render(); });

function loginView() {
  let mode = 'login';
  const card = h('div', { class: 'card login' });
  const draw = () => {
    card.replaceChildren(owl(), h('h1', {}, 'المعلم الذكي'), h('p', { class: 'en' }, 'SMART TUTOR'),
      h('p', { class: 'by' }, 'منصة المدربة: بوطي نادية'),
      h('div', { class: 'pill-row', style: 'justify-content:center' },
        h('button', { class: 'btn small' + (mode === 'login' ? '' : ' ghost'), type: 'button', onclick: () => { mode = 'login'; draw(); } }, 'تسجيل الدخول'),
        h('button', { class: 'btn small' + (mode === 'register' ? '' : ' ghost'), type: 'button', onclick: () => { mode = 'register'; draw(); } }, 'تسجيل تلميذ جديد')),
      mode === 'login' ? loginForm() : registerForm());
  };
  const done = async user => { me = user; await loadMe(); go(me.role === 'admin' ? 'admin' : ''); render(); };

  function loginForm() {
    const err = h('div', { class: 'err', role: 'alert' });
    const u = h('input', { type: 'text', id: 'u', autocomplete: 'username', required: true });
    const p = h('input', { type: 'password', id: 'p', autocomplete: 'current-password', required: true });
    setTimeout(() => u.focus(), 0);
    return h('form', {
      onsubmit: async e => {
        e.preventDefault(); err.textContent = '';
        try { await done((await api('login', { method: 'POST', body: { username: u.value, password: p.value } })).user); }
        catch (x) { err.textContent = x.message; }
      }
    }, h('label', { for: 'u' }, 'اسم المستخدم'), u, h('label', { for: 'p' }, 'كلمة المرور'), p, err,
      h('button', { class: 'btn green', style: 'width:100%;justify-content:center;margin-top:.5rem' }, 'دخول 🚀'));
  }

  function registerForm() {
    const err = h('div', { class: 'err', role: 'alert' });
    const box = h('div', {}, h('p', { class: 'empty' }, 'جارٍ التحميل…'));
    Promise.all([api('wilayas'), api('public-levels')]).then(([wilayas, pl]) => {
      if (!pl.open) { box.replaceChildren(h('div', { class: 'note' }, 'التسجيل مغلق حالياً. تواصل مع المدربة بوطي نادية.')); return; }
      const f = {
        name: h('input', { type: 'text', required: true, maxlength: 40, autocomplete: 'given-name' }),
        last: h('input', { type: 'text', required: true, maxlength: 40, autocomplete: 'family-name' }),
        level: h('select', {}, h('option', { value: '' }, '— لا أعرف / سأحدده لاحقاً —'), pl.levels.map(l => h('option', { value: l.id }, l.name))),
        age: h('select', { required: true }, h('option', { value: '' }, '— اختر العمر —'), Array.from({ length: 15 }, (_, i) => h('option', { value: i + 1 }, String(i + 1).padStart(2, '0')))),
        wilaya: h('select', { required: true }, h('option', { value: '' }, '— اختر الولاية —'), wilayas.map(w => h('option', { value: w }, w))),
        user: h('input', { type: 'text', required: true, dir: 'ltr', autocomplete: 'username', placeholder: 'مثال: ahmed2015', pattern: '[A-Za-z0-9_.\\-]{3,30}' }),
        pass: h('input', { type: 'password', required: true, minlength: 6, autocomplete: 'new-password' }),
      };
      box.replaceChildren(h('form', {
        onsubmit: async e => {
          e.preventDefault(); err.textContent = '';
          try {
            await done((await api('register', { method: 'POST', body: {
              name: f.name.value, last_name: f.last.value, level_id: f.level.value, age: f.age.value, wilaya: f.wilaya.value, username: f.user.value, password: f.pass.value } })).user);
          } catch (x) { err.textContent = x.message; }
        }
      },
        h('div', { class: 'row2' }, h('div', {}, h('label', {}, 'الاسم *'), f.name), h('div', {}, h('label', {}, 'اللقب *'), f.last)),
        h('label', {}, 'المستوى الدراسي (اختياري)'), f.level,
        h('div', { class: 'row2' }, h('div', {}, h('label', {}, 'العمر *'), f.age), h('div', {}, h('label', {}, 'الولاية *'), f.wilaya)),
        h('label', {}, 'اسم المستخدم للدخول *'), f.user,
        h('label', {}, 'كلمة المرور * (6 أحرف على الأقل)'), f.pass, err,
        h('button', { class: 'btn green', style: 'width:100%;justify-content:center;margin-top:.5rem' }, 'إنشاء الحساب ✨')));
      f.name.focus();
    }).catch(x => box.replaceChildren(h('div', { class: 'err' }, x.message)));
    return box;
  }
  draw();
  root.append(h('div', { class: 'login-wrap' }, card));
}
async function loadMe() { const r = await api('me'); me = r.user; ai = r.ai; me.level = r.level; }

function changePassword() {
  const cur = h('input', { type: 'password' }), nxt = h('input', { type: 'password' }), err = h('div', { class: 'err' });
  modal('تغيير كلمة المرور', [h('label', {}, 'كلمة المرور الحالية'), cur, h('label', {}, 'كلمة المرور الجديدة (6 أحرف على الأقل)'), nxt, err],
    async close => {
      try { await api('password', { method: 'POST', body: { current: cur.value, next: nxt.value } }); toast('تم تغيير كلمة المرور ✅'); close(); }
      catch (x) { err.textContent = x.message; }
    }, 'حفظ');
}

function modal(title, content, onSave, saveText = 'حفظ') {
  const close = () => bg.remove();
  const acts = h('div', { class: 'acts' },
    onSave && h('button', { class: 'btn green', type: 'button', onclick: () => onSave(close) }, saveText),
    h('button', { class: 'btn ghost', type: 'button', onclick: close }, onSave ? 'إلغاء' : 'إغلاق'));
  const bg = h('div', { class: 'modal-bg', onmousedown: e => { if (e.target === bg) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', {}, title), content, acts));
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
  document.body.append(bg);
  bg.querySelector('input,select,textarea')?.focus();
  return close;
}

// =====================================================================
//                              التلميذ
// =====================================================================
async function studentRouter(main) {
  const [a, b, c] = route();
  try {
    if (!a) return await studentHome(main);
    if (a === 'subject') return await subjectView(main, b);
    if (a === 'lesson') return await lessonView(main, b, c || 'lesson');
    if (a === 'game') return await gameView(main, b);
    if (a === 'results') return await resultsView(main);
    go('');
  } catch (e) { main.replaceChildren(h('div', { class: 'card empty' }, e.message)); }
}

async function studentHome(main) {
  const subjects = await api('subjects');
  main.append(
    h('section', { class: 'hero' }, owl(), h('div', {},
      h('h1', {}, `أهلاً ${fullName(me)}! 👋`),
      h('p', {}, `${me.level?.name || ''} — اختر مادة لتبدأ رحلة التعلّم`))),
    subjects.length
      ? h('div', { class: 'grid' }, subjects.map(s => h('a', { class: 'subject', href: '#/subject/' + s.id, style: `background:${s.color}` },
        h('span', { class: 'ic', 'aria-hidden': 'true' }, s.icon), s.name, h('small', {}, `${s.lessons} درس`))))
      : h('div', { class: 'card empty' }, 'لا توجد مواد لمستواك بعد. ستضيفها المدربة قريباً.'));
}

async function subjectView(main, id) {
  const [subjects, lessons] = await Promise.all([api('subjects'), api('lessons?subject_id=' + Number(id))]);
  const s = subjects.find(x => x.id === Number(id));
  if (!s) throw new Error('المادة غير متاحة');
  main.append(
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'الرئيسية'), ' › ', s.name),
    h('div', { class: 'toolbar' }, h('h1', {}, s.icon + ' ' + s.name),
      h('a', { class: 'btn yellow sp', href: '#/game/' + s.id }, '🎮 لعبة الأسئلة')),
    lessons.length
      ? h('div', { class: 'grid' }, lessons.map(l => h('a', { class: 'card', style: 'text-decoration:none;color:inherit;border-top:6px solid ' + s.color, href: '#/lesson/' + l.id },
        h('h3', {}, l.title), h('span', { class: 'badge' }, 'افتح الدرس'))))
      : h('div', { class: 'card empty' }, 'لا توجد دروس في هذه المادة بعد.'));
}

async function lessonView(main, id, tab) {
  const l = await api('lessons/' + Number(id));
  const tabs = [['lesson', '📖 الدرس'], ['summary', '📝 الملخص'], ['exercise', '✏️ التمارين'], ['quiz', '🧪 اختبار قصير'], ['homework', '🏠 الواجب'], ['tutor', '🦉 المعلم الذكي']];
  const body = h('div', { class: 'card' });
  main.append(
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'الرئيسية'), ' › ', h('a', { href: '#/subject/' + l.subject.id }, l.subject.name), ' › ', l.title),
    h('h1', {}, l.title),
    h('nav', { class: 'pill-row', 'aria-label': 'أقسام الدرس' }, tabs.map(([k, t]) => h('a', { class: 'btn small' + (k === tab ? '' : ' ghost'), href: `#/lesson/${l.id}/${k}` }, t +
      (['exercise', 'quiz', 'homework'].includes(k) && l.counts[k] ? ` (${l.counts[k]})` : '')))),
    body);
  if (tab === 'lesson') body.append(h('div', { class: 'lesson-text' }, l.content || 'لم تُضف المدربة نص الدرس بعد.'));
  else if (tab === 'summary') body.append(h('div', { class: 'summary-box' }, l.summary || 'لا يوجد ملخص بعد.'));
  else if (['exercise', 'quiz', 'homework'].includes(tab)) {
    const qs = await api(`questions?lesson_id=${l.id}&kind=${tab}`);
    body.append(qs.length ? Practice(qs, { back: `#/lesson/${l.id}/lesson` }) : h('div', { class: 'empty' }, 'لا توجد أسئلة هنا بعد.'));
  } else if (tab === 'tutor') body.replaceWith(await TutorChat(l));
  else go(`lesson/${l.id}/lesson`);
}

// ---- مكوّن الأسئلة ----
function Practice(qs, { game = false, back } = {}) {
  const box = h('div', { class: 'qbox' });
  let i = 0, score = 0, attempt = 1, tried = new Set(), fb = null, locked = false, lives = 3;

  async function submit(ans) {
    if (locked || !String(ans).trim()) return;
    const q = qs[i];
    try {
      const r = await api('answer', { method: 'POST', body: { question_id: q.id, answer: ans, attempt, game } });
      if (r.correct) { if (attempt === 1) score++; fb = { t: 'ok', m: ['أحسنت! إجابة صحيحة 🎉', 'رائع جداً! 🌟', 'ممتاز! واصل 👏'][i % 3] }; locked = true; }
      else {
        tried.add(String(ans).trim());
        if (game) lives--;
        if (r.answer) { fb = { t: 'no', m: `ليست صحيحة. الجواب الصحيح: ${r.answer}`, ans: r.answer }; locked = true; }
        else { fb = { t: 'hint', m: r.hint ? `قريب! حاول مرة أخرى 💪 — تلميح: ${r.hint}` : 'ليست صحيحة، حاول مرة أخرى 💪' }; attempt++; }
      }
      if (r.correct) fb.ans = r.answer;
    } catch (e) { fb = { t: 'no', m: e.message }; }
    show();
  }
  function next() { i++; attempt = 1; tried = new Set(); fb = null; locked = false; show(); }

  function show() {
    box.replaceChildren();
    if (i >= qs.length || (game && lives <= 0)) {
      const pct = Math.round(100 * score / qs.length);
      box.append(h('div', { class: 'empty' }, owl(), h('h2', {}, pct >= 80 ? 'ممتاز! 🏆' : pct >= 50 ? 'جيد، واصل التدرّب! 👍' : 'لا بأس، المحاولة تصنع التقدّم! 🌱'),
        h('p', {}, `إجاباتك الصحيحة من المحاولة الأولى: ${score} من ${qs.length}`),
        h('div', { class: 'toolbar', style: 'justify-content:center' },
          h('button', { class: 'btn green', onclick: () => { i = 0; score = 0; lives = 3; attempt = 1; fb = null; locked = false; tried = new Set(); show(); } }, 'أعد المحاولة'),
          back && h('a', { class: 'btn ghost', href: back }, 'العودة'))));
      box.querySelector('svg').style.cssText = 'width:100px;height:100px';
      return;
    }
    const q = qs[i];
    box.append(h('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': i, 'aria-valuemax': qs.length }, h('i', { style: `width:${100 * i / qs.length}%` })),
      h('small', { class: 'who' }, `السؤال ${i + 1} من ${qs.length}` + (game ? ` — الحياة: ${'❤️'.repeat(Math.max(lives, 0))}` : '')),
      h('h3', {}, q.question));
    if (q.choices.length) {
      box.append(h('div', { class: 'choices' }, q.choices.map(c => {
        const isAns = fb?.ans && c.trim() === fb.ans.trim();
        const cls = 'choice' + (isAns ? ' ok' : tried.has(c.trim()) ? ' no' : '');
        return h('button', { class: cls, disabled: locked || tried.has(c.trim()), onclick: () => submit(c) }, c);
      })));
    } else {
      const inp = h('input', { type: 'text', 'aria-label': 'جوابك', placeholder: 'اكتب جوابك هنا', disabled: locked });
      const send = () => submit(inp.value);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
      box.append(h('div', { class: 'toolbar' }, inp, h('button', { class: 'btn green', disabled: locked, onclick: send }, 'تحقق')));
      if (!locked) setTimeout(() => inp.focus(), 0);
    }
    if (fb) box.append(h('div', { class: 'fb ' + fb.t, role: 'status' }, fb.m));
    if (locked) box.append(h('button', { class: 'btn', onclick: next }, i + 1 >= qs.length ? 'عرض النتيجة' : 'السؤال التالي ➜'));
  }
  show();
  return box;
}

async function gameView(main, sid) {
  const [subjects, qs] = await Promise.all([api('subjects'), api('game?subject_id=' + Number(sid))]);
  const s = subjects.find(x => x.id === Number(sid));
  main.append(h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'الرئيسية'), ' › ', h('a', { href: '#/subject/' + sid }, s?.name || 'المادة'), ' › لعبة'),
    h('h1', {}, '🎮 لعبة الأسئلة'),
    h('div', { class: 'note' }, 'لديك 3 قلوب ❤️ — كل إجابة خاطئة تُفقدك قلباً. أجب عن 10 أسئلة!'),
    h('div', { class: 'card' }, qs.length ? Practice(qs, { game: true, back: '#/subject/' + sid }) : h('div', { class: 'empty' }, 'لا توجد أسئلة كافية للعب بعد.')));
}

// ---- المعلم الذكي ----
async function TutorChat(lesson) {
  const hist = await api('tutor/history?lesson_id=' + lesson.id);
  const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const add = (role, text) => { const m = h('div', { class: 'msg ' + role }, text); msgs.append(m); msgs.scrollTop = msgs.scrollHeight; return m; };
  hist.forEach(m => add(m.role, m.content));
  let busy = false;
  async function say(text) {
    text = text.trim(); if (!text || busy) return;
    busy = true; add('user', text);
    const t = add('assistant typing', 'المعلم يفكّر… 🤔');
    try { const r = await api('tutor/chat', { method: 'POST', body: { lesson_id: lesson.id, message: text } }); t.remove(); add('assistant', r.reply); }
    catch (e) { t.remove(); add('assistant', 'عذراً، حدثت مشكلة: ' + e.message); }
    busy = false; input.focus();
  }
  const input = h('input', { type: 'text', 'aria-label': 'اكتب رسالتك للمعلم', placeholder: 'اكتب جوابك أو سؤالك…', maxlength: 500 });
  const form = h('form', { onsubmit: e => { e.preventDefault(); const v = input.value; input.value = ''; say(v); } }, input, h('button', { class: 'btn green' }, 'إرسال'));
  const quick = h('div', { class: 'pill-row' },
    h('button', { class: 'btn small yellow', onclick: () => say('لم أفهم، أعد الشرح من فضلك') }, '🔁 لم أفهم'),
    h('button', { class: 'btn small yellow', onclick: () => say('اختبرني في هذا الدرس') }, '🧪 اختبرني'),
    h('button', { class: 'btn small yellow', onclick: async () => {
      const r = await api('tutor/report', { method: 'POST', body: { lesson_id: lesson.id } }).catch(e => ({ report: e.message }));
      add('assistant', '📊 ' + r.report);
    } }, '📊 تقرير استيعابي'),
    h('button', { class: 'btn small ghost', onclick: async () => { await api('tutor/reset', { method: 'POST', body: { lesson_id: lesson.id } }); msgs.replaceChildren(); say('ابدأ من جديد'); } }, '♻️ محادثة جديدة'));
  const card = h('div', { class: 'card chat' }, !ai && h('div', { class: 'note' }, 'المعلم يعمل حالياً بالوضع الإرشادي المبسّط. يمكن للمدربة تفعيل الذكاء الاصطناعي الكامل بإضافة مفتاح Claude.'), quick, msgs, form);
  if (!hist.length) setTimeout(() => say('مرحباً، هيا نتعلم درس «' + lesson.title + '»'), 0);
  return card;
}

async function resultsView(main) {
  const r = await api('report');
  put(main, h('h1', {}, '🏅 نتائجي'),
    r.total ? [
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, r.total), 'إجابة'),
        h('div', { class: 'stat' }, h('b', {}, r.correct), 'إجابة صحيحة'),
        h('div', { class: 'stat' }, h('b', {}, r.pct + '%'), 'نسبة النجاح'),
        h('div', { class: 'stat' }, h('b', {}, r.band), 'المستوى')),
      reportTables(r)]
      : h('div', { class: 'card empty' }, 'لم تجب عن أي سؤال بعد. ابدأ بأحد الدروس! 🚀'));
}
function reportTables(r) {
  const tbl = (title, rows, key) => h('div', { class: 'card', style: 'margin-bottom:1rem' }, h('h3', {}, title),
    h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'الاسم'), h('th', {}, 'الإجابات'), h('th', {}, 'النسبة'), h('th', {}, 'التقدير'))),
      h('tbody', {}, rows.map(x => h('tr', {}, h('td', {}, (x.icon || '') + ' ' + x[key]), h('td', {}, `${x.correct}/${x.total}`),
        h('td', {}, h('div', { class: 'bar', title: x.pct + '%' }, h('i', { class: bandCls(x.pct), style: `width:${x.pct}%` }))), h('td', {}, bandBadge(x.band))))))));
  return [r.bySubject.length && tbl('حسب المادة', r.bySubject, 'subject'), r.byLesson.length && tbl('حسب الدرس', r.byLesson, 'title')];
}

// =====================================================================
//                         لوحة تحكم المدربة
// =====================================================================
const F = (k, l, t = 'text', extra = {}) => ({ k, l, t, ...extra });
const CFG = {
  levels: {
    title: 'المستويات الدراسية', noun: 'مستوى', lookups: ['subjects'],
    cols: [['name', 'المستوى'], ['position', 'الترتيب'], ['_subs', 'المواد', (r, lk) => lk.ls.filter(x => x.level_id === r.id).map(x => lk.map.subjects[x.subject_id]).filter(Boolean).join('، ') || '—']],
    fields: [F('name', 'اسم المستوى', 'text', { req: 1 }), F('position', 'الترتيب (1 = الأولى)', 'number'), F('_subjects', 'المواد المخصصة لهذا المستوى', 'subjects')],
  },
  subjects: {
    title: 'المواد الدراسية', noun: 'مادة', lookups: [],
    cols: [['icon', ''], ['name', 'المادة'], ['_lv', 'المستويات', (r, lk) => lk.ls.filter(x => x.subject_id === r.id).map(x => lk.map.levels[x.level_id]).filter(Boolean).join('، ') || '—']],
    fields: [F('name', 'اسم المادة', 'text', { req: 1 }), F('icon', 'رمز تعبيري (إيموجي)', 'text'), F('color', 'اللون', 'color')],
  },
  groups: {
    title: 'المجموعات والأفواج والفروع', noun: 'مجموعة', lookups: ['levels'],
    cols: [['name', 'الاسم'], ['type', 'النوع', r => GTYPE[r.type] || r.type], ['level_id', 'المستوى', (r, lk) => lk.map.levels[r.level_id] || 'كل المستويات'], ['description', 'الوصف'], ['_n', 'التلاميذ', (r, lk) => lk.students.filter(s => s.group_id === r.id).length]],
    fields: [F('name', 'اسم المجموعة', 'text', { req: 1 }), F('type', 'النوع', 'select', { opts: Object.entries(GTYPE) }), F('level_id', 'المستوى (اختياري)', 'select', { look: 'levels', blank: 'كل المستويات' }), F('description', 'وصف', 'textarea')],
    extra: ['students'],
  },
  lessons: {
    title: 'الدروس', noun: 'درس', lookups: ['levels', 'subjects'], filters: ['level_id', 'subject_id'],
    cols: [['title', 'العنوان'], ['level_id', 'المستوى', (r, lk) => lk.map.levels[r.level_id]], ['subject_id', 'المادة', (r, lk) => lk.map.subjects[r.subject_id]]],
    fields: [F('level_id', 'المستوى', 'select', { look: 'levels', req: 1 }), F('subject_id', 'المادة', 'select', { look: 'subjects', req: 1 }), F('title', 'عنوان الدرس', 'text', { req: 1 }), F('content', 'نص الدرس (الشرح)', 'textarea', { rows: 8 }), F('summary', 'ملخص الدرس', 'textarea')],
  },
  questions: {
    title: 'الأسئلة والتمارين والاختبارات', noun: 'سؤال', lookups: ['levels', 'subjects', 'lessons'], filters: ['level_id', 'subject_id', 'kind'],
    cols: [['question', 'السؤال'], ['kind', 'النوع', r => KIND[r.kind]], ['lesson_id', 'الدرس', (r, lk) => lk.map.lessons[r.lesson_id] || 'بنك الأسئلة'], ['answer', 'الجواب']],
    fields: [F('kind', 'النوع', 'select', { opts: Object.entries(KIND) }), F('lesson_id', 'الدرس (اتركيه فارغاً لبنك الأسئلة)', 'select', { look: 'lessons', blank: '— بدون درس —' }),
      F('level_id', 'المستوى (لبنك الأسئلة فقط)', 'select', { look: 'levels', blank: '—' }), F('subject_id', 'المادة (لبنك الأسئلة فقط)', 'select', { look: 'subjects', blank: '—' }),
      F('question', 'نص السؤال', 'textarea', { req: 1, rows: 3 }), F('choices', 'الخيارات (كل خيار في سطر — اتركيها فارغة لسؤال بإجابة مكتوبة)', 'textarea', { rows: 4 }),
      F('answer', 'الجواب الصحيح', 'text', { req: 1 }), F('hint1', 'تلميح 1 (خفيف)', 'text'), F('hint2', 'تلميح 2 (أوضح)', 'text'), F('hint3', 'تلميح 3 (شبه كامل)', 'text')],
  },
  students: {
    title: 'التلاميذ', noun: 'تلميذ', lookups: ['levels', 'groups'], filters: ['level_id', 'group_id'], wilayas: true,
    cols: [['name', 'الاسم واللقب', r => fullName(r)], ['username', 'اسم المستخدم'], ['age', 'العمر', r => r.age ?? '—'], ['wilaya', 'الولاية', r => r.wilaya || '—'],
      ['level_id', 'المستوى', (r, lk) => lk.map.levels[r.level_id] || '—'], ['group_id', 'المجموعة', (r, lk) => lk.map.groups[r.group_id] || '—'], ['allow_higher', 'محتوى أعلى', r => r.allow_higher ? 'مسموح' : '—']],
    fields: [F('name', 'الاسم', 'text', { req: 1 }), F('last_name', 'اللقب', 'text'), F('age', 'العمر', 'select', { opts: Array.from({ length: 15 }, (_, i) => [i + 1, String(i + 1).padStart(2, '0')]), blank: '—' }),
      F('wilaya', 'الولاية', 'select', { look: 'wilayas', blank: '—' }), F('username', 'اسم المستخدم', 'text', { req: 1 }),
      F('password', 'كلمة المرور (اتركيها فارغة عند التعديل لإبقاء الحالية)', 'password'),
      F('level_id', 'المستوى الدراسي', 'select', { look: 'levels', blank: '— غير محدد —' }), F('group_id', 'المجموعة / الفوج', 'select', { look: 'groups', blank: '— بدون —' }),
      F('allow_higher', 'السماح للمعلم الذكي بتقديم محتوى أعلى قليلاً من مستواه', 'checkbox')],
  },
};

async function adminRouter(main) {
  const [, a] = route();
  try {
    if (!a) return await adminHome(main);
    if (a === 'reports') return await adminReports(main);
    if (CFG[a]) return await adminResource(main, a);
    go('admin');
  } catch (e) { main.replaceChildren(h('div', { class: 'card empty' }, e.message)); }
}

async function adminHome(main) {
  const s = await api('admin/stats');
  put(main,
    h('section', { class: 'hero' }, owl(), h('div', {}, h('h1', {}, 'مرحباً بالمدربة بوطي نادية 👋'), h('p', {}, 'من هنا تديرين المستويات والمواد والدروس والمجموعات والتلاميذ.'))),
    h('div', { class: 'stats' }, [['students', 'تلميذ'], ['lessons', 'درس'], ['questions', 'سؤال'], ['groups', 'مجموعة'], ['answers', 'إجابة مسجّلة'], ['avg', 'متوسط النجاح %']].map(([k, t]) => h('div', { class: 'stat' }, h('b', {}, s[k]), t))),
    !s.ai && h('div', { class: 'note' }, '🦉 المعلم الذكي يعمل بالوضع الإرشادي المبسّط. لتفعيل Claude الكامل أضيفي ANTHROPIC_API_KEY في ملف .env ثم أعيدي تشغيل الخادم.'),
    h('div', { class: 'grid' }, [['levels', '🎓', 'المستويات'], ['subjects', '📚', 'المواد'], ['lessons', '📖', 'الدروس'], ['questions', '❓', 'الأسئلة'], ['groups', '👥', 'المجموعات'], ['students', '🧒', 'التلاميذ'], ['reports', '📊', 'التقارير']]
      .map(([k, ic, t]) => h('a', { class: 'card', href: '#/admin/' + k, style: 'text-decoration:none;color:inherit;text-align:center;font-weight:800' }, h('div', { style: 'font-size:2.4rem' }, ic), t))));
}

async function lookups(cfg) {
  const lk = { map: {}, ls: [], students: [] };
  const need = new Set(cfg.lookups || []);
  const get = async k => { const rows = await api('admin/' + k); lk[k] = rows; lk.map[k] = Object.fromEntries(rows.map(r => [r.id, r.name || r.title])); };
  await Promise.all([...need].map(get));
  if (cfg === CFG.levels || cfg === CFG.subjects) {
    lk.ls = await api('admin/level_subjects');
    const other = cfg === CFG.levels ? 'subjects' : 'levels';
    if (!lk[other]) await get(other);
    if (!lk.levels) await get('levels'); if (!lk.subjects) await get('subjects');
  }
  if (cfg.extra) lk.students = await api('admin/students');
  if (cfg.wilayas) lk.wilayas = await api('wilayas');
  return lk;
}

async function adminResource(main, name) {
  const cfg = CFG[name];
  let lk = await lookups(cfg);
  const filt = {};
  const list = h('div', { class: 'table-wrap' });
  const bar = h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, cfg.title));

  (cfg.filters || []).forEach(f => {
    const opts = f === 'kind' ? Object.entries(KIND) : (lk[f === 'level_id' ? 'levels' : f === 'subject_id' ? 'subjects' : 'groups'] || []).map(x => [x.id, x.name]);
    const sel = h('select', { 'aria-label': 'تصفية', style: 'width:auto', onchange: () => { filt[f] = sel.value; load(); } },
      h('option', { value: '' }, { level_id: 'كل المستويات', subject_id: 'كل المواد', kind: 'كل الأنواع', group_id: 'كل المجموعات' }[f]), opts.map(([v, t]) => h('option', { value: v }, t)));
    bar.append(sel);
  });
  bar.append(h('button', { class: 'btn green sp', onclick: () => form(null) }, '➕ إضافة ' + cfg.noun));
  main.append(bar, h('div', { class: 'card' }, list));

  async function load() {
    const q = Object.entries(filt).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const rows = await api(`admin/${name}${q ? '?' + q : ''}`);
    if (cfg === CFG.levels || cfg === CFG.subjects) lk.ls = await api('admin/level_subjects');
    list.replaceChildren(rows.length ? h('table', {},
      h('thead', {}, h('tr', {}, cfg.cols.map(c => h('th', {}, c[1])), h('th', {}, 'الحالة'), h('th', {}, 'إجراءات'))),
      h('tbody', {}, rows.map(r => h('tr', { class: r.active ? '' : 'off' },
        cfg.cols.map(([k, , fn]) => h('td', {}, fn ? fn(r, lk) : (r[k] ?? ''))),
        h('td', {}, h('span', { class: 'badge ' + (r.active ? 'g' : 'r') }, r.active ? 'نشط' : 'موقوف')),
        h('td', { style: 'white-space:nowrap' },
          h('button', { class: 'btn small', onclick: () => form(r) }, 'تعديل'), ' ',
          h('button', { class: 'btn small yellow', onclick: async () => { await api(`admin/${name}/${r.id}/toggle`, { method: 'POST' }); toast(r.active ? 'تم الإيقاف' : 'تم التفعيل'); load(); } }, r.active ? 'إيقاف' : 'تفعيل'), ' ',
          h('button', { class: 'btn small red', onclick: () => del(r) }, 'حذف')))))) : h('div', { class: 'empty' }, 'لا توجد عناصر بعد. اضغطي «إضافة».'));
  }

  function del(r) {
    modal('تأكيد الحذف', h('p', {}, `هل تريدين حذف هذا ${cfg.noun} نهائياً؟ قد يؤدي ذلك إلى حذف العناصر المرتبطة به (دروس، أسئلة، نتائج). يمكنك بدلاً من ذلك «إيقافه» فقط.`),
      async close => { try { await api(`admin/${name}/${r.id}`, { method: 'DELETE' }); close(); toast('تم الحذف'); lk = await lookups(cfg); load(); } catch (e) { toast(e.message); } }, 'نعم، احذف');
  }

  function form(row) {
    const inputs = {}, err = h('div', { class: 'err', role: 'alert' });
    const nodes = cfg.fields.map(f => {
      let v = row ? row[f.k] : (f.k === 'kind' ? 'exercise' : f.k === 'type' ? 'group' : f.k === 'color' ? '#38bdf8' : '');
      if (f.k === 'choices' && row) { try { v = JSON.parse(row.choices).join('\n'); } catch { v = ''; } }
      let el;
      if (f.t === 'select') {
        const opts = f.opts || (f.look === 'wilayas' ? (lk.wilayas || []).map(w => [w, w]) : (lk[f.look] || []).map(x => [x.id, x.name || x.title]));
        el = h('select', {}, (f.blank || !f.req) && h('option', { value: '' }, f.blank || '—'), opts.map(([val, t]) => h('option', { value: val, selected: String(val) === String(v ?? '') }, t)));
      } else if (f.t === 'textarea') { el = h('textarea', { rows: f.rows || 3 }); el.value = v ?? ''; }
      else if (f.t === 'checkbox') { el = h('input', { type: 'checkbox', checked: !!v }); inputs[f.k] = el; return h('label', { class: 'chk' }, el, f.l); }
      else if (f.t === 'subjects') {
        const cur = new Set(row ? lk.ls.filter(x => x.level_id === row.id).map(x => x.subject_id) : []);
        el = h('div', {}, (lk.subjects || []).map(s => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: s.id, checked: cur.has(s.id) }), s.icon + ' ' + s.name)));
      } else el = h('input', { type: f.t, value: f.t === 'password' ? '' : (v ?? ''), autocomplete: 'off' });
      inputs[f.k] = el;
      return [h('label', {}, f.l + (f.req ? ' *' : '')), el];
    });
    modal((row ? 'تعديل ' : 'إضافة ') + cfg.noun, h('div', {}, nodes, err), async close => {
      const body = {};
      for (const f of cfg.fields) {
        const el = inputs[f.k];
        if (f.t === 'subjects') continue;
        if (f.t === 'checkbox') body[f.k] = el.checked ? 1 : 0;
        else if (f.t === 'password') { if (el.value) body[f.k] = el.value; }
        else body[f.k] = el.value;
      }
      try {
        const saved = await api(row ? `admin/${name}/${row.id}` : `admin/${name}`, { method: row ? 'PUT' : 'POST', body });
        if (inputs._subjects) {
          const ids = [...inputs._subjects.querySelectorAll('input:checked')].map(i => Number(i.value));
          await api(`admin/level_subjects/${saved.id}`, { method: 'PUT', body: { subject_ids: ids } });
        }
        close(); toast('تم الحفظ ✅'); lk = await lookups(cfg); load();
      } catch (e) { err.textContent = e.message; }
    });
  }
  load();
}

async function adminReports(main) {
  const [rows, levels] = await Promise.all([api('admin/reports'), api('admin/levels')]);
  const lv = Object.fromEntries(levels.map(l => [l.id, l.name]));
  main.append(h('h1', {}, '📊 تقارير التلاميذ'),
    h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, rows.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['التلميذ', 'المستوى', 'الإجابات', 'النسبة', 'التقدير', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, rows.map(r => h('tr', {}, h('td', {}, r.name), h('td', {}, lv[r.level_id] || '—'), h('td', {}, `${r.correct}/${r.total}`),
        h('td', {}, r.pct === null ? '—' : h('div', { class: 'bar' }, h('i', { class: bandCls(r.pct), style: `width:${r.pct}%` }))), h('td', {}, bandBadge(r.band)),
        h('td', {}, h('button', { class: 'btn small', onclick: async () => {
          const d = await api('admin/reports/' + r.id);
          modal('تقرير: ' + d.student.name, d.total ? h('div', {}, h('p', {}, `المجموع: ${d.correct}/${d.total} (${d.pct}%) — ${d.band}`), reportTables(d)) : h('p', {}, 'لا توجد إجابات بعد.'));
        } }, 'التفاصيل')))))) : h('div', { class: 'empty' }, 'لا يوجد تلاميذ بعد.'))));
}

// ---------- الإقلاع ----------
(async () => {
  try { await loadMe(); } catch { me = null; }
  if (me && !location.hash) go(me.role === 'admin' ? 'admin' : '');
  render();
})();
