#!/usr/bin/env node
// The daemons a voice can be chosen from, read from the companion's species.json (its origin/main when the checkout is a
// git repo, so a stale working copy does not matter) into $BLOG_DATA/daemons.json: number, name, types, INDEX entries
// and the line each one says. Run again whenever the companion's daemons change.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const companion = resolve(process.argv[2] ?? process.env.COMPANION ?? "../daemons-companion");
const out = resolve(process.env.BLOG_DATA ?? "data");
let raw;
try { raw = execFileSync("git", ["-C", companion, "show", "origin/main:server/data/species.json"], { encoding: "utf8", maxBuffer: 64 << 20 }); }
catch { const f = join(companion, "server/data/species.json"); if (!existsSync(f)) { console.error(`no species.json under ${companion}`); process.exit(1); } raw = readFileSync(f, "utf8"); }
const species = JSON.parse(raw);
const daemons = Object.entries(species).map(([n, s]) => ({
  number: Number(s.national ?? n), name: s.name, types: s.types ?? [], category: s.category ?? "",
  index: [s.entry?.CONTENT, s.entry?.CONTEXT].filter(Boolean).map((t) => t.replace(/\n/g, " ")), said: s.said ?? "",
})).filter((d) => d.name && d.name !== "?" && d.said).sort((a, b) => a.number - b.number);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "daemons.json"), JSON.stringify(daemons, null, 1));
console.log(`${daemons.length} daemons -> ${join(out, "daemons.json")}`);
