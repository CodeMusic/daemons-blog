import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.mjs";
import { makeApp } from "../src/app.mjs";
import { makeChecker } from "../src/check.mjs";
import { makeKeys } from "../src/keys.mjs";
import { makeStore } from "../src/store.mjs";
import { makeSynesthesia } from "../src/synesthesia.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DAEMONS = [{ number: 399, name: "LANGMUSAI", types: ["EMERGENT"], index: ["x"], said: "x" }, { number: 7, name: "OTHER", types: ["A"], index: ["x"], said: "x" }];
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4000, 1)]);
const PASSWORD = "a long password";

async function boot({ secrets = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "blog-door-")), f = join(dir, "s.txt");
  if (secrets) writeFileSync(f, "## SECRETS §1\nzzsecretzz\n");
  const db = openDb(":memory:"), checker = makeChecker({ secretsFile: f }), store = makeStore(db), keys = makeKeys(db);
  const syn = makeSynesthesia({ db, checker, mediaDir: dir, source: () => null, makers: {} });
  const server = createServer(makeApp({ db, publicDir: join(ROOT, "public"), mediaDir: dir, checker, syn, makers: null, daemons: DAEMONS }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const W = keys.make({ kind: "writer", voice: "daemon:399" }), O = keys.make({ kind: "writer", voice: "daemon:7" }), R = keys.make({ kind: "reader" });
  const call = async (method, path, key, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  async function desk() {
    const post = (path, form, cookie = "") => fetch(base + path, { method: "POST", headers: { cookie }, body: new URLSearchParams(form), redirect: "manual" });
    await post("/setup", { name: "author", password: PASSWORD });
    const cookie = (await post("/signin", { name: "author", password: PASSWORD })).headers.get("set-cookie").split(";")[0];
    const csrf = (await (await fetch(base + "/names/", { headers: { cookie } })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
    return { cookie, get: (path) => fetch(base + path, { headers: { cookie } }), post: (path, form) => post(path, { csrf, ...form }, cookie) };
  }
  return { base, dir, db, store, keys, server, W, O, R, call, desk };
}
const draft = (more = {}) => ({ title: "Correct, and Open", body_md: "A man stood in a doorway.", type: "comp-sci", ticket: "T-284",
  sources: [{ title: "The changelog", url: "https://example.org/changelog" }], ...more });
const run = (name, f, opts) => test(name, async () => { const b = await boot(opts); try { await f(b); } finally { b.server.close(); } });

run("the door takes a draft in the key's own voice, and nothing it is sent can publish", async ({ base, call, store, W, O, R }) => {
  const d = await call("POST", "/api/drafts", W, draft({ voice: "author" }));
  assert.equal(d.status, 201); assert.equal(d.by, "LANGMUSAI"); assert.equal(d.state, "waiting");
  assert.equal(store.entries.get(d.id).voice, "daemon:399");
  assert.equal(store.entries.get(d.id).state, "draft");
  assert.equal((await fetch(`${base}/entry/correct-and-open/`)).status, 404);
  assert.equal((await call("GET", "/api/posts")).total, 0);
  assert.equal((await call("POST", "/api/drafts", W, draft({ state: "published" }))).status, 400);
  assert.equal((await call("PUT", `/api/drafts/${d.id}`, W, draft({ state: "published" }))).status, 400);
  assert.equal((await call("POST", "/api/drafts", R, draft())).status, 403);
  assert.equal((await call("POST", "/api/drafts", null, draft())).status, 401);
  assert.equal((await call("PUT", `/api/drafts/${d.id}`, O, draft())).status, 404);      // another daemon's
  assert.equal((await call("DELETE", `/api/drafts/${d.id}`, O)).status, 404);
  assert.equal((await call("PATCH", `/api/drafts/${d.id}`, W, {})).status, 405);
});

run("a draft is held to its rules: sources, a real type, clean words", async ({ call, W }) => {
  for (const bad of [{ sources: [] }, { sources: undefined }, { sources: [{ title: "x", url: "javascript:alert(1)" }] }, { type: "no-such" }, { title: " " }, { body_md: "" }, { ticket: "<b>" }])
    assert.equal((await call("POST", "/api/drafts", W, draft(bad))).status, 400, JSON.stringify(bad));
  for (const bad of [{ body_md: "has zzsecretzz" }, { title: "zzsecretzz" }, { sources: [{ title: "zzsecretzz" }] }]) {
    const r = await call("POST", "/api/drafts", W, draft(bad));
    assert.equal(r.status, 422); assert.match(r.error, /SECRET/); assert.doesNotMatch(r.error, /zzsecretzz/);
  }
  assert.equal((await call("POST", "/api/drafts", W, Buffer.from("{nope"))).status, 400);
  assert.equal((await call("POST", "/api/drafts", W, Buffer.from("null"))).status, 400);
});

run("without the secret patterns no draft is taken", async ({ call, W }) => {
  assert.equal((await call("POST", "/api/drafts", W, draft())).status, 503);
}, { secrets: false });

run("three waiting at most; one the author has saved is not counted, and is out of the writer's hands", async ({ call, desk, store, W, O }) => {
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await call("POST", "/api/drafts", W, draft({ title: `One ${i}` }))).id);
  assert.equal((await call("POST", "/api/drafts", W, draft())).status, 429);
  assert.equal((await call("POST", "/api/drafts", O, draft())).status, 201);
  const d = await desk();
  assert.equal((await d.post(`/write/${ids[0]}`, { title: "Mine now", body_md: "changed", type: "daemon", voice: "daemon:399", action: "draft" })).status, 303);
  assert.equal((await call("PUT", `/api/drafts/${ids[0]}`, W, draft())).status, 409);
  assert.equal((await call("DELETE", `/api/drafts/${ids[0]}`, W)).status, 409);
  assert.equal((await call("GET", `/api/drafts/${ids[0]}`, W)).status, 409);
  assert.equal(store.entries.get(ids[0]).body_md, "changed");
  assert.equal((await call("POST", "/api/drafts", W, draft())).status, 201);
  assert.equal((await call("PUT", `/api/drafts/${ids[1]}`, W, draft({ body_md: "better" }))).status, 200);
  assert.equal((await call("DELETE", `/api/drafts/${ids[2]}`, W)).status, 200);
  assert.deepEqual((await call("GET", "/api/drafts", W)).drafts.map((x) => x.state).sort(), ["waiting", "waiting", "with the author"]);
});

run("a post taken down again is still not the writer's", async ({ call, desk, W }) => {
  const { id } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  const f = { title: "T", body_md: "b", type: "daemon", voice: "daemon:399" };
  await d.post(`/write/${id}`, { ...f, action: "publish" }); await d.post(`/write/${id}`, { ...f, action: "unpublish" });
  assert.equal((await call("PUT", `/api/drafts/${id}`, W, draft())).status, 409);
});

run("a key works from home only, and not once revoked; only its hash is kept", async ({ call, db, keys, W }) => {
  assert.equal((await call("GET", "/api/drafts", W, undefined, { "x-forwarded-for": "8.8.8.8" })).status, 401);
  assert.equal((await call("GET", "/api/posts", "blog_writer_nope")).status, 401);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM keys").all()).includes(W.split("_")[2]));
  keys.revoke(keys.list()[0].id);
  assert.equal((await call("GET", "/api/drafts", W)).status, 401);
});

run("the author makes a key at the desk: shown once, never again", async ({ call, desk, base }) => {
  assert.equal((await fetch(base + "/keys/new", { method: "POST", redirect: "manual" })).status, 303);
  const d = await desk(), page = await (await d.post("/keys/new", { kind: "writer", voice: "daemon:399", label: "<i>x" })).text();
  const key = page.match(/blog_writer_[a-f0-9]{48}/)[0];
  assert.equal((await call("GET", "/api/drafts", key)).status, 200);
  const later = await (await d.get("/names/")).text();
  assert.ok(!later.includes(key)); assert.ok(!later.includes("<i>x"));
  assert.equal((await d.post("/keys/new", { kind: "writer", voice: "daemon:1" })).status, 400);
});

run("posts as JSON: the archive opens by key or when public; a hidden post never; nor a draft", async ({ call, db, store, W, base }) => {
  const add = db.prepare("INSERT INTO archive (blog, url, slug, title, date, html, flags, hidden) VALUES ('seeing-sharp', ?, ?, ?, ?, ?, '', ?)");
  add.run("u1", "purple", "Purple is a lie", "2021-01-01", "<p>One &amp; <b>two</b></p><p>Three</p><script>x</script>", 0);
  add.run("u2", "hush", "Hidden purple", "2022-01-01", "<p>quiet</p>", 1);
  store.entries.save({ title: "New purple", body_md: "**hi**", type: "daemon", state: "published" });
  store.entries.save({ title: "Draft purple", body_md: "x", type: "daemon" });
  assert.deepEqual((await call("GET", "/api/posts?find=PURPLE")).posts.map((p) => p.slug), ["new-purple"]);
  assert.equal((await call("GET", "/api/posts/seeing-sharp/purple")).status, 404);
  const all = await call("GET", "/api/posts?find=purple", W);
  assert.deepEqual(all.posts.map((p) => p.slug), ["new-purple", "purple"]);
  assert.equal((await call("GET", "/api/posts/seeing-sharp/purple", W)).text, "One & two\n\nThree");
  db.prepare("INSERT INTO settings (key, value) VALUES ('archive_public', '1')").run();
  assert.equal((await call("GET", "/api/posts?blog=seeing-sharp")).total, 1);
  for (const key of [null, W]) assert.equal((await call("GET", "/api/posts/seeing-sharp/hush", key)).status, 404);
  assert.equal((await call("GET", "/api/posts/blog/draft-purple", W)).status, 404);
  assert.equal((await call("GET", "/api/posts?blog=nope")).status, 400);
  assert.equal((await call("GET", "/api/posts?page=-4")).page, 1);
  assert.equal((await fetch(base + "/api/posts")).headers.get("cache-control"), "no-store");
});

run("a reading: brought by the reader, heard by the author, public with the post, silent once a word changes", async ({ base, dir, call, desk, W, R }) => {
  const { id, mark } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  const words = await call("GET", `/api/drafts/${id}`, R);
  assert.equal(words.mark, mark); assert.equal(words.voice, "daemon:399");
  const bring = (m, bytes = MP3, key = R) => call("PUT", `/api/readings/${id}?mark=${m}&seconds=155`, key, bytes);
  assert.equal((await bring("0000")).status, 409);
  assert.equal((await bring(mark, MP3, W)).status, 403);
  assert.equal((await bring(mark, Buffer.alloc(4000))).status, 415);
  assert.equal((await bring(mark)).status, 201);
  assert.equal((await bring(mark)).status, 201);                                          // again: the first gives way
  assert.equal(readdirSync(join(dir, "readings")).length, 1);
  const page = await (await d.get(`/write/${id}`)).text();
  assert.match(page, /Read by <b>LANGMUSAI<\/b>/); assert.match(page, /2:35/); assert.match(page, /example\.org\/changelog/);
  const src = page.match(/src="(\/media\/readings\/[^"]+)"/)[1], reading = page.match(/name="reading" value="(\d+)"/)[1];
  assert.equal((await fetch(base + src)).status, 404);
  assert.equal((await d.get(src)).status, 200);
  const f = { title: "Correct, and Open", body_md: "A man stood in a doorway.\r\n", type: "daemon", voice: "daemon:399" };    // as a browser sends it
  assert.equal((await d.post(`/write/${id}`, { ...f, anyway: "publish", reading })).status, 303);
  const post = async () => (await fetch(`${base}/entry/correct-and-open/`)).text();
  assert.match(await post(), /Read by <b>LANGMUSAI/);
  assert.doesNotMatch(await post(), /example\.org/);                                      // the sources are the author's
  assert.equal((await fetch(base + src)).status, 200);
  const piece = await fetch(base + src, { headers: { range: "bytes=0-1" } });
  assert.equal(piece.status, 206); assert.equal(piece.headers.get("content-range"), `bytes 0-1/${MP3.length}`); assert.equal(await piece.text(), "ID");
  assert.equal((await fetch(base + src, { headers: { range: "bytes=-4" } })).headers.get("content-length"), "4");
  assert.equal((await fetch(base + src, { headers: { range: "bytes=99999-" } })).status, 416);
  await d.post(`/write/${id}`, { ...f, body_md: "A man stood in two doorways.", action: "draft" });
  assert.doesNotMatch(await post(), /Read by/);
  assert.equal((await fetch(base + src)).status, 404);
  assert.equal((await bring(mark)).status, 409);
  const next = (await call("GET", "/api/posts/blog/correct-and-open")).mark;
  assert.equal((await bring(next)).status, 201);
  assert.doesNotMatch(await post(), /Read by/);                                           // a public post's new reading waits
  const again = (await (await d.get(`/write/${id}`)).text()).match(/name="reading" value="(\d+)"/)[1];
  await d.post(`/write/${id}/reading`, { action: "approve", reading: again });
  assert.match(await post(), /Read by <b>LANGMUSAI/);
});

run("publishing approves only the reading the author could hear", async ({ base, call, desk, W, R }) => {
  const { id, mark } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  await d.get(`/write/${id}`);                                                            // open, no reading yet
  await call("PUT", `/api/readings/${id}?mark=${mark}`, R, MP3);
  await d.post(`/write/${id}`, { title: draft().title, body_md: draft().body_md, type: "daemon", voice: "daemon:399", action: "publish" });
  assert.doesNotMatch(await (await fetch(`${base}/entry/correct-and-open/`)).text(), /Read by/);
});

run("a reader's key reads what a daemon wrote, never the author's own drafts", async ({ call, store, R }) => {
  const own = store.entries.save({ title: "Mine", body_md: "private", type: "daemon" });
  const helped = store.entries.save({ title: "Theirs, unfinished", body_md: "private", type: "daemon", voice: "daemon:7" });
  const pub = store.entries.save({ title: "Out", body_md: "x", type: "daemon", state: "published" });
  for (const id of [own, helped, pub, 999]) assert.equal((await call("GET", `/api/drafts/${id}`, R)).status, 404);
});

run("nothing of a deleted entry reaches the next one given its number", async ({ dir, call, desk, store, W, R }) => {
  const { id, mark } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  await call("PUT", `/api/readings/${id}?mark=${mark}`, R, MP3);
  await d.post(`/write/${id}/delete`, {});
  assert.equal(readdirSync(join(dir, "readings")).length, 0);
  assert.equal(store.pieces.get(id), null);
  assert.equal(store.entries.save({ title: draft().title, body_md: draft().body_md, type: "daemon", voice: "daemon:399" }), id + 1);   // a number is never given twice
  const song = store.entries.save({ title: "Sung", type: "daemon", state: "published" });
  mkdirSync(join(dir, "versions")); writeFileSync(join(dir, "versions", "s.mp3"), "x");
  store.db.prepare("INSERT INTO versions (target_kind, target_id, kind, theme, state, file, asker, created) VALUES ('entry', ?, 'song', '', 'approved', 'versions/s.mp3', 'a', 'now')").run(song);
  await d.post(`/write/${song}/delete`, {});
  assert.ok(!existsSync(join(dir, "versions", "s.mp3")));
});

run("a draft withdrawn while the author has it open: their words are kept, and never land on another", async ({ call, desk, store, W }) => {
  const { id } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  await call("DELETE", `/api/drafts/${id}`, W);
  const next = await call("POST", "/api/drafts", W, draft({ title: "Another" }));
  const page = await (await d.post(`/write/${id}`, { title: "Mine", body_md: "typed for an hour", type: "daemon", voice: "author", action: "draft" })).text();
  assert.match(page, /typed for an hour/); assert.match(page, /action="\/write\/new"/);
  assert.equal(store.entries.get(next.id).title, "Another");
});

run("a margin note makes a draft the author's; their unpublished title is not told to any key", async ({ call, desk, W, R }) => {
  const { id } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  await d.post(`/write/${id}/note`, { voice: "daemon:7", body_md: "a note", action: "save" });
  assert.equal((await call("DELETE", `/api/drafts/${id}`, W)).status, 409);
  await d.post(`/write/${id}`, { title: "Private title", body_md: "x", type: "daemon", voice: "author", action: "draft" });
  for (const key of [W, R]) assert.doesNotMatch(JSON.stringify(await call("GET", "/api/drafts", key)), /Private title/);
  assert.equal((await call("GET", "/api/drafts", R)).drafts.length, 0);
});

run("removing a second take leaves the approved one; a file with an odd letter is not there", async ({ base, call, desk, W, R }) => {
  const { id, mark } = await call("POST", "/api/drafts", W, draft()), d = await desk();
  const bring = () => call("PUT", `/api/readings/${id}?mark=${mark}`, R, MP3);
  const shown = async () => (await (await d.get(`/write/${id}`)).text()).match(/name="reading" value="(\d+)"/)[1];
  await bring();
  await d.post(`/write/${id}`, { ...draft(), sources: "", voice: "daemon:399", anyway: "publish", reading: await shown() });
  await bring();
  await d.post(`/write/${id}/reading`, { action: "remove", reading: await shown() });
  const page = await (await fetch(`${base}/entry/correct-and-open/`)).text();
  assert.match(page, /Read by/);
  const src = page.match(/src="(\/media\/readings\/[^"]+)"/)[1];
  assert.equal((await fetch(base + src.replace("readings", "reading%C5%BF"))).status, 404);
});

run("publishing is checked for the author too, who may go ahead", async ({ base, desk, store }) => {
  const d = await desk(), f = { title: "Loud", body_md: "has zzsecretzz", type: "daemon", voice: "author" };
  let r = await d.post("/write/new", { ...f, action: "publish" });
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /Not published[\s\S]*SECRET/); assert.match(page, /action="\/write\/new"/); assert.match(page, /name="anyway" value="publish"/);
  assert.equal(store.entries.all().length, 0);
  assert.equal((await d.post("/write/new", { ...f, action: "draft" })).status, 303);
  assert.equal((await d.post("/write/1", { ...f, anyway: "publish" })).status, 303);
  assert.equal((await fetch(base + "/entry/loud/")).status, 200);
  r = await d.post("/write/1", { ...f, body_md: "still zzsecretzz", action: "draft" });     // saving a public post publishes the change
  assert.match(await r.text(), /name="anyway" value="draft"/);
  assert.equal((await d.post("/write/1", { ...f, body_md: "still zzsecretzz", anyway: "draft" })).status, 303);
  assert.equal(store.entries.get(1).state, "published");
});
