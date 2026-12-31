// The daemons' keys. A writer's key opens the door for drafts and carries the voice it signs in; a reader's key opens
// the text of what is to be read aloud and takes the recording. Neither can publish. A key is shown once, when it is
// made; only its hash is kept. It works from home only, so a key that got out opens nothing.
import { createHash, randomBytes } from "node:crypto";
import { isHome } from "./auth.mjs";
import { now } from "./db.mjs";

export const KEY_KINDS = ["writer", "reader"];
const hash = (key) => createHash("sha256").update(key).digest("hex");

export function makeKeys(db) {
  return {
    list: () => db.prepare("SELECT id, kind, voice, label, created, used FROM keys ORDER BY id").all(),
    make({ kind, voice = "", label = "" }) {
      if (!KEY_KINDS.includes(kind)) throw new Error("A key is a writer's or a reader's.");
      if (kind === "writer" && !/^daemon:\d+$/.test(voice)) throw new Error("Pick the daemon this key signs as.");
      const key = `blog_${kind}_${randomBytes(24).toString("hex")}`;
      db.prepare("INSERT INTO keys (kind, voice, label, hash, created) VALUES (?, ?, ?, ?, ?)")
        .run(kind, kind === "writer" ? voice : "", String(label).trim().slice(0, 80), hash(key), now());
      return key;
    },
    revoke(id) { db.prepare("DELETE FROM keys WHERE id = ?").run(id); },
    /** The key a request carries: null when it has none, false when it has one that does not open anything. */
    of(req) {
      const said = String(req.headers.authorization ?? "").match(/^Bearer (\S+)$/)?.[1];
      if (!said) return null;
      if (!isHome(req.socket.remoteAddress) || req.headers["x-forwarded-for"]) return false;
      const k = db.prepare("SELECT id, kind, voice, label FROM keys WHERE hash = ?").get(hash(said));
      if (!k) return false;
      db.prepare("UPDATE keys SET used = ? WHERE id = ?").run(now(), k.id);
      return k;
    },
  };
}
