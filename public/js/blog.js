// THE BLOG's small script: the editor's live preview and voice picker, and a version being made filling in when done.
// Every page works without it.
(() => {
  const body = document.getElementById("body"), preview = document.getElementById("preview");
  if (body && preview) {
    const csrf = document.querySelector('input[name="csrf"]')?.value ?? "";
    let t;
    const render = async () => {
      const r = await fetch("/api/preview", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrf, body_md: body.value }) });
      if (r.ok) preview.innerHTML = await r.text();
    };
    body.addEventListener("input", () => { clearTimeout(t); t = setTimeout(render, 350); });
    render();
  }
  const voice = document.getElementById("voice"), draft = document.querySelector(".voice-draft");
  if (voice && draft) {
    const sync = () => { draft.hidden = voice.value === "author"; };
    voice.addEventListener("change", sync); sync();
  }
  // a reading being made: look again until it is ready, then reload to show it
  const making = [...document.querySelectorAll(".making[data-version]")];
  if (making.length) {
    const look = async () => {
      for (const el of making) {
        const r = await fetch(`/api/version/${el.dataset.version}`);
        if (r.ok && !["queued", "making"].includes((await r.json()).state)) return location.reload();
      }
      setTimeout(look, 8000);
    };
    setTimeout(look, 8000);
  }
})();
