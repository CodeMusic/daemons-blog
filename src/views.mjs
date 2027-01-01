// Every page, as HTML strings. Every word a reader sees is DRAFT until the author approves it.
import { escapeHtml as h, excerpt, md } from "./markdown.mjs";

export const BLOGS = {
  "neural-crossroads": { name: "Neural Crossroads", years: "2011–2012", home: "https://neuralcrossroads.wordpress.com/",
    blurb: "The first blog: code as a way to talk about the mind." },
  "psychologycode": { name: "PsychologyCode", years: "2013–2014", home: "https://web.archive.org/web/2016/http://www.psychologycode.com/",
    blurb: "Where computer science meets psychology. Lost, and recovered from the Internet Archive." },
  "seeing-sharp": { name: "Seeing Sharp", years: "2021–2026", home: "https://seeingsharpca.wordpress.com/",
    blurb: "Feedback loops, awareness, and the models that grew into DAEMONS." },
};

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Toronto" }) : "");

// the name on the author's entries: "the author" until they give one on /names/
let pen = "";
export const setPen = (name) => { pen = name || ""; };

export function voiceName(voice, daemons) {
  if (!voice || voice === "author") return pen || "the author";
  const n = Number(String(voice).replace(/^daemon:/, ""));
  return daemons.find((d) => d.number === n)?.name ?? "a daemon";
}
const voiceLabel = (voice, daemons) => voice && voice !== "author"
  ? `<span class="voice daemon">in the voice of <b>${h(voiceName(voice, daemons))}</b></span>`
  : `<span class="voice author">by ${h(pen || "the author")}</span>`;

export function layout({ title, body, past = false, user = null, nav = "", description = "" }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title ? `${title} · THE BLOG` : "THE BLOG · DAEMONS")}</title>
${description ? `<meta name="description" content="${h(description)}">` : ""}
<link rel="stylesheet" href="/css/blog.css"><link rel="alternate" type="application/rss+xml" href="/feed.xml" title="THE BLOG">
<script src="/js/blog.js" defer></script></head>
<body class="${past ? "past" : "present"}">
<header class="bar greyable"><div class="wrap">
  <a class="brand" href="/"><span class="dot"></span>THE BLOG</a>
  <nav class="nav">
    <a href="/" ${nav === "home" ? 'aria-current="page"' : ""}>NEW</a>
    <a href="/archive/" ${nav === "archive" ? 'aria-current="page"' : ""}>ARCHIVE</a>
    ${user ? `<a href="/desk/" ${nav === "desk" ? 'aria-current="page"' : ""}>DESK</a><a href="/made/" ${nav === "made" ? 'aria-current="page"' : ""}>MADE</a><a href="/write/" ${nav === "write" ? 'aria-current="page"' : ""}>WRITE</a><a href="/types/" ${nav === "types" ? 'aria-current="page"' : ""}>TYPES</a><a href="/versions/" ${nav === "versions" ? 'aria-current="page"' : ""}>VERSIONS</a><a href="/names/" ${nav === "names" ? 'aria-current="page"' : ""}>NAMES</a>` : ""}
  </nav>
</div></header>
<main class="wrap">${body}</main>
<footer class="foot greyable"><div class="wrap">
  <span>THE BLOG is DAEMONS' (said <i>DAY-mons</i>). <a href="https://daemons.codemusic.ca/">The front door</a> · <a href="/feed.xml">RSS</a>
  ${user ? ` · <a href="/signout">sign out</a>` : ` · <a href="/signin">sign in</a>`}</span>
  <span class="draft">DRAFT — every word until the author approves it</span>
</div></footer></body></html>`;
}

const typeChip = (t) => t ? `<a class="chip" href="/type/${h(t.slug)}/" style="--c:${h(t.colour)}">${h(t.name)}</a>` : "";

const coverImg = (c, cls) => (c ? `<img class="${cls}" src="/media/${h(c.file)}" alt="${h(c.alt)}">` : "");

function card(e, types, daemons, covers = null) {
  const t = types.find((x) => x.slug === e.type);
  return `<article class="card" style="--c:${h(t?.colour ?? "#888")}">${coverImg(covers?.current(e), "card-cover")}
  <div class="meta">${typeChip(t)} ${voiceLabel(e.voice, daemons)} <time>${h(fmtDate(e.published))}</time></div>
  <h2><a href="/entry/${h(e.slug)}/">${h(e.title)}</a></h2>
  <p>${h(excerpt(e.body_md))}</p></article>`;
}

export function homePage({ entries, types, daemons, user, archiveCount, covers }) {
  const chips = types.filter((t) => !t.builtin || entries.some((e) => e.type === t.slug)).map(typeChip).join(" ");
  return layout({ title: "", nav: "home", user, description: "Entries in two voices: the author's and a daemon's.", body: `
