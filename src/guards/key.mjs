// The guard of a key: nothing that comes back from a source shows it, not an error and not an answer.
// Some sources repeat the key, in the link of the next page for example.
// A source that is hostile can still return its own key in a form of its own: nothing here stops that.
export const SHORTEST = 8; // characters

/** A key of a few characters could be a part of the data: nothing could then keep it out of an answer. */
export const isTooShort = (secret) => secret.length < SHORTEST;

/** A number in hexadecimal, with big letters or small ones: "2F" or "2f". */
const hex = (n, length) =>
  n.toString(16).padStart(length, "0").replace(/[a-f]/g, (c) => `[${c}${c.toUpperCase()}]`);

/**
 * A sign of a key, in each way to write it, as a part of a regular expression. An address holds "%2F" for "/", and
 * "%252F" when it stands in another address. A text of JSON holds "\/" or "\u002f". Each source codes the signs that
 * it wants, and no source codes a letter or a digit.
 */
function waysOf(sign) {
  const code = sign.codePointAt(0), bytes = [...new TextEncoder().encode(sign)];
  const inAddress = bytes.map((byte) => `%(?:25){0,9}${hex(byte, 2)}`).join("") +
    (sign === " " ? "|\\+" : "");
  return `(?:\\\\{0,9}(?:\\u{${code.toString(16)}}|u${hex(code, 4)})|${inAddress})`;
}

/** What a request carries of a "basic" pair: its base64. A source can also repeat its name or its password alone. */
function partsOf(pair) {
  const parts = pair.split(/:(.*)/s).filter((part) => part && !isTooShort(part));
  return [btoa(pair), btoa(pair).replace(/=+$/, ""), ...parts];
}

/** The key alone, when a variable holds a word before it, as its header wants: "Token token=KEY". */
const bareKey = (secret) => /^\S+\s+(?:\w+=)?"?([^"]+)/.exec(secret)?.[1] ?? secret;

/** The forms of a key in an answer. The longest goes first: a short one can be a part of it. */
export function formsOf(secret, place) {
  const bare = bareKey(secret), own = place === "basic" ? partsOf(secret) : [];
  const texts = new Set([secret, ...(isTooShort(bare) ? [] : [bare]), ...own]);
  return [...texts].sort((a, b) => b.length - a.length)
    .map((text) => new RegExp(text.replace(/[^a-z0-9]/giu, waysOf), "gu"));
}

/** A text with no key in it. */
export const clean = (text, forms) => forms.reduce((out, form) => out.replaceAll(form, "[key]"), text);

/**
 * An answer with no key in it. It is cleaned after it is read as JSON, text by text and name by name: a
 * source can write "/" as "\/" in its JSON. A key made of digits can come back as a number.
 */
export function cleanAll(value, forms) {
  if (typeof value === "string") return clean(value, forms);
  if (typeof value === "number") return clean(String(value), forms) === "[key]" ? "[key]" : value;
  if (Array.isArray(value)) return value.map((one) => cleanAll(one, forms));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [clean(name, forms), cleanAll(one, forms)]),
  );
}
