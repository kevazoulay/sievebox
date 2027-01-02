// Finds the list of records in a value, and tells it from a text that Claude must read.
import { json, plain, unpacked } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { shownPath } from "./mask.mjs";

/** The names that a record gives to its id. */
export const ID_NAMES = ["id", "Id", "_id", "uuid"];
export const canBeId = (v) => ["string", "number"].includes(typeof v);
/** Some sources, such as PubMed, give a list of ids: each one stands for a record. */
const isRecordOrId = (x) => plain(x) || canBeId(x);
/** The id of a record. Undefined: it has none. */
export const idOf = (row) => ID_NAMES.map((name) => row?.[name]).find(canBeId);
/**
 * The ids of a page. Null when they do not tell its records apart: one has no id, or two have the same one, as in a
 * report of one campaign day after day.
 */
export function idsOf(rows) {
  const ids = rows.map(idOf);
  return ids.includes(undefined) || new Set(ids).size < ids.length ? null : ids;
}

const LONG_TEXT = 1000; // characters. A shorter text is not read as JSON
const DEEPEST = 6; // names from the value down to its list: data.repository.pullRequest.reviews.nodes
const FARTHEST = 4; // names from the way down to the list to a fact beside it: paging.cursors.next.after
const isRows = (x, least, isRow = plain) => Array.isArray(x) && x.length >= least && x.every(isRow);
export const isErrorName = (name) => /^(err|errors?|fault|exception)$/.test(norm(name));
/** The errors that a source lists, as GraphQL does. One with an id is a record: a tracker of errors gives such a list. */
const areErrors = ({ rows, path }) => path.some(isErrorName) && !rows.some((row) => canBeId(idOf(row)));
// Some sources put the records that their list names beside it: JSON:API in "included", X in "includes".
const isBeside = (list) => list.path.some((name) => /^include[ds]$/.test(name)) || areErrors(list);

const PAGE = /^(self|first|prev(ious)?|next|last)$/i;
/**
 * The links of a list by their relation, or null when it is no list of links. FHIR and STAC give them this way:
 * [{ rel: "next", href: "..." }]. A record can hold a "rel" too, so one of them must lead to a page.
 */
export function linksIn(list) {
  const nameOf = ({ rel, relation }) => String(rel ?? relation ?? "");
  const isLink = (x) => plain(x) && nameOf(x) && canBeId(x.href ?? x.url);
  if (!Array.isArray(list) || !list.every(isLink) || !list.some((x) => PAGE.test(nameOf(x)))) return null;
  return Object.fromEntries(list.map((x) => [nameOf(x), x]));
}

const FACTS = /^(messages?|meta(data)?|info|paging|pagination|summary)$/i;
/**
 * The object of facts that a source puts in a list: its links, or one object, as in bioRxiv. Null: a list of records.
 * `beside`: what stands around the list. One object is a fact only beside another list: Slack gives one message, and
 * nothing else, in "messages".
 */
const factsIn = (x, name, beside) =>
  linksIn(x) ??
    (isRows(x, 1) && x.length === 1 && FACTS.test(name) &&
        Object.values(beside).some((other) => other !== x && isRows(other, 0))
      ? x[0]
      : null);

/**
 * The biggest list of records in the value, where it is, the small facts around it (total, next page), and
 * the other lists. `names`: the path of each fact as the agent can read it.
 * With `known`, the place of the list in the first page: a later page has its list there (0 or 1 record
 * counts too), or it is not a page. `isRow`: what a record is at that place. `isDeep`: one record is a list too,
 * and it can hold the list, as the one board of Monday that holds its items.
 */
