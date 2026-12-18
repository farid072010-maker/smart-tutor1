'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// ---- تحميل ملف .env (بدون اعتماديات) ----
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* لا يوجد .env */ }

const { db, hashPw, checkPw, seed, DB_PATH } = require('./db');
const tutor = require('./tutor');
const WILAYAS = require('./wilayas');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const SESSION_DAYS = 14;
const REG_OPEN = process.env.REGISTRATION_OPEN !== '0';

// ---------- أدوات HTTP ----------
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new HttpError(400, m);

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' || Buffer.isBuffer(body) ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1_000_000) { reject(new HttpError(413, 'الطلب كبير جداً')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(bad('صيغة JSON غير صحيحة')); }
    });
    req.on('error', reject);
  });
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}

// ---------- الجلسات ----------
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').run(token, userId, Date.now() + SESSION_DAYS * 864e5);
  return token;
}
function getUser(req) {
  const t = cookies(req).sid;
  if (!t) return null;
  const row = db.prepare('SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(t);
  if (!row) return null;
  if (row.expires_at < Date.now() || !row.active) { db.prepare('DELETE FROM sessions WHERE token=?').run(t); return null; }
  return row;
}
const publicUser = u => ({ id: u.id, name: u.name, last_name: u.last_name, age: u.age, wilaya: u.wilaya, username: u.username, role: u.role, level_id: u.level_id, group_id: u.group_id, allow_higher: u.allow_higher });

// تحديد محاولات الدخول
const attempts = new Map();
function throttle(key) {
  const now = Date.now();
  const a = (attempts.get(key) || []).filter(t => now - t < 10 * 60_000);
  if (a.length >= 10) throw new HttpError(429, 'محاولات كثيرة. حاول بعد بضع دقائق.');
  a.push(now); attempts.set(key, a);
}

// ---------- الموارد الإدارية (CRUD عام) ----------
const INT = new Set(['level_id', 'subject_id', 'group_id', 'lesson_id', 'position', 'active', 'allow_higher', 'age']);
const RES = {
  levels: { table: 'levels', fields: ['name', 'position', 'active'], required: ['name'], order: 'position, id' },
  subjects: { table: 'subjects', fields: ['name', 'icon', 'color', 'active'], required: ['name'], order: 'id' },
  groups: { table: 'study_groups', fields: ['name', 'type', 'level_id', 'description', 'active'], required: ['name'], order: 'id' },
  lessons: { table: 'lessons', fields: ['level_id', 'subject_id', 'title', 'content', 'summary', 'active'], required: ['level_id', 'subject_id', 'title'], order: 'id DESC', filters: ['level_id', 'subject_id'] },
  questions: { table: 'questions', fields: ['lesson_id', 'level_id', 'subject_id', 'kind', 'question', 'choices', 'answer', 'hint1', 'hint2', 'hint3', 'active'], required: ['question', 'answer'], order: 'id DESC', filters: ['level_id', 'subject_id', 'lesson_id', 'kind'] },
  students: { table: 'users', where: "role='student'", fields: ['name', 'last_name', 'username', 'age', 'wilaya', 'level_id', 'group_id', 'allow_higher', 'active'], required: ['name', 'username'], order: 'id DESC', filters: ['level_id', 'group_id'], select: 'id, name, last_name, username, age, wilaya, level_id, group_id, allow_higher, active, created_at' },
};
const KINDS = ['exercise', 'quiz', 'homework', 'bank'];
const GROUP_TYPES = ['group', 'cohort', 'branch', 'section', 'support', 'review'];

function clean(res, body, partial) {
  const cfg = RES[res];
  const out = {};
  for (const f of cfg.fields) {
    if (!(f in body)) continue;
    let v = body[f];
    if (INT.has(f)) {
      if (v === '' || v === null || v === undefined) v = (f === 'active' ? 1 : f === 'allow_higher' ? 0 : null);
      else if (typeof v === 'boolean') v = v ? 1 : 0;
      else { v = Number(v); if (!Number.isInteger(v)) throw bad(`قيمة غير صحيحة: ${f}`); }
      if (f === 'active' || f === 'allow_higher') v = v ? 1 : 0;
    } else if (f === 'choices') {
      if (Array.isArray(v)) v = JSON.stringify(v.map(x => String(x).trim()).filter(Boolean));
      else if (typeof v === 'string') v = JSON.stringify(v.split('\n').map(x => x.trim()).filter(Boolean));
      else v = '[]';
    } else {
      v = v === null || v === undefined ? '' : String(v).trim();
      if (v.length > 20000) throw bad(`النص طويل جداً: ${f}`);
    }
    out[f] = v;
  }
  if (!partial) for (const r of cfg.required) if (out[r] === undefined || out[r] === '' || out[r] === null) throw bad(`الحقل مطلوب: ${r}`);
  if (out.age !== undefined && out.age !== null && (out.age < 1 || out.age > 15)) throw bad('العمر يجب أن يكون بين 1 و15');
  if (out.wilaya && !WILAYAS.includes(out.wilaya)) throw bad('الولاية غير صحيحة');
  if (out.kind !== undefined && !KINDS.includes(out.kind)) throw bad('نوع السؤال غير صحيح');
  if (out.type !== undefined && !GROUP_TYPES.includes(out.type)) throw bad('نوع المجموعة غير صحيح');
  if (res === 'questions') {
    if (out.lesson_id) {
      const l = db.prepare('SELECT level_id, subject_id FROM lessons WHERE id=?').get(out.lesson_id);
      if (!l) throw bad('الدرس غير موجود');
      out.level_id = l.level_id; out.subject_id = l.subject_id;
    } else if (!partial && (!out.level_id || !out.subject_id)) throw bad('اختاري الدرس أو المستوى والمادة');
    if (out.choices && JSON.parse(out.choices).length) {
      const ch = JSON.parse(out.choices);
      if (out.answer !== undefined && !ch.some(c => tutor.norm(c) === tutor.norm(out.answer))) throw bad('الجواب الصحيح يجب أن يكون ضمن الخيارات');
    }
  }
  return out;
}
const dbErr = e => { if (/UNIQUE/.test(e.message)) return new HttpError(409, 'اسم المستخدم مستعمل من قبل'); if (/FOREIGN KEY/.test(e.message)) return bad('مرجع غير موجود (مستوى/مادة/مجموعة)'); return e; };

function adminResource(req, res, user, parts, query, body) {
  const [, , name, id, action] = parts; // ['', 'api'...] adjusted by caller
  const cfg = RES[name];
  if (!cfg) throw new HttpError(404, 'مورد غير معروف');
  const where = cfg.where ? cfg.where + ' AND ' : '';
  const sel = cfg.select || '*';
  const m = req.method;

  if (m === 'GET' && !id) {
    const conds = [], args = [];
    for (const f of cfg.filters || []) if (query.get(f)) { conds.push(`${f}=?`); args.push(Number(query.get(f)) || query.get(f)); }
    const sql = `SELECT ${sel} FROM ${cfg.table} WHERE ${where}${conds.length ? conds.join(' AND ') : '1=1'} ORDER BY ${cfg.order}`;
    return db.prepare(sql).all(...args);
  }
  if (m === 'POST' && !id) {
    const d = clean(name, body, false);
    try {
      if (name === 'students') {
        if (!body.password || String(body.password).length < 4) throw bad('كلمة المرور مطلوبة (4 أحرف على الأقل)');
        d.password_hash = hashPw(body.password); d.role = 'student';
      }
      const keys = Object.keys(d);
      const r = db.prepare(`INSERT INTO ${cfg.table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => d[k]));
      return db.prepare(`SELECT ${sel} FROM ${cfg.table} WHERE id=?`).get(Number(r.lastInsertRowid));
    } catch (e) { throw dbErr(e); }
  }
  if (!id || !/^\d+$/.test(id)) throw bad('معرّف غير صحيح');
  const row = db.prepare(`SELECT ${sel} FROM ${cfg.table} WHERE ${where}id=?`).get(Number(id));
  if (!row) throw new HttpError(404, 'العنصر غير موجود');

  if (m === 'GET') return row;
  if (m === 'POST' && action === 'toggle') {
    db.prepare(`UPDATE ${cfg.table} SET active=? WHERE id=?`).run(row.active ? 0 : 1, row.id);
    if (name === 'students' && row.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.id);
    return { id: row.id, active: row.active ? 0 : 1 };
  }
  if (m === 'PUT') {
    const d = clean(name, body, true);
    if (name === 'students' && body.password) {
      if (String(body.password).length < 4) throw bad('كلمة المرور قصيرة');
      d.password_hash = hashPw(body.password);
    }
    const keys = Object.keys(d);
    if (!keys.length) return row;
    try {
      db.prepare(`UPDATE ${cfg.table} SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`).run(...keys.map(k => d[k]), row.id);
    } catch (e) { throw dbErr(e); }
    if (name === 'lessons' && (d.level_id || d.subject_id)) {
      const l = db.prepare('SELECT level_id, subject_id FROM lessons WHERE id=?').get(row.id);
      db.prepare('UPDATE questions SET level_id=?, subject_id=? WHERE lesson_id=?').run(l.level_id, l.subject_id, row.id);
    }
    return db.prepare(`SELECT ${sel} FROM ${cfg.table} WHERE id=?`).get(row.id);
  }
  if (m === 'DELETE') {
    db.prepare(`DELETE FROM ${cfg.table} WHERE id=?`).run(row.id);
    return { deleted: row.id };
  }
  throw new HttpError(405, 'طريقة غير مدعومة');
}

// ---------- التقارير ----------
function studentReport(userId) {
  const bySubject = db.prepare(`
    SELECT s.id subject_id, s.name subject, s.icon, COUNT(*) total, SUM(r.correct) correct
    FROM results r JOIN questions q ON q.id=r.question_id JOIN subjects s ON s.id=q.subject_id
    WHERE r.user_id=? GROUP BY s.id ORDER BY s.id`).all(userId)
    .map(x => ({ ...x, pct: Math.round(100 * x.correct / x.total), band: tutor.band(Math.round(100 * x.correct / x.total)) }));
  const byLesson = db.prepare(`
    SELECT l.id lesson_id, l.title, COUNT(*) total, SUM(r.correct) correct
    FROM results r JOIN questions q ON q.id=r.question_id JOIN lessons l ON l.id=q.lesson_id
    WHERE r.user_id=? GROUP BY l.id ORDER BY MAX(r.id) DESC LIMIT 20`).all(userId)
    .map(x => ({ ...x, pct: Math.round(100 * x.correct / x.total), band: tutor.band(Math.round(100 * x.correct / x.total)) }));
  const t = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(correct),0) correct FROM results WHERE user_id=?').get(userId);
  const pct = t.total ? Math.round(100 * t.correct / t.total) : 0;
  return { total: t.total, correct: t.correct, pct, band: t.total ? tutor.band(pct) : '—', bySubject, byLesson };
}

// ---------- مسارات التلميذ ----------
function levelPosition(levelId) { return db.prepare('SELECT position FROM levels WHERE id=?').get(levelId)?.position ?? 0; }
function maxPos(user) { return levelPosition(user.level_id) + (user.allow_higher ? 1 : 0); }
function requireLevel(user) { if (!user.level_id) throw new HttpError(403, 'لم يتم تحديد مستواك الدراسي بعد. تواصل مع المدربة.'); }
function accessibleLesson(user, id) {
  requireLevel(user);
  const l = db.prepare('SELECT l.* FROM lessons l JOIN levels lv ON lv.id=l.level_id WHERE l.id=? AND l.active=1 AND lv.active=1 AND lv.position<=?').get(id, maxPos(user));
  if (!l) throw new HttpError(404, 'الدرس غير متاح');
  return l;
}
function stripQ(q, kind) {
  return { id: q.id, kind: q.kind, question: q.question, choices: tutor.parseChoices(q), lesson_id: q.lesson_id };
}

async function studentRoute(req, user, parts, query, body) {
  const m = req.method; const [r, id] = parts;
  if (m === 'GET' && r === 'subjects') {
    requireLevel(user);
    return db.prepare(`
      SELECT s.id, s.name, s.icon, s.color,
        (SELECT COUNT(*) FROM lessons l WHERE l.subject_id=s.id AND l.level_id=? AND l.active=1) lessons
      FROM subjects s JOIN level_subjects ls ON ls.subject_id=s.id
      WHERE ls.level_id=? AND s.active=1 ORDER BY s.id`).all(user.level_id, user.level_id);
  }
  if (m === 'GET' && r === 'lessons' && !id) {
    requireLevel(user);
    const sid = Number(query.get('subject_id'));
    if (!sid) throw bad('subject_id مطلوب');
    return db.prepare(`SELECT l.id, l.title, l.level_id FROM lessons l JOIN levels lv ON lv.id=l.level_id
      WHERE l.subject_id=? AND l.active=1 AND lv.active=1 AND lv.position<=? ORDER BY lv.position DESC, l.id`).all(sid, maxPos(user));
  }
  if (m === 'GET' && r === 'lessons' && id) {
    const l = accessibleLesson(user, Number(id));
    const subject = db.prepare('SELECT id, name, icon, color FROM subjects WHERE id=?').get(l.subject_id);
    const counts = db.prepare("SELECT kind, COUNT(*) n FROM questions WHERE lesson_id=? AND active=1 GROUP BY kind").all(l.id);
    return { id: l.id, title: l.title, content: l.content, summary: l.summary, subject, counts: Object.fromEntries(counts.map(c => [c.kind, c.n])) };
  }
  if (m === 'GET' && r === 'questions') {
    const l = accessibleLesson(user, Number(query.get('lesson_id')));
    const kind = query.get('kind');
    const rows = db.prepare('SELECT * FROM questions WHERE lesson_id=? AND active=1 AND kind=? ORDER BY id').all(l.id, KINDS.includes(kind) ? kind : 'exercise');
    return rows.map(stripQ);
  }
  if (m === 'GET' && r === 'game') {
    requireLevel(user);
    const sid = Number(query.get('subject_id'));
    const rows = db.prepare(`SELECT q.* FROM questions q JOIN levels lv ON lv.id=q.level_id WHERE q.subject_id=? AND q.active=1 AND lv.active=1 AND lv.position<=? ORDER BY RANDOM() LIMIT 10`).all(sid, maxPos(user));
    return rows.map(stripQ);
  }
  if (m === 'POST' && r === 'answer') {
    requireLevel(user);
    const q = db.prepare('SELECT q.*, lv.position pos FROM questions q JOIN levels lv ON lv.id=q.level_id WHERE q.id=? AND q.active=1').get(Number(body.question_id));
    if (!q || q.pos > maxPos(user)) throw new HttpError(404, 'السؤال غير متاح');
    const attempt = Math.min(Math.max(Number(body.attempt) || 1, 1), 10);
    const ok = tutor.isCorrect(q, body.answer);
    db.prepare('INSERT INTO results (user_id, question_id, correct, attempt) VALUES (?,?,?,?)').run(user.id, q.id, ok ? 1 : 0, attempt);
    const out = { correct: ok };
    if (ok) out.answer = q.answer;
    else {
      const hint = q.kind === 'exercise' && !body.game ? q['hint' + attempt] : '';
      if (hint) out.hint = hint;
      if (body.game || q.kind !== 'exercise' || attempt >= 4 || (attempt >= 3 && !hint)) out.answer = q.answer;
    }
    return out;
  }
  if (m === 'GET' && r === 'report') return studentReport(user.id);
  if (r === 'tutor') {
    requireLevel(user);
    const lessonId = Number(query.get('lesson_id') || body.lesson_id) || 0;
    if (lessonId) accessibleLesson(user, lessonId);
    if (m === 'GET' && id === 'history') return tutor.history(user.id, lessonId, 50).map(({ role, content }) => ({ role, content }));
    if (m === 'POST' && id === 'chat') {
      const msg = String(body.message ?? '').trim().slice(0, 1000);
      if (!msg) throw bad('اكتب رسالتك أولاً');
      return tutor.chat(user, lessonId, msg);
    }
    if (m === 'POST' && id === 'report') return tutor.report(user, lessonId);
    if (m === 'POST' && id === 'reset') { db.prepare('DELETE FROM tutor_messages WHERE user_id=? AND lesson_id=?').run(user.id, lessonId); return { ok: true }; }
  }
  throw new HttpError(404, 'غير موجود');
}

// ---------- الموجّه الرئيسي ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // بعد 'api'
  const query = url.searchParams;
  const m = req.method;
  const body = (m === 'POST' || m === 'PUT') ? await readBody(req) : {};

  if (m === 'POST' && parts[0] === 'login') {
    throttle(req.socket.remoteAddress + '|' + String(body.username || '').toLowerCase());
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(body.username || '').trim());
    if (!u || !u.active || !checkPw(body.password || '', u.password_hash)) throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
    const token = createSession(u.id);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { user: publicUser(u) }, { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}` });
  }
  if (m === 'POST' && parts[0] === 'logout') {
    const t = cookies(req).sid; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
  }
  if (m === 'GET' && parts[0] === 'wilayas') return send(res, 200, WILAYAS);
  if (m === 'GET' && parts[0] === 'public-levels') return send(res, 200, { open: REG_OPEN, levels: db.prepare('SELECT id, name FROM levels WHERE active=1 ORDER BY position, id').all() });
  if (m === 'POST' && parts[0] === 'register') {
    if (!REG_OPEN) throw new HttpError(403, 'التسجيل مغلق حالياً. تواصل مع المدربة.');
    throttle('reg|' + req.socket.remoteAddress);
    const name = String(body.name || '').trim(), last = String(body.last_name || '').trim();
    const username = String(body.username || '').trim(), pw = String(body.password || '');
    const age = Number(body.age), wilaya = String(body.wilaya || '');
    if (name.length < 2 || name.length > 40) throw bad('أدخل الاسم (حرفان على الأقل)');
    if (last.length < 2 || last.length > 40) throw bad('أدخل اللقب (حرفان على الأقل)');
    if (!Number.isInteger(age) || age < 1 || age > 15) throw bad('العمر يجب أن يكون بين 1 و15');
    if (!WILAYAS.includes(wilaya)) throw bad('اختر الولاية');
    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username)) throw bad('اسم المستخدم: 3 إلى 30 حرفاً لاتينياً أو أرقاماً (بدون مسافات)');
    if (pw.length < 6) throw bad('كلمة المرور قصيرة (6 أحرف على الأقل)');
    let levelId = null;
    if (body.level_id !== undefined && body.level_id !== null && body.level_id !== '') {
      levelId = Number(body.level_id);
      if (!db.prepare('SELECT 1 FROM levels WHERE id=? AND active=1').get(levelId)) throw bad('المستوى غير صحيح');
    }
    let id;
    try {
      id = Number(db.prepare("INSERT INTO users (name, last_name, username, password_hash, role, level_id, age, wilaya) VALUES (?,?,?,?, 'student', ?,?,?)")
        .run(name, last, username, hashPw(pw), levelId, age, wilaya).lastInsertRowid);
    } catch (e) { throw dbErr(e); }
    const token = createSession(id);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)) }, { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}` });
  }
  if (m === 'GET' && parts[0] === 'health') return send(res, 200, { ok: true, ai: tutor.hasKey() });

  const user = getUser(req);
  if (!user) throw new HttpError(401, 'يجب تسجيل الدخول');

  if (m === 'GET' && parts[0] === 'me') {
    const level = user.level_id ? db.prepare('SELECT id, name FROM levels WHERE id=?').get(user.level_id) : null;
    return send(res, 200, { user: publicUser(user), level, ai: tutor.hasKey() });
  }
  if (m === 'POST' && parts[0] === 'password') {
    if (!checkPw(body.current || '', user.password_hash)) throw new HttpError(403, 'كلمة المرور الحالية غير صحيحة');
    if (String(body.next || '').length < 6) throw bad('كلمة المرور الجديدة قصيرة (6 أحرف على الأقل)');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPw(body.next), user.id);
    return send(res, 200, { ok: true });
  }

  if (parts[0] === 'admin') {
    if (user.role !== 'admin') throw new HttpError(403, 'هذه الصفحة خاصة بالمدربة');
    const [, name, id] = parts;
    if (m === 'GET' && name === 'stats') {
      const n = t => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
      const avg = db.prepare('SELECT COALESCE(ROUND(100.0*SUM(correct)/COUNT(*)),0) p FROM results').get().p;
      return send(res, 200, {
        students: db.prepare("SELECT COUNT(*) n FROM users WHERE role='student'").get().n,
        lessons: n('lessons'), questions: n('questions'), groups: n('study_groups'), answers: n('results'), avg,
        ai: tutor.hasKey(),
      });
    }
    if (name === 'level_subjects') {
      if (m === 'GET') return send(res, 200, db.prepare('SELECT level_id, subject_id FROM level_subjects').all());
      if (m === 'PUT' && /^\d+$/.test(id || '')) {
        const ids = Array.isArray(body.subject_ids) ? body.subject_ids.map(Number).filter(Number.isInteger) : [];
        if (!db.prepare('SELECT 1 FROM levels WHERE id=?').get(Number(id))) throw new HttpError(404, 'المستوى غير موجود');
        db.exec('BEGIN');
        try {
          db.prepare('DELETE FROM level_subjects WHERE level_id=?').run(Number(id));
          const ins = db.prepare('INSERT OR IGNORE INTO level_subjects (level_id, subject_id) VALUES (?,?)');
          for (const s of ids) if (db.prepare('SELECT 1 FROM subjects WHERE id=?').get(s)) ins.run(Number(id), s);
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return send(res, 200, { ok: true });
      }
    }
    if (name === 'reports') {
      if (m === 'GET' && !id) {
        return send(res, 200, db.prepare(`
          SELECT u.id, TRIM(u.name || ' ' || u.last_name) name, u.level_id, u.group_id, COUNT(r.id) total, COALESCE(SUM(r.correct),0) correct
          FROM users u LEFT JOIN results r ON r.user_id=u.id WHERE u.role='student' GROUP BY u.id ORDER BY u.name`).all()
          .map(x => ({ ...x, pct: x.total ? Math.round(100 * x.correct / x.total) : null, band: x.total ? tutor.band(Math.round(100 * x.correct / x.total)) : '—' })));
      }
      if (m === 'GET' && /^\d+$/.test(id)) {
        const s = db.prepare("SELECT id, TRIM(name || ' ' || last_name) name FROM users WHERE id=? AND role='student'").get(Number(id));
        if (!s) throw new HttpError(404, 'التلميذ غير موجود');
        return send(res, 200, { student: s, ...studentReport(s.id) });
      }
    }
    return send(res, 200, adminResource(req, res, user, ['', '', name, id, parts[3]], query, body));
  }

  if (user.role !== 'student') throw new HttpError(403, 'هذه الصفحة خاصة بالتلاميذ. استعملي لوحة التحكم.');
  return send(res, 200, await studentRoute(req, user, parts, query, body));
}

// ---------- الملفات الثابتة ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('غير موجود');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else send(res, 405, { error: 'طريقة غير مدعومة' });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'حدث خطأ في الخادم' : e.message });
  }
});

// تنظيف الجلسات المنتهية
setInterval(() => { try { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); } catch { /* تجاهل */ } }, 3600_000).unref();

module.exports = { server };

if (require.main === module) {
  const info = seed();
  server.listen(PORT, () => {
    console.log(`\n  المعلم الذكي – SMART TUTOR\n  http://localhost:${PORT}\n  قاعدة البيانات: ${DB_PATH}\n  الذكاء الاصطناعي: ${tutor.hasKey() ? 'Claude API مفعّل' : 'وضع إرشادي مبسّط (أضيفي ANTHROPIC_API_KEY لتفعيل Claude)'}`);
    if (info) {
      console.log('\n  ── حسابات أُنشئت عند أول تشغيل (تُعرض مرة واحدة) ──');
      console.log(`  المدربة:  ${info.admin.username} / ${info.admin.password}`);
      if (info.demo) console.log(`  تجريبي:   ${info.demo.username} / ${info.demo.password}   (احذفيه قبل النشر)`);
    }
    console.log('');
  });
}
