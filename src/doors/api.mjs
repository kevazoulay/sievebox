// An API on the web: the request with the key of the door, and the answer with no key in it.
import { clean, cleanAll, formsOf, isTooShort, SHORTEST } from "../guards/key.mjs";
import { pairsOf } from "../guards/params.mjs";
import { env, ENVIRONMENT, KEEP_OUT } from "../lib/env.mjs";
import { json, plain } from "../lib/json.mjs";
import { sleep } from "../lib/time.mjs";
import { hasMore, total } from "../records/around.mjs";
import { linkIn } from "../records/link.mjs";
import { MOST, MOST_TEXT, quoted, tooBig } from "./limits.mjs";

/** Why the door cannot use this key, or null. */
function wrongKey(door, secret) {
  const name = door.key.env;
  if (!secret) {
    return `The key of the door "${door.name}" is not set. The user must put ${name} in ${ENVIRONMENT}, ` +
      `and start the agent again. Do not ask for the key in the chat. ${KEEP_OUT}`;
  }
  if (isTooShort(secret)) {
    return `The key in ${name} has under ${SHORTEST} characters. sievebox cannot keep such a short key out of the answers, ` +
      `so the door "${door.name}" does not use it.`;
  }
  return null;
}

/** The address and the options of a request. The key goes where the door says. */
function requestOf(door, secret, { method = "GET", path, params, body }) {
  const at = new URL(door.url + path);
  for (const [name, text] of pairsOf(params)) at.searchParams.set(name, text);
  const headers = { accept: "application/json", ...door.headers }; // the fixed headers first: the key wins
  if (door.key?.in === "header") headers[door.key.name] = secret;
  if (door.key?.in === "bearer") headers.authorization = `Bearer ${secret}`;
  if (door.key?.in === "basic") headers.authorization = `Basic ${btoa(secret)}`;
  if (door.key?.in === "query") at.searchParams.set(door.key.name, secret);
  if (body !== undefined) headers["content-type"] = "application/json";
  return [at, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual", // the key must not follow a link to another host. The permissions stop it too
  }];
}

/**
 * Asks the source. When it says "slow down", waits and asks again, three times at most. The same for a GET
 * when a gateway failed. Not for a POST: the source can have done it already.
 */
async function fetchSlowly(at, options) {
  const again = options.method === "GET" ? [429, 502, 503, 504] : [429, 503];
  for (let tries = 0;; tries++) {
    const answer = await fetch(at, { ...options, signal: AbortSignal.timeout(30_000) });
    if (!again.includes(answer.status) || tries === 3) return answer;
    const wait = Number(answer.headers.get("retry-after") ?? NaN);
    await answer.body?.cancel();
    await sleep(1000 * Math.min(10, Number.isNaN(wait) ? tries + 1 : wait));
  }
}

/**
 * The text of an answer, or null when it is over the limit. UTF-8 comes first, whatever the source says: some name an old
 * charset by mistake. When most of its letters are no UTF-8, the text is in the charset that the source names, or in the
 * old one of Windows. When only a few are wrong, as in a field that the source cut, it stays UTF-8.
 */
