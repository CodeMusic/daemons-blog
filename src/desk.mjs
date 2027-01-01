// THE DESK's keeping: requests for posts, ideas for later, the chat, and the four marks of a whole post -- its words, a check
// of them, a cover, a reading. The blog holds no key to the tickets: a request waits here until DAEMONS' tools/editorial.py
// fetches it and files one. Talking starts nothing. Every word a reader sees is DRAFT.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now, setting } from "./db.mjs";
import { kindOf, markOf } from "./readings.mjs";

export const GUEST_TYPE = "daemon";                    // Daemon entry: a guest's. The house daemon files by subject
export const LIMITS = { words: 2000, ideas: 12, queued: 5, title: 200, alt: 500, findings: 40, said: 2000 };
const bad = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

/** The daemon whose blog it is: LANGMUSAI, unless the settings say another. */
export const houseVoice = (db) => setting(db, "house_voice", "daemon:399");

/** What a picture is by its first bytes, never by what it was called. */
export function pictureKind(b) {
  if (b.length < 100) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

export function makeDesk({ db, store, mediaDir, readings }) {
  const get = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id) || 0);

  const requests = {
    get: (id) => get("requests", id),
    list: () => db.prepare("SELECT * FROM requests WHERE state != 'dropped' ORDER BY id").all(),
    /** kind: subject (about these words), type (a surprise, in this type), open (a surprise). */
    add({ kind, type = "", words = "" }) {
      const said = String(words ?? "").trim(), slug = String(type ?? "");
      if (!["subject", "type", "open"].includes(kind)) bad("Say which kind of post you are asking for.");
      if (kind === "subject" && !said) bad("Say what the post is about.");
      if (said.length > LIMITS.words) bad(`At most ${LIMITS.words} characters.`);
      if (kind === "type" && !slug) bad("Pick the type it should be.");
      if (slug && (!store.types.get(slug) || store.types.get(slug).builtin)) bad("There is no type of that name.");
      if (requests.list().filter((r) => r.state === "queued").length >= LIMITS.queued) bad(`${LIMITS.queued} requests are waiting to be taken up already.`, 429);
      return Number(db.prepare("INSERT INTO requests (kind, type, words, created) VALUES (?, ?, ?, ?)")
        .run(kind, kind === "open" ? "" : slug, said, now()).lastInsertRowid);
    },
    /** Filed as a ticket: once, and only while it still waits. */
    filed(id, ticket) {
      if (!/^[A-Z]-\d+$/.test(String(ticket ?? ""))) bad("A ticket looks like T-123.");
      const r = requests.get(id);
      if (!r || r.state === "dropped") bad("That request was taken back.", 409);
      if (r.state === "filed" && r.ticket !== ticket) bad(`That request is ${r.ticket} already.`, 409);
      db.prepare("UPDATE requests SET state = 'filed', ticket = ? WHERE id = ?").run(ticket, r.id);
      return requests.get(id);
    },
    drop(id) { return db.prepare("UPDATE requests SET state = 'dropped' WHERE id = ? AND state = 'queued'").run(Number(id)).changes > 0; },
  };

  const ideas = {
    get: (id) => get("ideas", id),
    open: () => db.prepare("SELECT * FROM ideas WHERE state = 'open' ORDER BY ord, id").all(),
    /** What the user let go lately, so that a planner does not bring it again. */
    dropped: () => db.prepare("SELECT * FROM ideas WHERE state = 'dropped' ORDER BY id DESC LIMIT 20").all(),
    add({ title, about = "", type = "", by = "author" }) {
      const t = String(title ?? "").trim(), a = String(about ?? "").trim(), slug = String(type ?? "");
      if (!t || t.length > LIMITS.title) bad(`An idea needs a title of at most ${LIMITS.title} characters.`);
      if (a.length > LIMITS.words) bad(`At most ${LIMITS.words} characters.`);
      if (slug && !store.types.get(slug)) bad(`There is no type "${slug.slice(0, 40)}".`);
      if (ideas.open().length >= LIMITS.ideas) bad(`${LIMITS.ideas} ideas are on the plan already.`, 429);
      const ord = (db.prepare("SELECT MAX(ord) AS m FROM ideas").get().m ?? 0) + 1;
      return Number(db.prepare("INSERT INTO ideas (title, about, type, by, ord, created) VALUES (?, ?, ?, ?, ?, ?)").run(t, a, slug, by, ord, now()).lastInsertRowid);
    },
    note(id, text) { db.prepare("UPDATE ideas SET note = ? WHERE id = ? AND state = 'open'").run(String(text ?? "").trim().slice(0, LIMITS.words), Number(id)); },
    move(id, up) {
      const list = ideas.open(), i = list.findIndex((x) => x.id === Number(id)), j = up ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      store.tx(() => list.forEach((x, n) => db.prepare("UPDATE ideas SET ord = ? WHERE id = ?").run(n + 1, x.id)));
    },
    drop(id) { db.prepare("UPDATE ideas SET state = 'dropped' WHERE id = ? AND state = 'open'").run(Number(id)); },
    /** An idea asked for: its request is made, and it leaves the plan, both or neither. */
    ask(id) {
      const x = ideas.get(id);
      if (!x || x.state !== "open") bad("That idea is not on the plan any more.", 409);
      const type = store.types.get(x.type) && !store.types.get(x.type).builtin ? x.type : "";
      return store.tx(() => {
        const r = requests.add({ kind: "subject", type, words: [x.title, x.about, x.note && `The user says: ${x.note}`].filter(Boolean).join("\n").slice(0, LIMITS.words) });
        db.prepare("UPDATE ideas SET state = 'asked' WHERE id = ?").run(x.id);
        return r;
      });
    },
  };

  const checks = {
    /** The check of these very words, if there is one. */
    current: (entry) => {
      const c = db.prepare("SELECT * FROM checks WHERE entry_id = ? AND mark = ? ORDER BY id DESC").get(entry.id, markOf(entry));
      return c ? { ...c, findings: JSON.parse(c.findings) } : null;
    },
    add(entry, { by = "", findings }) {
      if (!Array.isArray(findings) || findings.length > LIMITS.findings) bad(`A check is a list of at most ${LIMITS.findings} findings, empty when there is nothing to say.`);
      const list = findings.map((f) => {
        const kind = String(f?.kind ?? ""), one = (k) => String(f?.[k] ?? "").trim().slice(0, LIMITS.said);
        if (!["must", "suggest"].includes(kind)) bad("A finding is a must or a suggest.");
        if (!one("why")) bad("A finding says why.");
        return { kind, was: one("was"), now: one("now"), why: one("why") };
      });
      db.prepare("DELETE FROM checks WHERE entry_id = ?").run(entry.id);
      db.prepare("INSERT INTO checks (entry_id, mark, by, findings, created) VALUES (?, ?, ?, ?, ?)")
        .run(entry.id, markOf(entry), String(by).trim().slice(0, 40), JSON.stringify(list), now());
      return checks.current(entry);
    },
  };

  const dropCover = (c) => { db.prepare("DELETE FROM covers WHERE id = ?").run(c.id); rmSync(join(mediaDir, c.file), { force: true }); };
  const allCovers = (id, kind = "entry") => db.prepare("SELECT * FROM covers WHERE entry_id = ? AND kind = ? ORDER BY id DESC").all(id, kind);
  const covers = {
    byFile: (file) => db.prepare("SELECT * FROM covers WHERE file = ?").get(file),
    /** The approved one for a reader; the author sees the newest. */
    current: (entry, { waiting = false } = {}) => allCovers(entry.id, kindOf(entry)).find((c) => waiting || c.state === "approved") ?? null,
    add(entry, bytes, alt) {
      const where = kindOf(entry);
      const kind = pictureKind(bytes), said = String(alt ?? "").trim();
      if (!kind) bad("A cover is a PNG, a JPEG or a WebP.", 415);
      if (!said || said.length > LIMITS.alt) bad(`A cover needs a description of at most ${LIMITS.alt} characters, for those who cannot see it.`);
      const id = Number(db.prepare("INSERT INTO covers (entry_id, kind, file, alt, created) VALUES (?, ?, '', ?, ?)").run(entry.id, where, said, now()).lastInsertRowid);
      const file = `covers/${where === "archive" ? "archive-" : ""}${entry.id}-${id}.${kind}`;
      try { mkdirSync(join(mediaDir, "covers"), { recursive: true }); writeFileSync(join(mediaDir, file), bytes); }
      catch (e) { db.prepare("DELETE FROM covers WHERE id = ?").run(id); throw e; }
      db.prepare("UPDATE covers SET file = ? WHERE id = ?").run(file, id);
      for (const c of allCovers(entry.id, where)) if (c.id !== id && c.state === "waiting") dropCover(c);
      return get("covers", id);
    },
    /** Approve the one the author saw; it takes the place of any other. */
    approve(entry, id) {
      const c = allCovers(entry.id, kindOf(entry)).find((x) => x.id === Number(id));
      if (!c) return false;
      db.prepare("UPDATE covers SET state = 'approved' WHERE id = ?").run(c.id);
      for (const x of allCovers(entry.id, kindOf(entry))) if (x.id !== c.id) dropCover(x);
      return true;
    },
    remove(entryId, id, kind = "entry") { for (const c of allCovers(entryId, kind)) if (c.id === Number(id)) dropCover(c); },
    removeAll(entryId, kind = "entry") { for (const c of allCovers(entryId, kind)) dropCover(c); },
    /** Every cover still waiting for the author, newest first. */
    waiting: () => db.prepare("SELECT * FROM covers WHERE state = 'waiting' ORDER BY id DESC").all(),
  };

  /** The four marks. A check with something that must be put right is not a pass. */
  function whole(entry) {
    const c = checks.current(entry);
    return { words: Boolean(entry.body_md.trim()), check: Boolean(c) && !c.findings.some((f) => f.kind === "must"),
      cover: Boolean(covers.current(entry, { waiting: true })), reading: Boolean(readings.current(entry, { waiting: true })) };
  }
  const missing = (entry) => Object.entries(whole(entry)).filter(([, ok]) => !ok).map(([k]) => k);

  /** What is being written now: each waiting draft with its marks, and each request with no draft yet. */
  function inHand() {
    const drafts = store.pieces.list().map((p) => ({ p, e: store.entries.get(p.entry_id) })).filter((x) => x.e);
    const byTicket = new Set(drafts.map((x) => x.p.ticket).filter(Boolean));
    return { drafts: drafts.filter((x) => x.e.state !== "published").map(({ p, e }) => ({ id: e.id, title: e.title, ticket: p.ticket, voice: p.voice, type: e.type, whole: whole(e) })),
      asked: requests.list().filter((r) => !(r.ticket && byTicket.has(r.ticket))) };
  }

  const chat = {
    get: (id) => get("chat", id),
    last: (n = 30) => db.prepare("SELECT * FROM chat ORDER BY id DESC LIMIT ?").all(n).reverse().map((m) => ({ ...m, card: m.card ? JSON.parse(m.card) : null })),
    busy: () => Boolean(db.prepare("SELECT 1 FROM chat WHERE state = 'making'").get()),
    add: (who, text, state = "done") => Number(db.prepare("INSERT INTO chat (who, text, state, created) VALUES (?, ?, ?, ?)").run(who, text, state, now()).lastInsertRowid),
    done(id, { text, card = null, state = "done" }) { db.prepare("UPDATE chat SET text = ?, card = ?, state = ? WHERE id = ?").run(text, card ? JSON.stringify(card) : null, state, id); },
    clear() { db.prepare("DELETE FROM chat WHERE state != 'making'").run(); },
    /** A card pressed: its request is made once. */
    press(id) {
      const m = chat.get(id), card = m?.card ? JSON.parse(m.card) : null;
      if (!card || card.asked) bad("That request was made already.", 409);
      return store.tx(() => {
        const r = requests.add(card);
        db.prepare("UPDATE chat SET card = ? WHERE id = ?").run(JSON.stringify({ ...card, asked: r }), m.id);
        return r;
      });
    },
  };
  db.prepare("UPDATE chat SET state = 'failed', text = 'I was stopped before I could answer. Ask me again.' WHERE state = 'making'").run();

  return { requests, ideas, checks, covers, whole, missing, inHand, chat };
}

