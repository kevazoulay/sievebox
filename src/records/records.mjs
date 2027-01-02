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
const DEEPEST = 10; // names from the value down to its list: data.repository.pullRequest.reviews.nodes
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
/** The facts that stand beside a list: { nodes, totalCount }. Some of them stand one level down: { total: { value } }. */
function factsBeside(around) {
  const isNear = (name, x) => plain(x) && (FACTS.test(name) || name === "total");
  const near = Object.entries(around).flatMap(([name, x]) =>
    isNear(name, x) ? Object.entries(x).map(([inner, v]) => [`${name}.${inner}`, v]) : [[name, x]]
  );
  return Object.fromEntries(near.filter(([, x]) => x === null || typeof x !== "object"));
}
const FACETS = /facet|aggregat|filter|bucket/i; // they count the values of a field, and their list is a part by right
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
 * the other lists. `names`: the path of each fact as the agent can read it. `sides`: the other lists of the same kind,
 * each with the facts that stand at its side. GraphQL gives two of them to a query with two names, such as
 * { open: { nodes, totalCount }, closed: { nodes, totalCount } }.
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
      lists.push({ path, rows: x, size: JSON.stringify(x).length, isKnown, beside });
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
  const factsOf = (some) => Object.fromEntries(some.map(({ path, x }) => [path.join("."), x]));
  const others = lists.filter((list) => list !== best);
  const isSide = ({ path }) => path.at(-1) === best.path.at(-1) && !path.some((name) => FACETS.test(name));
  return {
    rows: best.rows,
    path: best.path,
    size: best.size,
    rest: factsOf(near),
    names: Object.fromEntries(near.map(({ path }) => [path.join("."), shownPath(path)])),
    others: others.map(({ path, rows }) => `${shownPath(path)} (${rows.length})`),
    sides: others.filter(isSide).map(({ path, rows, beside }) => ({ path, rows, rest: factsBeside(beside) })),
  };
}

/**
 * Records in an object, each one under its id. So does Wikipedia: { pages: { "736": { pageid: 736, title } } }, where a
 * page that does not exist has the number -1. The visits of each hour stand under a number too, and they have no id. And
 * a GraphQL query can give its own names to some things: { repo1: { id: "R_1" } }.
 */
const isById = (x) =>
  plain(x) && Object.keys(x).length > 0 &&
  Object.entries(x).every(([key, row]) =>
    plain(row) && /\d/.test(key) && (/^-\d+$/.test(key) || hasId(row, key))
  );
const hasId = (row, key) =>
  (/^\d+$/.test(key) && canBeId(idOf(row))) ||
  Object.entries(row).some(([name, v]) => /id$/i.test(name) && String(v) === key);
/** Does a list of records stand in this value, outside such objects? */
const holdsRows = (x, depth = DEEPEST) =>
  isRows(x, 1) ||
  (plain(x) && depth > 0 && !isById(x) && Object.values(x).some((child) => holdsRows(child, depth - 1)));
/** The same answer, with its records as a list when they stand in such objects only. */
export function listed(body) {
  const change = (x, depth) => {
    if (!plain(x) || depth < 0) return x;
    if (isById(x)) return Object.values(x);
    return Object.fromEntries(Object.entries(x).map(([name, child]) => [name, change(child, depth - 1)]));
  };
  return plain(body) && !holdsRows(body) ? change(body, DEEPEST) : body;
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

/**
 * The same for an answer that gives the ids of its records, as in PubMed: { count: "250", idlist: ["5001"] }. `isList`:
 * do the facts beside them speak of a list? A source can also repeat the ids of the question.
 */
export function idsIn(body, isList) {
  const placeOf = (x, depth) => {
    for (const [name, child] of plain(x) && depth ? Object.entries(x) : []) {
      const areIds = /^(ids?|id_?list)$/i.test(name) && isRows(child, 1, canBeId) && isList(factsBeside(x));
      const place = areIds ? [] : placeOf(child, depth - 1);
      if (place) return [name, ...place];
    }
    return null;
  };
  const place = placeOf(body, FARTHEST);
  return place && findRows(body, place, canBeId);
}

/** The same for an answer whose list holds no record, but texts or nothing: what stands around it still counts. */
export function emptyListIn(body) {
  const name = nameOfList(
    body,
    (x, name) => Array.isArray(x) && !isErrorName(name) && !/^(message|warnings?)$/i.test(name),
  );
  return name === undefined ? null : findRows({ ...body, [name]: [] }, [name]);
}

/** The same for an answer with no list at all: every fact that it holds. */
export const noListIn = (body) => plain(body) ? findRows({ ...body, records: [] }, ["records"]) : null;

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
 * `place`: where the other pages have their list. `areById`: they give their records by id, so {} is an empty list.
 * Null: this is no such page.
 */
export function leftOut(body, place, areById) {
  const x = listAt(body, place), isNone = x == null || (areById && plain(x) && !Object.keys(x).length);
  if ((typeof body !== "object" && body !== "") || !isNone) return null;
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
