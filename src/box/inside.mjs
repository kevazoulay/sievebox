// Runs inside the box. It has only what it gets here: the code, the records, and a way to ask the doors.
import { checkParams } from "../guards/params.mjs";
import { literal, plain, whole } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { messages, say } from "../lib/pipe.mjs";
import { hasMore, holds, isReached, saysError, saysNone, total } from "../records/around.mjs";
import { fieldsOf } from "../records/fields.mjs";
import { follow } from "../records/link.mjs";
import { isNumbered } from "../records/paging.mjs";
import { idsOf, leftOut, linksIn, listAt, recordsAt, recordsIn } from "../records/records.mjs";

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
  Deno.exit(); // the pipe closed: the server is gone, and nobody waits for this script
})();
function ask(question) {
  const id = ++asked;
  return new Promise((done, fail) => {
    // What a script sends is made simple first, as its result is: a Set goes as a list, a promise is an error.
    say({ ask: { id, ...JSON.parse(JSON.stringify(question, sent)) } });
    waiting.set(id, (answer) => "error" in answer ? fail(new Error(answer.error)) : done(answer));
  });
}
const bodyOf = async (question) => (await ask(question)).body;

/**
 * The object that holds a field, and the name of the field there. A name can hold a dot: "@odata.nextLink". In a
 * list of links, the name is the relation of the link, or its place: "links.next.href", "links.1.href".
 */
function holderOf(value, path) {
  const [name, ...rest] = path.split("."),
    links = linksIn(value),
    holder = links ? { ...value, ...links } : value;
  if (!rest.length || Object.hasOwn(holder ?? {}, path)) return [holder, path];
  return holderOf(holder?.[name], rest.join("."));
}

/** The mark that a page gives for the next one. Null: it gives none, and no page comes after it. */
function markOf({ next }, body) {
  const [holder, name] = next ? holderOf(body, next) : [], mark = holder?.[name] ?? null;
  if (mark === null || mark === "" || mark === false) return null;
  // Some sources give a mark on their last page too, and say beside it that no page comes after: has_more.
  const { more, sure } = hasMore(holder);
  return sure && !more ? null : mark;
}

/** The path and the parameters of the next page, or null when this page is the last one. */
function turn(door, { path, params }, list, mark) {
  const { next, send, link, offset, page, first } = door.pages;
  if (next) {
    if (mark === null) return null;
    if (!link) return { path, params: { ...params, [send]: mark } };
    // A link can leave out what the script asked: "?page=2" in Laravel. A number holds none of it, a cursor can.
    const to = follow(door, mark, path);
    return isNumbered(to.params) ? { ...to, params: { ...params, ...to.params } } : to;
  }
  // Only an empty page is the last one. A short page can be a full one: the source gives 100 records at most,
  // and the script asked for 500.
  if (!list.length) return null;
  if (offset) return { path, params: { ...params, [offset]: Number(params[offset] ?? 0) + list.length } };
  return { path, params: { ...params, [page]: Number(params[page] ?? first ?? 1) + 1 } };
}

/**
 * Says if a page comes twice. The pages then do not turn the way the door says, and to go on would add the
 * same records again and again. A page is known by the ids of its records. When they do not tell the records apart,
 * it is known by its mark of the next page, and it is compared whole with the page before it. A scroll gives one mark
 * for all its pages: beside new ids, a mark that comes again says nothing.
 */
function pageCheck() {
  const pages = new Set(), marks = new Set();
  let before = null;
  return (list, mark) => {
    const ids = idsOf(list), page = JSON.stringify(ids ?? list), known = JSON.stringify(mark);
    const isSame = list.length > 0 && (page === before || pages.has(page));
    const isNew = ids !== null && list.length > 0;
    const isTwice = isSame || (mark !== null && !isNew && marks.has(known));
    if (ids) pages.add(page);
    marks.add(known);
    before = page;
    return isTwice;
  };
}

/**
 * Does this page say that the list ends with it? `more` and `total` come from the headers. `sizes`: the number of
 * records of each page so far. A total of one page can count this page only: then nothing else may speak of a next one.
 */
function saysEnd({ body, more: isNext, total: inHeader }, place, sizes) {
  const { rows, rest } = recordsAt(body, place) ?? { rows: [], rest: {} },
    { more, sure, isEnd } = hasMore(rest),
    { count: inBody, maybe, isLeast } = total(rest, rows);
  const read = sizes.reduce((all, n) => all + n, 0), said = inBody ?? inHeader;
  if (said > read || maybe > read) return false; // it counts more records than it gives, as a search of GitHub does
  if (sure || isEnd) return isEnd;
  // A header with no next page is a proof after a short page only. GitHub gives 40,000 stars at most: the last page
  // that it gives is full, and names no next one.
  const isShort = sizes.at(-1) < sizes[0];
  return (!more && isNext === false && isShort) ||
    (!isLeast && isReached(said, read, more || isNext ? sizes : [...sizes, 0]));
}

/**
 * Is a page with no list an empty one? `names`: the names that the pages before it held. They had their list, so this
 * one is a page when it holds no other name. The first page must say it: it holds nothing, it counts 0 records, or
 * it gives null for the list and says "the end". If not, the door can name a wrong place.
 */
function isEmptyPage(body, place, names) {
  const page = leftOut(body, place), isNull = listAt(body, place) === null;
  if (page && names.size) return Object.keys(body ?? {}).every((name) => names.has(name));
  if (!page || recordsIn(body)?.rows.length) return false;
  return !Object.values(body ?? {}).some(holds) || saysNone(page.rest) ||
    (isNull && hasMore(page.rest).isEnd);
}

