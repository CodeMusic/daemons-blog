// THE BLOG: DAEMONS' blog. One process: the pages, the author's desk, SYNESTHESIA's worker, and the one that makes covers.
//   node server.mjs                     http://localhost:4785
// Environment: PORT (4785), HOST (0.0.0.0), BLOG_DATA (./data: the database, media, daemons.json),
// BLOG_SECRETS (DAEMONS' docs/private/secrets_patterns.txt), BLOG_PERSONAL ($BLOG_DATA/personal_patterns.txt),
// BLOG_KEY_FILE (an env file with LITELLM_MASTER_KEY=), BLOG_LLM, BLOG_MODEL, BLOG_COMFY, BLOG_DOOR, BLOG_SYN=0 to keep the worker off.
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./src/db.mjs";
import { makeApp } from "./src/app.mjs";
import { makeChecker } from "./src/check.mjs";
import { makeMakers, readKey } from "./src/makers.mjs";
import { makeSynesthesia } from "./src/synesthesia.mjs";
import { makeStore } from "./src/store.mjs";
import { excerpt } from "./src/markdown.mjs";
import { loadDaemons } from "./src/voice.mjs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const env = process.env;
const DATA = resolve(env.BLOG_DATA ?? join(ROOT, "data"));
const MEDIA = join(DATA, "media");
mkdirSync(MEDIA, { recursive: true });
const log = (s) => console.log(`${new Date().toISOString()} ${s}`);

const db = openDb(join(DATA, "blog.db"));
const checker = makeChecker({ secretsFile: env.BLOG_SECRETS ?? resolve(ROOT, "../DAEMONS/docs/private/secrets_patterns.txt"),
  personalFile: env.BLOG_PERSONAL ?? join(DATA, "personal_patterns.txt") });
const key = readKey(env.BLOG_KEY_FILE), homeOn = Boolean(key), synOn = env.BLOG_SYN !== "0" && homeOn;
const makers = makeMakers({ llm: env.BLOG_LLM, model: env.BLOG_MODEL, comfy: env.BLOG_COMFY, door: env.BLOG_DOOR,
  key });
const store = makeStore(db);
const source = (kind, id) => {
  if (kind === "entry") { const e = store.entries.get(id); return e && e.state === "published" ? { title: e.title, text: e.body_md } : null; }
  const a = db.prepare("SELECT * FROM archive WHERE id = ? AND hidden = 0").get(id);
  return a ? { title: a.title, text: excerpt(a.html, 20000) } : null;
};
const syn = makeSynesthesia({ db, checker, makers, mediaDir: MEDIA, source, log });
const daemons = loadDaemons(join(DATA, "daemons.json"));
const handle = makeApp({ db, publicDir: join(ROOT, "public"), mediaDir: MEDIA, checker, syn, makers, daemons, synOn, homeOn, log });

const port = Number(env.PORT ?? 4785), host = env.HOST ?? "0.0.0.0";
createServer(handle).listen(port, host, () => {
  log(`THE BLOG on http://${host}:${port} (data ${DATA}; ${daemons.length} daemons; secrets ${checker.ok ? "loaded" : "MISSING: SYNESTHESIA off"})`);
  log(homeOn ? `the home machines are on: covers and drafts; SYNESTHESIA ${synOn ? "on" : "off"}` : "no key file (BLOG_KEY_FILE): no covers, no drafts, no SYNESTHESIA");
  if (synOn) syn.start();
  if (homeOn) handle.coverer.start();      // covers need the key, and not SYNESTHESIA, which readers see
});
