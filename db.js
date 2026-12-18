'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'smart-tutor.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS levels (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, icon TEXT DEFAULT '📘', color TEXT DEFAULT '#38bdf8', active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS level_subjects (
  level_id INTEGER NOT NULL REFERENCES levels(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  PRIMARY KEY (level_id, subject_id)
);
CREATE TABLE IF NOT EXISTS study_groups (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'group',
  level_id INTEGER REFERENCES levels(id) ON DELETE SET NULL,
  description TEXT DEFAULT '', active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student',
  level_id INTEGER REFERENCES levels(id) ON DELETE SET NULL,
  group_id INTEGER REFERENCES study_groups(id) ON DELETE SET NULL,
  allow_higher INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY,
  level_id INTEGER NOT NULL REFERENCES levels(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, content TEXT DEFAULT '', summary TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER REFERENCES lessons(id) ON DELETE CASCADE,
  level_id INTEGER NOT NULL REFERENCES levels(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'exercise',
  question TEXT NOT NULL, choices TEXT DEFAULT '[]', answer TEXT NOT NULL,
  hint1 TEXT DEFAULT '', hint2 TEXT DEFAULT '', hint3 TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  correct INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tutor_messages (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_results_user ON results(user_id);
CREATE INDEX IF NOT EXISTS idx_questions_lesson ON questions(lesson_id);
CREATE INDEX IF NOT EXISTS idx_tutor_user_lesson ON tutor_messages(user_id, lesson_id);
`);

// ترحيل: حقول تسجيل التلميذ (اللقب، العمر، الولاية)
{
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  for (const [c, t] of [['last_name', "TEXT NOT NULL DEFAULT ''"], ['age', 'INTEGER'], ['wilaya', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.includes(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${t}`);
  }
}

function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
function checkPw(pw, stored) {
  const [salt, h] = String(stored).split(':');
  if (!salt || !h) return false;
  const c = crypto.scryptSync(String(pw), salt, 32);
  const b = Buffer.from(h, 'hex');
  return b.length === c.length && crypto.timingSafeEqual(c, b);
}

function seed() {
  const hasUsers = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if (hasUsers) return null;

  const info = {};
  const adminUser = process.env.ADMIN_USERNAME || 'nadia';
  let adminPw = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!adminPw) { adminPw = crypto.randomBytes(6).toString('base64url'); generated = true; }
  db.prepare("INSERT INTO users (name, username, password_hash, role) VALUES (?,?,?, 'admin')")
    .run(process.env.ADMIN_NAME || 'المدربة بوطي نادية', adminUser, hashPw(adminPw));
  info.admin = { username: adminUser, password: generated ? adminPw : '(من ملف .env)' };

  const levelNames = ['السنة الأولى ابتدائي', 'السنة الثانية ابتدائي', 'السنة الثالثة ابتدائي', 'السنة الرابعة ابتدائي', 'السنة الخامسة ابتدائي'];
  const insL = db.prepare('INSERT INTO levels (name, position) VALUES (?,?)');
  levelNames.forEach((n, i) => insL.run(n, i + 1));

  const subs = [
    ['اللغة العربية', '📖', '#22c55e', [1, 2, 3, 4, 5]],
    ['الرياضيات', '🔢', '#38bdf8', [1, 2, 3, 4, 5]],
    ['التربية الإسلامية', '🕌', '#16a34a', [1, 2, 3, 4, 5]],
    ['اللغة الفرنسية', '🇫🇷', '#6366f1', [3, 4, 5]],
    ['اللغة الإنجليزية', '🔤', '#f97316', [3, 4, 5]],
    ['التربية العلمية والتكنولوجية', '🔬', '#14b8a6', [3, 4, 5]],
    ['التاريخ والجغرافيا', '🗺️', '#eab308', [4, 5]],
    ['التربية المدنية', '🤝', '#ec4899', [3, 4, 5]],
  ];
  const insS = db.prepare('INSERT INTO subjects (name, icon, color) VALUES (?,?,?)');
  const insLS = db.prepare('INSERT INTO level_subjects (level_id, subject_id) VALUES (?,?)');
  subs.forEach(([n, ic, col, lv]) => {
    const id = Number(insS.run(n, ic, col).lastInsertRowid);
    lv.forEach(l => insLS.run(l, id));
  });

  const insG = db.prepare('INSERT INTO study_groups (name, type, level_id, description) VALUES (?,?,?,?)');
  insG.run('فوج الأحد صباحاً', 'cohort', 1, 'مثال: فوج دراسي للسنة الأولى');
  insG.run('دعم ومعالجة التعثرات', 'support', null, 'مثال: برنامج دعم مفتوح لكل المستويات');

  if (process.env.NODE_ENV !== 'production') {
    const insLesson = db.prepare('INSERT INTO lessons (level_id, subject_id, title, content, summary) VALUES (?,?,?,?,?)');
    const insQ = db.prepare('INSERT INTO questions (lesson_id, level_id, subject_id, kind, question, choices, answer, hint1, hint2, hint3) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const lesson = (lv, sj, title, content, summary, qs) => {
      const id = Number(insLesson.run(lv, sj, title, content, summary).lastInsertRowid);
      qs.forEach(q => insQ.run(id, lv, sj, q[0], q[1], JSON.stringify(q[2] || []), q[3], q[4] || '', q[5] || '', q[6] || ''));
    };
    lesson(1, 2, 'الأعداد من 1 إلى 5',
      'العدد 1 واحد، العدد 2 اثنان، العدد 3 ثلاثة، العدد 4 أربعة، العدد 5 خمسة.\nنعدّ الأشياء بأصابعنا: إصبع واحد، إصبعان، ثلاثة أصابع...',
      'نعدّ: 1، 2، 3، 4، 5. كل عدد يأتي بعد الذي قبله بواحد.',
      [['exercise', 'كم عدد أصابع اليد الواحدة؟', ['3', '4', '5', '6'], '5', 'انظري إلى يدك وعدّي الأصابع واحداً واحداً.', 'أصابع اليد: إبهام وسبابة ووسطى وبنصر وخنصر.', 'العدد بعد 4 هو...'],
       ['exercise', 'ما العدد الذي يأتي بعد 3؟', ['2', '4', '5'], '4', 'عدّ معي: 1، 2، 3، ...', 'نضيف واحداً إلى 3.', 'ثلاثة ثم أربعة.'],
       ['quiz', '2 + 1 = ؟', ['2', '3', '4'], '3', '', '', '']]);
    lesson(1, 1, 'حرف الألف',
      'حرف الألف (ا) هو أول حرف في الأبجدية العربية. نسمعه في كلمة: أسد، أرنب، أم.',
      'الألف (ا) أول حرف في الأبجدية العربية.',
      [['exercise', 'ما الحرف الأول في الأبجدية العربية؟', ['ا', 'ب', 'ت'], 'ا', 'نبدأ الأبجدية بـ: ... ب ت ث', 'هو الحرف الذي تبدأ به كلمة أسد.', 'الحرف الأول شكله خط مستقيم.'],
       ['quiz', 'أي كلمة تبدأ بحرف الألف؟', ['أرنب', 'بطة', 'تمر'], 'أرنب', '', '', '']]);
    lesson(2, 2, 'الجمع بدون احتفاظ',
      'نجمع العدد الأول مع الثاني. مثال: 12 + 5 = 17. نجمع الآحاد مع الآحاد والعشرات مع العشرات.',
      'الجمع: نضم عددين للحصول على المجموع.',
      [['exercise', '12 + 5 = ؟', ['15', '17', '18'], '17', 'اجمعي الآحاد أولاً: 2 + 5.', '2 + 5 = 7، والعشرة تبقى كما هي.', 'عشرة وسبعة معاً.'],
       ['quiz', '20 + 14 = ؟', [], '34', '', '', '']]);
    lesson(3, 4, 'Les salutations',
      'Bonjour = صباح الخير / مرحبا. Bonsoir = مساء الخير. Au revoir = إلى اللقاء. Merci = شكراً.',
      'Bonjour للصباح، Bonsoir للمساء، Au revoir للوداع.',
      [['exercise', 'كيف نقول «شكراً» بالفرنسية؟', ['Bonjour', 'Merci', 'Au revoir'], 'Merci', 'ليست كلمة تحية ولا وداع.', 'تبدأ بحرف M.', 'Mer...'],
       ['quiz', 'ماذا نقول عند الوداع؟', ['Bonsoir', 'Au revoir', 'Merci'], 'Au revoir', '', '', '']]);
    lesson(3, 6, 'الكائنات الحية',
      'الكائنات الحية تتغذى وتتنفس وتنمو وتتكاثر وتتحرك. من أمثلتها: الإنسان والحيوان والنبات.',
      'الكائن الحي: يتغذى، يتنفس، ينمو، يتكاثر.',
      [['exercise', 'أي مما يلي كائن حي؟', ['الحجر', 'الشجرة', 'الكرسي'], 'الشجرة', 'الكائن الحي ينمو مع الزمن.', 'هل ينمو الحجر؟ وهل تنمو الشجرة؟', 'يحتاج إلى الماء والضوء.'],
       ['quiz', 'هل يتنفس الإنسان؟', ['نعم', 'لا'], 'نعم', '', '', '']]);
    lesson(4, 3, 'أركان الإسلام',
      'أركان الإسلام خمسة: الشهادتان، إقامة الصلاة، إيتاء الزكاة، صوم رمضان، حج البيت لمن استطاع إليه سبيلاً.',
      'أركان الإسلام خمسة: الشهادتان، الصلاة، الزكاة، الصوم، الحج.',
      [['exercise', 'كم عدد أركان الإسلام؟', ['3', '5', '7'], '5', 'عدّي الأركان: الشهادتان، الصلاة...', 'أول ركن الشهادتان وآخرها الحج.', 'العدد هو عدد أصابع اليد.'],
       ['quiz', 'ما الركن الذي نؤديه في شهر رمضان؟', ['الحج', 'الصوم', 'الزكاة'], 'الصوم', '', '', '']]);

    const demoPw = 'demo1234';
    db.prepare("INSERT INTO users (name, username, password_hash, role, level_id, group_id) VALUES (?,?,?, 'student', 1, 1)")
      .run('تلميذ تجريبي', 'demo', hashPw(demoPw));
    info.demo = { username: 'demo', password: demoPw };
  }
  return info;
}

module.exports = { db, hashPw, checkPw, seed, DB_PATH };
