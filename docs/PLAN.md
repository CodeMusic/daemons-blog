# THE BLOG v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a blog on roverbyteseer:4785 that the user writes in from the browser: entries of managed types in two
voices, THE ARCHIVE of three past blogs in grey, and SYNESTHESIA (song, image, retelling) held for the user's OK.

**Architecture:** one Node 22 process (`server.mjs`) over `node:sqlite`, pages rendered on the server as HTML strings,
a single in-process worker that makes SYNESTHESIA versions one at a time on the home machines. The data (database,
media, config) lives in `BLOG_DATA` (default `./data`, gitignored), never in git.

**Tech Stack:** Node 22 (`node:sqlite`, `node:test`, `node:crypto` scrypt), `marked` (Markdown), `sanitize-html`
(archive HTML and rendered Markdown). No front-end framework; one small `public/js/blog.js`.

**Spec:** `docs/DESIGN.md`

## Global Constraints

- Node 22 from `/opt/homebrew/opt/node@22/bin/node`; port **4785**; login agent **`ca.codemusic.daemons-blog`**.
- Nothing personal, no key, none of the four secrets in the repo; `tools/check_secrets.py` (daemons-site's) passes before every push.
- The frightening word is never written: the checker builds it as `"\\bd" + "emon"`.
- Every word a reader sees is marked DRAFT in the footer until the user approves the site.
- Home machines only: LiteLLM model **`tiiny-35b`** (thinking off, `chat_template_kwargs.enable_thinking=false`),
  ComfyUI **FLUX.2 klein** graph at `http://roverbyteseer:8008`, music door `http://roverbyteseer:4002/v1/sleep/*`;
  the key is read at start from `BLOG_KEY_FILE` (an env file holding `LITELLM_MASTER_KEY=`), never logged.
- Generation refuses to run when the secret patterns file (`BLOG_SECRETS`) is missing.

## Review Focus

1. A type removed while entries use it: the entries move to `uncategorised`, nothing is lost, and the built-in type
   cannot be removed (test in Task 2).
2. Hostile HTML in an archive post or in Markdown (`<script>`, `onerror=`, `javascript:` links) never reaches a page
   (test in Task 2 and Task 4).
3. A reader asking for the same version twice, or many: one job is queued, and a visitor's daily limit holds (test in Task 6).
4. A version still waiting for approval is shown only to the reader who asked (by cookie) and to the signed-in user (test in Task 6).
5. The import re-run on the same blog adds nothing twice and keeps a post's `hidden` flag (test in Task 4).

---

### Task 1: Skeleton, database, router
**Files:** `package.json`, `.gitignore`, `server.mjs`, `src/db.mjs`, `src/http.mjs`, `test/db.test.mjs`
**Produces:** `openDb(path) -> DatabaseSync` (schema below, seeded types `psychology, comp-sci, daemon, field-note,
uncategorised(builtin)` and themes `fairy-tale, thriller, daemons`); `createServer({db, dataDir}) -> http.Server`;
`route(method, pattern, handler)` with `:param` capture.
Schema: `types(slug pk, name, colour, builtin, ord)`, `themes(slug pk, name, prompt, ord)`, `entries(id, slug unique,
title, body_md, type, voice, state, created, published, updated)`, `notes(id, entry_id, voice, body_md, state, created)`,
`archive(id, blog, url unique, slug, title, date, html, flags, hidden)`, `versions(id, target_kind, target_id, kind,
theme, state, text, file, asker, error, created, made)` with unique `(target_kind,target_id,kind,theme)`,
`users(name pk, hash)`, `sessions(token pk, name, expires)`, `asks(asker, day, n)`.
- [ ] test: `openDb(':memory:')` has the five types with `uncategorised.builtin=1`, three themes; reopening does not reseed.
- [ ] implement; `node --test` passes; commit.

### Task 2: Types, entries, public pages
**Files:** `src/store.mjs`, `src/markdown.mjs`, `src/pages.mjs`, `public/css/blog.css`, `test/store.test.mjs`, `test/pages.test.mjs`
**Produces:** `store.types.list/add/update/remove(slug,{confirm})` — `remove` returns `{needsConfirm:true,count}` when
entries use it and `confirm` is false; with confirm moves them to `uncategorised`; throws on builtin.
`store.entries.save({...}) / bySlug / published({type,limit})`. `md(text) -> safe html`.
Pages: `/`, `/type/:slug/`, `/entry/:slug/`, `/feed.xml`, 404.
- [ ] tests: remove-with-entries flow; `md('<script>x</script>[a](javascript:1)')` contains no `<script` and no `javascript:`; `/entry/:slug/` of a draft is 404 to the public.
- [ ] implement; tests pass; commit.

### Task 3: Sign-in, WRITE and TYPES
**Files:** `src/auth.mjs`, `src/admin.mjs`, `test/auth.test.mjs`
**Produces:** `hashPassword/verifyPassword` (scrypt); `/setup` only when no user exists and only from loopback, private
or tailnet addresses (`10.*, 192.168.*, 100.64/10, 127.*, ::1`); `/signin`, `/signout`; `requireUser(req)`.
`/write/` list, `/write/new`, `/write/:id` (type, voice, title, Markdown, preview, draft/publish), `/types/`
(add, rename, recolour, remove with the count warning and a confirm), themes on the same page. POSTs carry a CSRF
token from the session.
- [ ] tests: setup refused from a public address; refused once a user exists; wrong password fails; POST without CSRF is 403.
- [ ] implement; commit.

### Task 4: THE ARCHIVE
**Files:** `tools/import_archive.mjs`, `src/check.mjs`, `src/archive.mjs` (pages), `test/import.test.mjs`
**Produces:** `checkText(text, {patterns}) -> string[]` (labels of what matched: secret sections, `THE OTHER WORD`,
`PERSONAL` from `BLOG_PERSONAL` patterns); `loadPatterns(file) -> {ok, patterns}`. Import: WordPress public API
(`/rest/v1.1/sites/<site>/posts/?number=100&page=N&fields=URL,title,date,content,slug`) for `seeingsharpca` and
`neuralcrossroads`; PsychologyCode from `$DAEMONS/docs/archive/psychologycode/0*.md` (front matter: title, date,
link). Images under `content` copied to `data/media/archive/<blog>/` and rewritten. Upsert by `url`, keeping `hidden`.
Pages `/archive/`, `/archive/:blog/`, `/archive/:blog/:slug/` with `body.past` (grayscale); `/flagged/` signed-in (hide/keep).
The archive's public pages answer 404 to the public until `settings.archive_public=1`, set from `/flagged/`.
- [ ] tests: import twice from a fixture feed -> same row count, `hidden` kept; `checkText` flags the built word; a hostile `<img onerror>` is cleaned.
- [ ] implement; run the real import; commit.

### Task 5: SYNESTHESIA
**Files:** `src/synesthesia.mjs`, `src/makers.mjs` (retell, paint, sing), `public/js/blog.js`, `test/synesthesia.test.mjs`
**Produces:** `ask({targetKind,targetId,kind,theme,asker}) -> {version, queued}` — existing version returned, else a
`queued` row; per-asker limit **6 a day**; queue cap **20**. `worker.tick()` takes the oldest queued, makes it, checks
text with `checkText` (fail -> `failed`, text dropped), saves to `waiting`. `visible(version, {asker,user})`.
Makers: retelling -> LiteLLM chat (`tiiny-35b`, thinking off, theme prompt, ~400 words); image -> Tiiny words a
one-line prompt, ComfyUI klein 768x768, PNG into `data/media/versions/`, `/free` after; song -> Tiiny writes caption +
short lyrics, music door `{song:true, caption, lyrics, seconds:60}`, FLAC saved. Before an image the ComfyUI queue must
be empty; before a song nothing may be `making` there (the door's job state). `/versions/` approve, decline (deletes),
delete. API: `POST /api/ask`, `GET /api/version/:id`.
- [ ] tests (makers stubbed): second ask returns the same version; 7th ask in a day refused; waiting version hidden from another asker; text with the built word ends `failed`; no patterns file -> `ask` refuses.
- [ ] implement; commit.

### Task 6: A daemon's voice
**Files:** `src/voice.mjs`, `tools/fetch_daemons.mjs`, `test/voice.test.mjs`
**Produces:** `daemons()` from `data/daemons.json` (built by `fetch_daemons.mjs` from the companion's
`server/data/species.json`: number, name, types, INDEX entries, `said`); `draftInVoice({daemon, prompt, entry?}) -> text`
(Tiiny, thinking off; its context as CFM: what came in = prompt/entry; context = INDEX + said + types). Editor's
"Draft in its voice"; margin notes on `/write/:id` (draft -> approve). Notes shown beside the entry, labelled.
- [ ] test (maker stubbed): the draft prompt holds the daemon's `said` and the user's prompt; a note in `draft` is not public.
- [ ] implement; commit.

### Task 7: Deploy and show
**Files:** `deploy/start.sh`, `deploy/install-agent.sh`, `README.md`, `tools/check_secrets.py`
- [ ] `check_secrets.py` passes; push; clone on roverbyteseer; `npm ci`; install agent; import; `/setup` from home.
- [ ] screenshots of home, an entry, the archive picker and a grey post, a SYNESTHESIA version, WRITE and TYPES; send them.
