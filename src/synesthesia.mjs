// SYNESTHESIA: one sense heard as another. A reader asks for an entry (or an archive post) as a song, an image or a
// retelling in a theme; it is made once, one at a time, on the home machines, checked, and held for the author's OK.
// Only the reader who asked (by their cookie) and the author see it before then.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now } from "./db.mjs";

export const KINDS = ["retelling", "image", "song"];
export const PER_DAY = 6;      // asks a reader may make in a day
export const QUEUE_CAP = 20;   // versions waiting to be made, at most

export function makeSynesthesia({ db, checker, makers, mediaDir, source, log = () => {} }) {
  const get = (id) => db.prepare("SELECT * FROM versions WHERE id = ?").get(id);

  function visible(v, { asker = null, user = null } = {}) {
    if (!v) return false;
    if (user || v.state === "approved") return true;
    return Boolean(asker) && v.asker === asker && v.state !== "failed";
  }

  function of(targetKind, targetId, who) {
    return db.prepare("SELECT * FROM versions WHERE target_kind = ? AND target_id = ? ORDER BY id").all(targetKind, targetId)
      .filter((v) => visible(v, who));
  }

  /** A reader's ask. Returns {version, queued} or throws a reason a reader can read. */
  function ask({ targetKind, targetId, kind, theme = "", asker }) {
    if (!checker.ok) throw new Error("SYNESTHESIA is resting just now.");
    if (!KINDS.includes(kind)) throw new Error("Ask for a retelling, an image or a song.");
    if (!source(targetKind, targetId)) throw new Error("There is nothing here to retell.");
    if (kind === "retelling") {
      if (!db.prepare("SELECT 1 FROM themes WHERE slug = ?").get(theme)) throw new Error("Pick a theme.");
    } else theme = "";
    const had = db.prepare("SELECT * FROM versions WHERE target_kind = ? AND target_id = ? AND kind = ? AND theme = ?")
      .get(targetKind, targetId, kind, theme);
    if (had && had.state !== "failed") return { version: had, queued: false };
    const day = now().slice(0, 10);
    const n = db.prepare("SELECT n FROM asks WHERE asker = ? AND day = ?").get(asker, day)?.n ?? 0;
    if (n >= PER_DAY) throw new Error("That is enough asking for one day. Come back tomorrow.");
    const waiting = db.prepare("SELECT COUNT(*) AS n FROM versions WHERE state IN ('queued', 'making')").get().n;
    if (waiting >= QUEUE_CAP) throw new Error("Many readings are waiting to be made. Try again later.");
    db.prepare("INSERT INTO asks (asker, day, n) VALUES (?, ?, 1) ON CONFLICT(asker, day) DO UPDATE SET n = n + 1").run(asker, day);
    if (had) db.prepare("DELETE FROM versions WHERE id = ?").run(had.id);
    const id = Number(db.prepare("INSERT INTO versions (target_kind, target_id, kind, theme, state, asker, created) VALUES (?, ?, ?, ?, 'queued', ?, ?)")
      .run(targetKind, targetId, kind, theme, asker, now()).lastInsertRowid);
    return { version: get(id), queued: true };
  }

  function fail(v, why) {
    db.prepare("UPDATE versions SET state = 'failed', error = ?, text = NULL, made = ? WHERE id = ?").run(String(why).slice(0, 200), now(), v.id);
    log(`version ${v.id} failed: ${why}`);
  }

  function saveFile(v, ext, bytes) {
    mkdirSync(join(mediaDir, "versions"), { recursive: true });
    const name = `versions/${v.target_kind}-${v.target_id}-${v.kind}-${v.id}.${ext}`;
    writeFileSync(join(mediaDir, name), bytes);
    return name;
  }

  /** Make the oldest queued version. Returns what it did: "idle", "busy", "made" or "failed". */
  async function tick() {
    if (!checker.ok) return "idle";
    const v = db.prepare("SELECT * FROM versions WHERE state = 'queued' ORDER BY id LIMIT 1").get();
    if (!v) return "idle";
    const src = source(v.target_kind, v.target_id);
    if (!src) { fail(v, "its entry is gone"); return "failed"; }
    db.prepare("UPDATE versions SET state = 'making' WHERE id = ?").run(v.id);
    try {
      let text = null, file = null;
      if (v.kind === "retelling") {
        const theme = db.prepare("SELECT * FROM themes WHERE slug = ?").get(v.theme);
        if (!theme) throw new Error("its theme was removed");
        text = await makers.retell({ title: src.title, text: src.text, theme });
      } else if (v.kind === "image") {
        const prompt = await makers.picturePrompt(src);
        const hits = checker.check(prompt);
        if (hits.length) throw new Error(`its picture's words matched ${hits.join(", ")}`);
        file = saveFile(v, "png", await makers.paint(prompt));
      } else {
        const words = await makers.songWords(src);
        text = words.lyrics;
        const hits = checker.check(`${words.caption}\n${words.lyrics}`);
        if (hits.length) throw new Error(`its words matched ${hits.join(", ")}`);
        file = saveFile(v, "flac", await makers.sing(words));
      }
      if (text) {
        const hits = checker.check(text);
        if (hits.length) { if (file) rmSync(join(mediaDir, file), { force: true }); throw new Error(`its words matched ${hits.join(", ")}`); }
      }
      db.prepare("UPDATE versions SET state = 'waiting', text = ?, file = ?, error = NULL, made = ? WHERE id = ?").run(text, file, now(), v.id);
      log(`version ${v.id} made (${v.kind})`);
      return "made";
    } catch (e) {
      if (e.message === "BUSY") {   // a machine the companion is using: put it back and wait
        db.prepare("UPDATE versions SET state = 'queued' WHERE id = ?").run(v.id);
        return "busy";
      }
      fail(v, e.message);
      return "failed";
    }
  }

  function approve(id) { db.prepare("UPDATE versions SET state = 'approved' WHERE id = ? AND state = 'waiting'").run(id); }
  function remove(id) {
    const v = get(id);
    if (v?.file) rmSync(join(mediaDir, v.file), { force: true });
    db.prepare("DELETE FROM versions WHERE id = ?").run(id);
  }

  let timer = null, running = false;
  function start(everyMs = 5000) {
    // a version left `making` by a restart goes back in the queue
    db.prepare("UPDATE versions SET state = 'queued' WHERE state = 'making'").run();
    const loop = async () => {
      if (running) return;
      running = true;
      try {
        let r;
        do { r = await tick(); } while (r === "made" || r === "failed");
        timer = setTimeout(loop, r === "busy" ? 60_000 : everyMs);
      } catch (e) { log(`SYNESTHESIA: ${e.message}`); timer = setTimeout(loop, 60_000); }
      finally { running = false; }
    };
    timer = setTimeout(loop, 1000);
  }
  function stop() { clearTimeout(timer); }

  return { ask, tick, of, get, visible, approve, remove, start, stop };
}
