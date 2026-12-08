// One author signs in. The first password is set at /setup, only from home (this machine, the private network or the
// tailnet) and only while no one exists; scrypt hashes; a session cookie with its own CSRF token.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { setting, setSetting } from "./db.mjs";

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(String(pw), salt, 64).toString("hex")}`;
}
export function verifyPassword(pw, stored) {
  const [k, s, h] = String(stored ?? "").split(":");
  if (k !== "scrypt" || !s || !h) return false;
  const want = Buffer.from(h, "hex"), got = scryptSync(String(pw), Buffer.from(s, "hex"), want.length);
  return timingSafeEqual(want, got);
}

/** Home: loopback, the private ranges, and the tailnet (100.64.0.0/10). */
export function isHome(addr) {
  const a = String(addr ?? "").replace(/^::ffff:/, "");
  if (a === "::1" || a.startsWith("127.") || a.startsWith("10.") || a.startsWith("192.168.")) return true;
  const m = a.match(/^(\d+)\.(\d+)\./);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return (x === 172 && y >= 16 && y <= 31) || (x === 100 && y >= 64 && y <= 127);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const raw = part.slice(i + 1).trim();
    try { out[part.slice(0, i).trim()] = decodeURIComponent(raw); } catch { /* not one of ours */ }
  }
  return out;
}

const DAY = 24 * 3600 * 1000;

// The sign-in name and the name on entries are two things (T-687, the user, 2026-12-07): users.name signs in, in any case,
// and the setting pen_name is what a reader sees ("by the author" while it is empty). The pen name signs in too.
export function makeAuth(db) {
  const auth = {
    hasUser: () => Boolean(db.prepare("SELECT 1 FROM users LIMIT 1").get()),
    setup(name, pw, addr) {
      if (!isHome(addr)) throw new Error("The first sign-in is set from home only.");
      if (auth.hasUser()) throw new Error("The author is already set.");
      if (String(pw).length < 10) throw new Error("At least ten characters.");
      db.prepare("INSERT INTO users (name, hash) VALUES (?, ?)").run(String(name).trim() || "author", hashPassword(pw));
    },
    signIn(name, pw) {
      const said = String(name ?? "").trim().toLowerCase();
      const pen = setting(db, "pen_name", "").toLowerCase();
      const u = db.prepare("SELECT * FROM users").all().find((x) => x.name.toLowerCase() === said || (pen && pen === said));
      if (!u || !verifyPassword(pw, u.hash)) return null;
      const token = randomBytes(24).toString("hex"), csrf = randomBytes(16).toString("hex");
      db.prepare("DELETE FROM sessions WHERE expires < ?").run(Date.now());
      db.prepare("INSERT INTO sessions (token, name, csrf, expires) VALUES (?, ?, ?, ?)").run(token, u.name, csrf, Date.now() + 30 * DAY);
      return token;
    },
    session(req) {
      const token = parseCookies(req.headers.cookie).blog_session;
      if (!token) return null;
      const s = db.prepare("SELECT * FROM sessions WHERE token = ?").get(token);
      return s && s.expires > Date.now() ? s : null;
    },
    signOut(req) {
      const token = parseCookies(req.headers.cookie).blog_session;
      if (token) db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    },
    rename(old, login, pen) {
      login = String(login ?? "").trim(); pen = String(pen ?? "").trim();
      if (!login) throw new Error("A name to sign in with, please.");
      if (login.length > 80 || pen.length > 80) throw new Error("At most eighty characters.");
      db.prepare("UPDATE users SET name = ? WHERE name = ?").run(login, old);
      db.prepare("UPDATE sessions SET name = ? WHERE name = ?").run(login, old);
      setSetting(db, "pen_name", pen);
    },
    changePassword(name, pw) {
      if (String(pw).length < 10) throw new Error("At least ten characters.");
      db.prepare("UPDATE users SET hash = ? WHERE name = ?").run(hashPassword(pw), name);
    },
  };
  return auth;
}