/** What the daemon is told before it answers: who it is, what it may do, and everything it knows. */
export function chatPrompt({ daemon, types, desk, published, history }) {
  const name = (slug) => types.find((t) => t.slug === slug)?.name ?? "any type", hand = desk.inHand();
  const usable = types.filter((t) => !t.builtin);
  const system = [
    `You are ${daemon.name}, a daemon (said DAY-mons), and THE BLOG is yours to write. You are talking with its author, at their desk, about what to write.`,
    `What you say of yourself: "${daemon.said}"`,
    "Plain, warm and short: two to five sentences, and a question back only when the answer would change the post. You may disagree, and say why.",
    "You know only what is below. If you do not know, say so. You cannot start work, publish, search or promise a date: only the author's button starts a post.",
    "Never use the word for evil spirits, and never name a real person.",
    "When, and only when, the two of you have come to a post worth asking for, end with one line of exactly this form, and nothing after it:",
    'REQUEST {"kind": "subject", "type": "<a type\'s slug, or empty>", "words": "<what the post is about, in one to three sentences>"}',
    'For a surprise, "kind" is "type" (with its slug) or "open". The author sees it as a card with a button.',
    "", "The types of post:", ...usable.map((t) => `- ${t.slug}: ${t.name}. ${t.blurb}${t.slug === GUEST_TYPE ? " (For guest daemons. Not yours.)" : ""}`),
    "", "Being written now:", ...(hand.drafts.map((d) => `- "${d.title}" (${name(d.type)}), still without: ${Object.entries(d.whole).filter(([, ok]) => !ok).map(([k]) => k).join(", ") || "nothing"}`)), ...(hand.drafts.length ? [] : ["- nothing"]),
    "", "Asked for, no draft yet:", ...(hand.asked.map((r) => `- ${r.words.replace(/\s+/g, " ").slice(0, 300) || "a surprise"} (${name(r.type)})`)), ...(hand.asked.length ? [] : ["- nothing"]),
    "", "Ideas for later, in the author's order:", ...(desk.ideas.open().map((x) => `- ${x.title}: ${x.about.replace(/\s+/g, " ").slice(0, 300)} (${name(x.type)})${x.note ? ` The author says: ${x.note}` : ""}`)), ...(desk.ideas.open().length ? [] : ["- none yet"]),
    "", "Published lately:", ...(published.map((e) => `- "${e.title}" (${name(e.type)})`)), ...(published.length ? [] : ["- nothing yet"]),
  ].join("\n");
  const user = history.filter((m) => m.state === "done").slice(-12).map((m) => `${m.who === "author" ? "AUTHOR" : daemon.name}: ${m.text}`).join("\n\n") + `\n\n${daemon.name}:`;
  return { system, user };
}

/** The answer parted from the request it may carry. A request that is not one is left out, and never shown as words. */
export function parseAnswer(text, types) {
  const m = String(text).match(/^[ \t>*`]*REQUEST\b[ \t:]*(\{.*\})?.*$/m);
  const said = (m ? text.slice(0, m.index) : text).replace(/```\w*\s*$/, "").trim();
  let card = null;
  if (m?.[1]) try {
    const j = JSON.parse(m[1]), type = types.some((t) => t.slug === j.type && !t.builtin) ? j.type : "", words = String(j.words ?? "").trim().slice(0, LIMITS.words);
    if (j.kind === "subject" && words) card = { kind: "subject", type, words };
    else if (j.kind === "type" && type) card = { kind: "type", type, words };
    else if (j.kind === "open") card = { kind: "open", type: "", words };
  } catch { /* no card */ }
  return { text: said || (card ? "Shall I?" : ""), card };
}
