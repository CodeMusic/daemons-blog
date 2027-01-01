// Every article's cover and reading (DAEMONS T-938, T-939): covers made at home without being asked, the archive's at
// night; readings of every article, or of the daemons' own posts only; MADE, where the author approves them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.mjs";
import { makeApp } from "../src/app.mjs";
import { makeChecker } from "../src/check.mjs";
import { makeKeys } from "../src/keys.mjs";
import { makeStore } from "../src/store.mjs";
import { makeSynesthesia } from "../src/synesthesia.mjs";
import { SIZE } from "../src/coverer.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DAEMONS = [{ number: 399, name: "LANGMUSAI", types: ["EMERGENT"], index: ["x"], said: "x" }];
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4000, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 2)]);
const PASSWORD = "a long password";
const NOON = new Date("2027-01-02T17:00:00Z"), TWO_AM = new Date("2027-01-02T07:00:00Z");     // in Toronto

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), "blog-made-")), f = join(dir, "s.txt");
  writeFileSync(f, "## SECRETS §1\nzzsecretzz\n");
  const db = openDb(":memory:"), checker = makeChecker({ secretsFile: f }), store = makeStore(db), keys = makeKeys(db);
  const mind = { picture: "A lighthouse at dusk", described: "A lighthouse on a cliff at dusk.", easel: null }, painted = [], told = [];
  const makers = {
    coverPrompt: async ({ title, text }) => { told.push({ title, text }); return { prompt: mind.picture, alt: mind.described }; },
    paint: async (prompt, seed, size) => { if (mind.easel) throw new Error(mind.easel); painted.push({ prompt, size }); return PNG; },
    chat: async () => "ok", health: async () => ({}),
  };
  const time = { now: NOON };
  const syn = makeSynesthesia({ db, checker, mediaDir: dir, source: () => null, makers: {} });
  const handle = makeApp({ db, publicDir: join(ROOT, "public"), mediaDir: dir, checker, syn, makers, daemons: DAEMONS, clock: () => time.now });
  const server = createServer(handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const W = keys.make({ kind: "writer", voice: "daemon:399" }), R = keys.make({ kind: "reader" });
  const call = async (method, path, key, body) => {
    const r = await fetch(base + path, { method, headers: key ? { authorization: `Bearer ${key}` } : {}, body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const post = (path, form, cookie = "") => fetch(base + path, { method: "POST", headers: { cookie }, body: new URLSearchParams(form), redirect: "manual" });
  await post("/setup", { name: "author", password: PASSWORD });
  const cookie = (await post("/signin", { name: "author", password: PASSWORD })).headers.get("set-cookie").split(";")[0];
  const csrf = (await (await fetch(base + "/names/", { headers: { cookie } })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const me = { page: async (path) => (await fetch(base + path, { headers: { cookie } })).text(),
    post: (path, form) => post(path, { csrf, ...form }, cookie) };
  const archive = (title, date = "2013-07-25", hidden = 0) => Number(db.prepare("INSERT INTO archive (blog, url, slug, title, date, html, flags, hidden) VALUES ('psychologycode', ?, ?, ?, ?, ?, '', ?)")
    .run(`https://example.org/${title}`, title.toLowerCase().replace(/\W+/g, "-"), title, date, `<p>${title}, in the past.</p>`, hidden).lastInsertRowid);
  const mine = async (title, more = {}) => {
    await me.post("/write/new", { title, body_md: `${title}: words.`, type: "comp-sci", voice: "author", action: "publish", ...more });
    return store.entries.all().find((e) => e.title === title);
  };
  return { base, db, store, mind, painted, told, time, server, coverer: handle.coverer, W, R, call, me, archive, mine };
}
const run = (name, f) => test(name, async () => { const b = await boot(); try { await f(b); } finally { b.server.close(); } });
const draft = { title: "A score and a sense", body_md: "Words of a daemon.", type: "comp-sci", sources: [{ title: "The changelog" }] };

run("covers come without asking: what was just published, a daemon's draft, the published posts, and the archive only at night", async (b) => {
  const { call, coverer, W, archive, mine, time, painted, told, base, db } = b;
  const old = archive("A Regained Sense of Balance");
  const own = await mine("Mine");
  const { id } = await call("POST", "/api/drafts", W, draft);
  b.db.prepare("INSERT INTO entries (slug, title, body_md, type, voice, state, created, published, updated) VALUES ('older', 'Older', 'Words.', 'comp-sci', 'author', 'published', 'x', 'x', 'x')").run();
  assert.equal(await coverer.tick(), "made");
  assert.equal(told[0].title, "Mine", "publishing asks for one at once");
  assert.deepEqual(painted[0].size, SIZE);
  assert.equal(await coverer.tick(), "made");
  assert.equal(told[1].title, "A score and a sense", "then a daemon's draft");
  assert.equal(await coverer.tick(), "made");
  assert.equal(told[2].title, "Older", "then any published post without one");
  assert.equal(await coverer.tick(), "idle", "the archive waits for the night");
  time.now = TWO_AM;
  assert.equal(await coverer.tick(), "made");
  assert.equal(told[3].title, "A Regained Sense of Balance");
  assert.match(told[3].text, /in the past/);
  assert.equal(await coverer.tick(), "idle");
  const rows = db.prepare("SELECT entry_id, kind, alt, state FROM covers ORDER BY id").all();
  assert.deepEqual(rows.map((r) => [r.kind, r.entry_id]).filter(([k]) => k === "archive"), [["archive", old]]);
  assert.deepEqual(rows.slice(0, 2).map((r) => [r.entry_id, r.state]), [[own.id, "waiting"], [id, "waiting"]]);
  assert.equal(rows[0].alt, "A lighthouse on a cliff at dusk.");
  // a reader sees none until the author approves it
  assert.doesNotMatch(await (await fetch(`${base}/entry/${own.slug}/`)).text(), /class="cover"/);
});

run("a cover the home model words badly, or an easel that is busy, makes nothing; asking again comes first", async (b) => {
  const { coverer, mind, mine, db, me, store } = b;
  const own = await mine("Mine");
  mind.picture = "zzsecretzz at dusk";
  assert.equal(await coverer.tick(), "failed");
  assert.equal(await coverer.tick(), "idle", "a failed one is not tried again at once");
  mind.picture = "A lighthouse"; mind.easel = "BUSY";
  await me.post(`/write/${own.id}/cover`, { action: "paint" });
  assert.equal(await coverer.tick(), "busy");
  mind.easel = null;
  assert.equal(await coverer.tick(), "made");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM covers").get().n, 1);
  // the author's draft is covered only when asked for
  await me.post("/write/new", { title: "Half done", body_md: "Words.", type: "comp-sci", voice: "author", action: "draft" });
  assert.equal(await coverer.tick(), "idle");
  const half = store.entries.all().find((e) => e.title === "Half done");
  assert.match(await me.page(`/write/${half.id}`), /Paint a cover/);
  await me.post(`/write/${half.id}/cover`, { action: "paint" });
  assert.match(await me.page(`/write/${half.id}`), /being made at home/);
  assert.equal(await coverer.tick(), "made");
});

run("MADE: covers and readings waiting, approved one by one or all at once; then a reader sees the archive's", async (b) => {
  const { coverer, archive, time, me, base, db } = b;
  time.now = TWO_AM;
  archive("One", "2013-01-01"); archive("Two", "2013-02-01"); archive("Hidden", "2013-03-01", 1);
  assert.equal(await coverer.tick(), "made"); assert.equal(await coverer.tick(), "made"); assert.equal(await coverer.tick(), "idle", "a hidden post gets none");
  let page = await me.page("/made/");
  assert.match(page, /Covers waiting for you \(2\)/); assert.match(page, /Approve all 2/); assert.match(page, /0 in the archive/);
  await me.post("/made/all", { what: "covers" });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM covers WHERE state = 'approved'").get().n, 2);
  db.prepare("INSERT INTO settings (key, value) VALUES ('archive_public', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  const text = await (await fetch(`${base}/archive/psychologycode/two/`)).text();
  assert.match(text, /class="cover"/); assert.match(text, /alt="A lighthouse on a cliff at dusk\."/);
  const file = text.match(/src="\/media\/(covers\/archive-[^"]+)"/)[1];
  assert.equal((await fetch(`${base}/media/${file}`)).status, 200);
  // painting another keeps the approved one until the new one is approved
  const c = db.prepare("SELECT * FROM covers WHERE state = 'approved' LIMIT 1").get();
  await me.post(`/made/cover/${c.id}`, { action: "again" });
  assert.equal(await coverer.tick(), "made");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM covers").get().n, 3);
  page = await me.page("/made/");
  assert.match(page, /Covers waiting for you \(1\)/);
  // switched off, nothing is made without asking
  await me.post("/made/settings", { readings_every: "1" });
  archive("Three", "2013-04-01");
  assert.equal(await coverer.tick(), "idle");
});

run("every article is read aloud: what is due, an archive post and the author's own read by a daemon who says so", async (b) => {
  const { call, R, W, archive, mine, me, base, db } = b;
  const old = archive("A Regained Sense of Balance"), own = await mine("Mine");
  const { id } = await call("POST", "/api/drafts", W, draft);
  const due = await call("GET", "/api/readings/due", R);
  assert.equal(due.every, true);
  assert.deepEqual(due.due.map((x) => [x.kind, x.id, x.own]), [["entry", id, true], ["entry", own.id, false], ["archive", old, false]]);
  const words = await call("GET", `/api/aloud/archive/${old}`, R);
  assert.equal(words.by, "the author"); assert.match(words.text, /in the past/);
  assert.equal((await call("PUT", `/api/readings/archive/${old}?mark=${words.mark}&seconds=61`, R, MP3)).status, 400, "it says who read it");
  const put = await call("PUT", `/api/readings/archive/${old}?mark=${words.mark}&seconds=61&by=daemon:399`, R, MP3);
  assert.equal(put.status, 201); assert.equal(put.by, "LANGMUSAI");
  const mineWords = await call("GET", `/api/aloud/entry/${own.id}`, R);
  assert.equal((await call("PUT", `/api/readings/${own.id}?mark=${mineWords.mark}&by=daemon:399`, R, MP3)).status, 201);
  assert.equal((await call("PUT", `/api/readings/${own.id}?mark=stale&by=daemon:399`, R, MP3)).status, 409);
  // a daemon's own post is read by that daemon, whatever is said
  const d = await call("GET", `/api/aloud/entry/${id}`, R);
  assert.equal((await call("PUT", `/api/readings/${id}?mark=${d.mark}`, R, MP3)).status, 201);
  assert.equal((await call("GET", "/api/readings/due", R)).total, 0);
  // waiting for the author: not heard by a reader until approved
  db.prepare("INSERT INTO settings (key, value) VALUES ('archive_public', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  assert.doesNotMatch(await (await fetch(`${base}/archive/psychologycode/a-regained-sense-of-balance/`)).text(), /class="reading"/);
  assert.match(await me.page("/made/"), /Readings waiting for you \(3\)/);
  await me.post("/made/all", { what: "readings" });
  const text = await (await fetch(`${base}/archive/psychologycode/a-regained-sense-of-balance/`)).text();
  assert.match(text, /Read by <b>LANGMUSAI<\/b>/);
  assert.equal((await fetch(`${base}/media/${text.match(/src="\/media\/(readings\/[^"]+)"/)[1]}`)).status, 200);
  assert.match(await (await fetch(`${base}/entry/${own.slug}/`)).text(), /Read by <b>LANGMUSAI<\/b>/);
});

run("kept to the daemons' own posts, the archive and the author's are not read", async (b) => {
  const { call, R, W, archive, mine, me } = b;
  const old = archive("Past"), own = await mine("Mine");
  const { id } = await call("POST", "/api/drafts", W, draft);
  await me.post("/made/settings", { covers_auto: "1" });
  const due = await call("GET", "/api/readings/due", R);
  assert.equal(due.every, false); assert.deepEqual(due.due.map((x) => x.id), [id]);
  assert.equal((await call("GET", `/api/aloud/archive/${old}`, R)).status, 404);
  assert.equal((await call("GET", `/api/aloud/entry/${own.id}`, R)).status, 404);
  assert.equal((await call("GET", `/api/aloud/entry/${id}`, R)).status, 200);
  assert.equal((await call("GET", `/api/aloud/entry/${id}`, W)).status, 403, "the reader's key only");
});
