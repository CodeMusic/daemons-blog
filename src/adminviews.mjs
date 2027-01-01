// The author's pages: sign in, WRITE, TYPES, VERSIONS, FLAGGED. DRAFT.
import { escapeHtml as h, excerpt } from "./markdown.mjs";
import { layout, player, voiceName, BLOGS } from "./views.mjs";

const csrfField = (csrf) => `<input type="hidden" name="csrf" value="${h(csrf)}">`;
const flash = (msg, kind = "ok") => (msg ? `<p class="flash ${kind}">${h(msg)}</p>` : "");

export function signinPage({ setup = false, error = "" }) {
  return layout({ title: setup ? "Set the author" : "Sign in", body: `<section class="panel narrow">
<h1>${setup ? "Set the author's password" : "Sign in"}</h1>${flash(error, "bad")}
${setup ? `<p class="hint">Only from home, and only once. At least ten characters.</p>` : ""}
<form method="post" action="${setup ? "/setup" : "/signin"}" class="stack">
<label>Name <input name="name" autocomplete="username" autocapitalize="off" value="${setup ? "author" : ""}" required></label>
<label>Password <input name="password" type="password" autocomplete="${setup ? "new-password" : "current-password"}" required></label>
<button>${setup ? "Set it" : "Sign in"}</button></form></section>` });
}

export function namesPage({ login, pen, user, csrf, msg, error, keys = [], daemons = [], made = "" }) {
  return layout({ title: "Names", nav: "names", user, body: `<section class="panel narrow">
<h1>NAMES</h1>${flash(msg)}${flash(error, "bad")}
<form method="post" action="/names/" class="stack">${csrfField(csrf)}
<label>Name on your entries <input name="pen" value="${h(pen)}" maxlength="80"></label>
<p class="hint">What readers see. Empty, it says "by the author".</p>
<label>Name you sign in with <input name="login" value="${h(login)}" maxlength="80" autocomplete="username" autocapitalize="off" required></label>
<p class="hint">Capitals don't matter, and the name on your entries signs in too. Your password stays the same.</p>
<button>Save</button></form></section>
<section class="panel narrow"><h2>The daemons' keys</h2>
<p class="hint">A writer's key leaves drafts, signed by its daemon. A reader's key brings recordings. Neither can publish, and both work from home only.</p>
${made ? `<div class="confirm"><p>Copy it now. It is not shown again.</p><p><code class="key">${h(made)}</code></p></div>` : ""}
${keys.map((k) => `<div class="vrow"><div><b>${h(k.kind === "writer" ? `writer: ${voiceName(k.voice, daemons)}` : "reader")}</b>
<span class="hint">${h(k.label ? `${k.label} · ` : "")}made ${h(k.created.slice(0, 10))} · ${k.used ? `last used ${h(k.used.slice(0, 10))}` : "never used"}</span></div>
<form method="post" action="/keys/${k.id}/revoke" class="inline">${csrfField(csrf)}<button>Revoke</button></form></div>`).join("") || `<p class="empty">No keys yet.</p>`}
<form method="post" action="/keys/new" class="stack">${csrfField(csrf)}
<label>Signs as <select name="voice">${daemons.map((d) => `<option value="daemon:${d.number}">${h(d.name)}</option>`).join("")}</select></label>
<label>Note to yourself <input name="label" maxlength="80"></label>
<div class="row"><button name="kind" value="writer">Make a writer's key</button><button name="kind" value="reader">Make a reader's key</button></div></form></section>` });
}

export function writeList({ entries, types, daemons, user, csrf, msg }) {
  return layout({ title: "Write", nav: "write", user, body: `<section class="panel">
<div class="row"><h1>WRITE</h1><a class="button" href="/write/new">New entry</a></div>${flash(msg)}
<table class="list"><thead><tr><th>Title</th><th>Type</th><th>Voice</th><th>State</th><th>Updated</th></tr></thead><tbody>
${entries.map((e) => { const t = types.find((x) => x.slug === e.type); return `<tr>
<td><a href="/write/${e.id}">${h(e.title)}</a></td><td><span class="swatch-sm" style="--c:${h(t?.colour ?? "#888")}"></span>${h(t?.name ?? e.type)}</td>
<td>${h(voiceName(e.voice, daemons))}</td><td>${e.state === "published" ? `<a href="/entry/${h(e.slug)}/">published</a>` : "draft"}</td>
<td>${h(e.updated.slice(0, 10))}</td></tr>`; }).join("") || `<tr><td colspan="5" class="empty">No entries yet.</td></tr>`}
</tbody></table></section>` });
}

