// Reads the small facts around the records: is there a next page, how many records exist, what went wrong.
// `facts` is a flat object: { "paging.next_cursor": "abc", "total": 1200 }.
import { plain } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { mask } from "./mask.mjs";
import { canBeId, ID_NAMES } from "./records.mjs";

const lastOf = (path) => path.split(".").at(-1).replaceAll("-", "_"); // total-results
const parentOf = (path) => path.split(".").slice(0, -1).join(".");
const last2 = (path) => path.split(".").slice(-2).join(".").replaceAll("-", "_"); // has-more

// ---------------------------------------------------------------- the next page

// The names that sources give to the mark of their next page: a cursor, a link, the next offset.
const MARKS =
  "cursor token page page_?token page_?ur[il] records_?url start offset ur[il] href link marker " +
  "continuation_?token";
const NEXT = new RegExp(
  String.raw`(next_?(${MARKS.replaceAll(" ", "|")})|next\.((starting_?)?after|href|link)` +
    String.raw`|(^|\.)(_*next|more_\w+_url)|continue)$`,
  "i",
);
const OFFSET = /(^|\.)(offset|data\.after)$/i; // a cursor when it is a text, as in Airtable and in Reddit
// no "next" in the name: it can also be the mark of this page
const BARE = /(^|\.)(cursor|bookmark|page_?token|continuation_?token)$/i;
const END_CURSOR = /(end_?cursor|cursors\.after|scroll_?id)$/i;
const SAYS_MORE =
  /((^|\.|ha(s|ve)_?)more(_?(page|item|record|result)s?|_items_in_collection)?|has_?next(_?page)?)$/i;
const SAYS_END = /((^|\.)(is_?last(_?page)?|last_?page)|end_of_stream)$/i;
const IS_CUT = /(truncated|incomplete_results)$/i, IS_DONE = /(^|\.)(done|last)$/i;
const DYNAMO_KEY = /(^|\.)LastEvaluatedKey\./i;

/** Is this fact the mark of the next page? The cursor of the end of a page is one too, and a text "offset". */
export function isMark(path, v) {
  const name = last2(path);
  if (typeof v !== "string") return Number.isInteger(v) && NEXT.test(name);
  return v !== "" && [NEXT, OFFSET, END_CURSOR, BARE].some((names) => names.test(name));
}

/** The marks that this page gives for the next one. */
export function marksOf(facts) {
  const marks = Object.entries(facts).filter(([path, v]) => isMark(path, v)).map(([, v]) => String(v));
  return [...new Set(marks)].slice(0, 20);
}

/**
 * A source can also use the id of its last record as the cursor ("starting_after"), or the id of its first
 * record ("ending_before").
 */
export function edgesOf(rows) {
  const idsOf = (row) => ID_NAMES.map((name) => row?.[name]).filter(canBeId).map(String);
  return [rows[0], rows.at(-1)].flatMap(idsOf);
}

// The signs of a next page, from the strongest kind to the weakest. In one kind, one "more" wins.
//   flag    "has_more" says it in so many words: a source can give a cursor on its last page too.
//   cursor  most sources give one only when a next page exists.
//   state   "done" can speak of a job, and "truncated" of a text: only what they say of "more" is a flag.
//   number  some sources give a "next_offset" on every page.
//   end     an empty mark of a next page.
//   bare    a "cursor" can also be the mark of this page.
const KINDS = ["flag", "cursor", "state", "number", "end", "bare"];
const state = (more) => ({ kind: more ? "flag" : "state", more });

/** What one fact says of a next page: the kind of the sign, and if there is more. */
function signOf(path, v) {
  const name = last2(path);
  if (typeof v === "boolean") {
    if (SAYS_MORE.test(name)) return { kind: "flag", more: v };
    if (SAYS_END.test(name)) return { kind: "flag", more: !v };
    if (IS_CUT.test(name)) return state(v);
    if (IS_DONE.test(name)) return state(!v);
  }
  // "offset" is a cursor when it is a text with a letter: not "100", and not "+01:00" of a time zone
  const isText = typeof v === "string" && OFFSET.test(name) && /[a-z]/i.test(v);
  if (isText || DYNAMO_KEY.test(path)) return { kind: "cursor", more: true };
  if (NEXT.test(name)) {
    if (!v) return { kind: "end", more: false };
    return { kind: typeof v === "number" || /^\d+$/.test(v) ? "number" : "cursor", more: true };
  }
  return BARE.test(name) ? { kind: "bare", more: Boolean(v) } : null;
}

/**
 * Does the source have more? `more`: true, false, or null if it does not say. `sure`: it says so in so many
 * words (has_more). A next offset alone is a weaker sign: some sources always give one.
 */
export function hasMore(facts) {
  const signs = [], page = factOf(facts, "page", "currentpage");
  const pages = factOf(facts, "totalpages", "totalpage", "pagecount", "lastpage", "pages");
  if (Number.isInteger(page) && Number.isInteger(pages)) signs.push(state(page < pages));
  let top = Infinity; // how deep the highest mark of a next page stands
  for (const [path, v] of Object.entries(facts)) {
    const sign = signOf(path, v), depth = path.split(".").length;
    if (sign) signs.push({ ...sign, depth });
    if (["cursor", "number"].includes(sign?.kind)) top = Math.min(top, depth);
  }
  // A flag that says "end" under that mark speaks of something else, such as the values of a filter.
  const said = signs.filter(({ kind, more, depth }) => kind !== "flag" || more || depth <= top);
  const strongest = KINDS.find((kind) => said.some((sign) => sign.kind === kind));
  const more = strongest ? said.some((sign) => sign.kind === strongest && sign.more) : null;
  return { more, sure: strongest === "flag" };
}

