// Finds the list of records in a value, and tells it from a text that Claude must read.
import { json, plain, unpacked } from "../lib/json.mjs";
import { shownPath } from "./mask.mjs";

/** The names that a record gives to its id. */
export const ID_NAMES = ["id", "Id", "_id", "uuid"];
export const canBeId = (v) => ["string", "number"].includes(typeof v);
/** The id of a record. Undefined: it has none. */
const idOf = (row) => ID_NAMES.map((name) => row?.[name]).find(canBeId);
/**
 * The ids of a page, as a text. Null when they do not tell its records apart: one has no id, or two have the
 * same one, as in a report of one campaign day after day.
 */
export function idsOf(rows) {
  const ids = rows.map(idOf);
  return ids.includes(undefined) || new Set(ids).size < ids.length ? null : JSON.stringify(ids);
}

const LONG_TEXT = 1000; // characters. A shorter text is not read as JSON
const DEEPEST = 4; // names from the value down to its list
const isRows = (x, least) => Array.isArray(x) && x.length >= least && x.every(plain);
// Some sources put the records that their list names beside it: JSON:API in "included", X in "includes".
const isBeside = ({ path }) => path.some((name) => /^include[ds]$/.test(name));

/**
 * The biggest list of records in the value, where it is, the small facts around it (total, next page), and
 * the other lists. `names`: the path of each fact as the agent can read it.
 * With `known`, the place of the list in the first page: a later page has its list there (0 or 1 record
 * counts too), or it is not a page.
 */
export function findRows(value, known) {
  const rest = {}, names = {}, lists = [], place = known?.join("\n");
  const walk = (x, path, depth) => {
    if (typeof x === "string" && x.length > LONG_TEXT && /^\s*[[{]/.test(x)) { // JSON inside a text field
      const inner = json(x);
      if (inner) return walk(inner[0], path, depth);
    }
    const isKnown = path.join("\n") === place;
    if (isRows(x, isKnown ? 0 : 2)) {
      lists.push({ path, rows: x, size: JSON.stringify(x).length, isKnown });
    } else if (plain(x) && depth < DEEPEST) {
      for (const [key, child] of Object.entries(x)) walk(child, [...path, key], depth + 1);
    } else if (x === null || typeof x !== "object") {
      rest[path.join(".")] = x;
      names[path.join(".")] = shownPath(path);
    }
  };
  walk(value, [], 0);
  const best = (known ? lists.filter((list) => list.isKnown) : lists)
    .sort((a, b) => isBeside(a) - isBeside(b) || b.size - a.size)[0];
  if (!best) return null;
  const others = lists.filter((list) => list !== best)
    .map((list) => `${shownPath(list.path)} (${list.rows.length})`);
  return { rows: best.rows, path: best.path, size: best.size, rest, names, others };
}

/** The records of any answer, also of a list of one record, as findRows() gives them. Null: no list. */
export function recordsIn(body) {
  if (Array.isArray(body)) return { rows: body, path: [], rest: {}, names: {} };
  const found = findRows(body);
  if (found || !plain(body)) return found;
  const place = Object.keys(body).find((name) => isRows(body[name], 1)); // one level down only
  return place === undefined ? null : findRows(body, [place]);
}

/** The same for an answer whose list holds no record, but texts or nothing: what stands around it still counts. */
export function emptyListIn(body) {
  const name = plain(body) && Object.keys(body).find((one) => Array.isArray(body[one]));
  return name ? findRows({ ...body, [name]: [] }, [name]) : null;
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
