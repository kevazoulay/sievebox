// Describes the fields of a list of records without showing their values.
import { plain } from "../lib/json.mjs";
import { distinct, isFieldName, mask, shownName } from "./mask.mjs";

export const EMPTY = "always empty"; // a field with no value in any record
const MOST_FIELDS = 200;
const DEEPEST = 4; // names from the record down to a field

// ---------------------------------------------------------------- the labels

// The card lists the values of a field only when its name says that it holds a label, such as a status.
// The name must end with the whole word: "real_estate" and "prototype" are not labels.
export const LABELS = [
  ..."status state stage phase type kind tier priority pipeline currency".split(" "),
  ..."country region language locale level category segment industry".split(" "),
  ..."rating interval frequency visibility direction".split(" "),
];
const OWNERS = "deal lead lifecycle ticket task order invoice account contact company".split(" ");

function isLabel(name) {
  const words = name.replace(/__c$/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length > 1 && ["id", "name", "code"].includes(words.at(-1))) words.pop();
  const last = words.at(-1) ?? "";
  // HubSpot glues two words: "dealstage"
  return LABELS.includes(last) ||
    OWNERS.some((owner) => last.startsWith(owner) && LABELS.includes(last.slice(owner.length)));
}

/** A label is short, and it is not an amount. */
function canBeLabel(v) {
  if (typeof v === "string") return v.length < 40 && !/@|\d{5}/.test(v);
  return typeof v === "boolean" || (Number.isInteger(v) && Math.abs(v) < 1000);
}

// ---------------------------------------------------------------- what the records hold

const idOf = (path) => path.join("\0");
const tally = (counts, id) => counts.set(id, (counts.get(id) ?? 0) + 1);
const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);

/**
 * Goes through every record once. A path is the names from the record down to a field.
 *   fields    what is known of each field
 *   hidden    the fields over the limit
 *   has       how many times each name comes
 *   objects   how many times each object comes; "" is the record itself
 */
function survey(rows) {
  const fields = new Map(), hidden = new Set(), has = new Map(), objects = new Map([["", rows.length]]);
  const visit = (path, v) => {
    if (path.at(-1) === "attributes" && plain(v) && v.url) return; // Salesforce adds this to each record
    const id = idOf(path);
    tally(has, id);
    if (plain(v) && path.length < DEEPEST && Object.keys(v).length) {
      tally(objects, id);
      visitAll(path, v);
      return;
    }
    if (!fields.has(id)) {
      if (fields.size >= MOST_FIELDS) return hidden.add(id);
      fields.set(id, newField(path));
    }
    learn(fields.get(id), v);
  };
  const visitAll = (path, object) => {
    for (const [name, v] of Object.entries(object)) visit([...path, name], v);
  };
  for (const row of rows) visitAll([], row);
  return { fields: [...fields.values()], hidden, has, objects };
}

const newField = (path) => ({
  path,
  rows: 0, // the records that have it
  full: 0, // the records where it holds a value
  types: new Set(),
  labels: new Set(), // null: it has too many values, or a value that is not a label
  like: "", // the shape of its first text
  isNumber: true, // each of its texts is a number
  isBig: false, // one of them is too big for Number()
});

function learn(field, v) {
  field.rows++;
  if (isEmpty(v)) return;
  field.full++;
  field.types.add(typeOf(v));
  if (typeof v === "string") {
    field.like ||= mask(v);
    field.isNumber &&= /^-?\d+(\.\d+)?$/.test(v);
    field.isBig ||= /^-?\d{16,}$/.test(v);
  }
  if (!field.labels || typeof v === "object") return;
  const fits = field.labels.has(v) || field.labels.size < 8;
  if (fits && isLabel(field.path.at(-1)) && canBeLabel(v)) field.labels.add(v);
  else field.labels = null;
}

function typeOf(v) {
  if (!Array.isArray(v)) return wordFor(v);
  const first = v[0];
  if (plain(first)) return `list of {${Object.keys(first).slice(0, 12).map(shownName).join(", ")}}`;
  return `list of ${first === null ? "null" : wordFor(first)}`;
}

/** The type of a value in the words of a card: a "string" is a text. */
const wordFor = (v) => typeof v === "string" ? "text" : typeof v;

