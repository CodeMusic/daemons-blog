// Markdown to HTML, and any HTML made safe: an allow-list, so nothing runs and no link is javascript:.
import { Marked } from "marked";
import sanitizeHtml from "sanitize-html";

const marked = new Marked({ gfm: true, breaks: false });

const SAFE = {
  allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "figure", "figcaption", "del", "ins", "sup", "sub", "hr", "audio", "source"]),
  allowedAttributes: {
    a: ["href", "title", "name"],
    img: ["src", "alt", "title", "width", "height", "loading"],
    audio: ["src", "controls"], source: ["src", "type"],
    code: ["class"], span: ["class"], div: ["class"], th: ["align"], td: ["align"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["http", "https", "data"] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tag, attribs) => ({ tagName: "a", attribs: { ...attribs, rel: "noopener", ...(attribs.href?.startsWith("http") ? { target: "_blank" } : {}) } }),
    img: (tag, attribs) => ({ tagName: "img", attribs: { ...attribs, loading: "lazy" } }),
  },
};
SAFE.allowedAttributes.a.push("rel", "target");

export const clean = (html) => sanitizeHtml(String(html ?? ""), SAFE);
export const md = (text) => clean(marked.parse(String(text ?? "")));

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** A short plain-text excerpt of Markdown or HTML. */
export function excerpt(textOrHtml, n = 220) {
  const plain = sanitizeHtml(marked.parse(String(textOrHtml ?? "")), { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, " ").trim();
  return plain.length > n ? plain.slice(0, n).replace(/\s+\S*$/, "") + "…" : plain;
}
