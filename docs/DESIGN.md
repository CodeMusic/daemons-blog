# THE BLOG — design (DRAFT)

*Agreed with the user 2026-11-30/12-01, by multiple choice, in the session the front-door session started. Every word
a reader will see is DRAFT until the user approves it. Tickets: T-687 (v1), T-688 (the archive), T-689 (SYNESTHESIA), T-690 (a daemon's voice), T-691 (going public).*

## Intent

The user's blogs are on WordPress and *"it isn't the best."* They want a blog of their own, built for how they write:
entries of different **types** (Psychology, Comp Sci, a daemon's entry...), two voices — **theirs and a daemon's** —
and the theory the blogs have argued since 2011 made into the site's behaviour: the past in **grey**, the present in
**full colour**, and **SYNESTHESIA**, one sense heard as another — an entry turned into a song, an image, or a
retelling in another theme (Fairy Tale, Thriller, Daemons), *"to retell the story based on your configuration."*

It is DAEMONS' blog for now: **blog.daemons.codemusic.ca**. The user may later rename it and move it to
blog.codemusic.ca (their own domain, today a broken CNAME to WordPress) once they have been through it.

## Goals

1. **Write in the browser.** Sign in, pick a type, write Markdown, preview, publish. Works from a phone.
2. **Two voices, kept distinct.** The user's entries, and DAEMON entries in a named daemon's voice; a daemon can also
   leave a short **margin note** on one of the user's entries. Every page says plainly who is speaking.
3. **Entry types the user manages.** A TYPES page: add, rename, recolour, remove. Removing a type that still has
   entries **warns with the count**; going ahead moves those entries to **Uncategorised** (a built-in type that cannot
   be removed). Launch set: **Psychology, Comp Sci, Daemon entry, Field note**.
4. **THE ARCHIVE.** Every post from the user's earlier blogs, each with its original date, title and a link to where
   it first stood, chosen by blog:
   - **Neural Crossroads** (neuralcrossroads.wordpress.com, 2011–12, the first; 10 posts)
   - **PsychologyCode** (psychologycode.com, 2013–14; dead, recovered from the Internet Archive into DAEMONS'
     `docs/archive/psychologycode/`; 8 posts, three never public again until now)
   - **Seeing Sharp** (seeingsharpca.wordpress.com, 2021–26; **every** post, fetched fresh — 79 on 2026-11-30)
   **In the archive the whole site turns grey** (the Game Boy's medium; DAEMONS' 8.6/9.4: colour carries the argument).
   Everything outside it is full colour.
5. **SYNESTHESIA on every entry, archive included.** A reader can ask for an entry as a **song**, an **image**, or a
   **retelling** in a theme. Each version (entry × kind × theme) is **made once and cached**. On an archive post, a
   version **brings it into colour** — the old post made new by the reading.
   **A version is held for the user's OK** (the user, 12-01): the reader who asked sees it at once, marked DRAFT;
   everyone else sees it only after the user approves it on the VERSIONS page. Declined versions are deleted and may
   be asked for again.
6. **Home machines only.** Images from roverbyteseer's ComfyUI (:8008), retellings from the Tiiny's model (through
   LiteLLM on roverbyteseer:4000), songs from ACE-Step behind the companion's music door. No paid API.

## Non-goals (for the first version)

- Comments from readers, likes, accounts for readers, a newsletter.
- Shared sign-in with EUDAIMONIA (a later ticket; the design keeps it possible).
- Moving the public domain, or touching the WordPress sites. **WordPress stays up, untouched**, until the user says.

## Anti-goals — it fails if

- A version is made for every page view (it must be cached; the home machines are shared with the companion and
  roverbyteseer has crashed once with ACE-Step and FLUX loaded together, 2026-11-14).
- Any of the four secrets, anything personal, or the frightening word daemons are taken for reaches a page in **new
  writing** (the user's entries, daemon drafts, versions). Every generated text is checked by DAEMONS' secret patterns
  and the word rule before it is saved; a failing one is discarded.
- Archive posts are rewritten. **The archive shows them as written** (the user, 12-01), HTML cleaned for safety only.
  **The import flags** every post matching the secret patterns, the word, or a list of personal terms, on a FLAGGED
  page, where the user may hide any. The archive is not made public until the user has been through that list.
- A reader can make the machines do unbounded work.

## Constraints

- **Public repo, nothing personal**: CodeMusic/daemons-blog holds code only. The user's posts, the archive and the
  versions live in a SQLite database and a media folder on roverbyteseer, backed up, never committed. Tests and seed
  fixtures use invented sample text only.
- Runs on **roverbyteseer**, Node 22 (Homebrew `node@22`), as the login agent **`ca.codemusic.daemons-blog`** on
  **port 4785**, behind the Mac mini's Apache (vhost pattern `/etc/apache2/other/daemons-*.conf`) — the same way
  daemons-site runs. DNS for `blog.daemons.codemusic.ca` is a new record; **the public switch is asked first.**
- New-repo rule (DAEMONS' CLAUDE.md): clone on this laptop and roverbyteseer, add to GitHub Desktop on both, a
  gitignored symlink `blog/` from DAEMONS.
- FRM / CFM / AFM: tickets move through FRM's states; a DAEMON entry is written as the daemon's CFM loop — what came
  in (the user's prompt or entry), its context (its INDEX entry, its `said` line, its types), what it gives back.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| **A (chosen)** | Its own small Node 22 server, like daemons-site: `server.mjs`, the built-in `node:sqlite`, Markdown rendered on the server, a one-at-a-time job queue to the home AI machines | Own sign-in for now; simplest thing that does all of it; can move under EUDAIMONIA's sign-in later |
| B | Inside EUDAIMONIA, entries as PRAXIS events | One sign-in, but ties a public blog to an engine still changing, in the same process as the private dashboard |
| C | Static generator (Astro/Eleventy) + admin API | Fastest reads, but editing and on-demand SYNESTHESIA need a server anyway — two systems |

The user picked **A**.

## The design

**Pages (public)** — `/` newest entries, full colour, each card in its type's colour with its voice; `/type/<slug>/`;
`/entry/<slug>/` with daemon margin notes beside the body and the SYNESTHESIA bar; `/archive/` the blog picker, then
`/archive/<blog>/` and `/archive/<blog>/<slug>/`, **greyscale** (`filter: grayscale(1)` on the page body) with an
approved version shown outside the filter, in colour; `/feed.xml`.

**Pages (signed in)** — `/write/` (list, new, edit: type, voice, title, Markdown, preview, draft/publish),
`/types/` (type manager; themes managed the same way), `/versions/` (waiting for approval first; approve, decline,
delete), `/flagged/` (archive posts the import flagged; hide or keep).

**Data (SQLite)** — `types`, `themes`, `entries` (slug, title, body_md, type, voice: `author` or a daemon's INDEX
number, state, dates), `notes` (a daemon's margin note), `archive` (blog, original URL, date, title, cleaned HTML,
flags, hidden), `versions` (target, kind, theme, state queued/making/waiting/approved/failed, file or text, the
asker's cookie id), `users` (one admin).

**SYNESTHESIA worker** — one job at a time across all kinds. Before an image it checks ComfyUI's own queue; before a
song, the music door's state; if the companion is using a machine, the job waits (*my call: respect their queues,
add no new shared lock in v1*). Songs go through the same keyed music door the companion uses (`/v1/sleep/make`,
`job`, `file`), its base and key in the blog's local config. Limits: a few asks per visitor per day, a queue cap.
**Generation refuses to run if the secret patterns file is missing** (*my call*); it is read from DAEMONS'
`docs/private/` on roverbyteseer (Syncthing carries it) and reloaded when it changes.

**DAEMON entries** — the voice picker lists the daemons from the companion's `server/data/species.json` (a copy
fetched at build time). "Draft in its voice" asks the Tiiny for a draft from the daemon's INDEX entries and `said`
line and the user's prompt; the user edits and approves. A margin note works the same, from the entry beside it.

**Import** — `tools/import_archive.mjs`: the WordPress public API for Seeing Sharp and Neural Crossroads (every post,
paged), DAEMONS' `docs/archive/psychologycode/*.md` for PsychologyCode. Idempotent by original URL; re-run to pick up
new posts. **Images are copied in** into the media folder and rewritten to local paths (*my call*: WordPress may be
retired later, and links would then break).

**Look** — DAEMONS' own: the front door's palette and type, dark ground, each type a colour. DRAFT; the user sees
screenshots before anything is public.

## A daemon's door, and its readings (2026-12-31, DRAFT)

The first pieces of THE EDITORIAL BAND (DAEMONS, `docs/superpowers/specs/2026-12-31-blog-band-design.md`).

| Address | Who | What |
|---|---|---|
| `GET /api/posts?find=&blog=&page=`, `GET /api/posts/<where>/<slug>` | anyone; a key adds the archive while it is private | What a reader could open, as JSON. Never a draft, never a hidden post |
| `GET`, `POST /api/drafts`; `GET`, `PUT`, `DELETE /api/drafts/<id>` | a writer's key | Its own drafts, while the author has not saved them. Three waiting at most |
| `GET /api/drafts/<id>`, `PUT /api/readings/<id>?mark=` | a reader's key | A daemon's words to read aloud, and the MP3 of them |

- **No key can publish.** Keys are made and revoked on `/names/`, shown once, kept as a hash, and work from home only.
- **The voice comes from the key**, and the first save at the desk makes a draft the author's.
- **A draft brings its sources**, shown to the author only. Drafts are refused while the secret patterns are missing.
- **Publishing is checked for the author too**, who may publish anyway.
- **A recording is of exact words.** It carries their mark; if the voice, title or text changes, the player goes until they are
  read again. It is public only once the author approves it, which publishing does for the one shown at the desk.
- DAEMONS' `tools/blog.py` and `tools/readpost.py` are the other side of the door.

## Calls made by the builder (for the user to check)

1. The blog respects ComfyUI's and the music door's own queues; no new shared lock with the companion in v1.
2. Generation is off when the secret patterns are missing.
3. Archive images are copied in, not linked.
4. Port 4785; repo name `daemons-blog`; symlink `blog/` from DAEMONS.
5. A reader's last theme is remembered in a cookie; that is their "configuration" in v1.

## THE DESK, whole posts and letters (2027-01-01, DRAFT)

DAEMONS' `docs/superpowers/specs/2026-12-31-blog-band-design.md`, sections 4, 9, 14 and 15, is the design; this is what is here.

| Address | Key | What |
|---|---|---|
| `GET /api/desk` | any | The types, the requests waiting, the ideas in the author's order, and the ones let go |
| `POST /api/ideas` | any | An idea for the plan (`src/desk.mjs`, twelve open at most) |
| `PUT /api/requests/<id>` | a writer's | `{ticket}`: the request is filed as that ticket, once |
| `PUT /api/checks/<id>` | a reader's | `{mark, by, findings}` of these very words. A finding is a `must` or a `suggest` |
| `PUT /api/covers/<id>?alt=` | a reader's | PNG, JPEG or WebP, known by its bytes, with a description |
| `POST /api/covers/<id>`, `GET` the same | a reader's | `{prompt, alt}`: a cover painted by FLUX at home; and the newest, to look at |
| `POST /api/letter` | none | A reader's letter, while letters are open |

- `/desk/` is the author's only. The blog holds no key to the tickets: a request waits until DAEMONS' `tools/editorial.py` fetches it.
- A daemon's post that lacks its check, cover or reading is held once on *Publish*; *Publish anyway* publishes it.
- LANGMUSAI (`house_voice` in the settings) files by subject; *Daemon entry* is for guests.
- A cover and a letter are public only once approved. The home model that answers has no tools, and a letter is framed as a stranger's words.

## Every article: its cover and its reading (2027-01-01, DRAFT)

*DAEMONS T-938 and T-939 (the user, 2027-01-01): every article has a cover made for it by the home model, and a reading.*

| Address | Key | What |
|---|---|---|
| `GET /api/readings/due?most=20` | a reader's | What waits for its reading: a daemon's drafts, then the published posts, then the archive |
| `GET /api/aloud/entry/<id>`, `/api/aloud/archive/<id>` | a reader's | The words to read and their mark; `own` says whether a daemon wrote them |
| `PUT /api/readings/archive/<id>?mark=&seconds=&by=daemon:N` | a reader's | An archive post's recording. `by` is needed for any words a daemon did not write, and the player names it |

- **Covers without asking** (`src/coverer.mjs`): the home model (the Tiiny's, through LiteLLM) reads the article and
  answers with the picture and its description; FLUX paints it at 1152 by 640. One at a time: what was just published,
  then a daemon's waiting draft, then any published post, then, between midnight and six in Toronto, the archive. The
  author's own draft is covered when *Paint a cover* is pressed. A cover that fails is tried again after twelve hours.
- **Readings of every article**, while *Read every article aloud* is on (the default). Off, only the daemons' own posts
  are read, as before. The blog makes no recording: DAEMONS' `tools/blog.py readings --record` does, on a home machine.
- **MADE** (`/made/`) holds what the home machines made and the two settings. Nothing there is seen or heard by anyone
  else until it is approved; *Approve all* takes a whole archive's at once. An archive post's cover and reading are in
  colour, outside the grey of the past, as SYNESTHESIA's versions are.
- Covers and readings carry the kind of article (`kind`: `entry` or `archive`); a reading also says who read it (`reader`).

## Left to the builder

- Markdown renderer and HTML sanitiser (small vetted dependencies are fine).
- Sign-in mechanics (a single admin, hashed password set at first run from home only, EUDAIMONIA's pattern).
- Exact limits, image size, song length (about 60 s), retelling length.
