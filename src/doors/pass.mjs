// A door is closed until the user opens it. To open it, the user puts its pass in the environment variable
// SIEVEBOX_ALLOW of the agent. So an agent cannot open a door by itself, and it cannot change where an
// open door leads: a tool call does not write the environment.
import { env } from "../lib/env.mjs";
import { hash } from "../lib/hash.mjs";
import { commandOf } from "./programs.mjs";

/**
 * The pass of a door: its name, and a fingerprint of what matters for safety: the host, the key, the fixed
 * headers, what can be read, the file, the command. "about" is in it too: an agent reads it at the start of
 * each session, so the user allows that text with the rest. The fingerprint has 32 characters. With 8, a
 * program could try addresses until one gives the pass of a door that is open already.
 */
export async function pass(door) {
  const { url = null, key = null, read = null, headers = null, command = null, sqlite = null, about = "" } =
    door;
  return `${door.name}@${await hash([url, key, read, headers, command, sqlite, about], 32)}`;
}

export async function isOpen(door) {
  const allowed = env("SIEVEBOX_ALLOW"); // "" when this process cannot read it: every door is closed
  // The user writes this list by hand: with commas, and also with spaces, semicolons or one pass on each line.
  return allowed.split(/[\s,;]+/).includes(await pass(door));
}

const QUERY = "<the query>";

/**
 * What the user must read before a pass. The description comes last and in quotes: an agent wrote it, and it
 * can say anything. check() limits each part, so that this text is never cut.
 */
export function mustRead(door) {
  const facts = door.url ? factsOfApi(door) : [door.sqlite ? factOfFile(door) : factOfProgram(door)];
  if (door.about) facts.push(`The door describes itself as: ${JSON.stringify(door.about)}.`);
  return facts.join(" ");
}

const factOfFile = ({ sqlite }) =>
  `It reads this SQLite file: ${JSON.stringify(sqlite)}. ` +
  "It cannot change the records, and it reads no other database. " +
  "For a database in WAL mode, the engine makes two small files beside it: -shm and -wal.";

/** The final command on one line. An argument that is not a plain word is in quotes. */
function factOfProgram({ command }) {
  const isPlain = (part) => /^[\w@%+=:;,.\/~-]*$/.test(part.replace(QUERY, ""));
  const line = commandOf(command, QUERY).map((part) => isPlain(part) ? part : JSON.stringify(part)).join(" ");
  const [program] = command, name = program.split("/").pop();
  // the PATH of the user finds a plain name, but an agent chose this path
  const file = program === name
    ? ""
    : "The door starts this very file, and a file with any content can have " +
      `the name "${name}": you must know it. `;
  return `It runs this command: ${line}. ${file}It reads with the rights of this account: ` +
    "give it an account that can only read.";
}

/** The address, the variable of the key, what a script can ask (the POST rules first), the fixed headers. */
function factsOfApi({ url, key, read, headers }) {
  const isPost = (rule) => rule.startsWith("POST ");
  const rules = [...read].sort((a, b) => isPost(b) - isPost(a));
  const facts = [
    `It leads to ${url}.`,
    key ? `It sends there the key that is in ${key.env}.` : "It sends no key.",
    `It lets a script ask: ${rules.join(", ")}.`,
  ];
  if (rules.some(isPost)) facts.push("A POST can write: allow it only for a path that reads.");
  if (headers) facts.push(`With each request it sends these headers: ${JSON.stringify(headers)}.`);
  return facts;
}