// A list with no end would fill the memory of the box.
const MOST_PAGES = 500, MOST_RECORDS = 100_000;

/**
 * Every record of a list, page after page, the way the door says that its pages turn.
 * `max`: the script wants the first records only.
 */
async function all(door, { path, params }, { max } = {}) {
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
  // The desk counts each list by itself, and the link of a next page holds parameters of its own: so all()
  // names its list, with the path and the parameters of the script.
  const asked = { path, params }, sizes = [], names = new Set();
  let place = { path, params: params ?? {} }, page = 0, isPastEnd = false;
  for (; place && page < MOST_PAGES && out.length < most; page++) {
    const answer = await ask({
      door: door.name,
      method: "GET",
      ...place,
      list: { ...asked, isStart: page === 0 },
      isPastEnd,
    });
    if (!("body" in answer)) return out; // the list had ended, and the source refused one page more
    const { body } = answer;
    listPath ??= recordsIn(body, place.path)?.path;
    const list = listPath && (isEmptyPage(body, listPath, names) ? [] : listAt(body, listPath));
    if (!list?.length && saysError(body)) {
      throw new Error(
        `The source ${door.name} gave an error and no record at ${place.path}, after ${count(out.length)} ` +
          "records: this is not the end of the list.",
      );
    }
    if (!Array.isArray(list)) {
      const where = pages.list
        ? ` at "${pages.list}"`
        : ': if this list can be empty, say where it is with "list" in "pages" of the door';
      throw new Error(`No list in the answer of ${door.name} ${place.path}${where}.`);
    }
    for (const name of plain(body) ? Object.keys(body) : []) names.add(name);
    const mark = markOf(pages, body);
    if (comesTwice(list, mark)) {
      // some sources end with an empty page that leads to itself, or give their last page again
      if (!list.length || isPastEnd) return out;
      throw new Error(
        `The source ${door.name} gave the same page twice at ${place.path}: ` +
          'its pages do not turn the way the door says. Correct "pages" in the door. If this is a report, where ' +
          "each page can hold the same ids, write the loop with get().",
      );
    }
    for (const record of list) out.push(record); // out.push(...list) fails over about 125,000 records
    if (max != null && out.length >= max) break; // the script has its records: the next page is not needed
    place = turn(door, place, list, mark);
    sizes.push(list.length);
    isPastEnd = saysEnd(answer, listPath, sizes);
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

/**
 * What a script asks: { path, params }. It can also write the parameters in the path, "/deals?status=open", or give
 * the whole link of the next page. The guard of the door then reads the path and each parameter, as always.
 */
function placeIn(door, path, params) {
  checkParams(params);
  const isLink = /^https?:\/\//i.test(path);
  if (!isLink && !/^\/[^?]*\?/.test(path)) return { path, params };
  const to = follow(door, isLink ? path : door.url + path);
  return { path: to.path, params: { ...params, ...to.params } };
}

/** What a script finds under sources.NAME. */
function sourceOf(door) {
  const { name, notes } = door;
  if (door.kind === "database") {
    return { notes, query: (query, options) => bodyOf({ door: name, query, ...options }) };
  }
  return {
    notes,
    get: async (path, params, options) =>
      await bodyOf({ door: name, method: "GET", ...placeIn(door, path, params), ...options }),
    post: async (path, body, params, options) =>
      await bodyOf({
        door: name,
        method: "POST",
        body: body ?? {},
        ...placeIn(door, path, params),
        ...options,
      }),
    all: async (path, params, options) => await all(door, placeIn(door, path, params), options),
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

/**
 * JSON has no Map, no Set, no BigInt and no NaN: each one gets a form that JSON has. And JSON turns a
 * promise, a URLSearchParams or an error into {}, which looks like an answer: that is an error here.
 * `staysEmpty`: JSON sees no field in the value. What a field holds does not count.
 */
const staysEmpty = (value) => JSON.stringify(value, (name, field) => name === "" ? field : 0) === "{}";
function simple(name, value) {
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return [...value];
  if (typeof value === "bigint") return whole(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (plain(value) && !literal(value) && staysEmpty(value)) {
    const isPromise = value instanceof Promise, kind = value.constructor?.name || "with no name";
    throw new Error(
      `${name ? JSON.stringify(name) : "result"} holds ` +
        (isPromise ? "a promise" : `a value of the class ${kind}`) + ", and JSON would make it {}: " +
        (isPromise ? "an await is missing." : "give its text or its fields."),
    );
  }
  return value;
}

/**
 * In a result, a field with no value shows as null, and so does a field that holds a function. JSON would
 * drop the field, and nothing would say so.
 */
const shown = (name, value) =>
  value === undefined || (name !== "" && typeof value === "function") ? null : simple(name, value);

/** What a script sends to a source. JSON would drop a function, and the filter that it stands for. */
function sent(name, value) {
  if (typeof value !== "function") return simple(name, value);
  throw new Error(`${JSON.stringify(name)} holds a function, and JSON would drop it: call it.`);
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
  else answer = { text: typeof value === "string" ? value : JSON.stringify(value, shown) ?? String(value) };
} catch (error) {
  // The server writes "Error: " before it. The name of another error, such as TypeError, helps the agent.
  answer = { error: error?.name === "Error" ? error.message : String(error) };
}
say(answer);
Deno.exit(0);
