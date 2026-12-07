#!/usr/bin/env node
// Bring the author's earlier blogs into THE ARCHIVE: Seeing Sharp and Neural Crossroads through WordPress's public API,
// PsychologyCode from DAEMONS' docs/archive/psychologycode/. Safe to run again: new posts are added, nothing twice,
// and what the author hid stays hidden. Images are copied in.
//   node tools/import_archive.mjs [seeing-sharp|neural-crossroads|psychologycode ...]
// Environment: BLOG_DATA (./data), DAEMONS (../DAEMONS), BLOG_SECRETS, BLOG_PERSONAL (as the server).
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { openDb } from "../src/db.mjs";
import { makeChecker } from "../src/check.mjs";
import { SOURCES, fromWordpress, fromPsychologyCode, importPosts } from "../src/archive.mjs";

const env = process.env;
const DATA = resolve(env.BLOG_DATA ?? "data"), MEDIA = join(DATA, "media");
const DAEMONS = resolve(env.DAEMONS ?? "../DAEMONS");
mkdirSync(MEDIA, { recursive: true });
const db = openDb(join(DATA, "blog.db"));
const checker = makeChecker({ secretsFile: env.BLOG_SECRETS ?? join(DAEMONS, "docs/private/secrets_patterns.txt"),
  personalFile: env.BLOG_PERSONAL ?? join(DATA, "personal_patterns.txt") });
if (!checker.ok) console.log("note: no secret patterns file -- posts are checked only for the word; run again where the patterns are.");
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SOURCES);
for (const blog of wanted) {
  const s = SOURCES[blog];
  if (!s) { console.error(`no blog ${blog}`); process.exit(1); }
  const posts = s.kind === "wordpress" ? await fromWordpress(s.site) : fromPsychologyCode(join(DAEMONS, "docs/archive/psychologycode"));
  const r = await importPosts(db, checker, blog, posts, { mediaDir: MEDIA, log: console.log });
  console.log(`${blog}: ${posts.length} posts -- ${r.added} added, ${r.updated} updated, ${r.flagged} flagged`);
}
