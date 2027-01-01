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
  // the desk's smaller forms reload the page: ask before words not yet saved are lost
  const editor = document.querySelector("form.editor");
  if (editor) {
    let unsaved = Boolean(document.querySelector(".flash.bad"));
    editor.addEventListener("input", () => { unsaved = true; });
    document.addEventListener("submit", (e) => {
      if (e.target !== editor && unsaved && !e.defaultPrevented && !confirm("You have changes you have not saved. Go on without them?")) e.preventDefault();
    });
  }
  const voice = document.getElementById("voice"), draft = document.querySelector(".voice-draft");
  if (voice && draft) {
    const sync = () => { draft.hidden = voice.value === "author"; };
    voice.addEventListener("change", sync); sync();
  }
  const chat = document.querySelector(".chat");
  if (chat) chat.scrollTop = chat.scrollHeight;      // the newest turn
  // a reading being made: look again until it is ready, then reload to show it
  const making = [...document.querySelectorAll(".making[data-version], .making[data-look]")];
  if (making.length) {
    const every = making.some((el) => el.dataset.look) ? 2500 : 8000;
    const look = async () => {
      for (const el of making) {
        const r = await fetch(el.dataset.look ?? `/api/version/${el.dataset.version}`);
        if (r.ok && !["queued", "making"].includes((await r.json()).state)) return location.reload();
      }
      setTimeout(look, every);
    };
    setTimeout(look, every);
  }
})();
