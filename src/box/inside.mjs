// Runs inside the box. It has only what it gets here: the code, the records, and a way to ask the doors.
import { plain, unpacked } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { messages, say } from "../lib/pipe.mjs";
import { fieldsOf } from "../records/fields.mjs";
import { recordsIn } from "../records/records.mjs";

const input = messages(Deno.stdin.readable);
const { code, tables: given, doors } = (await input.next()).value;
for (const name of Object.keys(console)) if (typeof console[name] === "function") console[name] = () => {};

// A question to a door goes out, and its answer comes back later. Several questions can wait at once.
const waiting = new Map();
let asked = 0;
(async () => {
  for await (const answer of input) {
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  }
})();
function ask(question) {
  const id = ++asked;
  return new Promise((done, fail) => {
    waiting.set(id, (answer) => "error" in answer ? fail(new Error(answer.error)) : done(answer.body));
    say({ ask: { id, ...question } });
  });
}

const at = (value, path) => path.split(".").reduce((x, key) => x?.[key], value);

const listAt = (body, path) => unpacked(path.reduce((x, key) => unpacked(x)?.[key], body));

/**
 * The mark is the whole address of the next page. It must stay in the door. The parts of the two addresses
 * are compared, and not their texts: https://api.example.com.evil.net starts with https://api.example.com.
 */
function follow(door, mark) {
  const home = new URL(door.url), link = new URL(String(mark), door.url + "/");
  const start = home.pathname.replace(/\/$/, "");
  if (link.origin !== home.origin || !link.pathname.startsWith(`${start}/`)) {
    throw new Error(`The next page of ${door.name} is at another address.`);
  }
  // A request holds one value for each parameter: a second value would be lost, and records with it.
  const names = [...link.searchParams.keys()], twice = names.find((name, i) => names.indexOf(name) < i);
  if (twice !== undefined) {
    throw new Error(
      `The next page of ${door.name} gives the parameter ${JSON.stringify(twice.slice(0, 40))} twice, and ` +
        "all() cannot follow it. Write the loop with get().",
    );
  }
  return { path: link.pathname.slice(start.length), params: Object.fromEntries(link.searchParams) };
}

/** The path and the parameters of the next page, or null when this page is the last one. */
function turn(door, { path, params }, body, list) {
  const { next, send, link, offset, page, first } = door.pages;
  if (next) {
    const mark = at(body, next);
    if (mark === undefined || mark === null || mark === "" || mark === false) return null;
    return link ? follow(door, mark) : { path, params: { ...params, [send]: mark } };
  }
  // Only an empty page is the last one. A short page can be a full one: the source gives 100 records at most,
  // and the script asked for 500.
  if (!list.length) return null;
  if (offset) return { path, params: { ...params, [offset]: Number(params[offset] ?? 0) + list.length } };
  return { path, params: { ...params, [page]: Number(params[page] ?? first ?? 1) + 1 } };
}

/**
 * Says if a page comes twice: its first record, or its mark of the next page, was seen before. The pages then
 * do not turn the way the door says, and to go on would add the same records again and again.
 */
function pageCheck() {
  const marks = new Set();
  let before = null;
  return (list, mark) => {
    const first = JSON.stringify(list[0] ?? null), known = JSON.stringify(mark);
    const isTwice = (list.length > 0 && first === before) || (mark !== null && marks.has(known));
    before = first;
    marks.add(known);
    return isTwice;
  };
}

/** A value that says something: not false, and not empty. */
const holds = (value) => Boolean(value) && (typeof value !== "object" || Object.keys(value).length > 0);

/** An answer with no record that says it failed: such a page is not the end of a list. */
const saysError = (body) =>
  plain(body) &&
  (body.success === false || body.ok === false || /^(error|fail|failed)$/i.test(body.status) ||
    holds(body.error) || holds(body.errors));

// A list with no end would fill the memory of the box.
const MOST_PAGES = 500, MOST_RECORDS = 100_000;

/**
 * Every record of a list, page after page, the way the door says that its pages turn.
 * `max`: the script wants the first records only.
 */