/** The first fact with one of these names, wherever it stands. */
function factOf(facts, ...names) {
  const isNamed = ([path]) => names.includes(lastOf(path).toLowerCase().replace(/[^a-z]/g, ""));
  return Object.entries(facts).find(isNamed)?.[1];
}

// ---------------------------------------------------------------- the total

const TOTAL = /^total(_?(size|count|number|records|results|items|entries|elements|hits|rows))?$/i;
const COUNT = /^(count|(record|result|row)_?count|num_?(rows|found)|nb_?hits)$/i; // it can also count this page only
const MONEY = /(amount|subtotal|tax|vat|price|balance|currency|paid|due)$/i;

/**
 * The number of records that the source says it has: `count`. A bare "total" can be an amount too. Then it is
 * `maybe`, and Claude is told so.
 */
export function total(facts, rows) {
  const numbers = Object.entries(facts)
    .map(([path, fact]) => ({ path, v: /^\d+$/.test(fact) ? Number(fact) : -1 })) // it can come as a text
    .filter(({ v }) => v >= rows.length);
  // The most exact name wins: a bare "total" can also be an amount, or the parts of a search engine.
  const found = numbers.find(({ path }) => isTotal(path) && !isBare(path)) ??
    numbers.find(({ path }) => isBare(path)) ??
    numbers.find(({ path, v }) => v > rows.length && isCount(path, facts));
  if (!found) return { count: null, maybe: null };
  const { path, v } = found;
  return canBeAmount(path, v, facts, rows) ? { count: null, maybe: v } : { count: v, maybe: null };
}

/**
 * Did as many records come as the source counts? A total that is not bigger than any page counts one page, and a
 * round one can be a cap, such as 5,000 or 10,000: they say nothing of the list. `sizes`: the number of records of
 * each page.
 */
export const isReached = (total, records, sizes) =>
  records === total && total % 1000 !== 0 && sizes.some((size) => size < total);

/** Did more records come than the source counts? Then some of them came twice. */
export const isPassed = (total, records, sizes) =>
  records > total && total % 1000 !== 0 && sizes.every((size) => size < total);

const isBare = (path) => /^total$/i.test(lastOf(path));
const isTotal = (path) => TOTAL.test(lastOf(path)) || /(^|\.)total\.value$/i.test(path);

/** A "count" beside a "start" is the size of a page, and not a number of records. */
function isCount(path, facts) {
  const start = [parentOf(path), "start"].filter(Boolean).join(".");
  return COUNT.test(lastOf(path)) && !(lastOf(path) === "count" && Object.hasOwn(facts, start));
}

/** A bare "total" with a money fact beside it, or that is the sum of a field of the records. */
function canBeAmount(path, v, facts, rows) {
  if (!isBare(path)) return false;
  const isBeside = (other) => other !== path && parentOf(other) === parentOf(path);
  if (Object.keys(facts).some((other) => isBeside(other) && MONEY.test(other))) return true;
  const sums = {};
  for (const row of rows) {
    for (const [name, x] of Object.entries(row)) {
      const amount = ["number", "string"].includes(typeof x) ? Number(x) : NaN; // some sources give it as a text
      if (!Number.isNaN(amount)) sums[name] = (sums[name] ?? 0) + amount;
    }
  }
  return Object.values(sums).some((sum) => Math.abs(sum - v) < 1);
}

// ---------------------------------------------------------------- what Claude can read

const WARNING = /^(warnings?|errors?)$/;

/** Not data: no JSON, no email, no long number. */
export const isPlainText = (text) => !/[{[@]|\d{5}/.test(text);

/**
 * A fact around the records is masked like a value. Claude reads as they are only the marks of the next page,
 * which it must send back, and a warning or an error of the source when it is a plain sentence.
 */
export function toldOf(path, v) {
  if (typeof v !== "string") return v;
  return isReadable(path, v) ? v.slice(0, 500) : mask(v);
}

function isReadable(path, v) {
  const [name, parent = ""] = path.split(".").reverse().map(norm);
  if (WARNING.test(name) || (name === "message" && WARNING.test(parent))) return isPlainText(v);
  return isMark(path, v) && !/\s/.test(v) && (!v.includes("@") || /^(https?:)?\//.test(v));
}

/** Does the source say that something went wrong? An empty page that holds an error does not end the list. */
export function isTroubled(facts) {
  return Object.entries(facts).some(([path, v]) => {
    const name = norm(lastOf(path)), top = norm(path.split(".")[0]);
    if (/^(success|ok)$/.test(name) && v === false) return true;
    const isError = /^(errors?|fault|exception|warnings?)$/.test(top) ||
      /^(errors?|errormessage|errorcode)$/.test(name);
    return isError && Boolean(v);
  });
}

/** A value that says something: not false, and not empty. */
const holds = (value) => Boolean(value) && (typeof value !== "object" || Object.keys(value).length > 0);

/** The same for a whole answer, by its first names. One of them can hold a list, and the facts have no list. */
export const saysError = (body) =>
  plain(body) &&
  (body.success === false || body.ok === false || /^(error|fail|failed)$/i.test(body.status) ||
    holds(body.error) || holds(body.errors));
