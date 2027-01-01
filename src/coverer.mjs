// Every article gets a cover of its own, made at home without being asked: the home model (the Tiiny's, through LiteLLM)
// reads the article and chooses the picture and its description, and FLUX paints it on the easel. One at a time, and
// it waits for the author like anything else made here. A daemon's waiting draft comes first, then the published posts;
// the archive is covered only at night. A cover asked for by the author goes before all of them.
import { setting } from "./db.mjs";
import { kindOf } from "./readings.mjs";

export const SIZE = { width: 1152, height: 640 };
export const NIGHT = { from: 0, to: 6 };       // the hours, in Toronto, when the archive is covered
const RETRY = 12 * 3600_000;                    // a cover that could not be made is tried again after this long

export function makeCoverer({ db, store, desk, articles, makers, checker, log = () => {}, clock = () => new Date() }) {
  const failed = new Map(), wanted = [];
  const key = (t) => `${kindOf(t)}:${t.id}`;
  const has = (t) => Boolean(desk.covers.current(t, { waiting: true }));
  const lacks = (t) => t && !has(t) && !((failed.get(key(t)) ?? -Infinity) > clock().getTime() - RETRY);
  const auto = () => setting(db, "covers_auto", "1") === "1";
  const night = () => {
    const hour = Number(new Intl.DateTimeFormat("en-CA", { hour: "numeric", hourCycle: "h23", timeZone: "America/Toronto" }).format(clock()));
    return hour >= NIGHT.from && hour < NIGHT.to;
  };
  const drafts = () => store.pieces.list().map((p) => store.entries.get(p.entry_id)).filter((e) => e && e.state !== "published");
  const archived = () => db.prepare("SELECT id FROM archive WHERE hidden = 0 ORDER BY date DESC").all().map((a) => articles.get("archive", a.id));

  /** The article whose cover is made next, or null. */
  function next() {
    while (wanted.length) {
      const t = articles.get(wanted[0].kind, wanted[0].id);
      if (t && (wanted[0].again || !has(t))) return t;
      wanted.shift();
    }
    if (!auto()) return null;
    for (const e of drafts()) if (lacks(e)) return e;
    for (const e of store.entries.published({ limit: 10_000 })) if (lacks(e)) return e;
    if (night()) for (const t of archived()) if (lacks(t)) return t;
    return null;
  }

  const coverer = {
    auto,
    /** Make this one's next, whatever the hour. Again: paint another though it has one, which stays until the new one is approved. */
    want(t, { again = false } = {}) {
      failed.delete(key(t));
      const w = wanted.find((x) => x.kind === kindOf(t) && x.id === t.id);
      if (w) w.again ||= again; else wanted.push({ kind: kindOf(t), id: t.id, again });
      coverer.poke?.();
    },
    wanted: (t) => wanted.some((w) => w.kind === kindOf(t) && w.id === t.id),
    /** How many articles have no cover yet. */
    left: () => ({ posts: store.entries.all().filter((e) => (e.state === "published" || store.pieces.get(e.id)) && !has(e)).length,
      archive: archived().filter((t) => !has(t)).length }),
    /** Make the next cover. Returns "idle", "busy", "made" or "failed". */
    async tick() {
      if (!checker.ok || !makers?.coverPrompt) return "idle";
      const t = next();
      if (!t) return "idle";
      const done = () => { const i = wanted.findIndex((w) => w.kind === kindOf(t) && w.id === t.id); if (i >= 0) wanted.splice(i, 1); };
      try {
        const { prompt, alt } = await makers.coverPrompt({ title: t.title, text: t.body_md });
        const hits = checker.check(`${prompt}\n${alt}`);
        if (hits.length) throw new Error(`its picture's words matched ${hits.join(", ")}`);
        const bytes = await makers.paint(prompt, undefined, SIZE);
        desk.covers.add(t, bytes, alt);
        done();
        log(`cover made for ${key(t)}`);
        return "made";
      } catch (e) {
        if (e.message === "BUSY") return "busy";     // the easel is someone else's just now
        failed.set(key(t), clock().getTime());
        done();
        log(`cover for ${key(t)} not made: ${e.message}`);
        return "failed";
      }
    },
  };

  let timer = null, running = false, every = 5 * 60_000, started = false;
  async function loop() {
    if (running) return;
    running = true;
    let r = "idle";
    try { r = await coverer.tick(); } catch (e) { log(`covers: ${e.message}`); }
    finally { running = false; }
    timer = setTimeout(loop, r === "made" || r === "failed" || (r === "idle" && wanted.length) ? 1000 : r === "busy" ? 60_000 : every);
  }
  coverer.start = (everyMs = every) => { every = everyMs; started = true; timer = setTimeout(loop, 2000); };
  coverer.stop = () => { started = false; clearTimeout(timer); };
  /** Something was asked for: look now rather than at the next round. */
  coverer.poke = () => { if (started && !running) { clearTimeout(timer); timer = setTimeout(loop, 0); } };
  return coverer;
}
