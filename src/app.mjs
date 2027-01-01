// The handler: every route, public and the author's. Pages are rendered here from the store; files from public/ and
// the media folder are served as they are.
import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { makeAuth, parseCookies, isHome } from "./auth.mjs";
import { setting, setSetting } from "./db.mjs";
import { escapeHtml as h, excerpt, md } from "./markdown.mjs";
import { makeStore } from "./store.mjs";
import * as V from "./views.mjs";
import * as A from "./adminviews.mjs";
import { draftInVoice } from "./voice.mjs";
import { makeApi } from "./api.mjs";
import { makeKeys } from "./keys.mjs";
import { makeReadings } from "./readings.mjs";
import { chatPrompt, houseVoice, LIMITS, makeDesk, parseAnswer } from "./desk.mjs";
import { answerPrompt, makeLetters } from "./letters.mjs";
import { deskPage, lettersBlock } from "./deskviews.mjs";
import { makeArticles } from "./articles.mjs";
import { makeCoverer } from "./coverer.mjs";

const TYPES = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".flac": "audio/flac", ".mp3": "audio/mpeg", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8" };

async function readForm(req, limit = 2 << 20) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error("too large"), { status: 413 }); chunks.push(c); }
  const body = Buffer.concat(chunks).toString("utf8");
  if ((req.headers["content-type"] ?? "").includes("application/json")) return JSON.parse(body || "{}");
  return Object.fromEntries(new URLSearchParams(body));
}

