import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../src/db.mjs";
import { makeApp } from "../src/app.mjs";
import { makeChecker } from "../src/check.mjs";
import { makeStore } from "../src/store.mjs";
import { makeSynesthesia } from "../src/synesthesia.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

async function boot(opts = {}) {
  const d = mkdtempSync(join(tmpdir(), "blog-http-")), f = join(d, "s.txt");
  writeFileSync(f, "## SECRETS §1\nzzz\n");
  const db = openDb(":memory:"), checker = makeChecker({ secretsFile: f });
  const store = makeStore(db);
  store.entries.save({ title: "Published one", body_md: "Hello **there**", type: "psychology", state: "published" });
  store.entries.save({ title: "Secret draft", body_md: "x", type: "psychology" });
  const syn = makeSynesthesia({ db, checker, mediaDir: d, source: () => ({ title: "t", text: "t" }), makers: {} });
  const app = makeApp({ db, publicDir: join(ROOT, "public"), mediaDir: d, checker, syn, makers: null, daemons: [], ...opts });
  const server = createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, server, db, dir: d };
}

test("public pages, drafts hidden, archive private until released, the desk needs signing in", async () => {
  const { base, server, db } = await boot();
  try {
    const home = await (await fetch(base + "/")).text();
    assert.match(home, /Published one/);
    assert.doesNotMatch(home, /Secret draft/);
    assert.equal((await fetch(base + "/entry/secret-draft/")).status, 404);
    const entry = await fetch(base + "/entry/published-one/");
    assert.equal(entry.status, 200);
    assert.match(await entry.text(), /<strong>there<\/strong>[\s\S]*SYNESTHESIA/);
    assert.equal((await fetch(base + "/archive/")).status, 404);
    db.prepare("INSERT INTO settings (key, value) VALUES ('archive_public', '1')").run();
    assert.match(await (await fetch(base + "/archive/")).text(), /class="past"/);
    const w = await fetch(base + "/write/", { redirect: "manual" });
    assert.equal(w.status, 303);
    assert.equal(w.headers.get("location"), "/signin");
    const proxied = await fetch(base + "/setup", { headers: { "x-forwarded-for": "8.8.8.8" } });
    assert.equal(proxied.status, 403);
    assert.equal((await fetch(base + "/css/../server.mjs")).status, 404);
    assert.match(await (await fetch(base + "/feed.xml")).text(), /<rss/);
  } finally { server.close(); }
});

test("signed in: a POST without its CSRF token is refused", async () => {
  const { base, server } = await boot();
  try {
    let r = await fetch(base + "/setup", { method: "POST", body: new URLSearchParams({ name: "author", password: "a long password" }), redirect: "manual" });
    assert.equal(r.status, 303);
    r = await fetch(base + "/signin", { method: "POST", body: new URLSearchParams({ name: "author", password: "a long password" }), redirect: "manual" });
    const cookie = r.headers.get("set-cookie").split(";")[0];
    r = await fetch(base + "/types/new", { method: "POST", headers: { cookie }, body: new URLSearchParams({ name: "Music" }), redirect: "manual" });
    assert.equal(r.status, 403);
    const page = await (await fetch(base + "/types/", { headers: { cookie } })).text();
    const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)[1];
    r = await fetch(base + "/types/new", { method: "POST", headers: { cookie }, body: new URLSearchParams({ csrf, name: "Music", colour: "#123456" }), redirect: "manual" });
    assert.equal(r.status, 303);
    assert.match(await (await fetch(base + "/types/", { headers: { cookie } })).text(), /value="Music"/);
  } finally { server.close(); }
});

