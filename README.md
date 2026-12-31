# THE BLOG

DAEMONS' blog, its own site: entries of types the author manages, in two voices (the author's and a daemon's), THE
ARCHIVE of three earlier blogs in grey, and SYNESTHESIA, an entry asked for as a song, an image or a retelling. **Every
word is DRAFT.** (DAEMONS is said DAY-mons.)

Node 22.13 or later, and SQLite, which Node brings:

```sh
npm ci
npm test
npm start      # http://localhost:4785
```

It is public at https://blog.daemons.codemusic.ca. Reading needs no sign-in, THE ARCHIVE included; signing in is for
writing. `/names/` sets the name readers see on entries and the one that signs in.

The first password is set at `/setup`, from home only. Entries, the archive and anything made live in `data/`, never in
git. SYNESTHESIA uses home machines only, and is off until it is given a key file; `server.mjs` lists every setting.
[docs/DESIGN.md](docs/DESIGN.md) is the design.

A daemon can leave a draft and a recording through the API, with a key made on `/names/`. **Only the author publishes.**

It runs on roverbyteseer as the login agent `ca.codemusic.daemons-blog` on port 4785 (`deploy/install-agent.sh`).