export function makeApp({ db, publicDir, mediaDir, checker, syn, makers, daemons, synOn = true, homeOn = synOn, log = () => {}, clock = undefined }) {
  const store = makeStore(db);
  const auth = makeAuth(db);
  const synReady = () => synOn && checker.ok;   // off without a key: no reader is offered what cannot be made
  V.setPen(setting(db, "pen_name", ""));
  const archivePublic = () => setting(db, "archive_public", "0") === "1";
  const keys = makeKeys(db), readings = makeReadings({ db, mediaDir });
  const desk = makeDesk({ db, store, mediaDir, readings }), letters = makeLetters(db);
  const articles = makeArticles({ db, store });
  const coverer = makeCoverer({ db, store, desk, articles, makers, checker, log, ...(clock ? { clock } : {}) });
  const api = makeApi({ db, store, checker, keys, readings, daemons, archivePublic, blogs: V.BLOGS, desk, makers, mediaDir, articles, coverer });
  const daemonOf = (voice) => daemons.find((d) => `daemon:${d.number}` === voice);

  /** LANGMUSAI's answer at the desk. The page asks again until it is here. */
  async function answerAtDesk(id, daemon) {
    try {
      const types = store.types.list();
      const { system, user } = chatPrompt({ daemon, types, desk, published: store.entries.published({ limit: 12 }), history: desk.chat.last(13) });
      const got = parseAnswer(await makers.chat(system, user, 500), types);
      if (!got.text) throw new Error("no words");
      const hits = checker.check(`${got.text}\n${got.card?.words ?? ""}`);
      desk.chat.done(id, hits.length ? { text: "I had an answer, and it touched something that must not be said. Ask me another way.", state: "failed" } : got);
    } catch (e) {
      log(`the desk: ${e.message}`);
      desk.chat.done(id, { text: "I could not answer just now. Ask me again in a minute.", state: "failed" });
    }
  }

  const send = (res, status, body, type = "text/html; charset=utf-8", headers = {}) => {
    res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", "referrer-policy": "same-origin", ...headers });
    res.end(body);
  };
  const redirect = (res, to, headers = {}) => { res.writeHead(303, { location: to, ...headers }); res.end(); };
  const notFound = (res, user) => send(res, 404, V.messagePage({ title: "Not here", text: "There is no page at this address.", user }));

  function serveFile(req, res, root, rel, cache = "public, max-age=3600") {
    const base = resolve(root), p = normalize(join(base, rel));
    if (!p.startsWith(base + "/") || !existsSync(p) || !statSync(p).isFile()) return false;
    const size = statSync(p).size, head = { "content-type": TYPES[extname(p).toLowerCase()] ?? "application/octet-stream", "cache-control": cache, "accept-ranges": "bytes" };
    // a piece of a file, as a phone asks for sound: an iPhone plays nothing without it
    const m = String(req.headers.range ?? "").match(/^bytes=(\d*)-(\d*)$/);
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end) { res.writeHead(416, { "content-range": `bytes */${size}` }); res.end(); return true; }
      res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      pipeline(createReadStream(p, { start, end }), res, () => {});     // a listener who leaves closes the file
      return true;
    }
    res.writeHead(200, { ...head, "content-length": size });
    pipeline(createReadStream(p), res, () => {});
    return true;
  }

  function readerId(req, res) {
    let id = parseCookies(req.headers.cookie).blog_reader;
    if (!/^[a-f0-9]{24}$/.test(id ?? "")) {
      id = randomBytes(12).toString("hex");
      res.setHeader("set-cookie", `blog_reader=${id}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`);
    }
    return id;
  }

  // a version of an archive post is seen only where the post itself is
  const archiveOpen = (id, user) => Boolean(user) || (archivePublic() && Boolean(db.prepare("SELECT 1 FROM archive WHERE id = ? AND hidden = 0").get(id)));
  const reachable = (v, user) => v.target_kind !== "archive" || archiveOpen(v.target_id, user);

  // ten wrong passwords from one address in a quarter hour, and it waits the rest out
  const wrong = new Map();
  const from = (req) => String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",").pop().trim();
  const slowed = (who) => { const w = wrong.get(who); if (w && w.until < Date.now()) wrong.delete(who); return (wrong.get(who)?.n ?? 0) >= 10; };

  // an article a reader can open: a published post, or an archive post while the archive is public
  const shown = (t) => (t.kind === "archive" ? archivePublic() && !t.hidden : t.state === "published");
  const counts = () => Object.fromEntries(db.prepare("SELECT blog, COUNT(*) AS n FROM archive WHERE hidden = 0 GROUP BY blog").all().map((r) => [r.blog, r.n]));

  const handle = async function handle(req, res) {
    // where a reader asked, as they asked it: Apache passes the public name and https on
    const proto = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim();
    let url, path;
    try {
      url = new URL(req.url, `${proto}://${/^[a-z0-9.:[\]-]+$/i.test(host) ? host : "blog"}`);
      path = decodeURIComponent(url.pathname);
    } catch { return send(res, 400, "That address is not one.", "text/plain; charset=utf-8"); }
    const session = auth.session(req);
    const user = session?.name ?? null;
    const method = req.method;
    let m;

    try {
      // files
      if (method === "GET" && (path.startsWith("/css/") || path.startsWith("/js/") || path.startsWith("/img/") || path === "/favicon.ico"))
        return serveFile(req, res, publicDir, path) || notFound(res, user);
      if (method === "GET" && path.startsWith("/media/")) {
        if (/[^\x20-\x7e]/.test(path)) return notFound(res, user);       // the Mac's disk reads some letters as others
        const rel = normalize("/" + path.slice("/media/".length)).replace(/^\/+/, "").toLowerCase();   // one spelling: the Mac's disk takes any case
        if (rel.startsWith("archive/") && !archivePublic() && !user) return notFound(res, user);
        if (rel.startsWith("versions/")) {
          const v = db.prepare("SELECT * FROM versions WHERE file = ?").get(rel);
          if (!v || !reachable(v, user) || !syn.visible(v, { asker: parseCookies(req.headers.cookie).blog_reader, user })) return notFound(res, user);
        }
        if (rel.startsWith("readings/")) {      // heard by a reader only when approved, published, and still of these words
          const r = readings.byFile(rel), e = r && articles.get(r.kind, r.entry_id);
          if (!e || (!user && (!shown(e) || readings.current(e)?.id !== r.id))) return notFound(res, user);
          return serveFile(req, res, mediaDir, rel, "private, no-cache") || notFound(res, user);
        }
        if (rel.startsWith("covers/")) {        // seen by a reader only when approved, on a published post
          const c = desk.covers.byFile(rel), e = c && articles.get(c.kind, c.entry_id);
          if (!e || (!user && (!shown(e) || desk.covers.current(e)?.id !== c.id))) return notFound(res, user);
          return serveFile(req, res, mediaDir, rel, "private, no-cache") || notFound(res, user);
        }
        return serveFile(req, res, mediaDir, rel) || notFound(res, user);
      }

      if (method === "POST" && path === "/api/letter") {
        const f = await readForm(req, 32_768), e = store.entries.get(Number(f.id));
        if (!e || e.state !== "published") return notFound(res, user);
        try { letters.write(e, { name: f.name, text: f.text, asker: readerId(req, res), from: from(req) }); }
        catch (x) { if (!x.status) throw x; return send(res, x.status, V.messagePage({ title: "Not sent", text: x.message, user })); }
        return send(res, 200, V.messagePage({ title: "Sent", text: "Thank you. Your letter is with the author, who reads it before anyone else does.", user }));
      }
      if (path.startsWith("/api/") && await api(req, res, path, url)) return;

      // the reader's pages
      if (method === "GET" && path === "/") {
        const archiveCount = archivePublic() ? Object.values(counts()).reduce((a, b) => a + b, 0) : 0;
        return send(res, 200, V.homePage({ covers: desk.covers, entries: store.entries.published(), types: store.types.list(), daemons, user, archiveCount }));
      }
      if (method === "GET" && (m = path.match(/^\/type\/([a-z0-9-]+)\/?$/))) {
        const type = store.types.get(m[1]);
        if (!type) return notFound(res, user);
        return send(res, 200, V.typePage({ covers: desk.covers, type, entries: store.entries.published({ type: type.slug }), types: store.types.list(), daemons, user }));
      }
      if (method === "GET" && (m = path.match(/^\/entry\/([a-z0-9-]+)\/?$/))) {
        const entry = store.entries.bySlug(m[1]);
        if (!entry || (entry.state !== "published" && !user)) return notFound(res, user);
        const asker = readerId(req, res);
        return send(res, 200, V.entryPage({ entry, type: store.types.get(entry.type), notes: store.notes.of(entry.id), daemons, user, reading: readings.current(entry, { waiting: Boolean(user) }),
          versions: syn.of("entry", entry.id, { asker, user }), themes: store.themes.list(), synEnabled: synReady() && entry.state === "published",
          cover: desk.covers.current(entry, { waiting: Boolean(user) }), after: entry.state === "published" ? lettersBlock({ entry, letters: letters.of(entry.id), daemons, open: letters.open() }) : "" }));
      }
      if (method === "GET" && path === "/feed.xml") {
        const items = store.entries.published({ limit: 30 }).map((e) => `<item><title>${h(e.title)}</title><link>${h(`${url.origin}/entry/${e.slug}/`)}</link>` +
          `<guid>${h(`${url.origin}/entry/${e.slug}/`)}</guid><pubDate>${new Date(e.published).toUTCString()}</pubDate><description>${h(excerpt(e.body_md, 400))}</description></item>`).join("");
        return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>THE BLOG</title><link>${h(url.origin)}/</link><description>DAEMONS' blog (DRAFT)</description>${items}</channel></rss>`, "application/rss+xml; charset=utf-8");
      }

      // the archive (public once the author has been through the flagged posts)
      if (method === "GET" && path.startsWith("/archive")) {
        if (!archivePublic() && !user) return notFound(res, user);
        if (path === "/archive" || path === "/archive/") return send(res, 200, V.archiveIndex({ counts: counts(), user }));
        if ((m = path.match(/^\/archive\/([a-z-]+)\/?$/)) && V.BLOGS[m[1]]) {
          const posts = db.prepare(`SELECT id, blog, slug, title, date, hidden FROM archive WHERE blog = ? ${user ? "" : "AND hidden = 0"} ORDER BY date DESC`).all(m[1]);
          return send(res, 200, V.archiveBlog({ slug: m[1], posts, user }));
        }
        if ((m = path.match(/^\/archive\/([a-z-]+)\/([a-z0-9-]+)\/?$/))) {
          const post = db.prepare("SELECT * FROM archive WHERE blog = ? AND slug = ?").get(m[1], m[2]);
          if (!post || (post.hidden && !user)) return notFound(res, user);
          const asker = readerId(req, res);
          const t = articles.archive(post);
          return send(res, 200, V.archivePost({ post, versions: syn.of("archive", post.id, { asker, user }), themes: store.themes.list(), user, synEnabled: synReady() && !post.hidden,
            cover: desk.covers.current(t, { waiting: Boolean(user) }), reading: readings.current(t, { waiting: Boolean(user) }), daemons }));
        }
        return notFound(res, user);
      }

      // SYNESTHESIA
      if (method === "POST" && path === "/api/ask") {
        const f = await readForm(req, 4096);
        const asker = readerId(req, res);
        const targetKind = f.target === "archive" ? "archive" : "entry";
        const back = req.headers.referer && new URL(req.headers.referer, url).origin === url.origin ? new URL(req.headers.referer, url).pathname : "/";
        try {
          if (!synReady()) throw new Error("SYNESTHESIA is resting just now.");
          if (targetKind === "archive" && !archiveOpen(Number(f.id), user)) throw new Error("There is nothing here to retell.");
          const { version } = syn.ask({ targetKind, targetId: Number(f.id), kind: f.kind, theme: f.theme ?? "", asker });
          if ((req.headers.accept ?? "").includes("application/json")) return send(res, 200, JSON.stringify({ id: version.id, state: version.state }), "application/json");
          return redirect(res, `${back}#v${version.id}`);
        } catch (e) {
          if ((req.headers.accept ?? "").includes("application/json")) return send(res, 400, JSON.stringify({ error: e.message }), "application/json");
          return send(res, 400, V.messagePage({ title: "Not just now", text: e.message, user }));
        }
      }
      if (method === "GET" && (m = path.match(/^\/api\/version\/(\d+)$/))) {
        const v = syn.get(Number(m[1]));
        if (!v || !reachable(v, user) || !syn.visible(v, { asker: parseCookies(req.headers.cookie).blog_reader, user })) return send(res, 404, "{}", "application/json");
        return send(res, 200, JSON.stringify({ id: v.id, state: v.state }), "application/json");
      }

      // signing in
      if (path === "/setup") {
        if (auth.hasUser()) return redirect(res, "/signin");
        if (!isHome(req.socket.remoteAddress) || req.headers["x-forwarded-for"]) return send(res, 403, V.messagePage({ title: "From home only", text: "The author's first password is set from home.", user }));
        if (method === "GET") return send(res, 200, A.signinPage({ setup: true }));
        const f = await readForm(req);
        try { auth.setup(f.name, f.password, req.socket.remoteAddress); } catch (e) { return send(res, 400, A.signinPage({ setup: true, error: e.message })); }
        return redirect(res, "/signin");
      }
      if (path === "/signin") {
        if (method === "GET") return send(res, 200, A.signinPage({ setup: false }));
        const f = await readForm(req), who = from(req);
        if (slowed(who)) return send(res, 429, A.signinPage({ error: "Too many tries. Wait a quarter of an hour." }));
        const token = auth.signIn(f.name, f.password);
        if (!token) {
          wrong.set(who, { n: (wrong.get(who)?.n ?? 0) + 1, until: Date.now() + 15 * 60_000 });
          return send(res, 401, A.signinPage({ error: "That is not right." }));
        }
        wrong.delete(who);
        const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
        return redirect(res, "/write/", { "set-cookie": `blog_session=${token}; Path=/; Max-Age=2592000; SameSite=Lax; HttpOnly${secure}` });
      }
      if (path === "/signout") { auth.signOut(req); return redirect(res, "/", { "set-cookie": "blog_session=; Path=/; Max-Age=0" }); }

      // everything below is the author's
      const mine = ["/desk", "/made", "/write", "/types", "/themes", "/versions", "/flagged", "/names", "/keys", "/notes", "/api/preview"];
      if (!mine.some((p) => path === p || path.startsWith(p + "/"))) return notFound(res, user);
      if (!user) return redirect(res, "/signin");
      let form = {};
      if (method === "POST") {
        form = await readForm(req);
        if (form.csrf !== session.csrf) return send(res, 403, V.messagePage({ title: "Refused", text: "That form was stale. Go back and try again.", user }));
      }
      const csrf = session.csrf, msg = url.searchParams.get("msg") ?? "";
      const voiceReady = homeOn && checker.ok && daemons.length > 0;   // the author's own, whether or not readers have SYNESTHESIA

      if (path === "/desk" || path.startsWith("/desk/")) {
        const house = daemonOf(houseVoice(db)), chatReady = Boolean(voiceReady && house && makers);
        const back = (msg, at = "") => redirect(res, `/desk/?msg=${encodeURIComponent(msg)}${at}`);
        const show = (status = 200, error = url.searchParams.get("error") ?? "") => send(res, status, deskPage({ desk, letters, types: store.types.list(), daemons, house,
          entries: store.entries.get, user, csrf, msg: error ? "" : msg, error, chatReady, warn: Number(url.searchParams.get("warn")) }));
        if (method === "GET" && (path === "/desk" || path === "/desk/")) return show();
        if (method === "GET" && (m = path.match(/^\/desk\/answer\/(\d+)$/))) return send(res, 200, JSON.stringify({ state: desk.chat.get(Number(m[1]))?.state ?? "gone" }), "application/json");
        if (method !== "POST") return notFound(res, user);
        const taken = "Asked for. It is taken up within the half hour.";
        // what is asked for becomes a public ticket, so it is held to the same check as a post
        const clear = (text) => { if (!checker.ok) throw Object.assign(new Error("Not taken: the secret patterns are missing on this machine, and a ticket is public."), { status: 503 });
          const hits = checker.check(text); if (hits.length) throw Object.assign(new Error(`Not asked for: a ticket is public, and that matched ${hits.join(", ")}.`), { status: 422 }); };
        try {
          if (path === "/desk/ask") { clear(form.words); desk.requests.add(form); return back(taken); }
          if ((m = path.match(/^\/desk\/card\/(\d+)$/))) { clear(JSON.parse(desk.chat.get(Number(m[1]))?.card ?? "{}").words); desk.chat.press(Number(m[1])); return back(taken); }
          if ((m = path.match(/^\/desk\/requests\/(\d+)$/))) return back(desk.requests.drop(Number(m[1])) ? "Taken back." : "It has been taken up already: its ticket is where to change it.");
          if (path === "/desk/ideas/new") { clear(form.title); desk.ideas.add({ title: form.title, type: form.type }); return back("Added."); }
          if ((m = path.match(/^\/desk\/ideas\/(\d+)$/))) {
            const id = Number(m[1]), x = desk.ideas.get(id);
            if (!x) return notFound(res, user);
            if (form.note !== undefined && form.action !== "drop") desk.ideas.note(id, form.note);      // whichever button: a line typed is kept
            if (form.action === "ask") { clear([x.title, x.about, form.note].join("\n")); desk.ideas.ask(id); return back(taken); }
            if (form.action === "up" || form.action === "down") desk.ideas.move(id, form.action === "up");
            if (form.action === "drop") desk.ideas.drop(id);
            return back(form.action === "drop" ? "Dropped." : "Saved.");
          }
          if (path === "/desk/say") {
            if (form.action === "clear") { desk.chat.clear(); return redirect(res, "/desk/#chat"); }
            const text = String(form.text ?? "").trim().slice(0, LIMITS.said);
            if (!chatReady) throw Object.assign(new Error("Nobody can answer just now."), { status: 503 });
            if (desk.chat.busy()) throw Object.assign(new Error("One thing at a time: an answer is on its way."), { status: 409 });
            if (text) { desk.chat.add("author", text); answerAtDesk(desk.chat.add(houseVoice(db), "", "making"), house); }
            return redirect(res, "/desk/#chat");
          }
          if (path === "/desk/letters/open") { letters.setOpen(form.open === "1"); return back(form.open === "1" ? "Letters are open." : "Letters are closed.", "#letters"); }
          if ((m = path.match(/^\/desk\/letters\/(\d+)$/))) {
            const l = letters.get(Number(m[1])), e = l && store.entries.get(l.entry_id), at = l && `#letter-${l.id}`;
            if (!l || !e) return notFound(res, user);
            const action = form.anyway || form.action;
            if (action === "remove") { letters.remove(l.id); return back("Gone.", "#letters"); }
            if (action === "down") { letters.takeDown(l.id); return back("Taken down.", "#letters"); }
            if (action === "draft") {
              if (l.state !== "waiting") return back("That letter is up. Take it down first, or write the answer yourself.", at);
              const d = daemonOf(e.voice);
              if (!d || l.trouble || !chatReady) return back(l.trouble ? "No daemon answers this one." : "No daemon can answer that just now.", at);
              const { system, user: asks } = answerPrompt(d, e, l);
              let text;
              try { text = await makers.chat(system, asks, 400); } catch { return back(`${d.name} could not answer just now.`, at); }
              if (checker.check(text).length) return back("The answer touched something that must not be said. Ask again.", at);
              letters.answer(l.id, text, e.voice);
              return back(`${d.name} has drafted an answer. Read it before you put it up.`, at);
            }
            if (action === "up") {
              const hits = form.anyway ? [] : checker.check([l.name, l.text, form.answer].join("\n"));
              if (!form.anyway && !checker.ok) hits.push("nothing for the secrets, whose patterns are missing on this machine");
              // one that is up is public: nothing of it is saved until it passes
              if (hits.length && l.state === "up") return back(`Not saved, and what is up has not changed. The check found: ${hits.join(", ")}. Take the letter down to change it anyway.`, at);
              letters.answer(l.id, String(form.answer ?? "").slice(0, 4000), l.trouble ? "author" : l.answer_by || e.voice);
              if (hits.length) return redirect(res, `/desk/?warn=${l.id}&error=${encodeURIComponent(`Not put up. The check found: ${hits.join(", ")}.`)}${at}`);
              letters.putUp(l.id);
              return back("It is up.", "#letters");
            }
          }
        } catch (e) { if (!e.status) throw e; return show(e.status, e.message); }
        return notFound(res, user);
      }

      // MADE: the covers and readings made at home, waiting for the author
      if (path === "/made" || path === "/made/" || path.startsWith("/made/")) {
        const back = (text) => redirect(res, `/made/?msg=${encodeURIComponent(text)}`);
        const of = (x) => articles.get(x.kind, x.entry_id);
        if (method === "GET" && (path === "/made" || path === "/made/")) {
          const list = (rows) => rows.map((x) => ({ x, t: of(x) })).filter(({ t }) => t).map(({ x, t }) => ({ ...x, title: t.title, href: articles.href(t) }));
          return send(res, 200, A.madePage({ covers: list(desk.covers.waiting()), readings: list(readings.waiting()), left: coverer.left(), daemons, user, csrf, msg,
            coversAuto: coverer.auto(), readingsEvery: setting(db, "readings_every", "1") === "1" }));
        }
        if (method === "POST" && path === "/made/settings") {
          setSetting(db, "covers_auto", form.covers_auto === "1" ? "1" : "0");
          setSetting(db, "readings_every", form.readings_every === "1" ? "1" : "0");
          if (form.covers_auto === "1") coverer.poke();
          return back("Saved.");
        }
        if (method === "POST" && path === "/made/all") {
          let n = 0;
          if (form.what === "covers") for (const c of desk.covers.waiting()) { const t = of(c); if (t && desk.covers.approve(t, c.id)) n++; }
          if (form.what === "readings") for (const r of readings.waiting()) { const t = of(r); if (t && readings.approve(t, r.id)) n++; }
          return back(`${n} approved.`);
        }
        if (method === "POST" && (m = path.match(/^\/made\/(cover|reading)\/(\d+)$/))) {
          const x = m[1] === "cover" ? db.prepare("SELECT * FROM covers WHERE id = ?").get(Number(m[2])) : db.prepare("SELECT * FROM readings WHERE id = ?").get(Number(m[2]));
          const t = x && of(x);
          if (!t) return back("That one is gone.");
          if (form.action === "again" && m[1] === "cover") { coverer.want(t, { again: true }); return back(`Another cover for "${t.title}" is being made.`); }
          const kit = m[1] === "cover" ? desk.covers : readings;
          if (form.action === "approve") return back(kit.approve(t, x.id) ? "Approved." : "The words have changed since that reading.");
          kit.remove(t.id, x.id, x.kind);
          return back("Removed.");
        }
        if (method === "POST" && (m = path.match(/^\/made\/paint\/(entry|archive)\/(\d+)$/))) {
          const t = articles.get(m[1], Number(m[2]));
          if (!t) return notFound(res, user);
          coverer.want(t, { again: true });
          return redirect(res, `${articles.href(t)}`);
        }
        return notFound(res, user);
      }

      if (path === "/names" || path === "/names/") {
        if (method === "POST") {
          try { auth.rename(user, form.login, form.pen); } catch (e) {
            return send(res, 400, A.namesPage({ login: form.login ?? "", pen: form.pen ?? "", user, csrf, error: e.message, keys: keys.list(), daemons }));
          }
          V.setPen(setting(db, "pen_name", ""));
          return redirect(res, "/names/?msg=Saved.");
        }
        return send(res, 200, A.namesPage({ login: user, pen: setting(db, "pen_name", ""), user, csrf, msg, keys: keys.list(), daemons }));
      }
      if (method === "POST" && path === "/keys/new") {
        const show = (extra) => A.namesPage({ login: user, pen: setting(db, "pen_name", ""), user, csrf, keys: keys.list(), daemons, ...extra });
        try {
          if (form.kind === "writer" && !daemons.some((d) => `daemon:${d.number}` === form.voice)) throw new Error("Pick the daemon this key signs as.");
          const made = keys.make(form);
          return send(res, 200, show({ made }), undefined, { "cache-control": "no-store" });   // shown this once, kept nowhere
        } catch (e) { return send(res, 400, show({ error: e.message })); }
      }
      if (method === "POST" && (m = path.match(/^\/keys\/(\d+)\/revoke$/))) { keys.revoke(Number(m[1])); return redirect(res, "/names/?msg=Revoked."); }

      if (method === "POST" && path === "/api/preview") return send(res, 200, md(form.body_md ?? ""));

      if (method === "GET" && (path === "/write" || path === "/write/"))
        return send(res, 200, A.writeList({ entries: store.entries.all(), types: store.types.list(), daemons, user, csrf, msg }));
      if ((m = path.match(/^\/write\/(new|\d+)$/))) {
        const entry = m[1] === "new" ? null : store.entries.get(Number(m[1]));
        const gone = m[1] !== "new" && !entry;
        if (gone && method !== "POST") return notFound(res, user);
        const show = (extra) => send(res, extra.error ? 400 : 200, A.editor({ entry, types: store.types.list(), daemons, user, csrf, voiceReady,
          notes: entry ? store.notes.of(entry.id, { all: true }) : [],
          piece: entry ? store.pieces.get(entry.id) : null, reading: entry ? readings.current(entry, { waiting: true }) : null,
          cover: entry ? desk.covers.current(entry, { waiting: true }) : null, painting: entry ? coverer.wanted(entry) : false, check: entry ? desk.checks.current(entry) : null, ...extra }));
        if (method === "GET") return show({ msg });
        const fields = { id: entry?.id ?? null, title: form.title, body_md: form.body_md ?? "", type: form.type, voice: form.voice || "author" };
        if (gone) return show({ entry: { ...fields, id: null, state: "draft" }, error: "That entry was taken back or deleted while you had it open. Your words are here: save to keep them as a new entry." });
        const action = form.anyway || form.action;
        if (action === "voice") {
          const d = daemons.find((x) => `daemon:${x.number}` === fields.voice);
          if (!d) return show({ entry: { ...(entry ?? {}), ...fields, state: entry?.state ?? "draft" }, error: "Pick a daemon as the voice first." });
          try { fields.body_md = await draftInVoice(makers, checker, d, { prompt: form.prompt, entry: { title: fields.title, body_md: fields.body_md } }); }
          catch (e) { return show({ entry: { ...(entry ?? {}), ...fields, state: entry?.state ?? "draft" }, error: e.message }); }
          if (!fields.title) fields.title = `${d.name}, ${new Date().toISOString().slice(0, 10)}`;
          const id = store.entries.save({ ...fields, state: entry?.state ?? "draft" });
          store.pieces.claim(id);
          return redirect(res, `/write/${id}?msg=${encodeURIComponent(`${d.name} drafted it. Read it and edit before publishing.`)}`);
        }
        const state = action === "publish" ? "published" : action === "unpublish" ? "draft" : (entry?.state === "published" ? "published" : "draft");
        if (state === "published" && !form.anyway) {     // the author may go ahead: it is their blog
          const hits = checker.check(`${fields.title}\n${fields.body_md}`);
          if (!checker.ok) hits.push("nothing for the secrets, whose patterns are missing on this machine");
          // a daemon's post is whole before it goes up; the author may still decide otherwise
          const lacks = action === "publish" && entry && store.pieces.get(entry.id) ? desk.missing({ ...entry, ...fields, title: String(fields.title ?? "").trim() }) : [];
          if (hits.length || lacks.length) return show({ entry: { ...(entry ?? {}), ...fields, state: entry?.state ?? "draft" }, warn: hits, lacks, action: action || "draft" });
        }
        try {
          const id = store.entries.save({ ...fields, state });
          store.pieces.claim(id);
          if (action === "publish" && form.reading) readings.approve(store.entries.get(id), form.reading);   // the one the author could hear
          if (action === "publish" && form.cover) desk.covers.approve(store.entries.get(id), form.cover);
          if (action === "publish" && !desk.covers.current(store.entries.get(id), { waiting: true })) coverer.want(store.entries.get(id));
          return redirect(res, `/write/${id}?msg=${encodeURIComponent(state === "published" ? "Published." : "Saved.")}`);
        } catch (e) { return show({ entry: entry ? { ...entry, ...fields } : { ...fields, state: "draft" }, error: e.message }); }
      }
      if (method === "POST" && (m = path.match(/^\/write\/(\d+)\/delete$/))) {
        const id = Number(m[1]);
        readings.removeAll(id); desk.covers.removeAll(id);
        for (const v of db.prepare("SELECT id FROM versions WHERE target_kind = 'entry' AND target_id = ?").all(id)) syn.remove(v.id);   // its files too
        store.entries.remove(id);
        return redirect(res, "/write/?msg=Deleted."); }
      if (method === "POST" && (m = path.match(/^\/write\/(\d+)\/reading$/))) {
        const entry = store.entries.get(Number(m[1]));
        if (!entry) return notFound(res, user);
        const ok = form.action === "approve" ? readings.approve(entry, form.reading) : (readings.remove(entry.id, form.reading), true);
        return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent(!ok ? "The words have changed since that reading." : form.action === "approve" ? "The reading is approved." : "The reading is removed.")}`);
      }
      if (method === "POST" && (m = path.match(/^\/write\/(\d+)\/cover$/))) {
        const entry = store.entries.get(Number(m[1]));
        if (!entry) return notFound(res, user);
        if (form.action === "paint") { coverer.want(entry, { again: true }); return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent("A cover is being made at home. It will be here in a few minutes.")}`); }
        const ok = form.action === "approve" ? desk.covers.approve(entry, form.cover) : (desk.covers.remove(entry.id, form.cover), true);
        return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent(!ok ? "That cover is gone." : form.action === "approve" ? "The cover is approved." : "The cover is removed.")}`);
      }
      if (method === "POST" && (m = path.match(/^\/write\/(\d+)\/note$/))) {
        const entry = store.entries.get(Number(m[1]));
        if (!entry) return notFound(res, user);
        let body = form.body_md ?? "";
        if (form.action === "draft") {
          const d = daemons.find((x) => `daemon:${x.number}` === form.voice);
          if (!d) return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent("Pick a daemon.")}`);
          try { body = await draftInVoice(makers, checker, d, { note: true, entry }); }
          catch (e) { return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent(e.message)}`); }
        }
        store.pieces.claim(entry.id);      // the author has written here: the daemon can no longer take it back
        try { store.notes.add(entry.id, form.voice, body); } catch (e) { return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent(e.message)}`); }
        return redirect(res, `/write/${entry.id}?msg=${encodeURIComponent("A margin note is drafted. Approve it to show it.")}`);
      }
      if (method === "POST" && (m = path.match(/^\/notes\/(\d+)$/))) {
        const n = db.prepare("SELECT * FROM notes WHERE id = ?").get(Number(m[1]));
        if (!n) return notFound(res, user);
        if (form.action === "approve") store.notes.setState(n.id, "published");
        else if (form.action === "hide") store.notes.setState(n.id, "draft");
        else if (form.action === "delete") store.notes.remove(n.id);
        return redirect(res, `/write/${n.entry_id}`);
      }

      if (path === "/types" || path === "/types/") {
        const c = Object.fromEntries(db.prepare("SELECT type, COUNT(*) AS n FROM entries GROUP BY type").all().map((r) => [r.type, r.n]));
        const conf = url.searchParams.get("confirm");
        const t = conf ? store.types.get(conf) : null;
        return send(res, 200, A.typesPage({ types: store.types.list(), themes: store.themes.list(), counts: c, user, csrf, msg,
          error: url.searchParams.get("error") ?? "", confirm: t ? { slug: t.slug, name: t.name, count: c[t.slug] ?? 0 } : null }));
      }
      if (method === "POST" && (path.startsWith("/types/") || path.startsWith("/themes/"))) {
        try {
          if (path === "/types/new") store.types.add(form);
          else if ((m = path.match(/^\/types\/([a-z0-9-]+)\/remove$/))) {
            const r = store.types.remove(m[1], { confirm: form.confirm === "1" });
            if (r.needsConfirm) return redirect(res, `/types/?confirm=${m[1]}`);
            return redirect(res, `/types/?msg=${encodeURIComponent(r.moved ? `Removed; ${r.moved} moved to Uncategorised.` : "Removed.")}`);
          } else if ((m = path.match(/^\/types\/([a-z0-9-]+)$/))) store.types.update(m[1], form);
          else if (path === "/themes/new") store.themes.add(form);
          else if ((m = path.match(/^\/themes\/([a-z0-9-]+)\/remove$/))) store.themes.remove(m[1]);
          else if ((m = path.match(/^\/themes\/([a-z0-9-]+)$/))) store.themes.update(m[1], form);
          else return notFound(res, user);
          return redirect(res, "/types/?msg=Saved.");
        } catch (e) { return redirect(res, `/types/?error=${encodeURIComponent(e.message)}`); }
      }

      if (method === "GET" && (path === "/versions" || path === "/versions/")) {
        const versions = db.prepare("SELECT * FROM versions ORDER BY id DESC").all();
        const targets = {};
        for (const v of versions) {
          const k = `${v.target_kind}:${v.target_id}`;
          if (targets[k]) continue;
          if (v.target_kind === "entry") { const e = store.entries.get(v.target_id); if (e) targets[k] = { title: e.title, href: `/entry/${e.slug}/` }; }
          else { const a = db.prepare("SELECT blog, slug, title FROM archive WHERE id = ?").get(v.target_id); if (a) targets[k] = { title: a.title, href: `/archive/${a.blog}/${a.slug}/` }; }
        }
        const hl = makers ? await makers.health() : {};
        const synStatus = !homeOn ? "SYNESTHESIA is off: it has no key file (BLOG_KEY_FILE)." : !synOn ? "SYNESTHESIA is off: BLOG_SYN is 0. Covers and drafts are on." : !checker.ok ? "SYNESTHESIA is off: the secret patterns file is missing on this machine."
          : `The mind ${hl.mind ? "answers" : "is not answering"} · the easel ${hl.easel ? "answers" : "is not answering"} · the music maker ${hl.music ? "answers" : "is not answering"}.`;
        return send(res, 200, A.versionsPage({ versions, targets, themes: store.themes.list(), user, csrf, msg, synStatus }));
      }
      if (method === "POST" && (m = path.match(/^\/versions\/(\d+)$/))) {
        const id = Number(m[1]);
        if (form.action === "approve") syn.approve(id); else syn.remove(id);
        return redirect(res, `/versions/?msg=${form.action === "approve" ? "Approved." : "Removed."}`);
      }

      if (method === "GET" && (path === "/flagged" || path === "/flagged/")) {
        const posts = db.prepare("SELECT id, blog, slug, title, date, flags, hidden FROM archive WHERE flags != '' ORDER BY blog, date").all();
        const all = Object.fromEntries(db.prepare("SELECT blog, COUNT(*) AS n FROM archive GROUP BY blog").all().map((r) => [r.blog, r.n]));
        return send(res, 200, A.flaggedPage({ posts, user, csrf, msg, isPublic: archivePublic(), counts: all }));
      }
      if (method === "POST" && path === "/flagged/public") { setSetting(db, "archive_public", form.public === "1" ? "1" : "0"); return redirect(res, "/flagged/?msg=Saved."); }
      if (method === "POST" && (m = path.match(/^\/flagged\/(\d+)$/))) {
        db.prepare("UPDATE archive SET hidden = ? WHERE id = ?").run(form.hidden === "1" ? 1 : 0, Number(m[1]));
        return redirect(res, "/flagged/?msg=Saved.");
      }
      return notFound(res, user);
    } catch (e) {
      log(`${method} ${path}: ${e.stack ?? e}`);
      if (!res.headersSent) send(res, e.status ?? 500, V.messagePage({ title: "Something went wrong", text: "It has been noted.", user }));
    }
  };
  handle.coverer = coverer;
  return handle;
}
