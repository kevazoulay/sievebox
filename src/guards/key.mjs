// The guard of a key: nothing that comes back from a source shows it, not an error and not an answer.
// Some sources repeat the key, in the link of the next page for example.
// A source that is hostile can still return its own key in a form of its own: nothing here stops that.
export const SHORTEST = 8; // characters

/** A key of a few characters could be a part of the data: nothing could then keep it out of an answer. */
export const isTooShort = (secret) => secret.length < SHORTEST;

const hex = (n, length) => n.toString(16).padStart(length, "0");

/**
 * A sign of a key, in each way to write it, as a part of a regular expression. An address holds "%2F" for "/", and
 * "%252F" when it stands in another address. A text of JSON holds "\/" or "\u002f", and a web page "&#x2F;" or "&#47;".
 * Each source codes the signs that it wants, and no source codes a letter or a digit.
 */
function waysOf(sign) {
  const code = sign.codePointAt(0), bytes = [...new TextEncoder().encode(sign)];
  const inAddress = bytes.map((byte) => `%(?:25){0,9}${hex(byte, 2)}`).join("") +
    (sign === " " ? "|\\+" : "");
  const inPage = `&#(?:x0*${code.toString(16)}|0*${code});`;
  return `(?:\\\\{0,9}(?:\\u{${code.toString(16)}}|u${hex(code, 4)})|${inAddress}|${inPage})`;
}

/** The base64 of a text, with its end and without. It cannot hold each letter: then there is none. */
const in64 = (text) => /^[\0-\xff]*$/.test(text) ? [btoa(text), btoa(text).replace(/=+$/, "")] : [];

/** The key alone, when a variable holds a word before it, as its header wants: "Token token=KEY". */
const bareKey = (secret) => /^\S+\s+(?:\w+=)?"?([^"]+)/.exec(secret)?.[1] ?? secret;

/**
 * The forms of a key in an answer, in big letters or small ones. The longest goes first: a short one can be a part of it.
 * A source can repeat the name or the password of a "basic" pair alone. Many sources take the key as the name, with no
 * password or with a short one, such as "x". If not, the name can also be a word of the data, so it keeps its letters.
 * And an email stays: a script can look for the tickets of that person.
 * `halves`: the texts whose pieces are secret too.
 */
export function formsOf(secret, place) {
  const [name, password = ""] = place === "basic" ? secret.split(/:(.*)/s) : [];
  const key = (isTooShort(password) ? name : password) || bareKey(secret);
  const texts = new Set(
    [secret, key, name?.includes("@") ? null : name, ...in64(secret), ...in64(key)].filter((x) =>
      x && !isTooShort(x)
    ),
  );
  const flagsOf = (text) => text === name && text !== key ? "gu" : "giu";
  const forms = [...texts].sort((a, b) => b.length - a.length)
    .map((text) => new RegExp(text.replace(/[^a-z0-9]/giu, waysOf), flagsOf(text)));
  const cut = [
    ...(key.includes("@") ? [] : [key, encodeURIComponent(key)]),
    ...(place === "basic" ? in64(secret) : []),
  ];
  return Object.assign(forms, { halves: [...new Set(cut)].filter(isLong).map(halfOf) });
}

const MIDDLE = 8; // characters
const isLong = (text) => text.length >= 2 * MIDDLE;
/** A text whose pieces are secret, and how to find its middle: `from` is where that starts. */
function halfOf(text) {
  const from = Math.floor((text.length - MIDDLE) / 2);
  const middle = text.slice(from, from + MIDDLE).replace(/[^a-z0-9]/gi, "\\$&");
  return { text, from, middle: new RegExp(middle, "gi") };
}
/**
 * A piece with no digit can be words of the data: the name of a company, when its password is that name and a year. So
 * the digits of the key all stand at one end. And four consonants in a row are no name.
 */
const canBeWords = (piece, key) =>
  /^(\d+\D+|\D+\d+\W?)$/.test(key) && !/\d|[A-Z]{2}/.test(piece) && !/[b-df-hj-np-tv-xz]{4}/i.test(piece);
const isSame = (a, b) => a !== undefined && a.toLowerCase() === b?.toLowerCase();

/**
 * A text without a piece of the key: a source can cut the key in its error. A piece counts when it is longer than half
 * of the key by 4 characters: it then holds the middle of it. A shorter one can be data, such as the name of an account.
 */
function cleanHalf(said, { text, from, middle }) {
  let out = "", done = 0;
  for (const { index: at } of said.matchAll(middle)) {
    let start = at, end = at + MIDDLE;
    while (start > done && isSame(said[start - 1], text[from - (at - start) - 1])) start--;
    while (isSame(said[end], text[from + end - at])) end++;
    const piece = text.slice(from - (at - start), from + end - at);
    if (at < done || piece.length < text.length / 2 + MIDDLE / 2 || canBeWords(piece, text)) continue;
    out += `${said.slice(done, start)}[key]`;
    done = end;
  }
  return done ? out + said.slice(done) : said;
}

/** A text with no key in it. */
export function clean(text, forms) {
  if (text.length < SHORTEST) return text; // most names and values: no form of a key is that short
  const out = forms.reduce((out, form) => out.replaceAll(form, "[key]"), text);
  return (forms.halves ?? []).reduce(cleanHalf, out);
}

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
