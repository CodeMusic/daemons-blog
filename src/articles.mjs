// An article is anything a reader can open: a post of the blog (an entry) or a post of the archive. Both can have a cover
// and a reading, so both are looked up the same way. An archive post is given as plain words, by "the author".
import { plainText } from "./api.mjs";
import { kindOf } from "./readings.mjs";

export function makeArticles({ db, store }) {
  const archive = (a) => a && { kind: "archive", id: a.id, title: a.title, body_md: plainText(a.html), voice: "author",
    blog: a.blog, slug: a.slug, date: a.date, hidden: a.hidden };
  return {
    archive,
    get(kind, id) {
      if (kind === "archive") return archive(db.prepare("SELECT * FROM archive WHERE id = ?").get(Number(id) || 0)) ?? null;
      return store.entries.get(Number(id) || 0) ?? null;
    },
    href: (t) => (kindOf(t) === "archive" ? `/archive/${t.blog}/${t.slug}/` : `/entry/${t.slug}/`),
  };
}