async function textOf({ body, headers }) {
  const parts = [];
  let size = 0;
  for await (const part of body ?? []) {
    parts.push(part);
    size += part.length;
    if (size > MOST) return null;
  }
  const read = (charset, fatal = false) => {
    const decoder = new TextDecoder(charset, { fatal });
    return parts.map((part) => decoder.decode(part, { stream: true })).join("") + decoder.decode();
  };
  try {
    return read("utf-8", true);
  } catch { /* some bytes are no UTF-8 */ }
  const text = read("utf-8"), letters = text.replace(/\p{ASCII}+/gu, "");
  if (letters.replaceAll("\ufffd", "").length * 2 >= letters.length) return text;
  const named = /charset\s*=\s*["']?([^\s"';]+)/i.exec(headers.get("content-type") ?? "")?.[1] ?? "";
  try {
    return read(/^utf-?8$/i.test(named) ? "windows-1252" : named);
  } catch {
    return read("windows-1252"); // no charset has this name
  }
}

const failed = ({ status }, said) => ({ status, error: `The source answered ${status}. ${quoted(said)}` });

/** What a source that sends the question to another address says. That address can hold the key: a part shows. */
function moved(door, { path }, { status, headers }, forms) {
  const link = headers.get("location") ?? "", from = door.url + path;
  const where = linkIn(door, link, path)?.path ??
    (URL.canParse(link, from) ? new URL(link, from).origin : "");
  return `The source answered ${status}: this address moved, and a door does not follow. Ask the new path, ` +
    `or correct the "url" of the door. ${quoted(clean(where, forms))}`;
}

/**
 * Does a header name a next page? GitHub does it so: Link: <address>; rel="next". An address can hold any text, so
 * it goes away first. A relation can hold several words. Sentry names a next page on its last page too, and it says
 * there that this page is empty: results="false". Undefined: the header says nothing of the pages.
 */
function namesNext(header) {
  const links = (header ?? "").replace(/<[^>]*>/g, "").split(",").map((link) => {
    const words = /;\s*rel\s*=\s*("[^"]*"|[^\s;]+)/i.exec(link)?.[1] ?? "";
    return { link, names: words.replace(/["']/g, "").toLowerCase().split(/\s+/) };
  });
  const next = links.find(({ names }) => names.includes("next"));
  if (next) return !/results="false"/i.test(next.link);
  return links.some(({ names }) => names.some((name) => /^(first|prev(ious)?|last)$/.test(name)))
    ? false
    : undefined;
}

const TOTAL =
  /^(x-)?((wp|pw|pagination|paging|result|list)-)?total(-(count|results|records|items|elements))?$/;
/** The number of the records, when a header says it: X-Total-Count: 250, or Content-Range: 0-99/250. */
function totalIn(headers) {
  const named = [...headers].find(([name, text]) => TOTAL.test(name) && /^\d+$/.test(text))?.[1];
  const text = named ?? /^(?!bytes)[^/]*\/(\d+)$/.exec(headers.get("content-range") ?? "")?.[1];
  return text && Number(text);
}

/**
 * What the headers say: if a next page exists (`more`), and how many records there are (`total`). Their names are read as
 * those of an answer, without the "x-" before them: x-next-page, x-ms-continuationtoken. And ASP.NET puts an object in
 * one of them: X-Pagination: {"totalCount": 250, "hasNext": true}. Undefined: they say nothing.
 */
function signsIn(headers) {
  const facts = {}, held = {};
  for (const [name, text] of headers) {
    const inner = /pag/i.test(name) ? json(text)?.[0] : null;
    if (plain(inner)) Object.assign(held, inner);
    else facts[name.replace(/^x-(ms-)?/, "")] = text;
  }
  const { more, isEnd } = hasMore({ ...facts, ...held });
  return {
    more: namesNext(headers.get("link")) ?? (more || isEnd ? more : undefined),
    total: totalIn(headers) ?? total(held, []).count,
  };
}

/** Nothing in XML says which tags are the records. The source says that it is XML, in a header or in the first line. */
const isXml = (headers, text) => /[/+]xml\b/i.test(headers.get("content-type")) || /^\s*<\?xml\b/i.test(text);

/**
 * A question to an API. The answer comes back as JSON, with no key in it. Some sources give only their records, and
 * speak of the next page in the headers. Nothing else of the headers leaves the door: an address there can hold the
 * key. `isLate`: the source says that it took the question, and can answer it later.
 */
export async function askApi(door, question) {
  const secret = door.key ? env(door.key.env).trim() : null;
  const wrong = door.key ? wrongKey(door, secret) : null;
  if (wrong) return { error: wrong };
  const forms = secret ? formsOf(secret, door.key.in) : [];
  const [at, options] = requestOf(door, secret, question);
  let answer;
  try {
    answer = await fetchSlowly(at, options);
  } catch (error) {
    return { error: clean(`The door "${door.name}" got no answer: ${error?.message}`, forms) };
  }
  if (answer.status >= 300 && answer.status < 400) {
    await answer.body?.cancel();
    return { error: moved(door, question, answer, forms) };
  }
  const text = await textOf(answer);
  if (text === null) return tooBig(door, "a smaller page, or fewer fields");
  const signs = { ...signsIn(answer.headers), ...(answer.status === 202 ? { isLate: true } : {}) };
  // The key goes before each cut: a cut in the middle of the key would leave a part of it.
  const read = json(text);
  if (!read) {
    const said = clean(text, forms);
    if (!answer.ok) return failed(answer, said);
    // A part of a text looks like the whole text: a CSV would only lose its last rows.
    if (said.length > MOST_TEXT) return tooBig(door, "a smaller page, or an answer in JSON", MOST_TEXT);
    return { body: said, ...signs, ...(isXml(answer.headers, text) ? { isXml: true } : {}) };
  }
  const body = cleanAll(read[0], forms);
  if (!answer.ok) return failed(answer, clean(JSON.stringify(body), forms));
  return { body, ...signs };
}