/** What came with a daemon's draft: its ticket, and where each claim can be followed. */
const pieceBox = (piece, daemons) => !piece ? "" : `<div class="piece"><h2>From ${h(voiceName(piece.voice, daemons))}${piece.ticket ? ` <span class="hint">${h(piece.ticket)}</span>` : ""}</h2>
<ol class="sources">${piece.sources.map((s) => `<li>${s.url ? `<a href="${h(s.url)}" rel="noopener noreferrer" target="_blank">${h(s.title)}</a>` : h(s.title)}${s.note ? ` <span class="hint">${h(s.note)}</span>` : ""}</li>`).join("")}</ol>
<p class="hint">Its sources, for you only. ${piece.theirs ? "You have saved this draft, so it is yours: the daemon can no longer change it." : "Until you save it, the daemon can still change it."}</p></div>`;

const LACKS = { words: "words", check: "a check that passes", cover: "a cover", reading: "a reading of these words" };
/** What the checker found, of these very words. Its edits are suggestions: the author makes them, or does not. */
const checkBox = (check) => !check ? "" : `<div class="piece"><h2>The check${check.by ? ` <span class="hint">${h(check.by)}</span>` : ""}</h2>
${check.findings.length ? check.findings.map((f) => `<div class="finding ${f.kind}"><span class="pending">${f.kind === "must" ? "must be put right" : "suggested"}</span><p>${h(f.why)}</p>
${f.was ? `<p class="was"><span class="hint">as it is</span> ${h(f.was)}</p>` : ""}${f.now ? `<p class="now"><span class="hint">instead</span> ${h(f.now)}</p>` : ""}</div>`).join("") : `<p>Nothing to put right.</p>`}</div>`;

