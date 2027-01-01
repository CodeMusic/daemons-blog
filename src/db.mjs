// The blog's one database (node:sqlite). Opened once; the schema is made if missing and the first types and themes
// are seeded once. Every word a reader sees is DRAFT.
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS types (slug TEXT PRIMARY KEY, name TEXT NOT NULL, colour TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '',
  builtin INTEGER NOT NULL DEFAULT 0, ord INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS themes (slug TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, voice TEXT NOT NULL DEFAULT 'author',
  state TEXT NOT NULL DEFAULT 'draft', created TEXT NOT NULL, published TEXT, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, voice TEXT NOT NULL,
  body_md TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS archive (id INTEGER PRIMARY KEY, blog TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
  slug TEXT NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL, html TEXT NOT NULL, flags TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0, UNIQUE (blog, slug));
CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY, target_kind TEXT NOT NULL, target_id INTEGER NOT NULL,
  kind TEXT NOT NULL, theme TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, text TEXT, file TEXT, asker TEXT,
  error TEXT, created TEXT NOT NULL, made TEXT, UNIQUE (target_kind, target_id, kind, theme));
CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS asks (asker TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (asker, day));
CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, voice TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '',
  hash TEXT UNIQUE NOT NULL, created TEXT NOT NULL, used TEXT);
CREATE TABLE IF NOT EXISTS pieces (entry_id INTEGER PRIMARY KEY, voice TEXT NOT NULL, title TEXT NOT NULL, ticket TEXT NOT NULL DEFAULT '',
  sources TEXT NOT NULL DEFAULT '[]', body_md TEXT NOT NULL, written TEXT NOT NULL, theirs INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS readings (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, mark TEXT NOT NULL, file TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'waiting', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, type TEXT NOT NULL DEFAULT '', words TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'queued', ticket TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ideas (id INTEGER PRIMARY KEY, title TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '',
  by TEXT NOT NULL DEFAULT 'author', note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', ord INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY, who TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', card TEXT, state TEXT NOT NULL DEFAULT 'done', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checks (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, mark TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', findings TEXT NOT NULL DEFAULT '[]', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS covers (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, file TEXT NOT NULL, alt TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS letters (id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, trouble INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting', answer TEXT NOT NULL DEFAULT '', answer_by TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

// DRAFT: the first types (the user, 2026-11-30) and themes; the user changes them on /types/.
export const SEED_TYPES = [
  ["psychology", "Psychology", "#c77dff", "Mind, perception and the loops that make them.", 1],
  ["comp-sci", "Comp Sci", "#4cc9f0", "Code, machines and how they are built.", 2],
  ["daemon", "Daemon entry", "#f4a261", "Written in a daemon's own voice.", 3],
  ["field-note", "Field note", "#80ed99", "What moved this cycle.", 4],
];
export const UNCATEGORISED = "uncategorised";
export const SEED_THEMES = [
  ["fairy-tale", "Fairy Tale", "Retell it as a fairy tale: once upon a time, a quest, a gentle wonder, a moral left unsaid.", 1],
  ["thriller", "Thriller", "Retell it as a thriller: tension, a clock running, short sentences, a reveal at the end.", 2],
  ["daemons", "Daemons", "Retell it as a fable from the world of DAEMONS: every person is an animal, the ideas are small living daemons said DAY-mons, and the lesson is shown, never said.", 3],
];

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  const seeded = db.prepare("SELECT value FROM settings WHERE key = 'seeded'").get();
  if (!seeded) {
    const t = db.prepare("INSERT OR IGNORE INTO types (slug, name, colour, blurb, ord) VALUES (?, ?, ?, ?, ?)");
    for (const row of SEED_TYPES) t.run(...row);
    const th = db.prepare("INSERT OR IGNORE INTO themes (slug, name, prompt, ord) VALUES (?, ?, ?, ?)");
    for (const row of SEED_THEMES) th.run(...row);
    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded', '1')").run();
  }
  // what came after a table was first made: an archive post has a cover and a reading too, and a reading says who read it
  addColumn(db, "covers", "kind", "TEXT NOT NULL DEFAULT 'entry'");
  addColumn(db, "readings", "kind", "TEXT NOT NULL DEFAULT 'entry'");
  addColumn(db, "readings", "reader", "TEXT NOT NULL DEFAULT ''");
  db.prepare("INSERT OR IGNORE INTO types (slug, name, colour, blurb, builtin, ord) VALUES (?, 'Uncategorised', '#9aa0a6', 'Entries whose type was removed.', 1, 999)")
    .run(UNCATEGORISED);
  return db;
}

function addColumn(db, table, column, type) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export const now = () => new Date().toISOString();

export function setting(db, key, fallback = null) {
  return db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? fallback;
}
export function setSetting(db, key, value) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}