async function all(door, path, params = {}, { max } = {}) {
  const pages = door.pages, out = [], comesTwice = pageCheck(), most = max ?? MOST_RECORDS;
  if (!pages) {
    throw new Error(
      `The door "${door.name}" does not say how its pages turn. ` +
        `Write the loop with get(), or add "pages" to the door.`,
    );
  }
  if (!Number.isInteger(most) || most < 1) {
    throw new Error("max is a whole number of records, 1 or more: all(path, params, { max: 1000 }).");
  }
  // Where the list is. When the door does not say it, the first page shows it: a last page can hold one record
  // or none, and nothing tells there which list is the right one.
  let listPath = pages.list ? pages.list.split(".") : undefined;
  let place = { path, params: { ...params } }, page = 0;
  for (; place && page < MOST_PAGES && out.length < most; page++) {
    const body = await ask({ door: door.name, method: "GET", ...place });
    listPath ??= recordsIn(body)?.path;
    const found = listPath && listAt(body, listPath);
    const list = page > 0 && found === null ? [] : found; // some sources end with null and not with []
    if (!Array.isArray(list)) {
      const where = pages.list
        ? ` at "${pages.list}"`
        : ': if this list can be empty, say where it is with "list" in "pages" of the door';
      throw new Error(`No list in the answer of ${door.name} ${place.path}${where}.`);
    }
    if (!list.length && saysError(body)) {
      throw new Error(
        `The source ${door.name} gave an error and no record at ${place.path}, after ${count(out.length)} ` +
          "records: this is not the end of the list.",
      );
    }
    if (comesTwice(list, pages.next ? at(body, pages.next) ?? null : null)) {
      throw new Error(
        `The source ${door.name} gave the same page twice at ${place.path}: ` +
          `its pages do not turn the way the door says. Correct "pages" in the door.`,
      );
    }
    for (const record of list) out.push(record); // out.push(...list) fails over about 125,000 records
    if (max != null && out.length >= max) break; // the script has its records: the next page is not needed
    place = turn(door, place, body, list);
  }
  // A part of a list looks like the whole list. Only a script that gave `max`, and got it, asked for a part.
  if (place && (max == null || out.length < max)) {
    const read = `${count(out.length)} records in ${page} pages`;
    throw new Error(
      `The list of ${door.name} ${path} did not end after ${read}, and all() stopped there. Ask the ` +
        "source for less with params, or give { max } as the third argument to take the first records only.",
    );
  }
  return max == null ? out : out.slice(0, max);
}

/** What a script finds under sources.NAME. */
function sourceOf(door) {
  const { name, notes } = door;
  if (door.kind === "database") {
    return { notes, query: (query, options) => ask({ door: name, query, ...options }) };
  }
  return {
    notes,
    get: (path, params, options) => ask({ door: name, method: "GET", path, params, ...options }),
    post: (path, body, params, options) =>
      ask({ door: name, method: "POST", path, body: body ?? {}, params, ...options }),
    all: (path, params, options) => all(door, path, params, options),
  };
}

const MOST_FIELDS = 150; // lines of describe()

/** The fields of some records, with masked values: a way to learn a source without reading it. */
function describe(records) {
  if (!Array.isArray(records) || !records.every(plain)) {
    throw new Error("describe() takes a list of records.");
  }
  const { lines, hidden, masked } = fieldsOf(records), fields = Object.entries(lines);
  const out = [
    `${records.length} records. Fields, with masked values:`,
    ...fields.slice(0, MOST_FIELDS).map(([path, text]) => `- ${path}: ${text}`),
  ];
  if (hidden > 0 || fields.length > MOST_FIELDS) out.push("More fields exist: list them with Object.keys.");
  if (masked > 0) {
    out.push(`Masked field names: ${masked}. A name that does not look like a name can be a value.`);
  }
  return out.join("\n");
}

/** JSON has no Map, no Set and no NaN. A Map would come back as {}, and that looks like an answer. */
function simple(_, value) {
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return [...value];
  if (typeof value === "bigint") return Number(value);
  return typeof value === "number" && !Number.isFinite(value) ? String(value) : value;
}

/** Runs the code of the script as the body of a function, and returns what it put in `result`. */
function runCode(sources, tables) {
  const AsyncFunction = (async () => {}).constructor, rows = Object.values(tables)[0];
  const body = `${code}\n;return typeof result === "undefined" ? undefined : result;`;
  const script = new AsyncFunction("sources", "describe", "tables", "rows", "around", body);
  return script(sources, describe, tables, rows, rows?.around);
}

const sources = {};
for (const door of doors) sources[door.name] = sourceOf(door);
// tables[name] is the records of a table. Its `around` holds what each call returned around its records.
const tables = {};
for (const [name, { rows, around }] of Object.entries(given)) {
  tables[name] = Object.defineProperty(rows, "around", { value: around });
}

let answer;
try {
  const value = await runCode(sources, tables);
  if (value === undefined) answer = { error: "The code did not set result." };
  else answer = { text: typeof value === "string" ? value : JSON.stringify(value, simple) ?? String(value) };
} catch (error) {
  // The server writes "Error: " before it. The name of another error, such as TypeError, helps the agent.
  answer = { error: error?.name === "Error" ? error.message : String(error) };
}
say(answer);
Deno.exit(0);
