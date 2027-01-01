// The guard of a key: nothing that comes back from a source shows it, not an error and not an answer.
// Some sources repeat the key, in the link of the next page for example.
// A source that is hostile can still return its own key in a form of its own: nothing here stops that.
export const SHORTEST = 8; // characters

/** A key of a few characters could be a part of the data: nothing could then keep it out of an answer. */
export const isTooShort = (secret) => secret.length < SHORTEST;

/** A key coded for an address: in two ways, as Python does ("/" stays), and each with small letters after "%". */
function codedForms(secret) {
  const coded = [
    encodeURIComponent(secret),
    encodeURIComponent(secret).replaceAll("%2F", "/"),
    new URLSearchParams({ k: secret }).toString().slice(2),
  ];
  const small = coded.map((form) => form.replace(/%[0-9A-F]{2}/g, (code) => code.toLowerCase()));
  return [...coded, ...small];
}

/** A "basic" pair goes in base64, and a source can repeat one part of it: the name or the password. */
function basicForms(secret) {
  const parts = secret.split(/:(.*)/s).filter((part) => part && !isTooShort(part));
  return [btoa(secret), btoa(secret).replace(/=+$/, ""), ...parts];
}

/** The forms in which a request can carry a key. The longest goes first: a short one can be a part of it. */
export function formsOf(secret, place) {
  const forms = [secret, ...codedForms(secret), ...(place === "basic" ? basicForms(secret) : [])];
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}

/** A text with no key in it. */
export const clean = (text, forms) => forms.reduce((out, form) => out.replaceAll(form, "[key]"), text);

/**
 * An answer with no key in it. It is cleaned after it is read as JSON, text by text and name by name: a
 * source can write "/" as "\/" in its JSON. A key made of digits can come back as a number.
 */
export function cleanAll(value, forms) {
  if (typeof value === "string") return clean(value, forms);
  if (typeof value === "number") return forms.includes(String(value)) ? "[key]" : value;
  if (Array.isArray(value)) return value.map((one) => cleanAll(one, forms));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [clean(name, forms), cleanAll(one, forms)]),
  );
}
