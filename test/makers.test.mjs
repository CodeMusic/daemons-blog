import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMakers } from "../src/makers.mjs";

const saying = (...answers) => { const asked = []; return { asked, f: async (url) => { asked.push(url); const content = answers[Math.min(asked.length, answers.length) - 1]; return new Response(JSON.stringify({ choices: [{ message: { content } }] })); } }; };
const post = { title: "A", text: "b" };

test("a cover's idea is asked for again when the answer is not in the form", async () => {
  const s = saying("A lovely door.", "PICTURE: A door.\nDESCRIBED: A door, open.");
  assert.deepEqual(await makeMakers({ f: s.f }).coverPrompt(post), { prompt: "A door.", alt: "A door, open." });
  assert.equal(s.asked.length, 2);
});
test("bold labels are the form too", async () => {
  const s = saying("**PICTURE:** A door.\n**DESCRIBED:** A door, open.");
  assert.deepEqual(await makeMakers({ f: s.f }).coverPrompt(post), { prompt: "A door.", alt: "A door, open." });
});
test("three times at most", async () => {
  const s = saying("No.");
  await assert.rejects(makeMakers({ f: s.f }).coverPrompt(post), /chose no picture/); assert.equal(s.asked.length, 3);
});