test("the archive, while private, leaks nothing: not its pictures, not a version asked of it or already made", async () => {
  const { base, server, db, dir } = await boot();
  try {
    mkdirSync(join(dir, "archive", "seeing-sharp"), { recursive: true });
    mkdirSync(join(dir, "versions"), { recursive: true });
    writeFileSync(join(dir, "archive", "seeing-sharp", "a.png"), "x");
    writeFileSync(join(dir, "versions", "v.png"), "x");
    db.prepare("INSERT INTO archive (blog, url, slug, title, date, html, flags) VALUES ('seeing-sharp', 'u', 's', 'T', '2021-01-01', 'x', '')").run();
    db.prepare("INSERT INTO versions (target_kind, target_id, kind, theme, state, file, asker, created) VALUES ('archive', 1, 'image', '', 'approved', 'versions/v.png', 'a', 'now')").run();
    const ask = () => fetch(base + "/api/ask", { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ target: "archive", id: "1", kind: "song" }) });
    assert.equal((await fetch(base + "/media/archive/seeing-sharp/a.png")).status, 404);
    assert.equal((await fetch(base + "/media/%61rchive/seeing-sharp/a.png")).status, 404);
    assert.equal((await fetch(base + "/media/.//archive/seeing-sharp/a.png")).status, 404);
    assert.equal((await fetch(base + "/media/ARCHIVE/seeing-sharp/a.png")).status, 404);
    assert.equal((await fetch(base + "/media/versions/v.png")).status, 404);
    assert.equal((await fetch(base + "/media/.//versions/v.png")).status, 404);
    assert.equal((await fetch(base + "/api/version/1")).status, 404);
    assert.equal((await ask()).status, 400);
    db.prepare("INSERT INTO settings (key, value) VALUES ('archive_public', '1')").run();
    assert.equal((await fetch(base + "/media/archive/seeing-sharp/a.png")).status, 200);
    assert.equal((await fetch(base + "/media/versions/v.png")).status, 200);
    assert.equal((await ask()).status, 200);
    db.prepare("UPDATE archive SET hidden = 1").run();
    assert.equal((await fetch(base + "/media/versions/v.png")).status, 404);
  } finally { server.close(); }
});

test("a malformed address or cookie is answered, never a crash", async () => {
  const { base, server } = await boot();
  try {
    assert.equal((await fetch(base + "/%zz")).status, 400);
    assert.equal((await fetch(base + "/", { headers: { cookie: "blog_session=%zz" } })).status, 200);
    assert.equal((await fetch(base + "/")).status, 200);
  } finally { server.close(); }
});

test("the feed's links go to the address it was asked at; wrong passwords are slowed", async () => {
  const { base, server } = await boot();
  try {
    assert.ok((await (await fetch(base + "/feed.xml")).text()).includes(`<link>${base}/entry/published-one/</link>`));
    await fetch(base + "/setup", { method: "POST", body: new URLSearchParams({ name: "author", password: "a long password" }), redirect: "manual" });
    const go = (password) => fetch(base + "/signin", { method: "POST", body: new URLSearchParams({ name: "author", password }), redirect: "manual" });
    for (let i = 0; i < 10; i++) assert.equal((await go("wrong")).status, 401);
    assert.equal((await go("a long password")).status, 429);
  } finally { server.close(); }
});

test("without a key, no reader is offered SYNESTHESIA, and an ask is refused", async () => {
  const { base, server } = await boot({ synOn: false });
  try {
    assert.doesNotMatch(await (await fetch(base + "/entry/published-one/")).text(), /Hear it/);
    const r = await fetch(base + "/api/ask", { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ target: "entry", id: "1", kind: "song" }) });
    assert.equal(r.status, 400);
  } finally { server.close(); }
});

test("the name on entries and the name that signs in are two things", async () => {
  const { base, server } = await boot();
  try {
    const post = (path, body, cookie = "") => fetch(base + path, { method: "POST", headers: { cookie }, body: new URLSearchParams(body), redirect: "manual" });
    const password = "a long password";
    await post("/setup", { name: "Ada Lovelace", password });
    const cookie = (await post("/signin", { name: "ada lovelace", password })).headers.get("set-cookie").split(";")[0];
    assert.match(await (await fetch(base + "/entry/published-one/")).text(), /by the author/);
    assert.equal((await fetch(base + "/names/", { redirect: "manual" })).status, 303);
    const csrf = (await (await fetch(base + "/names/", { headers: { cookie } })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
    assert.equal((await post("/names/", { csrf, login: " ", pen: "x" }, cookie)).status, 400);
    assert.equal((await post("/names/", { csrf, login: "ada", pen: "Ada <Lovelace>" }, cookie)).status, 303);
    assert.match(await (await fetch(base + "/entry/published-one/")).text(), /by Ada &lt;Lovelace&gt;/);
    assert.equal((await fetch(base + "/write/", { headers: { cookie }, redirect: "manual" })).status, 200);   // still signed in
    for (const name of ["ada", "Ada", "ada <lovelace>"]) assert.equal((await post("/signin", { name, password })).status, 303);
    assert.equal((await post("/signin", { name: "ada lovelace", password })).status, 401);
    assert.equal((await post("/signin", { name: "ada", password: "wrong" })).status, 401);
  } finally { server.close(); }
});
