// An API on the web: the request with the key of the door, and the answer with no key in it.
import { clean, cleanAll, formsOf, isTooShort, SHORTEST } from "../guards/key.mjs";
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
  for (const [name, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null) continue;
    at.searchParams.set(name, Array.isArray(value) ? value.join(",") : String(value));
  }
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

/** Asks the source. When it says "slow down", waits and asks again, three times at most. */
async function fetchSlowly(at, options) {
  for (let tries = 0;; tries++) {
    const answer = await fetch(at, { ...options, signal: AbortSignal.timeout(30_000) });
    if (![429, 503].includes(answer.status) || tries === 3) return answer;
    const wait = Number(answer.headers.get("retry-after") ?? NaN);
    await answer.body?.cancel();
    await sleep(1000 * Math.min(10, Number.isNaN(wait) ? tries + 1 : wait));
  }
}

const failed = (answer, said) => ({ error: `The source answered ${answer.status}. ${quoted(said)}` });

/** A question to an API. The answer comes back as JSON, with no key in it. */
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
  return answer.ok ? { body } : failed(answer, clean(JSON.stringify(body), forms));
}
