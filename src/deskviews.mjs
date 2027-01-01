// THE DESK, drawn: the plan, asking for a post, the chat, and the letters. The author's only. DRAFT.
import { escapeHtml as h, md } from "./markdown.mjs";
import { layout, voiceName } from "./views.mjs";
import { GUEST_TYPE, LIMITS } from "./desk.mjs";

const MARKS = { words: "words", check: "check", cover: "cover", reading: "reading" };
export const wholeRow = (w) => `<span class="marks">${Object.entries(MARKS).map(([k, name]) => `<span class="mark ${w[k] ? "has" : ""}">${w[k] ? "✓" : "○"} ${name}<span class="sr">${w[k] ? ", here" : ", still to come"}</span></span>`).join("")}</span>`;
const TICKET = "https://eudaimonia.daemons.codemusic.ca/dashboard#ticket=";
const ticketLink = (t) => (t ? `<a href="${TICKET}${h(t)}">${h(t)}</a>` : "");
const asked = (r, types) => r.kind === "subject" ? h(r.words) : r.kind === "type" ? `A surprise, as a ${h(types.find((t) => t.slug === r.type)?.name ?? "post")}` : "A surprise";

export function deskPage({ desk, letters, types, daemons, house, entries, user, csrf, msg, error, chatReady, warn = 0 }) {
  const token = `<input type="hidden" name="csrf" value="${h(csrf)}">`, hand = desk.inHand(), ideas = desk.ideas.open(), said = desk.chat.last();
  const name = house?.name ?? "the writer", type = (slug) => types.find((t) => t.slug === slug)?.name ?? "";
  const pick = types.filter((t) => !t.builtin && t.slug !== GUEST_TYPE), typeOf = (slug) => type(slug) && `<span class="hint">${h(type(slug))}</span>`;
  const button = (action, value, label, extra = "") => `<button name="action" value="${value}" ${extra}>${label}</button>`;
  const waiting = letters.waiting(), up = letters.up();
  const letter = (l) => {
    const e = entries(l.entry_id), answerer = l.trouble ? "author" : l.answer_by || e?.voice || "author", own = answerer === "author";
    return `<div class="vrow letter-row" id="letter-${l.id}"><div><b>${h(l.name || "A reader")}</b> <span class="hint">on ${e ? `<a href="/entry/${h(e.slug)}/">${h(e.title)}</a>` : "a post that is gone"} · ${h(l.created.slice(0, 10))}</span></div>
${l.trouble ? `<p class="flash bad">This may be someone in trouble. No daemon will answer it: it is yours to read, and to decide.</p>` : ""}
<p class="said">${h(l.text)}</p>
<form method="post" action="/desk/letters/${l.id}" class="stack">${token}
<label>${own ? "Your answer" : `${h(voiceName(answerer, daemons))}'s answer`} <textarea name="answer" rows="3" maxlength="4000">${h(l.answer)}</textarea></label>
<div class="row">${l.state === "waiting" ? button("letter", "up", "Put it up", 'class="primary"') : button("letter", "up", "Save the answer") + button("letter", "down", "Take it down")}
${!own && l.state === "waiting" ? button("letter", "draft", `Ask ${h(voiceName(e.voice, daemons))} for an answer`, chatReady ? "" : "disabled") : ""}
${button("letter", "remove", l.state === "waiting" ? "Let it go" : "Delete it")}
${warn === l.id ? `<button name="anyway" value="up">Put it up anyway</button>` : ""}</div></form></div>`;
  };
  return layout({ title: "The desk", nav: "desk", user, body: `<section class="panel desk">
<h1>THE DESK</h1>${msg ? `<p class="flash ok">${h(msg)}</p>` : ""}${error ? `<p class="flash bad">${h(error)}</p>` : ""}
<div class="desk-two"><div>
<h2 id="plan">Being written now</h2>
${hand.drafts.map((d) => `<div class="vrow"><div><a href="/write/${d.id}"><b>${h(d.title)}</b></a> ${typeOf(d.type)} <span class="hint">${h(voiceName(d.voice, daemons))}</span> ${ticketLink(d.ticket)}</div>${wholeRow(d.whole)}</div>`).join("")}
${hand.asked.map((r) => `<div class="vrow"><div>${asked(r, types)} ${r.kind === "subject" ? typeOf(r.type) : ""} ${r.ticket ? `<span class="hint">asked for, no draft yet</span> ${ticketLink(r.ticket)}` : `<span class="pending">waiting to be taken up</span>`}</div>
${r.state === "queued" ? `<form method="post" action="/desk/requests/${r.id}" class="inline">${token}${button("request", "drop", "Take it back")}</form>` : ""}</div>`).join("")}
${hand.drafts.length || hand.asked.length ? "" : `<p class="empty">Nothing in hand.</p>`}

<h2>Ideas for later</h2><p class="hint">In your order. Your line on one is read by whoever plans next.</p>
${ideas.map((x, i) => `<div class="vrow" id="idea-${x.id}"><div><b>${h(x.title)}</b> ${typeOf(x.type)} ${x.by !== "author" ? `<span class="hint">from ${h(x.by)}</span>` : ""}</div>${x.about ? `<p class="said">${h(x.about)}</p>` : ""}
<form method="post" action="/desk/ideas/${x.id}" class="row">${token}<input name="note" value="${h(x.note)}" maxlength="${LIMITS.words}" placeholder="Your line on it" aria-label="Your line on ${h(x.title)}">${button("idea", "note", "Save")}
${button("idea", "up", "↑", `aria-label="Move up" ${i ? "" : "disabled"}`)}${button("idea", "down", "↓", `aria-label="Move down" ${i < ideas.length - 1 ? "" : "disabled"}`)}${button("idea", "ask", "Ask for it now")}${button("idea", "drop", "Drop it")}</form></div>`).join("") || `<p class="empty">None yet.</p>`}
<form method="post" action="/desk/ideas/new" class="row add">${token}<input name="title" placeholder="An idea of yours" aria-label="An idea of yours" maxlength="${LIMITS.title}" required><select name="type" aria-label="Its type"><option value="">Any type</option>${pick.map((t) => `<option value="${h(t.slug)}">${h(t.name)}</option>`).join("")}</select><button>Add it</button></form>
</div><div>
<h2 id="ask">Ask for a post</h2>
<form method="post" action="/desk/ask" class="stack">${token}
<label>What about <textarea name="words" rows="3" maxlength="${LIMITS.words}"></textarea></label>
<label>Type <select name="type"><option value="">Whichever fits</option>${pick.map((t) => `<option value="${h(t.slug)}">${h(t.name)}</option>`).join("")}</select></label>
<div class="row"><button name="kind" value="subject" class="primary">Ask for this</button><button name="kind" value="type">Surprise me, in this type</button><button name="kind" value="open">Surprise me</button></div>
<p class="hint">It is taken up within the half hour, and becomes a ticket. Tickets are public, so leave out anything private.</p></form>

<h2 id="chat">Talk with ${h(name)}</h2>
<div class="chat">${said.map((m) => `<div class="turn ${m.who === "author" ? "mine" : ""}"><div class="who">${m.who === "author" ? "You" : h(name)}</div>
${m.state === "making" ? `<p class="making" data-look="/desk/answer/${m.id}">Thinking…</p>` : m.who === "author" ? `<p class="said">${h(m.text)}</p>` : `<div class="prose">${md(m.text)}</div>`}
${m.card ? `<div class="confirm"><p><b>A post to ask for</b> ${typeOf(m.card.type)}</p><p>${asked(m.card, types)}</p>${m.card.asked ? `<p class="hint">Asked for.</p>` : `<form method="post" action="/desk/card/${m.id}">${token}<button class="primary">Ask for it</button></form>`}</div>` : ""}</div>`).join("") || `<p class="empty">Ask what is planned, or what it would like to write next.</p>`}</div>
<form method="post" action="/desk/say" class="stack">${token}<label class="sr" for="say">Say something to ${h(name)}</label><textarea id="say" name="text" rows="2" maxlength="${LIMITS.said}" required ${chatReady ? "" : "disabled"}></textarea>
<div class="row"><button class="primary" ${chatReady ? "" : "disabled"}>Say it</button>${said.length ? `<button name="action" value="clear" formnovalidate>Start over</button>` : ""}</div>
<p class="hint">${chatReady ? "Talking starts nothing. Only a button asks for a post." : `${h(name)} cannot answer just now: the home model or the secret patterns are missing.`}</p></form>
</div></div>

<h2 id="letters">Letters</h2>
<form method="post" action="/desk/letters/open" class="inline">${token}<p>Letters are <b>${letters.open() ? "open: readers can write under a post" : "closed"}</b>. <button name="open" value="${letters.open() ? "0" : "1"}">${letters.open() ? "Close them" : "Open them"}</button></p></form>
<p class="hint">Nothing a reader writes is public until you put it up.</p>
${waiting.map(letter).join("") || `<p class="empty">None waiting.</p>`}
${up.length ? `<details><summary>Put up (${up.length})</summary>${up.map(letter).join("")}</details>` : ""}
</section>` });
}

/** The letters under a post, and the place to write one. */
export function lettersBlock({ entry, letters, daemons, open }) {
  if (!open && !letters.length) return "";
  return `<section class="letters" id="letters"><h3>LETTERS</h3>
${letters.map((l) => `<div class="letter"><div class="who">${h(l.name || "A reader")}</div><p class="said">${h(l.text)}</p>
${l.answer ? `<div class="answer"><div class="who">${h(voiceName(l.answer_by || entry.voice, daemons))} answers</div>${md(l.answer)}</div>` : ""}</div>`).join("")}
${open ? `<form method="post" action="/api/letter" class="stack"><input type="hidden" name="id" value="${entry.id}">
<label>Write to ${h(voiceName(entry.voice, daemons))} <textarea name="text" rows="4" maxlength="2000" required></textarea></label>
<label>Your name, if you like <input name="name" maxlength="60" autocomplete="off"></label>
<button>Send it</button><p class="hint">It is read by the author first, and may be put up here with an answer.</p></form>` : ""}</section>`;
}
