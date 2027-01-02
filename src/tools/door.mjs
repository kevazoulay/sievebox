// The tool "door": lists, shows, adds, tests and removes the sources of sievebox, and says how to write one.
import { newDesk } from "../doors/desk.mjs";
import * as files from "../doors/files.mjs";
import { isOpen, mustRead, pass } from "../doors/pass.mjs";
import { programNames } from "../doors/programs.mjs";
import { READY } from "../doors/ready.mjs";
import { kindOf, MOST_NOTES } from "../doors/schema.mjs";
import { ENVIRONMENT, KEEP_OUT } from "../lib/env.mjs";
import { plain } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { plural, wholeLines } from "../lib/text.mjs";
import { hasMore, isMark } from "../records/around.mjs";
import { emptyOnes, fieldsOf, fullAndEmpty } from "../records/fields.mjs";
import { shownName, shownPath } from "../records/mask.mjs";
import { emptyListIn, recordsIn } from "../records/records.mjs";

const readyNames = Object.keys(READY).join(", ");

export const describe = () => ({
  name: "door",
  description: 'The sources of sievebox. action "list": the sources. "show": one source and its notes. ' +
    '"guide": how to add an API or a database. "add": save a door, or with a "name" alone add a door that is ready. ' +
    '"test": ask one small question and see the fields with masked values ' +
    '(the values of a label, such as a status, are listed). "remove": delete a door. ' +
    'An API door can send fixed, non-secret "headers".',
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "show", "guide", "add", "test", "remove"] },
      name: { type: "string", description: "The name of the door, for show, test and remove" },
      door: { type: "object", description: 'The door to save, for "add". See "guide".' },
      path: { type: "string", description: 'For "test" on an API: a small path, such as "/v2/deals"' },
      params: { type: "object", description: 'For "test" on an API: parameters, such as { "limit": 20 }' },
      query: { type: "string", description: 'For "test" on a database: a small query that reads' },
    },
    required: ["action"],
  },
  // "remove" deletes a door, and "add" replaces one
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
});

const GUIDE = [
  'How to add a source to sievebox. A source is a "door": what a script in the box can read, and nothing more.',
  `Doors that are ready, from the public documentation of each API: ${readyNames}. ` +
  'For one of these, skip steps 1 and 2: call this tool with action "add" and "name", and no "door".',
  "1. Ask the user which API or database. For an API, read its official documentation. " +
  `For a SQLite file, ask for its whole path, with no link in it. For another database, ask how its program connects (${programNames}).`,
  "2. Write the door.",
  '   An API: { "name": "crm", "about": "one line", "url": "https://api.example.com", ' +
  '"key": { "env": "CRM_TOKEN", "in": "header", "name": "x-api-token" }, "read": ["GET /v2/**"], ' +
  '"pages": { "list": "data", "next": "meta.next_cursor", "send": "cursor" }, "notes": "..." }',
  '   A SQLite file: { "name": "shop", "about": "one line", "sqlite": "/path/to/shop.db", "notes": "..." }',
  '   Another database: { "name": "shop", "about": "one line", ' +
  '"command": ["psql", "-h", "db.example.com", "-U", "reader", "-d", "shop"], "notes": "..." }',
  '   - "key": the NAME of an environment variable. "in" is header, query, bearer or basic. ' +
  "Never ask for the key itself. Never write a key.",
  '   - "headers": only if the API asks for them, 1 to 5 fixed values, such as { "x-app": "my-project" } ' +
  "to name the application. Never a key, an email address or a person's name.",
  '   - "read": GET paths, and a POST path only when it reads (a search). Never a path that writes.',
  '   - "pages": where the answer holds its list, and how the next page is asked: "next" (where the mark is) ' +
  'with "send" (the parameter that takes it back), or "next" with "link": true (the mark is the address ' +
  'of the next page), or "offset" or "page": the name of the parameter that takes it, for a list that ' +
  "ends with an empty page.",
  `   - "notes": ${count(MOST_NOTES)} characters at most. ` +
  "The main lists and their paths, the biggest page size, " +
  "the traps (amounts as text, codes for names, dates), the path that lists the fields.",
  '   - "command": the program, then only how it connects: the host, the port, the user, the database. ' +
  'A long option is written "--host=value", a short one "-h", "value". sievebox adds the query, the format ' +
  "and the options that protect. The user of the database must be a user that can only read. " +
  "A value is one plain word or a whole path, and never an address such as postgresql://. " +
  "The program reads the password from its own place, such as PGPASSWORD or ~/.pgpass.",
  '3. Call this tool with action "add" and the door. The door is saved. ' +
  'It is closed, unless the user already allowed its pass: the answer of "add" says which.',
  '4. Only the user can open a door. Give the user the two things that the answer of "add" names: ' +
  "the environment variable of the key, and the pass of the door for SIEVEBOX_ALLOW. " +
  `The user puts both in ${ENVIRONMENT} and starts the agent again. ` +
  `The key never goes in the chat. Never write these variables for the user. ${KEEP_OUT}`,
  '5. Call this tool with action "test", the name, and a small "path" (or "query"): ' +
  "it shows the fields with masked values, and where the mark of the next page is. " +
  "Correct the door until the test works. The test sends a GET: for a door with POST rules only, run " +
  "this in its place: `const a = await sources.NAME.post(path, body); result = describe(a.data)`.",
  "6. Give the user three questions that they can ask now.",
].join("\n");