export function editor({ entry, types, daemons, notes, user, csrf, msg, error, voiceReady, piece = null, reading = null, cover = null, painting = false, check = null, warn = null, lacks = [], action = "" }) {
  const e = entry ?? { title: "", body_md: "", type: types[0]?.slug, voice: "author", state: "draft" };
  const voiceOpts = `<option value="author" ${e.voice === "author" ? "selected" : ""}>The author</option>` +
    daemons.map((d) => `<option value="daemon:${d.number}" ${e.voice === `daemon:${d.number}` ? "selected" : ""}>${h(d.name)} (${h(d.types.join("/"))})</option>`).join("");
  return layout({ title: entry?.id ? `Edit: ${entry.title}` : "New entry", nav: "write", user, body: `<section class="panel">
<p class="crumb"><a href="/write/">WRITE</a></p><h1>${entry?.id ? "Edit" : "New entry"}</h1>${flash(msg)}${flash(error, "bad")}${warn?.length ? flash(`Not published. The check found: ${warn.join(", ")}. Change the words, or publish anyway below.`, "bad") : ""}${lacks.length ? flash(`Not published yet. It is still without ${lacks.map((k) => LACKS[k]).join(", and without ")}. Wait for it, or publish anyway below.`, "bad") : ""}
<form method="post" action="/write/${entry?.id ?? "new"}" class="stack editor">${csrfField(csrf)}
${reading ? `<input type="hidden" name="reading" value="${reading.id}">` : ""}${cover ? `<input type="hidden" name="cover" value="${cover.id}">` : ""}
<label>Title <input name="title" value="${h(e.title)}" required></label>
<div class="row">
<label>Type <select name="type">${types.map((t) => `<option value="${h(t.slug)}" ${t.slug === e.type ? "selected" : ""}>${h(t.name)}</option>`).join("")}</select></label>
<label>Voice <select name="voice" id="voice">${voiceOpts}</select></label>
</div>
<div class="voice-draft ${voiceReady ? "" : "off"}"><label>Ask the daemon to draft it <input name="prompt" placeholder="What should it write about?"></label>
<button name="action" value="voice" formnovalidate>Draft in its voice</button><span class="hint">Replaces the text below with its draft; you edit before publishing.</span></div>
<div class="split"><label>Markdown <textarea name="body_md" id="body" rows="22">${h(e.body_md)}</textarea></label>
<div><div class="label">Preview</div><div class="prose preview" id="preview"></div></div></div>
<div class="row"><button name="action" value="draft">Save draft</button><button name="action" value="publish" class="primary">Publish</button>
${warn ? `<button name="anyway" value="${h(action)}">Publish anyway</button>` : ""}
${entry?.state === "published" ? `<button name="action" value="unpublish">Unpublish</button>` : ""}
${entry?.id ? `<a href="/entry/${h(entry.slug)}/">view</a>` : ""}</div></form>
${entry?.id ? pieceBox(piece, daemons) : ""}
${entry?.id ? checkBox(check) : ""}
${entry?.id ? `<div class="piece"><h2>The cover</h2>${cover ? `<img src="/media/${h(cover.file)}" alt="${h(cover.alt)}" class="made-image"><p class="hint">Described as: ${h(cover.alt)}</p>` : ""}
<form method="post" action="/write/${entry.id}/cover" class="inline">${csrfField(csrf)}${cover ? `<input type="hidden" name="cover" value="${cover.id}">` : ""}
${cover && cover.state !== "approved" ? `<button name="action" value="approve">Approve the cover</button>` : ""}${cover ? `<button name="action" value="remove">Remove it</button>` : ""}
${painting ? "" : `<button name="action" value="paint">${cover ? "Paint another" : "Paint a cover"}</button>`}</form>
<p class="hint">${painting ? "A cover is being made at home, chosen by the home model from these words. It comes here in a few minutes. " : cover ? "" : "Made at home for this post: a daemon's draft and every published post get one without asking. "}${cover ? "Publishing approves it too." : ""}</p></div>` : ""}
${reading ? `<div class="piece"><h2>The reading</h2>${player(reading, entry, daemons, { user })}
<form method="post" action="/write/${entry.id}/reading" class="inline">${csrfField(csrf)}<input type="hidden" name="reading" value="${reading.id}">
${reading.state !== "approved" ? `<button name="action" value="approve">Approve the reading</button>` : ""}<button name="action" value="remove">Remove it</button></form>
<p class="hint">Publishing approves it too. If you change the words, it is hidden until they are read again.</p></div>` : ""}
${entry?.id ? `<h2>In the margin</h2><p class="hint">A daemon's short note beside this entry. Drafted in its voice, kept as a draft until you approve it.</p>
${(notes ?? []).map((n) => `<div class="note-row"><b>${h(voiceName(n.voice, daemons))}</b> <span class="pending">${h(n.state)}</span><p>${h(excerpt(n.body_md, 400))}</p>
<form method="post" action="/notes/${n.id}" class="inline">${csrfField(csrf)}${n.state !== "published" ? `<button name="action" value="approve">Approve</button>` : `<button name="action" value="hide">Hide</button>`}<button name="action" value="delete">Delete</button></form></div>`).join("")}
<form method="post" action="/write/${entry.id}/note" class="stack">${csrfField(csrf)}
<div class="row"><label>Daemon <select name="voice">${daemons.map((d) => `<option value="daemon:${d.number}">${h(d.name)}</option>`).join("")}</select></label>
<button name="action" value="draft" ${voiceReady ? "" : "disabled"}>Draft a margin note</button></div>
<label>Or write it yourself <textarea name="body_md" rows="3"></textarea></label><button name="action" value="save">Save the note</button></form>
<form method="post" action="/write/${entry.id}/delete" class="danger" onsubmit="return confirm('Delete this entry and its versions?')">${csrfField(csrf)}<button>Delete entry</button></form>` : ""}
</section>` });
}

