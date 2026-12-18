'use strict';
const { db } = require('./db');

// ---------- أدوات مساعدة ----------
function norm(s) {
  return String(s ?? '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[.,!?؟،:؛"'«»()]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
function parseChoices(q) { try { const c = JSON.parse(q.choices || '[]'); return Array.isArray(c) ? c : []; } catch { return []; } }
function isCorrect(q, answer) { return norm(answer) === norm(q.answer); }

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const hasKey = () => !!process.env.ANTHROPIC_API_KEY;

async function callClaude(system, messages, maxTokens = 600) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, system, messages }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
    return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  } finally { clearTimeout(timer); }
}

// ---------- موجّه النظام ----------
function systemPrompt({ user, level, subject, lesson }) {
  const higher = user.allow_higher
    ? 'سمحت المدربة لهذا التلميذ بمحتوى أعلى قليلاً من مستواه عند الحاجة.'
    : 'لا تقدّم أي محتوى أعلى من مستوى التلميذ، حتى لو طلب ذلك؛ وإذا طلب شيئاً أعلى فاشرح له بلطف أنه سيتعلمه في سنة لاحقة.';
  return `أنت «المعلم الذكي» في منصة SMART TUTOR التي تشرف عليها المدربة بوطي نادية. أنت معلم خصوصي ودود لتلاميذ التعليم الابتدائي في الجزائر.

التلميذ: ${user.name}
المستوى: ${level?.name || 'غير محدد'}
المادة: ${subject?.name || 'عامة'}
${lesson ? `الدرس الحالي: ${lesson.title}\nنص الدرس:\n${lesson.content}\nالملخص: ${lesson.summary}` : 'لا يوجد درس محدد؛ ساعد التلميذ في مواد مستواه.'}

قواعد التدريس (التزم بها دائماً):
1. اشرح بلغة عربية بسيطة جداً وجمل قصيرة تناسب عمر التلميذ ومستواه، واستعمل أمثلة من حياته اليومية (البيت، المدرسة، الحلوى، اللعب...).
2. اطرح سؤالاً واحداً فقط في كل رسالة، ثم انتظر جوابه.
3. لا تعطِ الإجابة جاهزة مباشرة. استعمل تلميحات تدريجية: تلميح خفيف أولاً، ثم أوضح، ثم شبه كامل. إذا فشل بعد ثلاث محاولات اشرح الحل خطوة بخطوة ثم اطرح سؤالاً مشابهاً.
4. صحّح الأخطاء بتشجيع (مثل: «قريب جداً!»، «محاولة جميلة!») دون توبيخ أو سخرية.
5. إذا قال إنه لم يفهم فأعد الشرح بطريقة مختلفة ومثال جديد.
6. بعد إنهاء فكرة الدرس اعرض اختباراً قصيراً (من 3 أسئلة، سؤال في كل مرة) وفي النهاية لخّص مستوى استيعابه.
7. ${higher}
8. لا تتحدث إلا في الموضوعات التعليمية المناسبة للأطفال؛ وإن خرج التلميذ عن الموضوع أعده بلطف إلى الدرس.
9. اجعل ردودك قصيرة (3 إلى 6 أسطر) وأضف رمزاً تعبيرياً واحداً أو اثنين على الأكثر. لا تستعمل جداول ولا تنسيقاً معقداً.
10. اكتب بالعربية، إلا في مادتي الفرنسية والإنجليزية فاستعمل اللغة المدروسة مع الشرح بالعربية.`;
}

function getContext(user, lessonId) {
  const lesson = lessonId ? db.prepare('SELECT * FROM lessons WHERE id=? AND active=1').get(lessonId) : null;
  const level = db.prepare('SELECT * FROM levels WHERE id=?').get(lesson ? lesson.level_id : user.level_id);
  const subject = lesson ? db.prepare('SELECT * FROM subjects WHERE id=?').get(lesson.subject_id) : null;
  return { user, level, subject, lesson };
}

function history(userId, lessonId, limit = 14) {
  return db.prepare('SELECT role, content, meta FROM tutor_messages WHERE user_id=? AND lesson_id=? ORDER BY id DESC LIMIT ?')
    .all(userId, lessonId || 0, limit).reverse();
}
function save(userId, lessonId, role, content, meta = null) {
  db.prepare('INSERT INTO tutor_messages (user_id, lesson_id, role, content, meta) VALUES (?,?,?,?,?)')
    .run(userId, lessonId || 0, role, content, meta ? JSON.stringify(meta) : null);
}

