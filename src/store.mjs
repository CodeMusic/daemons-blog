// What the blog keeps: types, themes, entries, a daemon's margin notes. Plain functions over the database.
import { now, setSetting, setting, UNCATEGORISED } from "./db.mjs";

export function slugify(text) {
  const s = String(text).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return s || "untitled";
}

const COLOUR = /^#[0-9a-f]{6}$/i;

export function makeStore(db) {
  const types = {
    list: () => db.prepare("SELECT * FROM types ORDER BY ord, name").all(),
    get: (slug) => db.prepare("SELECT * FROM types WHERE slug = ?").get(slug),
    count: (slug) => db.prepare("SELECT COUNT(*) AS n FROM entries WHERE type = ?").get(slug).n,
    add({ name, colour = "#cccccc", blurb = "" }) {
      const name2 = String(name ?? "").trim();
      if (!name2) throw new Error("A type needs a name.");
      if (!COLOUR.test(colour)) throw new Error("A colour is #rrggbb.");
      let slug = slugify(name2), n = 2;
      while (types.get(slug)) slug = `${slugify(name2)}-${n++}`;
      const ord = (db.prepare("SELECT MAX(ord) AS m FROM types WHERE builtin = 0").get().m ?? 0) + 1;
      db.prepare("INSERT INTO types (slug, name, colour, blurb, ord) VALUES (?, ?, ?, ?, ?)").run(slug, name2, colour, blurb, ord);
      return slug;
    },
    update(slug, { name, colour, blurb }) {
      const t = types.get(slug);
      if (!t) throw new Error("No such type.");
      if (colour && !COLOUR.test(colour)) throw new Error("A colour is #rrggbb.");
      db.prepare("UPDATE types SET name = ?, colour = ?, blurb = ? WHERE slug = ?")
        .run(String(name ?? t.name).trim() || t.name, colour || t.colour, blurb ?? t.blurb, slug);
    },
    /** Removing a type its entries still use asks first; confirmed, those entries become Uncategorised. */
    remove(slug, { confirm = false } = {}) {
      const t = types.get(slug);
      if (!t) throw new Error("No such type.");
      if (t.builtin) throw new Error("Uncategorised cannot be removed.");
      const count = types.count(slug);
      if (count && !confirm) return { needsConfirm: true, count };
      db.exec("BEGIN");
      try {
        db.prepare("UPDATE entries SET type = ?, updated = ? WHERE type = ?").run(UNCATEGORISED, now(), slug);
        db.prepare("DELETE FROM types WHERE slug = ?").run(slug);
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
      return { removed: true, moved: count };
    },
  };

  const themes = {
    list: () => db.prepare("SELECT * FROM themes ORDER BY ord, name").all(),
    get: (slug) => db.prepare("SELECT * FROM themes WHERE slug = ?").get(slug),
    add({ name, prompt }) {
      const name2 = String(name ?? "").trim();
      if (!name2 || !String(prompt ?? "").trim()) throw new Error("A theme needs a name and how to retell.");
      let slug = slugify(name2), n = 2;
      while (themes.get(slug)) slug = `${slugify(name2)}-${n++}`;
      const ord = (db.prepare("SELECT MAX(ord) AS m FROM themes").get().m ?? 0) + 1;
      db.prepare("INSERT INTO themes (slug, name, prompt, ord) VALUES (?, ?, ?, ?)").run(slug, name2, String(prompt).trim(), ord);
      return slug;
    },
    update(slug, { name, prompt }) {
      const t = themes.get(slug);
      if (!t) throw new Error("No such theme.");
      db.prepare("UPDATE themes SET name = ?, prompt = ? WHERE slug = ?").run(String(name || t.name).trim(), String(prompt || t.prompt).trim(), slug);
    },
    remove(slug) { db.prepare("DELETE FROM themes WHERE slug = ?").run(slug); },
  };

  // An entry's number is never given twice, so a page left open on a deleted one can never save over another.
  const lastEntry = () => Math.max(Number(setting(db, "last_entry", 0)), db.prepare("SELECT MAX(id) AS m FROM entries").get().m ?? 0);
  const entries = {
    get: (id) => db.prepare("SELECT * FROM entries WHERE id = ?").get(id),
    bySlug: (slug) => db.prepare("SELECT * FROM entries WHERE slug = ?").get(slug),
    all: () => db.prepare("SELECT * FROM entries ORDER BY COALESCE(published, updated) DESC").all(),
    published({ type = null, limit = 50 } = {}) {
      return type
        ? db.prepare("SELECT * FROM entries WHERE state = 'published' AND type = ? ORDER BY published DESC LIMIT ?").all(type, limit)
        : db.prepare("SELECT * FROM entries WHERE state = 'published' ORDER BY published DESC LIMIT ?").all(limit);
    },
    save({ id = null, title, body_md = "", type, voice = "author", state = "draft" }) {
      const title2 = String(title ?? "").trim();
      if (!title2) throw new Error("An entry needs a title.");
      if (!types.get(type)) throw new Error("Pick a type.");
      if (!["draft", "published"].includes(state)) throw new Error("Bad state.");
      const t = now();
      if (id) {
        const e = entries.get(id);
        if (!e) throw new Error("No such entry.");
        const published = state === "published" ? (e.published ?? t) : e.published;
        db.prepare("UPDATE entries SET title = ?, body_md = ?, type = ?, voice = ?, state = ?, published = ?, updated = ? WHERE id = ?")
          .run(title2, body_md, type, voice, state, published, t, id);
        return id;
      }
      let slug = slugify(title2), n = 2;
      while (entries.bySlug(slug)) slug = `${slugify(title2)}-${n++}`;
      const r = db.prepare("INSERT INTO entries (id, slug, title, body_md, type, voice, state, created, published, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(lastEntry() + 1, slug, title2, body_md, type, voice, state, t, state === "published" ? t : null, t);
      return Number(r.lastInsertRowid);
    },
    remove(id) {
      setSetting(db, "last_entry", lastEntry());
      db.prepare("DELETE FROM notes WHERE entry_id = ?").run(id);
      for (const t of ["pieces", "checks", "covers", "letters"]) db.prepare(`DELETE FROM ${t} WHERE entry_id = ?`).run(id);
      db.prepare("DELETE FROM versions WHERE target_kind = 'entry' AND target_id = ?").run(id);
      db.prepare("DELETE FROM entries WHERE id = ?").run(id);
    },
  };

  const notes = {
    of: (entryId, { all = false } = {}) => all
      ? db.prepare("SELECT * FROM notes WHERE entry_id = ? ORDER BY id").all(entryId)
      : db.prepare("SELECT * FROM notes WHERE entry_id = ? AND state = 'published' ORDER BY id").all(entryId),
    add(entryId, voice, body_md) {
      if (!String(body_md ?? "").trim()) throw new Error("A note needs words.");
      return Number(db.prepare("INSERT INTO notes (entry_id, voice, body_md, created) VALUES (?, ?, ?, ?)").run(entryId, voice, body_md, now()).lastInsertRowid);
    },
    setState(id, state) { db.prepare("UPDATE notes SET state = ? WHERE id = ?").run(state, id); },
    remove(id) { db.prepare("DELETE FROM notes WHERE id = ?").run(id); },
  };

  // What came by the door: an entry's ticket, its sources and the daemon's last words. `theirs` once the author has saved it.
  const piece = (p) => (p ? { ...p, theirs: Boolean(p.theirs), sources: JSON.parse(p.sources) } : null);
  const pieces = {
    get: (id) => piece(db.prepare("SELECT * FROM pieces WHERE entry_id = ?").get(id)),
    list: (voice = null) => db.prepare("SELECT * FROM pieces WHERE ? IS NULL OR voice = ? ORDER BY entry_id DESC").all(voice, voice).map(piece),
    set(id, { voice, title, ticket, sources, body_md }) {
      db.prepare("INSERT INTO pieces (entry_id, voice, title, ticket, sources, body_md, written) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(entry_id) DO UPDATE SET " +
        "title = excluded.title, ticket = excluded.ticket, sources = excluded.sources, body_md = excluded.body_md, written = excluded.written").run(id, voice, title, ticket, JSON.stringify(sources), body_md, now());
    },
    claim(id) { db.prepare("UPDATE pieces SET theirs = 1 WHERE entry_id = ?").run(id); },
  };

  let inside = false;
  function tx(f) {
    if (inside) return f();      // one within another is part of it
    inside = true;
    try { return txn(f); } finally { inside = false; }
  }
  function txn(f) {
    db.exec("BEGIN");
    try { const out = f(); db.exec("COMMIT"); return out; } catch (e) { db.exec("ROLLBACK"); throw e; }
  }

  return { db, types, themes, entries, notes, pieces, tx };
}
