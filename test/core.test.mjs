import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.mjs";
import { makeStore } from "../src/store.mjs";
import { md, clean } from "../src/markdown.mjs";
import { makeChecker } from "../src/check.mjs";
import { makeAuth, isHome } from "../src/auth.mjs";
import { importPosts } from "../src/archive.mjs";
import { makeSynesthesia, PER_DAY } from "../src/synesthesia.mjs";
import { voicePrompt } from "../src/voice.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "blog-test-"));
const W = "d" + "emon";   // the word, built, so this file never spells it

function checkerWith(lines = "## SECRETS §9\nzzsecretzz\n") {
  const d = tmp(), f = join(d, "secrets.txt");
  writeFileSync(f, lines);
  return makeChecker({ secretsFile: f });
}

test("the database seeds its types and themes once", () => {
  const db = openDb(":memory:");
  const types = db.prepare("SELECT slug, builtin FROM types ORDER BY ord").all();
  assert.deepEqual(types.map((t) => t.slug), ["psychology", "comp-sci", "daemon", "field-note", "uncategorised"]);
  assert.equal(types.find((t) => t.slug === "uncategorised").builtin, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM themes").get().n, 3);
});

test("removing a type with entries asks first, then moves them to Uncategorised", () => {
  const s = makeStore(openDb(":memory:"));
  const id = s.entries.save({ title: "A loop", body_md: "x", type: "psychology", state: "published" });
  assert.deepEqual(s.types.remove("psychology"), { needsConfirm: true, count: 1 });
  assert.ok(s.types.get("psychology"));
  assert.deepEqual(s.types.remove("psychology", { confirm: true }), { removed: true, moved: 1 });
  assert.equal(s.entries.get(id).type, "uncategorised");
  assert.throws(() => s.types.remove("uncategorised", { confirm: true }), /cannot be removed/);
  assert.deepEqual(s.types.remove("comp-sci"), { removed: true, moved: 0 });
});

test("new types and unique slugs", () => {
  const s = makeStore(openDb(":memory:"));
  assert.equal(s.types.add({ name: "Music", colour: "#112233" }), "music");
  assert.equal(s.types.add({ name: "Music", colour: "#112233" }), "music-2");
  assert.throws(() => s.types.add({ name: "Bad", colour: "red" }), /colour/);
  const a = s.entries.save({ title: "Same", type: "music" }), b = s.entries.save({ title: "Same", type: "music" });
  assert.notEqual(s.entries.get(a).slug, s.entries.get(b).slug);
});

test("hostile HTML never survives", () => {
  const out = md(`<script>alert(1)</script>\n\n[a](javascript:alert(1)) <img src=x onerror="alert(1)">`);
  assert.ok(!/<script/i.test(out) && !/javascript:/i.test(out) && !/onerror/i.test(out), out);
  assert.ok(!/onerror/.test(clean(`<img src="https://x/y.png" onerror="z()">`)));
});

test("the checker names what matched and builds the word itself", () => {
  const c = checkerWith();
  assert.equal(c.ok, true);
  assert.deepEqual(c.check("all clear"), []);
  assert.deepEqual(c.check(`a ${W} in the text`), ["THE OTHER WORD"]);
  assert.deepEqual(c.check("it said ZZSECRETZZ"), ["SECRETS §9"]);
  assert.deepEqual(c.check("to demonstrate it"), []);
  assert.equal(makeChecker({ secretsFile: "/nope" }).ok, false);
});

test("the first password is set from home only, and once", () => {
  assert.ok(isHome("127.0.0.1") && isHome("::ffff:10.0.0.150") && isHome("100.67.234.4") && !isHome("8.8.8.8") && !isHome("100.200.1.1"));
  const a = makeAuth(openDb(":memory:"));
  assert.throws(() => a.setup("author", "long enough pw", "8.8.8.8"), /home/);
  a.setup("author", "long enough pw", "127.0.0.1");
  assert.throws(() => a.setup("author", "another one!!", "127.0.0.1"), /already/);
  assert.equal(a.signIn("author", "wrong password"), null);
  assert.ok(a.signIn("author", "long enough pw"));
});

test("re-importing adds nothing twice and keeps what was hidden", async () => {
  const db = openDb(":memory:"), c = checkerWith();
  const posts = [{ url: "https://x/1", title: "One", date: "2021-08-01T00:00:00Z", slug: "one", html: "<p>one</p>" },
                 { url: "https://x/2", title: "Two", date: "2021-08-02T00:00:00Z", slug: "two", html: `<p>a ${W}</p><img src="data:x" onerror="z()">` }];
  const r1 = await importPosts(db, c, "seeing-sharp", posts, { images: false });
  assert.deepEqual(r1, { added: 2, updated: 0, flagged: 1 });
  db.prepare("UPDATE archive SET hidden = 1 WHERE url = 'https://x/2'").run();
  const r2 = await importPosts(db, c, "seeing-sharp", posts, { images: false });
  assert.deepEqual(r2, { added: 0, updated: 2, flagged: 1 });
  const two = db.prepare("SELECT * FROM archive WHERE url = 'https://x/2'").get();
  assert.equal(two.hidden, 1);
  assert.equal(two.flags, "THE OTHER WORD");
  assert.ok(!/onerror/.test(two.html));
});

function synWith({ makers, checker = checkerWith() } = {}) {
  const db = openDb(":memory:"), s = makeStore(db);
  const id = s.entries.save({ title: "Loops", body_md: "A loop.", type: "psychology", state: "published" });
  const syn = makeSynesthesia({ db, checker, mediaDir: tmp(), source: (k, i) => (k === "entry" && i === id ? { title: "Loops", text: "A loop." } : null),
    makers: makers ?? { retell: async () => "Once upon a time, a loop.", picturePrompt: async () => "a loop", paint: async () => Buffer.from("png"),
      songWords: async () => ({ caption: "folk", lyrics: "la la" }), sing: async () => Buffer.from("flac") } });
  return { db, syn, id };
}

test("the same ask twice is one version; a reader's day has a limit", () => {
  const { syn, id, db } = synWith();
  const a = syn.ask({ targetKind: "entry", targetId: id, kind: "retelling", theme: "thriller", asker: "r1" });
  const b = syn.ask({ targetKind: "entry", targetId: id, kind: "retelling", theme: "thriller", asker: "r2" });
  assert.equal(a.version.id, b.version.id);
  assert.equal(b.queued, false);
  for (let i = 1; i < PER_DAY; i++) db.prepare("UPDATE asks SET n = n + 1 WHERE asker = 'r1'").run();
  assert.throws(() => syn.ask({ targetKind: "entry", targetId: id, kind: "image", asker: "r1" }), /enough/);
});

test("a made version waits for the author and is shown only to whoever asked", async () => {
  const { syn, id } = synWith();
  syn.ask({ targetKind: "entry", targetId: id, kind: "song", asker: "r1" });
  assert.equal(await syn.tick(), "made");
  const [v] = syn.of("entry", id, { asker: "r1" });
  assert.equal(v.state, "waiting");
  assert.equal(syn.of("entry", id, { asker: "r2" }).length, 0);
  assert.equal(syn.of("entry", id, { user: "author" }).length, 1);
  syn.approve(v.id);
  assert.equal(syn.of("entry", id, { asker: "r2" }).length, 1);
});

test("a retelling with the word in it is discarded; no patterns, no asking", async () => {
  const { syn, id } = synWith({ makers: { retell: async () => `a ${W} appears` } });
  syn.ask({ targetKind: "entry", targetId: id, kind: "retelling", theme: "daemons", asker: "r1" });
  assert.equal(await syn.tick(), "failed");
  const v = syn.of("entry", id, { user: "author" })[0];
  assert.equal(v.state, "failed");
  assert.equal(v.text, null);
  const off = synWith({ checker: makeChecker({ secretsFile: "/nope" }) });
  assert.throws(() => off.syn.ask({ targetKind: "entry", targetId: off.id, kind: "image", asker: "r1" }), /resting/);
});

test("a busy machine puts the version back in the queue", async () => {
  const { syn, id } = synWith({ makers: { picturePrompt: async () => "x", paint: async () => { throw new Error("BUSY"); } } });
  syn.ask({ targetKind: "entry", targetId: id, kind: "image", asker: "r1" });
  assert.equal(await syn.tick(), "busy");
  assert.equal(syn.of("entry", id, { user: "a" })[0].state, "queued");
});

test("a daemon's prompt carries its own line and the author's ask", () => {
  const d = { name: "ROVERCUB", types: ["GROWTH"], index: ["Small enough to carry."], said: "I go where I am carried." };
  const p = voicePrompt(d, { prompt: "the walk home" });
  assert.match(p.system, /I go where I am carried\./);
  assert.match(p.user, /the walk home/);
  assert.match(voicePrompt(d, { note: true, entry: { title: "T", body_md: "B" } }).system, /margin note/);
});
