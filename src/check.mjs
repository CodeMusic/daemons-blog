// What must never reach a page in new writing: DAEMONS' four secrets (their patterns are read from the author's
// private file, never kept here), the frightening word daemons are taken for, and the personal terms the author lists.
// It names what matched, never the matched text.
import { existsSync, readFileSync, statSync } from "node:fs";

// The word, built so this file never spells it.
export const THE_OTHER_WORD = new RegExp("\\bd" + "emon(?:s|ic|ically)?\\b", "i");

export function parsePatterns(text, fallbackLabel = "PATTERN") {
  const out = [];
  let label = fallbackLabel;
  for (const raw of String(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.startsWith("## ")) { label = line.slice(3).trim(); continue; }
    if (!line.trim() || line.startsWith("#")) continue;
    try { out.push({ label, rx: new RegExp(line, "i") }); } catch { /* a line that is not a pattern is skipped */ }
  }
  return out;
}

/** The secret patterns and the personal list, reloaded when either file changes. ok=false when the secrets are missing. */
export function makeChecker({ secretsFile, personalFile } = {}) {
  let seen = "", cache = { ok: false, patterns: [] };
  const stamp = (f) => (f && existsSync(f) ? `${f}:${statSync(f).mtimeMs}` : `${f}:none`);
  function load() {
    const key = stamp(secretsFile) + "|" + stamp(personalFile);
    if (key === seen) return cache;
    seen = key;
    const ok = Boolean(secretsFile && existsSync(secretsFile));
    const patterns = ok ? parsePatterns(readFileSync(secretsFile, "utf8"), "SECRET") : [];
    if (personalFile && existsSync(personalFile)) patterns.push(...parsePatterns(readFileSync(personalFile, "utf8"), "PERSONAL"));
    cache = { ok, patterns };
    return cache;
  }
  return {
    get ok() { return load().ok; },
    /** Labels of everything that matched (empty when clean). */
    check(text) {
      const s = String(text ?? "");
      const hits = new Set();
      for (const { label, rx } of load().patterns) if (rx.test(s)) hits.add(label);
      if (THE_OTHER_WORD.test(s)) hits.add("THE OTHER WORD");
      return [...hits];
    },
  };
}