export function findRows(value, known, isRow = plain, isDeep = Boolean(known?.includes("0"))) {
  const all = [], lists = [], place = known?.join("\n");
  const walk = (x, path, beside) => {
    if (typeof x === "string" && x.length > LONG_TEXT && /^\s*[[{]/.test(x)) { // JSON inside a text field
      const inner = json(x);
      if (inner) return walk(inner[0], path, beside);
    }
    const isKnown = path.join("\n") === place, facts = isKnown || factsIn(x, path.at(-1), beside);
    if (plain(facts)) return walk(facts, path);
    const isOne = isDeep && isRows(x, 1) && x.length === 1;
    if (path.length <= DEEPEST && (isKnown ? isRows(x, 0, isRow) : isOne || isRows(x, 2))) {
      lists.push({ path, rows: x, size: JSON.stringify(x).length, isKnown });
    }
    if ((plain(x) || isOne) && path.length < DEEPEST + FARTHEST) {
      for (const [key, child] of Object.entries(x)) walk(child, [...path, key], x);
    } else if (x === null || typeof x !== "object") all.push({ path, x });
  };
  walk(value, []);
  const isOne = ({ rows }) => rows.length === 1;
  const best = (known ? lists.filter((list) => list.isKnown) : lists)
    .sort((a, b) => isBeside(a) - isBeside(b) || isOne(a) - isOne(b) || b.size - a.size)[0];
  if (!best) return null;
  // A fact speaks of the list when it stands near the way down to it, and not in its only record. The nearest one
  // comes first: an answer can hold two lists, each with its total.
  const away = ({ path }) => {
    const fork = path.findIndex((name, i) => name !== best.path[i]);
    return fork < best.path.length ? path.length - fork : Infinity;
  };
  const near = all.filter((fact) => away(fact) <= FARTHEST).sort((a, b) => away(a) - away(b));
  const others = lists.filter((list) => list !== best)
    .map((list) => `${shownPath(list.path)} (${list.rows.length})`);
  return {
    rows: best.rows,
    path: best.path,
    size: best.size,
    rest: Object.fromEntries(near.map(({ path, x }) => [path.join("."), x])),
    names: Object.fromEntries(near.map(({ path }) => [path.join("."), shownPath(path)])),
    others,
  };
}

/** The first name of the body, one level down, that holds such a list. */
const nameOfList = (body, isList) =>
  plain(body)
    ? Object.keys(body).find((name) => isList(body[name], name) && !factsIn(body[name], name, body))
    : undefined;

/** What stands at a place of an answer. Undefined: nothing, or a text with no word. */
export function listAt(body, place) {
  const x = place.reduce((x, name) => unpacked(x)?.[name], body);
  return typeof x === "string" && !x.trim() ? undefined : unpacked(x) ?? x;
}

/**
 * The records of any answer, also of a list of one record, as findRows() gives them. Null: no list. `asked`: the path of
 * the question. A script that asks for errors gets them as its records.
 */
export function recordsIn(body, asked) {
  if (Array.isArray(body)) return { rows: body, path: [], rest: {}, names: {} };
  const found = findRows(body), areRecords = (list) => /errors?\b/i.test(asked) || !areErrors(list);
  if (found && areRecords(found)) return found;
  const name = nameOfList(body, (rows, name) => isRows(rows, 1) && areRecords({ rows, path: [name] }));
  return name === undefined ? null : findRows(body, [name]);
}

/**
 * The records at a place that is known. An answer that is a list needs no place, but when it has two parts:
 * [facts, records].
 */
export function recordsAt(body, place) {
  const parts = Array.isArray(body) && place?.[0] in body ? { ...body } : body;
  if (Array.isArray(parts)) return recordsIn(parts);
  return place ? findRows(parts, place, isRecordOrId) : null;
}

/** The same for an answer whose list holds no record, but texts or nothing: what stands around it still counts. */
export function emptyListIn(body) {
  const name = nameOfList(
    body,
    (x, name) => Array.isArray(x) && !isErrorName(name) && !/^(message|warnings?)$/i.test(name),
  );
  return name === undefined ? null : findRows({ ...body, [name]: [] }, [name]);
}

/**
 * The same for an answer with no list at a usual place: one record that stands deep, or the only record of a list,
 * which holds the list. This can be the wrong list: good to know if there is more, and not to give its records.
 */
export function deepIn(body) {
  const found = findRows(body, undefined, plain, true);
  return found && !areErrors(found) ? { ...found, isDeep: true } : null;
}

/**
 * A page that leaves out its empty list, or that gives null for it. Google does so, and Zoho sends nothing at all.
 * `place`: where the other pages have their list. Null: this is no such page.
 */
export function leftOut(body, place) {
  if ((typeof body !== "object" && body !== "") || listAt(body, place) != null) return null;
  const put = (x, [name, ...rest]) => {
    const value = unpacked(x), around = typeof value === "object" ? value : null;
    return { ...around, [name]: rest.length ? put(around?.[name], rest) : [] };
  };
  return place.length ? findRows(put(body, place), place) : recordsIn([]);
}

/**
 * Does the value hold this number of rows, each one as a list of values? So do Metabase and Snowflake: the
 * records found there are the columns.
 */
export const holdsGrid = (x, rows, depth = DEEPEST) =>
  Array.isArray(x)
    ? x.length === rows && x.every(Array.isArray)
    : plain(x) && depth > 0 && Object.values(x).some((child) => holdsGrid(child, rows, depth - 1));

/** The same value without its records: what the answer holds around the list. null when it holds no more. */
export function outside(value, path) {
  const cut = (x, rest) => {
    if (typeof x === "string") return cut(unpacked(x), rest); // findRows() went through this text
    return rest.length ? { ...x, [rest[0]]: cut(x[rest[0]], rest.slice(1)) } : "[the records]";
  };
  return path.length ? cut(value, path) : null;
}

const TEXT = /^(text|body|snippet|subject|content|message|transcript|html)$/i;
const isProse = (x) => x.length > 30 && x.trim().split(/\s+/).length >= 5;

/** How many characters of the records are sentences: in all, and in a field with the name of a text. */
export function reading(rows) {
  let all = 0, inText = 0;
  const walk = (x, key) => {
    if (typeof x === "string") {
      if (!isProse(x)) return;
      all += x.length;
      if (TEXT.test(key)) inText += x.length;
    } else if (Array.isArray(x)) {
      for (const child of x) walk(child, key);
    } else if (plain(x)) {
      for (const [name, child] of Object.entries(x)) walk(child, name);
    }
  };
  walk(rows, "");
  return { all, inText };
}
