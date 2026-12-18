'use strict';
// اختبار تكاملي شامل: node --no-warnings test.js
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
process.env.REGISTRATION_OPEN = '1';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-'));
process.env.DB_PATH = path.join(tmp, 't.db');
process.env.ADMIN_PASSWORD = 'AdminPass1';
process.env.ANTHROPIC_API_KEY = '';
const { seed } = require('./db');
seed();
const { server } = require('./server');

let base, passed = 0;
async function call(method, url, body, cookie) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  let j = null; try { j = await r.json(); } catch { /* */ }
  return { status: r.status, body: j, cookie: sc ? sc.split(';')[0] : cookie };
}
const ok = (name, cond) => { assert.ok(cond, name); passed++; console.log('  ✔', name); };

server.listen(0, async () => {
  base = 'http://127.0.0.1:' + server.address().port;
  try {
    // --- مصادقة ---
    ok('الدخول بكلمة خاطئة مرفوض', (await call('POST', '/api/login', { username: 'nadia', password: 'x' })).status === 401);
    ok('بدون جلسة: 401', (await call('GET', '/api/subjects')).status === 401);
    const admin = await call('POST', '/api/login', { username: 'nadia', password: 'AdminPass1' });
    ok('دخول المدربة', admin.status === 200 && admin.body.user.role === 'admin');
    const A = admin.cookie;

    // --- التسجيل ---
    const w = (await call('GET', '/api/wilayas')).body;
    ok('58 ولاية', w.length === 58 && w[0].startsWith('01'));
    const good = { name: 'أحمد', last_name: 'بن علي', age: 8, wilaya: w[6], username: 'ahmed8', password: 'secret1', level_id: 1 };
    ok('عمر 16 مرفوض', (await call('POST', '/api/register', { ...good, age: 16 })).status === 400);
    ok('عمر 0 مرفوض', (await call('POST', '/api/register', { ...good, age: 0 })).status === 400);
    ok('ولاية غير صحيحة مرفوضة', (await call('POST', '/api/register', { ...good, wilaya: 'باريس' })).status === 400);
    ok('اللقب مطلوب', (await call('POST', '/api/register', { ...good, last_name: '' })).status === 400);
    ok('مستوى غير موجود مرفوض', (await call('POST', '/api/register', { ...good, level_id: 99 })).status === 400);
    const reg = await call('POST', '/api/register', good);
    ok('تسجيل تلميذ بمستوى', reg.status === 200 && reg.body.user.last_name === 'بن علي' && reg.body.user.level_id === 1 && reg.body.user.age === 8);
    ok('اسم مستخدم مكرر 409', (await call('POST', '/api/register', good)).status === 409);
    const noLevel = await call('POST', '/api/register', { ...good, username: 'sara10', level_id: '', age: 10 });
    ok('تسجيل بدون مستوى (اختياري)', noLevel.status === 200 && noLevel.body.user.level_id === null);
    const nl = await call('GET', '/api/subjects', null, noLevel.cookie);
    ok('بدون مستوى: لا محتوى حتى تحدد المدربة', nl.status === 403);

    // --- التلميذ ---
    const S = reg.cookie;
    const subs = (await call('GET', '/api/subjects', null, S)).body;
    ok('تلميذ السنة 1 يرى 3 مواد فقط', subs.length === 3);
    ok('لا يرى الفرنسية', !subs.some(s => s.name.includes('الفرنسية')));
    ok('لا يصل إلى لوحة المدربة', (await call('GET', '/api/admin/levels', null, S)).status === 403);
    const l3 = await call('GET', '/api/lessons/5', null, S);
    ok('درس مستوى أعلى غير متاح', l3.status === 404);
    const qs = (await call('GET', '/api/questions?lesson_id=1&kind=exercise', null, S)).body;
    ok('الأسئلة لا تكشف الجواب', qs.length === 2 && !('answer' in qs[0]));
    const wrong = (await call('POST', '/api/answer', { question_id: qs[0].id, answer: '3', attempt: 1 }, S)).body;
    ok('جواب خاطئ يعطي تلميحاً بلا جواب', wrong.correct === false && wrong.hint && !wrong.answer);
    const right = (await call('POST', '/api/answer', { question_id: qs[0].id, answer: '5', attempt: 2 }, S)).body;
    ok('جواب صحيح', right.correct === true);
    const quiz = (await call('GET', '/api/questions?lesson_id=1&kind=quiz', null, S)).body;
    const qw = (await call('POST', '/api/answer', { question_id: quiz[0].id, answer: '9', attempt: 1 }, S)).body;
    ok('الاختبار يكشف الجواب بعد المحاولة', qw.correct === false && qw.answer === '3');
    const gq = (await call('GET', '/api/game?subject_id=2', null, S)).body;
    ok('اللعبة تعيد أسئلة', gq.length > 0);

    // --- المعلم الذكي (الوضع الإرشادي) ---
    const t1 = (await call('POST', '/api/tutor/chat', { lesson_id: 1, message: 'ابدأ' }, S)).body;
    ok('المعلم يطرح سؤالاً واحداً', t1.reply.includes('السؤال 1 من') && (t1.reply.match(/السؤال \d من/g) || []).length === 1);
    const t2 = (await call('POST', '/api/tutor/chat', { lesson_id: 1, message: '3' }, S)).body;
    ok('المعلم يعطي تلميحاً ولا يكشف الجواب', t2.reply.includes('تلميح 1') && !t2.reply.includes('الجواب هو'));
    const t3 = (await call('POST', '/api/tutor/chat', { lesson_id: 1, message: '٥' }, S)).body;
    ok('يقبل الأرقام العربية ويتقدم للسؤال التالي', t3.reply.includes('السؤال 2'));
    const rep = (await call('POST', '/api/tutor/report', { lesson_id: 1 }, S)).body;
    ok('تقرير الاستيعاب', rep.total >= 2 && /مستوى الاستيعاب/.test(rep.report));
    ok('تاريخ المحادثة', (await call('GET', '/api/tutor/history?lesson_id=1', null, S)).body.length >= 6);
    ok('لا محادثة على درس غير متاح', (await call('POST', '/api/tutor/chat', { lesson_id: 5, message: 'hi' }, S)).status === 404);
    const myrep = (await call('GET', '/api/report', null, S)).body;
    ok('تقرير التلميذ', myrep.total >= 3 && myrep.bySubject.length >= 1);

    // --- لوحة المدربة: مستويات ومواد ---
    const lv = (await call('POST', '/api/admin/levels', { name: 'السنة السادسة (إضافي)', position: 6 }, A)).body;
    ok('إضافة مستوى', lv.id > 5);
    const sj = (await call('POST', '/api/admin/subjects', { name: 'الرسم والفنون', icon: '🎨' }, A)).body;
    ok('إضافة مادة', sj.id > 8);
    ok('تخصيص المواد لمستوى', (await call('PUT', `/api/admin/level_subjects/${lv.id}`, { subject_ids: [sj.id, 1] }, A)).status === 200);
    ok('تعديل مادة', (await call('PUT', `/api/admin/subjects/${sj.id}`, { name: 'التربية الفنية' }, A)).body.name === 'التربية الفنية');
    ok('إيقاف مادة', (await call('POST', `/api/admin/subjects/${sj.id}/toggle`, null, A)).body.active === 0);
    ok('حذف مادة', (await call('DELETE', `/api/admin/subjects/${sj.id}`, null, A)).status === 200);

    // --- مجموعات وأفواج ---
    const g = (await call('POST', '/api/admin/groups', { name: 'فرع بسكرة', type: 'branch', level_id: 1 }, A)).body;
    ok('إضافة فرع/مجموعة', g.id && g.type === 'branch');
    ok('نوع مجموعة غير صحيح مرفوض', (await call('POST', '/api/admin/groups', { name: 'x', type: 'zzz' }, A)).status === 400);
    ok('إيقاف مجموعة', (await call('POST', `/api/admin/groups/${g.id}/toggle`, null, A)).body.active === 0);

    // --- دروس وأسئلة ---
    const ls = (await call('POST', '/api/admin/lessons', { level_id: 1, subject_id: 1, title: 'حرف الباء', content: 'الباء حرف', summary: 'ب' }, A)).body;
    ok('إضافة درس', ls.id > 0);
    ok('سؤال: الجواب خارج الخيارات مرفوض', (await call('POST', '/api/admin/questions', { lesson_id: ls.id, question: 'q', choices: 'أ\nب', answer: 'ج' }, A)).status === 400);
    const q = (await call('POST', '/api/admin/questions', { lesson_id: ls.id, kind: 'quiz', question: 'ما الحرف؟', choices: 'أ\nب\nت', answer: 'ب' }, A)).body;
    ok('إضافة سؤال (يرث المستوى والمادة من الدرس)', q.level_id === 1 && q.subject_id === 1);
    ok('الدرس الجديد يظهر للتلميذ', (await call('GET', '/api/lessons?subject_id=1', null, S)).body.some(x => x.id === ls.id));
    await call('POST', `/api/admin/lessons/${ls.id}/toggle`, null, A);
    ok('الدرس الموقوف يختفي', !(await call('GET', '/api/lessons?subject_id=1', null, S)).body.some(x => x.id === ls.id));

    // --- التلاميذ من لوحة المدربة ---
    const st = (await call('GET', '/api/admin/students', null, A)).body;
    ok('المدربة ترى التلاميذ مع الولاية والعمر', st.length >= 3 && st.some(s => s.wilaya === w[6] && s.age === 8));
    ok('لا تظهر كلمة المرور', !JSON.stringify(st).includes('password'));
    const sara = st.find(s => s.username === 'sara10');
    const up = (await call('PUT', `/api/admin/students/${sara.id}`, { level_id: 2, group_id: 1 }, A)).body;
    ok('تحديد مستوى وفوج للتلميذ', up.level_id === 2 && up.group_id === 1);
    ok('عمر غير صحيح من لوحة المدربة مرفوض', (await call('PUT', `/api/admin/students/${sara.id}`, { age: 40 }, A)).status === 400);
    const sub2 = (await call('GET', '/api/subjects', null, noLevel.cookie)).body;
    ok('بعد تحديد المستوى تظهر المواد', sub2.length === 3);
    await call('POST', `/api/admin/students/${sara.id}/toggle`, null, A);
    ok('التلميذ الموقوف لا يدخل', (await call('POST', '/api/login', { username: 'sara10', password: 'secret1' })).status === 401);
    ok('جلسة الموقوف تُلغى', (await call('GET', '/api/subjects', null, noLevel.cookie)).status === 401);

    // --- تقارير ---
    const reps = (await call('GET', '/api/admin/reports', null, A)).body;
    ok('تقرير جماعي', reps.some(r => r.name === 'أحمد بن علي' && r.total >= 3));
    ok('تقرير فردي', (await call('GET', `/api/admin/reports/${reps.find(r => r.total).id}`, null, A)).body.bySubject.length >= 1);
    ok('إحصاءات', (await call('GET', '/api/admin/stats', null, A)).body.students >= 3);

    // --- ملفات ثابتة وأمان ---
    const html = await fetch(base + '/'); ok('الصفحة الرئيسية RTL', (await html.text()).includes('dir="rtl"'));
    ok('منع الخروج من مجلد public', (await fetch(base + '/..%2fserver.js')).status === 404);
    ok('تغيير كلمة المرور يتحقق من الحالية', (await call('POST', '/api/password', { current: 'bad', next: 'newpass1' }, S)).status === 403);

    console.log(`\n  ✅ نجحت ${passed} اختباراً`);
    server.close(); process.exit(0);
  } catch (e) {
    console.error('\n  ❌ فشل:', e.message); server.close(); process.exit(1);
  }
});