// ---------- المعلم الإرشادي (بدون مفتاح API) ----------
function fmtQuestion(q) {
  const ch = parseChoices(q);
  return `${q.question}${ch.length ? '\nالخيارات: ' + ch.join(' — ') : ''}`;
}
function ruleTutor(ctx, message, hist) {
  const { user, lesson } = ctx;
  if (!lesson) {
    return { reply: `أهلاً ${user.name}! 🌟 اختر درساً من صفحة المادة ثم افتح «المعلم الذكي» لنتعلم معاً خطوة بخطوة.`, meta: {} };
  }
  const qs = db.prepare("SELECT * FROM questions WHERE lesson_id=? AND active=1 AND kind IN ('exercise','quiz') ORDER BY id").all(lesson.id);
  const lastA = [...hist].reverse().find(m => m.role === 'assistant');
  const meta = lastA?.meta ? JSON.parse(lastA.meta) : {};
  const sum = lesson.summary || lesson.content.split('\n')[0];

  if (!qs.length) {
    return { reply: `لنراجع درس «${lesson.title}» معاً 📚\n${sum}\nما الجزء الذي تريد أن أشرحه لك مرة أخرى؟`, meta: {} };
  }
  const start = (idx, prefix) => ({
    reply: `${prefix}\nالسؤال ${idx + 1} من ${qs.length}:\n${fmtQuestion(qs[idx])}`,
    meta: { qid: qs[idx].id, idx, hint: 0 },
  });

  if (/من جديد|ابدا من/.test(norm(message))) return start(0, 'لنبدأ من جديد! 🌈');
  if (meta.qid === undefined) {
    return start(0, `أهلاً ${user.name}! 🌟 اليوم درسنا «${lesson.title}».\n${sum}\nهيا نجرّب معاً:`);
  }
  if (meta.done) {
    return { reply: `أنهينا أسئلة هذا الدرس 🎉 اكتب «ابدأ من جديد» لنراجع، أو اطلب تقرير الاستيعاب من الزر أعلاه.`, meta };
  }

  const idx = meta.idx ?? 0;
  const q = qs[idx];
  if (!q) return start(0, 'لنراجع من البداية! 🌈');

  if (/لم افهم|لا افهم|اعد|اشرح/.test(norm(message))) {
    return { reply: `لا بأس، نعيد الشرح 💡\n${lesson.content.split('\n')[0]}\nالآن حاول مرة أخرى:\n${fmtQuestion(q)}`, meta: { ...meta, hint: meta.hint || 0 } };
  }

  if (isCorrect(q, message)) {
    if (idx + 1 >= qs.length) {
      return { reply: `أحسنت يا ${user.name}! إجابة صحيحة 🎉\nأنهيت كل أسئلة درس «${lesson.title}». اكتب «ابدأ من جديد» لنراجع مرة أخرى، أو افتح اختبار الدرس.`, meta: { done: true, idx, qid: q.id, hint: 0, finished: true } };
    }
    return start(idx + 1, 'أحسنت! إجابة صحيحة 🎉');
  }

  const level = (meta.hint || 0) + 1;
  const hint = q['hint' + level];
  if (level <= 3 && hint) {
    return { reply: `قريب! حاول مرة أخرى 💪\nتلميح ${level}: ${hint}\n${fmtQuestion(q)}`, meta: { ...meta, qid: q.id, idx, hint: level } };
  }
  // انتهت التلميحات: نشرح الحل ثم ننتقل
  const next = idx + 1 < qs.length ? start(idx + 1, `لا بأس، نتعلم من المحاولة 🌱 الجواب هو: ${q.answer}.\nلننتقل للسؤال التالي:`) : null;
  if (next) return next;
  return { reply: `لا بأس، نتعلم من المحاولة 🌱 الجواب هو: ${q.answer}.\nانتهت أسئلة الدرس. أحسنت على صبرك!`, meta: { done: true, idx, qid: q.id, hint: 0, finished: true } };
}

// ---------- المحادثة ----------
async function chat(user, lessonId, message) {
  const ctx = getContext(user, lessonId);
  const hist = history(user.id, lessonId);
  save(user.id, lessonId, 'user', message);

  let reply, meta = null, mode = 'basic';
  if (hasKey()) {
    try {
      let msgs = [...hist, { role: 'user', content: message }]
        .map(m => ({ role: m.role, content: m.content }));
      while (msgs.length && msgs[0].role !== 'user') msgs.shift();
      // دمج الرسائل المتتالية من نفس الدور
      msgs = msgs.reduce((a, m) => {
        if (a.length && a[a.length - 1].role === m.role) a[a.length - 1].content += '\n' + m.content; else a.push({ ...m });
        return a;
      }, []);
      reply = await callClaude(systemPrompt(ctx), msgs);
      mode = 'ai';
    } catch (e) {
      console.error('[tutor] Claude error:', e.message);
    }
  }
  if (!reply) {
    const r = ruleTutor(ctx, message, hist);
    reply = r.reply; meta = r.meta;
  }
  save(user.id, lessonId, 'assistant', reply, meta);
  return { reply, mode };
}

// ---------- تقرير الاستيعاب ----------
function lessonStats(userId, lessonId) {
  const where = lessonId ? 'q.lesson_id = ?' : '1=1';
  const args = lessonId ? [userId, lessonId] : [userId];
  return db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(r.correct),0) correct FROM results r JOIN questions q ON q.id=r.question_id WHERE r.user_id=? AND ${where}`).get(...args);
}
function band(pct) { return pct >= 80 ? 'ممتاز' : pct >= 50 ? 'متوسط' : 'يحتاج إلى دعم'; }

async function report(user, lessonId) {
  const ctx = getContext(user, lessonId);
  const st = lessonStats(user.id, lessonId);
  const pct = st.total ? Math.round(100 * st.correct / st.total) : 0;
  const base = st.total
    ? `تقرير ${user.name}${ctx.lesson ? ` في درس «${ctx.lesson.title}»` : ''}: أجبت عن ${st.total} سؤالاً وأصبت في ${st.correct} (${pct}%). مستوى الاستيعاب: ${band(pct)}.`
    : `لم تجب بعد عن أسئلة${ctx.lesson ? ` درس «${ctx.lesson.title}»` : ''}. جرّب التمارين أولاً ثم اطلب التقرير.`;
  if (hasKey() && st.total) {
    try {
      const text = await callClaude(
        systemPrompt(ctx),
        [{ role: 'user', content: `اكتب لي تقريراً قصيراً ومشجعاً (4 أسطر) عن مستوى استيعابي. المعطيات: ${base} اذكر نقطة قوة واحدة وشيئاً واحداً أتدرب عليه.` }],
        400
      );
      return { report: text, pct, ...st };
    } catch (e) { console.error('[tutor] report error:', e.message); }
  }
  return { report: base, pct, ...st };
}

module.exports = { chat, report, history, norm, parseChoices, isCorrect, hasKey, band };
