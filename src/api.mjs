// What a program may ask of the blog. Reading: any post a reader could open, as JSON. The door: a daemon leaves a draft
// with its sources, changes or withdraws it while nobody has saved it, and never publishes. The reader's side: the words
// to be read aloud, and their recording.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeEntities } from "./archive.mjs";
import { GUEST_TYPE, houseVoice } from "./desk.mjs";
import { clean, excerpt } from "./markdown.mjs";
import { isMp3, kindOf, markOf } from "./readings.mjs";
import { setting } from "./db.mjs";
import { voiceName } from "./views.mjs";

export const PAGE = 50;
export const MAX_WAITING = 3;            // a daemon's drafts waiting for the author, at most
const LIMITS = { title: 200, body: 40_000, sources: 20, audio: 40 << 20, picture: 12 << 20 };

class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const refuse = (status, message) => { throw new Refused(status, message); };

/** An archive post's HTML as plain paragraphs. */
export function plainText(html) {
  return decodeEntities(clean(html).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote|figure|tr)>/gi, "\n\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const words = (html) => decodeEntities(String(html).replace(/<[^>]+>/g, " ")).toLowerCase();

function cleanSources(list) {
  if (!Array.isArray(list) || !list.length) refuse(400, "A draft needs its sources: a list of {title, url}.");
  if (list.length > LIMITS.sources) refuse(400, `At most ${LIMITS.sources} sources.`);
  return list.map((s) => {
    const title = String(s?.title ?? "").trim().slice(0, 300), url = String(s?.url ?? "").trim(), note = String(s?.note ?? "").trim().slice(0, 500);
    if (!title) refuse(400, "Each source needs a title.");
    if (url && !/^https?:\/\/[^\s"<>]+$/i.test(url)) refuse(400, "A source's address starts with http:// or https://.");
    return { title, url, note };
  });
}

async function readBytes(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) refuse(413, "Too large."); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  const text = (await readBytes(req, 1 << 20)).toString("utf8");
  let v; try { v = JSON.parse(text); } catch { refuse(400, "That is not JSON."); }
  return v && typeof v === "object" && !Array.isArray(v) ? v : refuse(400, "That is not a JSON object.");
}

export function makeApi({ db, store, checker, keys, readings, daemons, archivePublic, blogs, desk, makers = null, mediaDir = "", articles = null, coverer = null }) {
  const { entries, pieces } = store;
  const by = (voice) => voiceName(voice, daemons);

  function draftFields(f, key, was = "") {          // was: the type a changed draft keeps when it names none
    if (f.state !== undefined && f.state !== "draft") refuse(400, "The door takes drafts only. The author publishes.");
    const title = String(f.title ?? "").trim(), body_md = String(f.body_md ?? "").trim(), ticket = String(f.ticket ?? "").trim();
    if (!title || title.length > LIMITS.title) refuse(400, `A draft needs a title of at most ${LIMITS.title} characters.`);
    if (!body_md || body_md.length > LIMITS.body) refuse(400, `A draft needs words, at most ${LIMITS.body} characters.`);
    if (ticket && !/^[A-Z]-\d+$/.test(ticket)) refuse(400, "A ticket looks like T-123.");
    const house = key.voice === houseVoice(db), type = String(f.type || was || (house ? "" : GUEST_TYPE));
    const choices = () => store.types.list().filter((t) => !t.builtin && !(house && t.slug === GUEST_TYPE)).map((t) => t.slug).join(", ");
    if (house && (!type || type === GUEST_TYPE)) refuse(400, `File it by its subject: ${choices()}. That type is for guests.`);
    if (!store.types.get(type)) refuse(400, `There is no type "${type.slice(0, 40)}".`);
    const sources = cleanSources(f.sources);
    if (!checker.ok) refuse(503, "The secret patterns are missing on this machine, so no draft is taken.");
    const hits = checker.check([title, body_md, JSON.stringify(sources)].join("\n"));
    if (hits.length) refuse(422, `The draft matched: ${hits.join(", ")}.`);
    return { title, body_md, type, ticket, sources };
  }

  const stateOf = (e, p) => (e.state === "published" ? "published" : p.theirs || e.published ? "with the author" : "waiting");
  const brief = (p) => {
    const e = entries.get(p.entry_id);
    return { id: e.id, title: e.state === "published" ? e.title : p.title, by: by(p.voice),     // the daemon's own title, not the author's unpublished one
      state: stateOf(e, p), ticket: p.ticket, written: p.written, ...(e.state === "published" ? {} : { whole: desk.whole(e) }),
      ...(e.state === "published" ? { path: `/entry/${e.slug}/` } : {}) };
  };
  /** A writer's own piece, still its to change. */
  function mine(key, id) {
    const p = pieces.get(id), e = p && entries.get(id);
    if (!p || p.voice !== key.voice) refuse(404, "You have no draft of that number.");
    if (stateOf(e, p) !== "waiting") refuse(409, "That draft is the author's now.");
    return { p, e };
  }
  /** What may be read aloud: a daemon's words that came by the door, or that anyone can already read. */
  function aloud(id) {
    const e = entries.get(id);
    if (!e || !/^daemon:\d+$/.test(e.voice) || (e.state !== "published" && !pieces.get(id))) refuse(404, "There is nothing of that number to read aloud.");
    return e;
  }

  /** Every article is read aloud unless the author keeps it to the daemons' own posts (the setting "readings_every"). */
  const everyArticle = () => setting(db, "readings_every", "1") === "1";
  const own = (t) => kindOf(t) === "entry" && /^daemon:\d+$/.test(t.voice);
  /** What may be read aloud: a daemon's own words, as `aloud`; and, while every article is, any published post or archive post. */
  function readable(kind, id) {
    if (kind === "entry") {
      const e = entries.get(id);
      if (e && own(e) && (e.state === "published" || pieces.get(id))) return e;
      if (e && everyArticle() && e.state === "published") return e;
    } else if (everyArticle() && articles) {
      const t = articles.get("archive", id);
      if (t && !t.hidden) return t;
    }
    refuse(404, "There is nothing of that number to read aloud.");
  }
  const spoken = (t) => ({ kind: kindOf(t), id: t.id, title: t.title, voice: t.voice, by: by(t.voice), own: own(t), text: t.body_md, mark: markOf(t) });
  /** Every article waiting for its reading: a daemon's drafts first, then the published posts, then the archive. */
  function due(most) {
    const out = [], lacks = (t) => !readings.current(t, { waiting: true });
    for (const p of pieces.list()) { const e = entries.get(p.entry_id); if (e && own(e) && e.state !== "published" && lacks(e)) out.push(e); }
    for (const e of entries.published({ limit: 10_000 })) if ((own(e) || everyArticle()) && lacks(e)) out.push(e);
    if (everyArticle() && articles) for (const a of db.prepare("SELECT id FROM archive WHERE hidden = 0 ORDER BY date DESC").all()) {
      const t = articles.get("archive", a.id);
      if (lacks(t)) out.push(t);
    }
    return { every: everyArticle(), total: out.length, due: out.slice(0, most).map((t) => ({ kind: kindOf(t), id: t.id, title: t.title, by: by(t.voice), own: own(t), chars: t.body_md.length })) };
  }

  async function route(req, path, url) {
    const method = req.method;
    let m;

    if (method === "GET" && (path === "/api/posts" || (m = path.match(/^\/api\/posts\/([a-z-]+)\/([a-z0-9-]+)$/)))) {
      const key = keys.of(req);
      if (key === false) refuse(401, "That key opens nothing here.");
      const past = archivePublic() || Boolean(key);
      if (m) {
        const [, where, slug] = m;
        if (where === "blog") {
          const e = entries.bySlug(slug);
          if (!e || e.state !== "published") refuse(404, "There is no such post.");
          return { where, id: e.id, slug, title: e.title, date: e.published, by: by(e.voice), path: `/entry/${slug}/`, text: e.body_md, mark: markOf(e) };
        }
        const a = past && db.prepare("SELECT * FROM archive WHERE blog = ? AND slug = ? AND hidden = 0").get(where, slug);
        if (!a) refuse(404, "There is no such post.");
        return { where, slug, title: a.title, date: a.date, by: "the author", path: `/archive/${where}/${slug}/`, first: a.url, text: plainText(a.html) };
      }
      const where = url.searchParams.get("blog") ?? "", find = (url.searchParams.get("find") ?? "").trim().toLowerCase().slice(0, 100);
      if (where && where !== "blog" && !blogs[where]) refuse(400, `There is no blog of that name: blog, ${Object.keys(blogs).join(", ")}.`);
      const found = [];
      if (!where || where === "blog") for (const e of entries.published({ limit: 10_000 }))
        if (!find || `${e.title}\n${e.body_md}`.toLowerCase().includes(find)) found.push({ where: "blog", slug: e.slug, title: e.title, date: e.published, by: by(e.voice), path: `/entry/${e.slug}/`, src: e.body_md });
      if (past && where !== "blog") for (const a of db.prepare("SELECT blog, slug, title, date, html FROM archive WHERE hidden = 0 AND (? = '' OR blog = ?)").all(where, where))
        if (!find || words(`${a.title}\n${a.html}`).includes(find)) found.push({ where: a.blog, slug: a.slug, title: a.title, date: a.date, by: "the author", path: `/archive/${a.blog}/${a.slug}/`, src: a.html });
      found.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      const page = Math.min(1000, Math.max(1, Math.floor(Number(url.searchParams.get("page"))) || 1)), from = (page - 1) * PAGE;
      return { total: found.length, page, more: found.length > from + PAGE, posts: found.slice(from, from + PAGE).map(({ src, ...p }) => ({ ...p, excerpt: excerpt(src, 160) })) };
    }

    // THE DESK, for the daemons: what is asked for and planned, and what they bring to it
    if (path === "/api/desk" || path === "/api/ideas" || (m = path.match(/^\/api\/(requests|checks|covers)\/(\d{1,9})$/))) {
      const key = keys.of(req);
      if (!key) refuse(401, "This needs a daemon's key, from home.");
      const is = (kind) => { if (key.kind !== kind) refuse(403, `That takes a ${kind}'s key.`); };
      const clear = (text) => {
        if (!checker.ok) refuse(503, "The secret patterns are missing on this machine, so nothing is taken.");
        const hits = checker.check(text);
        if (hits.length) refuse(422, `It matched: ${hits.join(", ")}.`);
      };
      if (path === "/api/desk" && method === "GET") return {
        types: store.types.list().filter((t) => !t.builtin).map(({ slug, name, blurb }) => ({ slug, name, blurb, guests: slug === GUEST_TYPE })),
        requests: desk.requests.list().filter((r) => r.state === "queued").map(({ id, kind, type, words, created }) => ({ id, kind, type, words, created })),
        ideas: desk.ideas.open().map(({ id, title, about, type, note }) => ({ id, title, about, type, note })),
        let_go: desk.ideas.dropped().map(({ title, note }) => ({ title, note })) };
      if (path === "/api/ideas" && method === "POST") {
        const f = await readJson(req);
        clear([f.title, f.about].join("\n"));
        return { status: 201, id: desk.ideas.add({ title: f.title, about: f.about, type: f.type, by: String(f.by ?? key.kind).slice(0, 40) }) };
      }
      const id = m && Number(m[2]);
      if (m?.[1] === "requests" && method === "PUT") {
        is("writer");
        const { ticket } = desk.requests.filed(id, (await readJson(req)).ticket);
        return { id, state: "filed", ticket };
      }
      if (m?.[1] === "checks" && method === "PUT") {
        is("reader");
        const f = await readJson(req), e = aloud(id);
        if (markOf(e) !== f.mark) refuse(409, "The words have changed since this was checked. Read them again.");
        const c = desk.checks.add(e, f);
        return { status: 201, entry: id, must: c.findings.filter((x) => x.kind === "must").length, suggest: c.findings.filter((x) => x.kind === "suggest").length };
      }
      if (m?.[1] === "covers" && method === "GET") {         // the newest, for its maker to look at
        is("reader");
        const c = desk.covers.current(aloud(id), { waiting: true }) ?? refuse(404, "It has no cover yet.");
        return { id: c.id, entry: id, state: c.state, alt: c.alt, file: c.file.split("/").pop(), picture: readFileSync(join(mediaDir, c.file)).toString("base64") };
      }
      if (m?.[1] === "covers" && method === "POST") {        // painted here, on the home machine's easel
        is("reader");
        const f = await readJson(req), prompt = String(f.prompt ?? "").trim();
        aloud(id);
        if (!prompt || prompt.length > 2000) refuse(400, "Say what to paint, in at most 2000 characters.");
        if (!String(f.alt ?? "").trim()) refuse(400, "A cover needs a description, for those who cannot see it.");
        clear(`${prompt}\n${f.alt}`);
        if (!makers) refuse(503, "There is no easel here.");
        let bytes;
        try { bytes = await makers.paint(prompt, undefined, { width: 1152, height: 640 }); }
        catch (e) { refuse(503, e.message === "BUSY" ? "The easel is busy. Try again in a few minutes." : `The easel could not paint it: ${e.message}.`); }
        const c = desk.covers.add(aloud(id), bytes, f.alt);
        return { status: 201, id: c.id, entry: id, state: c.state };
      }
      if (m?.[1] === "covers" && method === "PUT") {
        is("reader");
        aloud(id);
        const alt = url.searchParams.get("alt") ?? "";
        clear(alt);
        const c = desk.covers.add(aloud(id), await readBytes(req, LIMITS.picture), alt);
        return { status: 201, id: c.id, entry: id, state: c.state };
      }
      refuse(405, "The desk does not do that.");
    }

    if (path === "/api/drafts" || path.startsWith("/api/drafts/") || path.startsWith("/api/readings/") || path.startsWith("/api/aloud/")) {
      const key = keys.of(req);
      if (!key) refuse(401, "This needs a daemon's key, from home.");
      const writer = () => (key.kind === "writer" ? key : refuse(403, "That takes a writer's key."));
      const reader = () => (key.kind === "reader" ? key : refuse(403, "That takes a reader's key."));

      if (path === "/api/drafts" && method === "GET") return { drafts: pieces.list(key.kind === "writer" ? key.voice : null)
        .filter((p) => key.kind === "writer" || /^daemon:\d+$/.test(entries.get(p.entry_id).voice)).map(brief) };
      if (path === "/api/drafts" && method === "POST") {
        writer();
        const f = draftFields(await readJson(req), key);
        if (pieces.list(key.voice).filter((p) => brief(p).state === "waiting").length >= MAX_WAITING)
          refuse(429, `${MAX_WAITING} of your drafts are waiting for the author already.`);
        const id = store.tx(() => {
          const n = entries.save({ title: f.title, body_md: f.body_md, type: f.type, voice: key.voice, state: "draft" });
          pieces.set(n, { voice: key.voice, title: f.title, ticket: f.ticket, sources: f.sources, body_md: f.body_md });
          return n;
        });
        coverer?.poke();
        return { status: 201, ...brief(pieces.get(id)), mark: markOf(entries.get(id)) };
      }
      if ((m = path.match(/^\/api\/drafts\/(\d{1,9})$/))) {
        const id = Number(m[1]);
        if (method === "GET") {
          const e = key.kind === "writer" ? mine(key, id).e : aloud(id), p = pieces.get(id);
          return { ...(p ? brief(p) : { id, title: e.title, by: by(e.voice), state: e.state }), voice: e.voice, title: e.title, type: e.type, text: e.body_md, sources: p?.sources ?? [], mark: markOf(e), check: desk.checks.current(e)?.findings ?? null };
        }
        if (method === "PUT") {
          writer();
          const was = mine(key, id).e.type, f = draftFields(await readJson(req), key, was);
          const { p } = mine(key, id);        // again: the author may have saved it while this was arriving
          store.tx(() => {
            entries.save({ id, title: f.title, body_md: f.body_md, type: f.type, voice: key.voice, state: "draft" });
            pieces.set(id, { voice: key.voice, title: f.title, ticket: f.ticket || p.ticket, sources: f.sources, body_md: f.body_md });
          });
          return { ...brief(pieces.get(id)), mark: markOf(entries.get(id)) };
        }
        if (method === "DELETE") { writer(); mine(key, id); readings.removeAll(id); desk.covers.removeAll(id); entries.remove(id); return { id, state: "withdrawn" }; }
      }
      if (method === "GET" && path === "/api/readings/due") {
        reader();
        return due(Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get("most"))) || 20)));
      }
      if (method === "GET" && (m = path.match(/^\/api\/aloud\/(entry|archive)\/(\d{1,9})$/))) { reader(); return spoken(readable(m[1], Number(m[2]))); }
      if (method === "PUT" && (m = path.match(/^\/api\/readings\/(?:(archive)\/)?(\d{1,9})$/))) {
        reader();
        const kind = m[1] ?? "entry", id = Number(m[2]), mark = url.searchParams.get("mark") ?? "";
        const same = () => { const e = readable(kind, id); return markOf(e) === mark ? e : refuse(409, "The words have changed since this was read. Read them again."); };
        const t = same(), said = url.searchParams.get("by") ?? "";
        // a daemon's own post is read by that daemon; anything else says which daemon read it, and the player names it
        const reader_ = own(t) ? t.voice : /^daemon:\d+$/.test(said) ? said : refuse(400, "Say which daemon read it: by=daemon:N.");
        const bytes = await readBytes(req, LIMITS.audio);
        if (!isMp3(bytes)) refuse(415, "A recording is an MP3.");
        const r = readings.add(same(), bytes, url.searchParams.get("seconds"), reader_);
        return { status: 201, id: r.id, kind, entry: id, state: r.state, seconds: r.seconds, by: by(reader_) };
      }
      refuse(405, "The door does not do that.");
    }
    return null;
  }

  /** Answers when the address is one of these; false otherwise. */
  return async function api(req, res, path, url) {
    let out, status = 200;
    try {
      out = await route(req, path, url);
      if (!out) return false;
      if (out.status) ({ status, ...out } = out);
    } catch (e) {
      if (!e.status) throw e;
      status = e.status; out = { error: e.message };
    }
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store",
      ...(status === 413 ? { connection: "close" } : {}) });
    res.end(JSON.stringify(out));
    return true;
  };
}
