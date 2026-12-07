// THE ARCHIVE's import: the author's earlier blogs, as they were written. Each post keeps its date, title and where it
// first stood; its HTML is cleaned for safety and nothing else; its images are copied in so they outlive WordPress.
// Re-running adds nothing twice and keeps what the author hid. Each post is checked, and anything that matched is
// flagged for the author (shown as written unless they hide it).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean, md } from "./markdown.mjs";
import { slugify } from "./store.mjs";

export const SOURCES = {
  "seeing-sharp": { kind: "wordpress", site: "seeingsharpca.wordpress.com" },
  "neural-crossroads": { kind: "wordpress", site: "neuralcrossroads.wordpress.com" },
  "psychologycode": { kind: "folder" },
};

export function decodeEntities(s) {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };
  return String(s ?? "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
    return named[e.toLowerCase()] ?? all;
  });
}

/** Every post of a WordPress.com site, through its public API, oldest last. */
export async function fromWordpress(site, f = fetch) {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const r = await f(`https://public-api.wordpress.com/rest/v1.1/sites/${site}/posts/?number=100&page=${page}&order_by=date&fields=URL,title,date,slug,content`);
    if (!r.ok) throw new Error(`${site}: ${r.status}`);
    const j = await r.json();
    for (const p of j.posts ?? []) out.push({ url: p.URL, title: decodeEntities(p.title), date: new Date(p.date).toISOString(), slug: p.slug, html: p.content });
    if ((j.posts ?? []).length < 100) break;
  }
  return out;
}

/** PsychologyCode, recovered into DAEMONS' docs/archive/psychologycode/: "# title", "**PsychologyCode** — date", "Original: <url>", then the post. */
export function fromPsychologyCode(dir) {
  return readdirSync(dir).filter((f) => /^\d\d-.*\.md$/.test(f)).sort().map((f) => {
    const text = readFileSync(join(dir, f), "utf8");
    const title = (text.match(/^# (.+)$/m)?.[1] ?? f).trim();
    const date = text.match(/—\s*(\d{4}-\d{2}-\d{2})/)?.[1] ?? "2013-07-01";
    const url = text.match(/^Original:\s*<([^>]+)>/m)?.[1] ?? `http://www.psychologycode.com/${f.replace(/^\d\d-|\.md$/g, "")}/`;
    const body = text.split(/^---\s*$/m).slice(1).join("---").trim();
    return { url, title, date: new Date(`${date}T12:00:00Z`).toISOString(), slug: slugify(f.replace(/^\d\d-|\.md$/g, "")), html: md(body) };
  });
}

/** Copy each http(s) image into the media folder and point the post at it; an image that cannot be fetched keeps its URL. */
export async function localiseImages(html, { blog, mediaDir, f = fetch, log = () => {} }) {
  const srcs = [...new Set([...html.matchAll(/<img[^>]+src="(https?:[^"]+)"/g)].map((m) => m[1]))];
  let out = html;
  for (const src of srcs) {
    const raw = decodeEntities(src);
    const ext = (raw.split("?")[0].match(/\.(png|jpe?g|gif|webp)$/i)?.[1] ?? "jpg").toLowerCase();
    const name = `archive/${blog}/${createHash("sha1").update(raw).digest("hex").slice(0, 16)}.${ext}`;
    const file = join(mediaDir, name);
    if (!existsSync(file)) {
      try {
        const r = await f(raw, { signal: AbortSignal.timeout(30_000) });
        const buf = Buffer.from(await r.arrayBuffer());
        if (!r.ok || buf.length > 15 << 20 || !/^image\//.test(r.headers.get("content-type") ?? "")) throw new Error(`${r.status}`);
        mkdirSync(join(mediaDir, "archive", blog), { recursive: true });
        writeFileSync(file, buf);
      } catch (e) { log(`  image kept as a link (${e.message}): ${raw}`); continue; }
    }
    out = out.split(`src="${src}"`).join(`src="/media/${name}"`);
  }
  return out;
}

/** Upsert the posts of one blog. Returns {added, updated, flagged}. */
export async function importPosts(db, checker, blog, posts, { mediaDir, f = fetch, log = () => {}, images = true } = {}) {
  const had = db.prepare("SELECT id, hidden FROM archive WHERE url = ?");
  const ins = db.prepare("INSERT INTO archive (blog, url, slug, title, date, html, flags) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const upd = db.prepare("UPDATE archive SET title = ?, date = ?, html = ?, flags = ? WHERE id = ?");
  const taken = db.prepare("SELECT 1 FROM archive WHERE blog = ? AND slug = ?");
  let added = 0, updated = 0, flagged = 0;
  for (const p of posts) {
    let html = clean(p.html);
    if (images && mediaDir) html = await localiseImages(html, { blog, mediaDir, f, log });
    const flags = checker.check(`${p.title}\n${html.replace(/<[^>]+>/g, " ")}`).join(", ");
    if (flags) flagged++;
    const row = had.get(p.url);
    if (row) { upd.run(p.title, p.date, html, flags, row.id); updated++; continue; }
    let slug = slugify(p.slug || p.title), n = 2;
    while (taken.get(blog, slug)) slug = `${slugify(p.slug || p.title)}-${n++}`;
    ins.run(blog, p.url, slug, p.title, p.date, html, flags);
    added++;
  }
  return { added, updated, flagged };
}