<section class="hero"><h1>THE BLOG</h1>
<p class="lede">Entries in two voices: the author's, and a daemon's. Any of them can be heard as a song, seen as an image,
or told again as another kind of story.${archiveCount ? ` The <a href="/archive/">archive</a> keeps ${archiveCount} posts from fifteen years, in grey.` : ""}</p>
<div class="chips">${chips}</div></section>
<section class="cards">${entries.length ? entries.map((e) => card(e, types, daemons, covers)).join("") : `<p class="empty">Nothing published yet.</p>`}</section>` });
}

export function typePage({ type, entries, types, daemons, user, covers }) {
  return layout({ title: type.name, user, body: `
<section class="hero small" style="--c:${h(type.colour)}"><h1><span class="swatch"></span>${h(type.name)}</h1><p class="lede">${h(type.blurb)}</p></section>
<section class="cards">${entries.length ? entries.map((e) => card(e, types, daemons, covers)).join("") : `<p class="empty">Nothing here yet.</p>`}</section>` });
}

function versionBlock(v, themes) {
  const theme = themes.find((t) => t.slug === v.theme);
  const label = v.kind === "retelling" ? `Retold as ${h(theme?.name ?? v.theme)}` : v.kind === "image" ? "Seen as an image" : "Heard as a song";
  const draft = v.state !== "approved" ? `<span class="pending">DRAFT · waiting for the author</span>` : "";
  let inner = "";
  if (v.state === "queued" || v.state === "making") inner = `<p class="making" data-version="${v.id}">Being made${v.state === "queued" ? " (waiting its turn)" : ""}…</p>`;
  else if (v.state === "failed") inner = `<p class="failed">This one could not be made.</p>`;
  else if (v.kind === "retelling") inner = `<div class="prose">${md(v.text)}</div>`;
  else if (v.kind === "image") inner = `<img src="/media/${h(v.file)}" alt="${h(label)}" class="made-image">`;
  else if (v.kind === "song") inner = `${v.text ? `<details><summary>Its words</summary><div class="prose">${md(v.text)}</div></details>` : ""}<audio controls preload="none" src="/media/${h(v.file)}"></audio>`;
  return `<figure class="version" data-id="${v.id}" data-state="${h(v.state)}"><figcaption>${label} ${draft}</figcaption>${inner}</figure>`;
}

export function synesthesiaBar({ target, id, versions, themes, enabled }) {
  return `<section class="synesthesia" data-target="${h(target)}" data-id="${id}">
  <h3>SYNESTHESIA <span class="hint">one sense heard as another</span></h3>
  ${enabled ? `<form class="ask" method="post" action="/api/ask">
    <input type="hidden" name="target" value="${h(target)}"><input type="hidden" name="id" value="${id}">
    <button name="kind" value="retelling">Retell it as</button>
    <select name="theme">${themes.map((t) => `<option value="${h(t.slug)}">${h(t.name)}</option>`).join("")}</select>
    <button name="kind" value="image">See it</button>
    <button name="kind" value="song">Hear it</button>
  </form>
  <p class="hint">Made once on the author's own machines, then kept. A new one waits for the author before anyone else sees it.</p>`
    : `<p class="hint">Resting just now.</p>`}
  <div class="versions">${versions.map((v) => versionBlock(v, themes)).join("")}</div></section>`;
}

/** The player at the top of a post: its author reading it, or the daemon who read it for them. */
export function player(reading, entry, daemons, { user = null } = {}) {
  if (!reading) return "";
  const s = reading.seconds, long = s ? ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "";
  return `<figure class="reading"><figcaption>Read by <b>${h(voiceName(reading.reader || entry.voice, daemons))}</b><span class="hint">${long}</span>
  ${user && reading.state !== "approved" ? `<span class="pending">DRAFT · only you can hear this</span>` : ""}</figcaption>
  <audio controls preload="none" src="/media/${h(reading.file)}"></audio></figure>`;
}

export function entryPage({ entry, type, notes, versions, themes, daemons, user, synEnabled, reading = null, cover = null, after = "" }) {
  const aside = notes.length ? `<aside class="margin">${notes.map((n) => `<div class="note"><div class="who">${h(voiceName(n.voice, daemons))} <span>in the margin</span></div>${md(n.body_md)}</div>`).join("")}</aside>` : "";
  return layout({ title: entry.title, user, description: excerpt(entry.body_md, 160), body: `