// ---------------------------------------------------------------- the lines

/**
 * One line per field: type, shape, empty cells, and the values of a label. For every other field, the line
 * shows the shape of one value.
 * `hidden`: how many fields are over the limit. `masked`: how many names are masked.
 */
export function fieldsOf(rows) {
  const { fields, hidden, has, objects } = survey(rows);
  const maps = mapsIn(fields, rows.length), folded = new Set(maps.flat());
  const isSafe = safeNames(has, objects);
  const lines = {};
  let masked = 0;
  for (const map of maps) {
    const { path } = map[0], star = [...path.slice(0, -1).map(shownName), "*"].join(".");
    lines[distinct(lines, star)] =
      `${map.length} names that few records have, like "${mask(path.at(-1))}". ` +
      "List them in a script with Object.keys";
  }
  for (const field of fields) {
    if (folded.has(field)) continue;
    const safe = field.path.map((_, i) => isSafe(field.path, i));
    const path = field.path.map((name, i) => safe[i] ? name : mask(name)).join(".");
    if (safe.includes(false)) masked++;
    lines[distinct(lines, path)] = lineOf(field, path, rows.length);
  }
  return { lines, hidden: hidden.size, masked };
}

/**
 * A name that few records have is often a value: a map with one person for each key. Many of them in one
 * object become one line.
 */
function mapsIn(fields, total) {
  const few = Math.max(2, total / 20), rare = new Map();
  for (const field of fields) {
    if (field.rows >= few) continue;
    const parent = idOf(field.path.slice(0, -1));
    if (!rare.has(parent)) rare.set(parent, []);
    rare.get(parent).push(field);
  }
  return [...rare.values()].filter((group) => group.length >= 30);
}

/**
 * A name is shown when it looks like a name. Inside an object, it must also be a name that many records have,
 * in an object with few names: an object with a name for each person is a map, and its names are values.
 */
function safeNames(has, objects) {
  const names = new Map(); // how many names each object has
  for (const id of has.keys()) tally(names, id.slice(0, Math.max(0, id.lastIndexOf("\0"))));
  return (path, i) => {
    if (!isFieldName(path[i])) return false;
    if (i === 0) return true;
    const parent = idOf(path.slice(0, i)), many = Math.max(2, objects.get(parent) / 20);
    return names.get(parent) <= 30 && has.get(idOf(path.slice(0, i + 1))) >= many;
  };
}

function lineOf(field, path, total) {
  if (!field.full) return EMPTY;
  const type = [...field.types].join(" or ");
  const labels = [...field.labels ?? []].map((v) => JSON.stringify(v));
  const repeats = labels.length && field.full >= 2 * labels.length;
  let line = type;
  if (type === "text" && field.isNumber) line += numberHint(field, path);
  if (repeats) line += `, seen: ${labels.join(", ")}`;
  else if (field.like) line += `, like "${field.like}"`;
  return field.full < total ? `${line}, can be empty` : line;
}

function numberHint(field, path) {
  if (field.isBig) return ", a whole number too big for Number(): keep it as text";
  return /id$/i.test(path) ? "" : ", a number written as text: use Number()";
}

// ---------------------------------------------------------------- the empty fields

/** Splits the fields, each with its line: those that hold a value, and the names of those that hold none. */
export function fullAndEmpty(fields) {
  const isEmptyField = ([, line]) => line === EMPTY;
  return {
    full: fields.filter((field) => !isEmptyField(field)),
    empty: fields.filter(isEmptyField).map(([path]) => path),
  };
}

/**
 * The empty fields in few words: when one object of the record holds more than 5 of them, they are counted
 * and not named. The object is the text before the first dot: a masked name can hold dots, and it ends with
 * "..." when it was cut.
 */
export function emptyOnes(paths) {
  const above = (path) => path.slice(0, Math.max(0, path.indexOf(".")));
  const sizes = new Map();
  for (const path of paths) tally(sizes, above(path));
  const parts = new Set(paths.map((path) => {
    const object = above(path), size = sizes.get(object);
    return object && size > 5 ? `${size} fields of ${object}` : path;
  }));
  const more = parts.size > 100 ? `, and ${parts.size - 100} more` : "";
  return [...parts].slice(0, 100).join(", ") + more;
}