export function typesPage({ types, themes, counts, user, csrf, msg, error, confirm }) {
  return layout({ title: "Types", nav: "types", user, body: `<section class="panel">
<h1>TYPES</h1>${flash(msg)}${flash(error, "bad")}
${confirm ? `<div class="confirm"><p><b>${h(confirm.name)}</b> still has ${confirm.count} ${confirm.count === 1 ? "entry" : "entries"}. If you remove it, ${confirm.count === 1 ? "it becomes" : "they become"} <b>Uncategorised</b>.</p>
<form method="post" action="/types/${h(confirm.slug)}/remove">${csrfField(csrf)}<input type="hidden" name="confirm" value="1"><button class="primary">Remove it anyway</button> <a href="/types/">Keep it</a></form></div>` : ""}
<table class="list"><thead><tr><th>Type</th><th>Colour</th><th>What it is</th><th>Entries</th><th></th></tr></thead><tbody>
${types.map((t) => `<tr>
<td><input name="name" form="ty-${h(t.slug)}" value="${h(t.name)}" ${t.builtin ? "readonly" : ""}></td><td><input type="color" name="colour" form="ty-${h(t.slug)}" value="${h(t.colour)}"></td>
<td><input name="blurb" form="ty-${h(t.slug)}" value="${h(t.blurb)}"></td><td>${counts[t.slug] ?? 0}</td>
<td><form method="post" action="/types/${h(t.slug)}" id="ty-${h(t.slug)}" class="inline">${csrfField(csrf)}<button>Save</button></form>${t.builtin ? `<span class="hint">built in</span>` : `<form method="post" action="/types/${h(t.slug)}/remove" class="inline">${csrfField(csrf)}<button>Remove</button></form>`}</td></tr>`).join("")}
</tbody></table>
<form method="post" action="/types/new" class="row add">${csrfField(csrf)}<input name="name" placeholder="A new type" required><input type="color" name="colour" value="#e9c46a"><input name="blurb" placeholder="What it is"><button>Add type</button></form>
<h2>Retelling themes</h2><p class="hint">What SYNESTHESIA can retell an entry as. The words say how to retell it.</p>
<table class="list"><tbody>${themes.map((t) => `<tr>
<td><input name="name" form="th-${h(t.slug)}" value="${h(t.name)}"></td><td class="wide"><input name="prompt" form="th-${h(t.slug)}" value="${h(t.prompt)}"></td>
<td><form method="post" action="/themes/${h(t.slug)}" id="th-${h(t.slug)}" class="inline">${csrfField(csrf)}<button>Save</button></form>
<form method="post" action="/themes/${h(t.slug)}/remove" class="inline">${csrfField(csrf)}<button>Remove</button></form></td></tr>`).join("")}</tbody></table>
<form method="post" action="/themes/new" class="row add">${csrfField(csrf)}<input name="name" placeholder="A new theme" required><input name="prompt" class="wide" placeholder="Retell it as …" required><button>Add theme</button></form>
</section>` });
}

export function versionsPage({ versions, targets, themes, user, csrf, msg, synStatus }) {
  const label = (v) => v.kind === "retelling" ? `retold as ${themes.find((t) => t.slug === v.theme)?.name ?? v.theme}` : v.kind === "image" ? "an image" : "a song";
  const group = (state) => versions.filter((v) => v.state === state);
  const row = (v) => { const t = targets[`${v.target_kind}:${v.target_id}`]; return `<div class="vrow">
<div><b>${h(t?.title ?? "?")}</b> <span class="hint">${h(label(v))} · ${h(v.created.slice(0, 16).replace("T", " "))}${v.error ? ` · ${h(v.error)}` : ""}</span>
${t ? ` <a href="${h(t.href)}">open</a>` : ""}</div>
${v.kind === "image" && v.file ? `<img src="/media/${h(v.file)}" class="thumb" alt="">` : ""}${v.kind === "song" && v.file ? `<audio controls preload="none" src="/media/${h(v.file)}"></audio>` : ""}
${v.kind === "retelling" && v.text ? `<p class="excerpt">${h(excerpt(v.text, 500))}</p>` : ""}
<form method="post" action="/versions/${v.id}" class="inline">${csrfField(csrf)}
${v.state === "waiting" ? `<button name="action" value="approve" class="primary">Approve</button><button name="action" value="decline">Decline</button>` : `<button name="action" value="delete">Delete</button>`}</form></div>`; };
  return layout({ title: "Versions", nav: "versions", user, body: `<section class="panel">
<h1>VERSIONS</h1>${flash(msg)}<p class="hint">${h(synStatus)}</p>
<h2>Waiting for you (${group("waiting").length})</h2>${group("waiting").map(row).join("") || `<p class="empty">Nothing waiting.</p>`}
<h2>Being made (${group("queued").length + group("making").length})</h2>${[...group("making"), ...group("queued")].map(row).join("") || `<p class="empty">Nothing.</p>`}
<h2>Approved (${group("approved").length})</h2>${group("approved").map(row).join("") || `<p class="empty">None yet.</p>`}
<h2>Could not be made (${group("failed").length})</h2>${group("failed").map(row).join("") || `<p class="empty">None.</p>`}
</section>` });
}

