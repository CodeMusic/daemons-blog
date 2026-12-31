// A post read aloud by the daemon who wrote it. A recording is of exact words: it carries their mark, and once the voice,
// the title or the text changes it is not played until those words are read again. It waits for the author's OK like
// anything else a daemon makes.
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now } from "./db.mjs";

/** The mark of an entry's words as they stand. */
export const markOf = (e) => createHash("sha256").update(JSON.stringify([e.voice, e.title, String(e.body_md).replace(/\r\n/g, "\n").trim()])).digest("hex").slice(0, 16);
export const isMp3 = (b) => b.length > 1000 && (b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));

export function makeReadings({ db, mediaDir }) {
  const drop = (r) => { db.prepare("DELETE FROM readings WHERE id = ?").run(r.id); rmSync(join(mediaDir, r.file), { force: true }); };
  const all = (entryId) => db.prepare("SELECT * FROM readings WHERE entry_id = ? ORDER BY id DESC").all(entryId);
  const readings = {
    /** The recording of these very words: the approved one for a reader; the author hears the newest. */
    current(entry, { waiting = false } = {}) {
      const mark = markOf(entry);
      return all(entry.id).find((r) => r.mark === mark && (waiting || r.state === "approved")) ?? null;
    },
    add(entry, bytes, seconds = 0) {
      const mark = markOf(entry);
      const id = Number(db.prepare("INSERT INTO readings (entry_id, mark, file, seconds, state, created) VALUES (?, ?, '', ?, 'waiting', ?)")
        .run(entry.id, mark, Math.max(0, Math.round(Number(seconds) || 0)), now()).lastInsertRowid);
      const file = `readings/${entry.id}-${mark}-${id}.mp3`;
      try {
        mkdirSync(join(mediaDir, "readings"), { recursive: true });
        writeFileSync(join(mediaDir, file), bytes);
      } catch (e) { db.prepare("DELETE FROM readings WHERE id = ?").run(id); throw e; }
      db.prepare("UPDATE readings SET file = ? WHERE id = ?").run(file, id);
      for (const r of all(entry.id)) if (r.id !== id && r.state === "waiting") drop(r);
      return db.prepare("SELECT * FROM readings WHERE id = ?").get(id);
    },
    /** Approve the one the author heard; it takes the place of any other. */
    approve(entry, id) {
      const r = all(entry.id).find((x) => x.id === Number(id));
      if (!r || r.mark !== markOf(entry)) return false;
      db.prepare("UPDATE readings SET state = 'approved' WHERE id = ?").run(r.id);
      for (const x of all(entry.id)) if (x.id !== r.id) drop(x);
      return true;
    },
    remove(entryId, id) { for (const r of all(entryId)) if (r.id === Number(id)) drop(r); },
    byFile: (file) => db.prepare("SELECT * FROM readings WHERE file = ?").get(file),
    removeAll(entryId) { for (const r of all(entryId)) drop(r); },
  };
  return readings;
}