<article class="entry ${notes.length ? "with-margin" : ""}" style="--c:${h(type?.colour ?? "#888")}">
  <header><div class="meta">${typeChip(type)} ${voiceLabel(entry.voice, daemons)} <time>${h(fmtDate(entry.published ?? entry.updated))}</time>
  ${entry.state !== "published" ? `<span class="pending">DRAFT · not published</span>` : ""}
  ${user ? `<a class="edit" href="/write/${entry.id}">edit</a>` : ""}</div>
  <h1>${h(entry.title)}</h1></header>
  ${coverFigure(cover, user)}
  ${player(reading, entry, daemons, { user })}
  <div class="body-and-margin"><div class="prose">${md(entry.body_md)}</div>${aside}</div>
</article>
${synesthesiaBar({ target: "entry", id: entry.id, versions, themes, enabled: synEnabled })}${after}` });
}

export function archiveIndex({ counts, user }) {
  return layout({ title: "Archive", nav: "archive", past: true, user, body: `
<section class="hero greyable"><h1>THE ARCHIVE</h1>
<p class="lede">Everything written before, as it was written. The past is kept in grey; ask any post for a song, an image or a
retelling, and that reading comes back in colour.</p></section>
<section class="blogs greyable">${Object.entries(BLOGS).map(([slug, b]) => `
  <a class="blog" href="/archive/${slug}/"><h2>${h(b.name)}</h2><div class="years">${h(b.years)} · ${counts[slug] ?? 0} posts</div><p>${h(b.blurb)}</p></a>`).join("")}
</section>` });
}

export function archiveBlog({ slug, posts, user }) {
  const b = BLOGS[slug];
  const byYear = {};
  for (const p of posts) (byYear[p.date.slice(0, 4)] ??= []).push(p);
  return layout({ title: b.name, nav: "archive", past: true, user, body: `
<section class="hero small greyable"><p class="crumb"><a href="/archive/">THE ARCHIVE</a></p><h1>${h(b.name)}</h1>
<p class="lede">${h(b.years)} · ${posts.length} posts · <a href="${h(b.home)}">where it first stood</a></p></section>
<section class="years greyable">${Object.keys(byYear).sort().reverse().map((y) => `<h2>${y}</h2><ul class="posts">${byYear[y].map((p) =>
    `<li><a href="/archive/${slug}/${h(p.slug)}/">${h(p.title)}</a> <time>${h(fmtDate(p.date))}</time>${user && p.hidden ? ` <span class="pending">hidden</span>` : ""}</li>`).join("")}</ul>`).join("")}</section>` });
}

/** An article's cover, with DRAFT on it for the author until it is approved. */
export const coverFigure = (cover, user) => (cover ? `<figure class="cover">${coverImg(cover, "")}${user && cover.state !== "approved"
  ? `<figcaption><span class="pending">DRAFT · only you can see this</span> <a href="/made/">MADE</a></figcaption>` : ""}</figure>` : "");

export function archivePost({ post, versions, themes, user, synEnabled, cover = null, reading = null, daemons = [] }) {
  const b = BLOGS[post.blog];
  // made now, so in colour: outside the grey of the past, as SYNESTHESIA's versions are
  return layout({ title: post.title, past: true, user, body: `
${coverFigure(cover, user)}${player(reading, { voice: "author" }, daemons, { user })}
<article class="entry archived greyable"><header><div class="meta"><a class="chip" href="/archive/${h(post.blog)}/">${h(b.name)}</a>
  <time>${h(fmtDate(post.date))}</time> <a href="${h(post.url)}">first published here</a></div><h1>${h(post.title)}</h1></header>
  <div class="prose">${post.html}</div></article>
${synesthesiaBar({ target: "archive", id: post.id, versions, themes, enabled: synEnabled })}` });
}

export function messagePage({ title, text, user, status }) {
  return layout({ title, user, body: `<section class="hero small"><h1>${h(title)}</h1><p class="lede">${h(text)}</p><p><a href="/">Back to THE BLOG</a></p></section>` });
}

export function formPage({ title, user, body }) { return layout({ title, user, body: `<section class="panel">${body}</section>` }); }
