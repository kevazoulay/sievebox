// An API on the web: the request with the key of the door, and the answer with no key in it.
import { clean, cleanAll, formsOf, isTooShort, SHORTEST } from "../guards/key.mjs";
import { pairsOf } from "../guards/params.mjs";
import { env, ENVIRONMENT, KEEP_OUT } from "../lib/env.mjs";
import { json } from "../lib/json.mjs";
import { sleep } from "../lib/time.mjs";
import { MOST_TEXT, quoted, textOf, tooBig } from "./limits.mjs";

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
  // A redirect is an error: the key must not follow a link to another host. The permissions stop it too.
  return [at, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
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

const failed = (answer, said) => ({ error: `The source answered ${answer.status}. ${quoted(said)}` });

/**
 * A source can name its next page in a header, as GitHub does: Link: <address>; rel="next". An address can
 * hold any text, so it goes away first. A relation can hold several words: only the word "next" counts. Sentry
 * names a next page on its last page too, and it says there that this page is empty: results="false".
 */
function saysNext(answer) {
  const links = (answer.headers.get("link") ?? "").replace(/<[^>]*>/g, "").split(",");
  return links.some((link) => {
    const words = /;\s*rel\s*=\s*("[^"]*"|[^\s;]+)/i.exec(link)?.[1] ?? "";
    return words.replace(/["']/g, "").toLowerCase().split(/\s+/).includes("next") &&
      !/results="false"/i.test(link);
  });
}

/**
 * A question to an API. The answer comes back as JSON, with no key in it. `more`: a header says that a next
 * page exists. Only this sign leaves the door: the address in the header can hold the key.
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
  const text = await textOf(answer.body);
  if (text === null) return tooBig(door, "a smaller page, or fewer fields");
  // The key goes before each cut: a cut in the middle of the key would leave a part of it.
  const read = json(text);
  if (!read) {
    const said = clean(text, forms);
    if (!answer.ok) return failed(answer, said);
    // A part of a text looks like the whole text: a CSV would only lose its last rows.
    if (said.length > MOST_TEXT) return tooBig(door, "a smaller page, or an answer in JSON", MOST_TEXT);
    return { body: said };
  }
  const body = cleanAll(read[0], forms);
  if (!answer.ok) return failed(answer, clean(JSON.stringify(body), forms));
  return saysNext(answer) ? { body, more: true } : { body };
}
