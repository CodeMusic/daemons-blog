// The home machines, asked for one thing each. Nothing paid: the Tiiny's model through roverbyteseer's LiteLLM,
// FLUX.2 klein through ComfyUI, ACE-Step through the companion's keyed music door. The key is read from a file at
// start and never logged.
import { existsSync, readFileSync } from "node:fs";

export function readKey(file, name = "LITELLM_MASTER_KEY") {
  if (!file || !existsSync(file)) return "";
  const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, "") : "";
}

export function makeMakers({ llm = "http://roverbyteseer:4000", model = "tiiny-35b", comfy = "http://roverbyteseer:8008",
  door = "http://roverbyteseer:4002", key = "", f = fetch, wait = 3000 } = {}) {
  const auth = { authorization: `Bearer ${key}`, "content-type": "application/json" };

  async function chat(system, user, maxTokens = 900) {
    const r = await f(`${llm}/v1/chat/completions`, { method: "POST", headers: auth, signal: AbortSignal.timeout(240_000),
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.8, chat_template_kwargs: { enable_thinking: false },
        messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
    if (!r.ok) throw new Error(`the mind said ${r.status}`);
    const j = await r.json();
    const text = String(j?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!text) throw new Error("the mind said nothing");
    return text;
  }

  const RULES = "Never use the word for evil spirits; the small minds in this world are daemons, said DAY-mons. " +
    "No real people's names. Write in plain English.";

  async function retell({ title, text, theme }) {
    return chat(`You retell writing as a different kind of story. ${theme.prompt} Keep the ideas of the original; change the telling. ` +
      `About 350 words, in Markdown paragraphs, with no heading. ${RULES}`, `Title: ${title}\n\n${text.slice(0, 12000)}`);
  }

  async function picturePrompt({ title, text }) {
    return chat(`You describe ONE picture that holds the feeling of a piece of writing, for an image model. One sentence of at most ` +
      `60 words: the subject, the setting, the light, the colours, the style (painterly, rich colour). No words or letters in the picture. ${RULES}`,
      `Title: ${title}\n\n${text.slice(0, 6000)}`, 200);
  }

  /** A cover for one article: what to paint, and the same picture said plainly for those who cannot see it. */
  async function coverPrompt({ title, text }) {
    const ask = () => chat(`You choose the cover picture for one article on a blog, made for that article and no other. Reply in exactly this form:\n` +
      `PICTURE: <one sentence of at most 60 words for an image model: the subject, the setting, the light, the colours, the style ` +
      `(painterly, rich colour, wide landscape framing). No words or letters in the picture.>\n` +
      `DESCRIBED: <one or two plain sentences saying what the picture shows, for a reader who cannot see it>\n${RULES}`,
      `Title: ${title}\n\n${text.slice(0, 6000)}`, 300);
    // it slips out of the form now and then, and a cover that failed waits twelve hours: so it is asked up to three times
    const said = (out, word) => (out.match(new RegExp(`${word}[*_\\s]*:[*_\\s]*(.+)`, "i"))?.[1] ?? "").replace(/[*_\s]+$/, "").trim();
    let prompt = "", alt = "";
    for (let n = 0; n < 3 && !prompt; n++) { const out = await ask(); prompt = said(out, "PICTURE"); alt = said(out, "DESCRIBED"); }
    if (!prompt) throw new Error("the mind chose no picture");
    return { prompt: prompt.slice(0, 2000), alt: (alt || prompt).slice(0, 400) };
  }

  async function paint(prompt, seed = Math.floor(Math.random() * 2 ** 31), { width = 768, height = 768 } = {}) {
    const q = await (await f(`${comfy}/queue`)).json();
    if (q.queue_running?.length || q.queue_pending?.length) throw new Error("BUSY");
    const graph = {
      "1": { class_type: "UNETLoader", inputs: { unet_name: "flux-2-klein-4b.safetensors", weight_dtype: "default" } },
      "2": { class_type: "CLIPLoader", inputs: { clip_name: "qwen_3_4b.safetensors", type: "flux2" } },
      "3": { class_type: "VAELoader", inputs: { vae_name: "flux2-vae.safetensors" } },
      "4": { class_type: "CLIPTextEncode", inputs: { text: prompt, clip: ["2", 0] } },
      "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } },
      "6": { class_type: "CFGGuider", inputs: { model: ["1", 0], positive: ["4", 0], negative: ["5", 0], cfg: 1.0 } },
      "9": { class_type: "EmptyFlux2LatentImage", inputs: { width, height, batch_size: 1 } },
      "10": { class_type: "Flux2Scheduler", inputs: { steps: 4, width, height } },
      "11": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
      "12": { class_type: "RandomNoise", inputs: { noise_seed: seed } },
      "13": { class_type: "SamplerCustomAdvanced", inputs: { noise: ["12", 0], guider: ["6", 0], sampler: ["11", 0], sigmas: ["10", 0], latent_image: ["9", 0] } },
      "14": { class_type: "VAEDecode", inputs: { samples: ["13", 0], vae: ["3", 0] } },
      "15": { class_type: "SaveImage", inputs: { images: ["14", 0], filename_prefix: "daemons-blog" } },
    };
    const sent = await f(`${comfy}/prompt`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: graph, client_id: "daemons-blog" }) });
    if (!sent.ok) throw new Error(`the easel refused (${sent.status})`);
    const id = String((await sent.json()).prompt_id ?? "");
    const until = Date.now() + 6 * 60_000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, wait));
      const run = (await (await f(`${comfy}/history/${id}`)).json())[id];
      if (run?.status?.status_str === "error") throw new Error("the easel could not paint it");
      const img = run?.outputs ? Object.values(run.outputs).flatMap((o) => o.images ?? [])[0] : null;
      if (!img) continue;
      const q2 = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder ?? "", type: img.type ?? "output" });
      const png = await f(`${comfy}/view?${q2}`);
      if (!png.ok) throw new Error("the painting could not be fetched");
      const bytes = Buffer.from(await png.arrayBuffer());
      // let FLUX go when nothing else waits: it and ACE-Step together once filled the machine (2026-11-14)
      try {
        const q3 = await (await f(`${comfy}/queue`)).json();
        if (!q3.queue_running?.length && !q3.queue_pending?.length)
          await f(`${comfy}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
      } catch { /* it lets go when it needs to */ }
      return bytes;
    }
    throw new Error("the easel took too long");
  }

  async function songWords({ title, text }) {
    const out = await chat(`You turn writing into a short song. Reply in exactly this form:\nCAPTION: <a music style description: genre, instruments, mood, tempo; at most 30 words>\nLYRICS:\n[verse]\n<4 lines>\n[chorus]\n<4 lines>\n[verse]\n<4 lines>\n[chorus]\n<4 lines>\n${RULES}`,
      `Title: ${title}\n\n${text.slice(0, 6000)}`, 500);
    const caption = (out.match(/CAPTION:\s*(.+)/i)?.[1] ?? "gentle acoustic song, warm, reflective").trim();
    const lyrics = (out.split(/LYRICS:\s*/i)[1] ?? "").trim();
    if (!lyrics) throw new Error("the song had no words");
    return { caption, lyrics };
  }

  async function sing({ caption, lyrics, seconds = 60 }) {
    const asked = await f(`${door}/v1/sleep/make`, { method: "POST", headers: auth, body: JSON.stringify({ song: true, caption, lyrics, seconds }) });
    if (asked.status === 429 || asked.status === 503) throw new Error("BUSY");
    if (!asked.ok) throw new Error(`the music maker said ${asked.status}`);
    const { job } = await asked.json();
    try {
      const until = Date.now() + 30 * 60_000;
      let st = { state: "queued" };
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, wait * 2));
        const q = await f(`${door}/v1/sleep/job/${job}`, { headers: auth });
        if (!q.ok) throw new Error(`the music maker lost the song (${q.status})`);
        st = await q.json();
        if (st.state === "done" || st.state === "failed") break;
      }
      if (st.state !== "done") throw new Error(st.error ?? "the song took too long");
      const got = await f(`${door}/v1/sleep/file/${job}.flac`, { headers: auth });
      if (!got.ok) throw new Error(`the music maker kept no file (${got.status})`);
      return Buffer.from(await got.arrayBuffer());
    } finally {
      await f(`${door}/v1/sleep/file/${job}`, { method: "DELETE", headers: auth }).catch(() => {});
    }
  }

  /** Is each machine there? (for the VERSIONS page and to switch SYNESTHESIA off politely) */
  async function health() {
    const ok = async (url, opts = {}) => { try { return (await f(url, { ...opts, signal: AbortSignal.timeout(4000) })).ok; } catch { return false; } };
    return { mind: await ok(`${llm}/health/liveliness`), easel: await ok(`${comfy}/system_stats`),
      music: await ok(`${door}/health`) };
  }

  return { chat, retell, picturePrompt, coverPrompt, paint, songWords, sing, health };
}