export function flaggedPage({ posts, user, csrf, msg, isPublic, counts }) {
  return layout({ title: "Flagged", nav: "archive", user, body: `<section class="panel">
<h1>THE ARCHIVE: before it goes public</h1>${flash(msg)}
<p>${Object.entries(BLOGS).map(([s, b]) => `${h(b.name)}: ${counts[s] ?? 0}`).join(" · ")}. The import flagged ${posts.length} ${posts.length === 1 ? "post" : "posts"} that
match the secret patterns, the word daemons are taken for, or your personal list. Hide any you want kept out; the rest are shown as written.</p>
<p>The archive is <b>${isPublic ? "public" : "visible only to you"}</b>.
<form method="post" action="/flagged/public" class="inline">${csrfField(csrf)}<button name="public" value="${isPublic ? "0" : "1"}" class="${isPublic ? "" : "primary"}">${isPublic ? "Make it private again" : "I've been through them: make the archive public"}</button></form></p>
${posts.map((p) => `<div class="vrow"><div><b>${h(p.title)}</b> <span class="hint">${h(BLOGS[p.blog].name)} · ${h(p.date.slice(0, 10))} · matched: ${h(p.flags)}</span>
<a href="/archive/${h(p.blog)}/${h(p.slug)}/">read</a></div>
<form method="post" action="/flagged/${p.id}" class="inline">${csrfField(csrf)}<button name="hidden" value="${p.hidden ? "0" : "1"}">${p.hidden ? "Show it" : "Hide it"}</button></form>${p.hidden ? ` <span class="pending">hidden</span>` : ""}</div>`).join("") || `<p class="empty">Nothing flagged.</p>`}
</section>` });
}

/** MADE: what the home machines made for the articles, waiting for the author, and the two settings that say what is made. */
export function madePage({ covers, readings, left, daemons, user, csrf, msg, coversAuto, readingsEvery }) {
  const when = (x) => h(x.created.slice(0, 16).replace("T", " "));
  const buttons = (what, x, more = "") => `<form method="post" action="/made/${what}/${x.id}" class="inline">${csrfField(csrf)}
<button name="action" value="approve" class="primary">Approve</button><button name="action" value="remove">Remove</button>${more}</form>`;
  const cover = (c) => `<div class="vrow"><div><b>${h(c.title)}</b> <span class="hint">${c.kind === "archive" ? "archive · " : ""}${when(c)}</span> <a href="${h(c.href)}">open</a></div>
<img src="/media/${h(c.file)}" class="thumb" alt="${h(c.alt)}"><p class="hint">Described as: ${h(c.alt)}</p>
${buttons("cover", c, `<button name="action" value="again">Paint another</button>`)}</div>`;
  const reading = (r) => `<div class="vrow"><div><b>${h(r.title)}</b> <span class="hint">${r.kind === "archive" ? "archive · " : ""}read by ${h(voiceName(r.reader || "author", daemons))} · ${when(r)}</span> <a href="${h(r.href)}">open</a></div>
<audio controls preload="none" src="/media/${h(r.file)}"></audio>${buttons("reading", r)}</div>`;
  const all = (what, n) => (n > 1 ? `<form method="post" action="/made/all" class="inline">${csrfField(csrf)}<button name="what" value="${what}">Approve all ${n}</button></form>` : "");
  return layout({ title: "Made", nav: "made", user, body: `<section class="panel">
<h1>MADE</h1>${flash(msg)}
<p class="hint">Covers and readings made at home for every article: the home model chooses each picture and FLUX paints it; a daemon reads each
article aloud. Nothing here is seen or heard by anyone else until you approve it.</p>
<form method="post" action="/made/settings" class="stack">${csrfField(csrf)}
<label><input type="checkbox" name="covers_auto" value="1" ${coversAuto ? "checked" : ""}> Make covers without being asked: a daemon's drafts and the published posts at once, the archive at night</label>
<label><input type="checkbox" name="readings_every" value="1" ${readingsEvery ? "checked" : ""}> Read every article aloud, the archive and my own posts too (off: only the daemons' own posts)</label>
<button>Save</button></form>
<p class="hint">Still without a cover: ${left.posts} post${left.posts === 1 ? "" : "s"}, ${left.archive} in the archive.</p>
<h2>Covers waiting for you (${covers.length})</h2>${all("covers", covers.length)}${covers.map(cover).join("") || `<p class="empty">Nothing waiting.</p>`}
<h2>Readings waiting for you (${readings.length})</h2>${all("readings", readings.length)}${readings.map(reading).join("") || `<p class="empty">Nothing waiting.</p>`}
</section>` });
}
