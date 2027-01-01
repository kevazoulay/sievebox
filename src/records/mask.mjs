// A value that Claude does not need to see keeps only its shape: "Aaaa Aaaaa", "aaaa@aaaaa.aaa".
import { clip } from "../lib/text.mjs";

function maskOf(letter) {
  if (/\p{N}/u.test(letter)) return "9";
  return /\p{Lu}/u.test(letter) ? "A" : "a";
}
export const mask = (text) => clip(text, 24, "...").replace(/\p{M}/gu, "").replace(/\p{L}|\p{N}/gu, maskOf);

export const isCode = (name) => /(^|\.)[0-9a-f]{40}$/.test(name); // a CRM can use a code of 40 characters

// A source writes its names, so a name goes to the agent only when it is one plain word, or a code.
// "Quaxe Zovri" or "a@b.c" as a name is a value, and a very long name can be a sentence: an instruction.
export const isFieldName = (name) => /^([A-Za-z_$][\w$-]{0,59}|[0-9a-f]{40})$/.test(name);
/** A name as the agent can read it. */
export const shownName = (name) => isFieldName(name) ? name : mask(name);
/** Each name is masked alone: in "by_owner.a.b@c.d", nobody can tell where a name ends. */
export const shownPath = (names) => names.map(shownName).join(".");

/** Two names can have the same mask. The second one gets a number, so that each keeps its line. */
export function distinct(taken, name) {
  let free = name;
  for (let n = 2; Object.hasOwn(taken, free); n++) free = `${name} (${n})`;
  return free;
}