/** One line for each door, then one for each file that is not a right door. */
async function list() {
  const lines = [];
  for (const door of files.list()) {
    const state = await isOpen(door)
      ? "open"
      : `closed: the user must add ${await pass(door)} to SIEVEBOX_ALLOW`;
    lines.push(`${door.name} (${kindOf(door)}, ${state}): ${mustRead(door)}`);
  }
  for (const { name, why } of files.notRight()) {
    lines.push(`${name ?? "A file in the folder of the doors"} (not used): ${why}`);
  }
  return lines.join("\n") || 'No door yet. Call this tool with action "guide".';
}

async function add({ door, name }) {
  if (door === undefined && !Object.hasOwn(READY, name)) {
    throw new Error(`Give "door", or the "name" of a door that is ready: ${readyNames}.`);
  }
  const given = door ?? READY[name], old = files.list().find((one) => one.name === given?.name);
  const saved = files.save(given);
  const isOther = old && await pass(old) !== await pass(saved);
  const went = isOther ? `It replaced a door of the same name. The old one: ${mustRead(old)}\n` : "";
  if (await isOpen(saved)) {
    return went + `The door "${saved.name}" is saved, and it is open: the user already allowed its pass. ` +
      `Nothing more to ask the user. ${mustRead(saved)} ` +
      `Test it: action "test", name "${saved.name}", and a small ${saved.url ? '"path"' : '"query"'}.`;
  }
  return went + [
    `The door "${saved.name}" is saved, and it is closed. Only the user can open it. ` +
    `Tell the user to put this in ${ENVIRONMENT}, and to start the agent again:`,
    ...(saved.key ? [`- ${saved.key.env}: the key. It never goes in the chat.`] : []),
    `- SIEVEBOX_ALLOW: ${await pass(saved)} (several doors: one after the other, with commas)`,
    KEEP_OUT,
    `${mustRead(saved)} After that, test the door: action "test", name "${saved.name}".`,
  ].join("\n");
}

function remove({ name }) {
  files.remove(name);
  return `The door "${name}" is deleted.`;
}

/** An answer with no list of records: what it is, with no value. */
function otherAnswer(name, body) {
  let what = "The answer is not a list.";
  if (plain(body)) {
    what = `The answer has these names: ${Object.keys(body).slice(0, 30).map(shownName).join(", ")}.`;
  } else if (typeof body === "string") {
    what = `The answer is a text of ${count(body.length)} characters.`;
  }
  const none = emptyListIn(body), where = none && shownPath(none.path);
  if (none) what += ` "${where}" is an empty list: with no record there yet, the door can be right.`;
  return `The door "${name}" answered, but sievebox found no list of records. ${what}`;
}

/** The fields of the records with masked values, and where the mark of the next page is. */
function fieldsAndMarks(name, { rows, rest, names, path }) {
  const { full, empty } = fullAndEmpty(Object.entries(fieldsOf(rows).lines));
  const marks = Object.entries(rest).filter(([place, value]) => isMark(place, value)).map(([place]) => place);
  const { more } = hasMore(rest);
  const where = path.length ? `, in "${shownPath(path)}"` : "";
  let pages = "The source does not say if more pages exist.";
  if (more === true) pages = "The source says that more pages exist.";
  if (more === false) pages = "The source says that this is the last page.";
  return [
    `The door "${name}" works: ${count(rows.length)} record${plural(rows.length)}${where}.`,
    "Fields, with masked values:",
    ...full.slice(0, 80).map(([field, text]) => `- ${field}: ${text}`),
    ...(empty.length ? [`Empty in these records: ${emptyOnes(empty)}`] : []),
    marks.length
      ? `The mark of the next page is in: ${marks.map((place) => names[place]).join(", ")}.`
      : "This answer holds no mark of a next page.",
    pages,
  ].join("\n");
}

/** Asks one question through the desk, as a script does. `signal`: the agent stops the call, and the door. */
async function test({ name, path, params, query }, signal) {
  const door = files.load(name), desk = newDesk();
  signal?.addEventListener("abort", desk.close);
  try {
    const question = door.url ? { method: "GET", path, params } : { query };
    const { body, error } = await desk.ask({ door: name, ...question, fresh: true });
    if (error !== undefined) throw new Error(error);
    const found = recordsIn(body);
    return found?.rows.every(plain) ? fieldsAndMarks(name, found) : otherAnswer(name, body);
  } finally {
    desk.close();
  }
}

const show = ({ name }) => JSON.stringify(files.load(name), null, 2);
const actions = { list, show, guide: () => GUIDE, add, remove, test };

export async function call(input, signal) {
  if (!Object.hasOwn(actions, input?.action)) {
    throw new Error(`"action" is one of: ${Object.keys(actions).join(", ")}.`);
  }
  return wholeLines(await actions[input.action](input, signal));
}
