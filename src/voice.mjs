// A daemon's voice. A daemon writes as its own loop runs (the CFM): what came in (the author's prompt, or the entry it
// sits beside), its context (its INDEX entries, the line it says, its types), and what it gives back. The model
// drafts; the author edits and approves. Nothing a daemon drafts is public until then.
import { existsSync, readFileSync } from "node:fs";

export function loadDaemons(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []; } catch { return []; }
}

export function voicePrompt(daemon, { prompt = "", entry = null, note = false }) {
  const system = [
    `You are ${daemon.name}, a daemon (said DAY-mons): a small mind of the ${daemon.types.join(" and ")} type${daemon.types.length > 1 ? "s" : ""}.`,
    `What is written about you: ${daemon.index.join(" ")}`,
    `What you say of yourself: "${daemon.said}"`,
    "Write in your own voice, first person, as that line sounds: plain, particular, a little strange. You notice; you do not lecture.",
    "Never name the theory behind you, never use the word for evil spirits, never name a real person.",
    note ? "Write a margin note on the author's entry: two to four sentences, what you noticed in it from where you stand."
         : "Write a blog entry of 250 to 450 words in Markdown paragraphs, no heading.",
  ].join("\n");
  const user = note
    ? `The author's entry, "${entry.title}":\n\n${String(entry.body_md).slice(0, 8000)}`
    : `${prompt || "Write about something you noticed this week."}${entry?.body_md ? `\n\nWhat you wrote so far:\n${String(entry.body_md).slice(0, 6000)}` : ""}`;
  return { system, user };
}

export async function draftInVoice(makers, checker, daemon, opts) {
  const { system, user } = voicePrompt(daemon, opts);
  const text = await makers.chat(system, user, opts.note ? 300 : 1000);
  const hits = checker.check(text);
  if (hits.length) throw new Error(`The draft matched ${hits.join(", ")}; ask again.`);
  return text;
}
