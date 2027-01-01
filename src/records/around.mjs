// Reads the small facts around the records: is there a next page, how many records exist, what went wrong.
// `facts` is a flat object: { "paging.next_cursor": "abc", "total": 1200 }.
import { norm } from "../lib/text.mjs";
import { mask } from "./mask.mjs";
import { canBeId, ID_NAMES } from "./records.mjs";

const lastOf = (path) => path.split(".").at(-1);
const parentOf = (path) => path.split(".").slice(0, -1).join(".");
const last2 = (path) => path.split(".").slice(-2).join(".");

// ---------------------------------------------------------------- the next page

// The names that sources give to the mark of their next page: a cursor, a link, the next offset.
const NEXT = new RegExp(
  String.raw`(next_?(cursor|token|page|page_?token|page_?url|records_?url|start|offset|url|link|marker` +
    String.raw`|continuation_?token)|next\.(after|href|link)|links\.next|(^|\.)next)$`,
  "i",
);
const OFFSET = /(^|\.)offset$/i;
const END_CURSOR = /(end_?cursor|scroll_?id)$/i;
const SAYS_MORE = new RegExp(
  String.raw`(has_?more|has_?next(_?page)?|more_items_in_collection|truncated|incomplete_results` +
    String.raw`|(^|\.)more)$`,
  "i",
);
const SAYS_END = /(^|\.)(done|is_?last(_?page)?)$/i;
const DYNAMO_KEY = /(^|\.)LastEvaluatedKey\./i;

/** Is this fact the mark of the next page? The cursor of the end of a page is one too, and a text "offset". */
export function isMark(path, v) {
  const name = last2(path);
  if (typeof v !== "string") return Number.isInteger(v) && NEXT.test(name);
  return v !== "" && (NEXT.test(name) || OFFSET.test(name) || END_CURSOR.test(name));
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

/**
 * Does the source have more? `more`: true, false, or null if it does not say. `sure`: the source says "more"
 * in so many words (has_more: true). A next offset alone is a weaker sign: some sources always give one.
 */
export function hasMore(facts) {
  const signs = signsOf(facts);
  return { more: verdict(signs), sure: signs.flags.includes(true) };
}

/**
 * Three kinds of sign. A flag: "has_more". A cursor: a source gives one only when a next page exists.
 * A number: "next_offset", which some sources give on every page.
 */
function signsOf(facts) {
  const flags = [], cursors = [], numbers = [];
  for (const [path, v] of Object.entries(facts)) {
    const name = last2(path), isFlag = typeof v === "boolean";
    if (isFlag && SAYS_MORE.test(name)) flags.push(v);
    else if (isFlag && SAYS_END.test(name)) flags.push(!v);
    else if (NEXT.test(name)) {
      const isNumber = typeof v === "number" || /^\d+$/.test(String(v));
      (isNumber ? numbers : cursors).push(Boolean(v));
    } else if (OFFSET.test(name) && typeof v === "string") cursors.push(Boolean(v));
    else if (DYNAMO_KEY.test(path)) cursors.push(true);
  }
  const page = factOf(facts, "page", "currentpage");
  const pages = factOf(facts, "totalpages", "pagecount", "pages");
  if (Number.isInteger(page) && Number.isInteger(pages)) flags.push(page < pages);
  return { flags, cursors, numbers };
}

/** The first fact with one of these names, wherever it stands. */
function factOf(facts, ...names) {
  const isNamed = ([path]) => names.includes(lastOf(path).toLowerCase().replace(/[^a-z]/g, ""));
  return Object.entries(facts).find(isNamed)?.[1];
}

/** One sign of "more" wins over a sign of "end": a cursor over a flag, and a flag over a number. */
function verdict({ flags, cursors, numbers }) {
  if (flags.includes(true) || cursors.includes(true)) return true;
  if (flags.includes(false)) return false;
  if (numbers.includes(true)) return true;
  return cursors.length || numbers.length ? false : null;
}

// ---------------------------------------------------------------- the total

const TOTAL = /^total(_?(size|count|records|results|items|entries|hits|rows))?$/i;
const COUNT = /^(count|record_?count|result_?count)$/i; // it can also count this page only
const MONEY = /(amount|subtotal|tax|vat|price|balance|currency|paid|due)$/i;

/**
 * The number of records that the source says it has: `count`. A bare "total" can be an amount too. Then it is
 * `maybe`, and Claude is told so.
 */
export function total(facts, rows) {
  for (const [path, v] of Object.entries(facts)) {
    if (!Number.isInteger(v) || v < rows.length || !isTotal(path, v, rows.length)) continue;
    return canBeAmount(path, v, facts, rows) ? { count: null, maybe: v } : { count: v, maybe: null };
  }
  return { count: null, maybe: null };
}

function isTotal(path, v, n) {
  const name = lastOf(path);
  return TOTAL.test(name) || /(^|\.)total\.value$/i.test(path) || (COUNT.test(name) && v > n);
}

/** A bare "total" with a money fact beside it, or that is the sum of a field of the records. */
function canBeAmount(path, v, facts, rows) {
  if (!/^total$/i.test(lastOf(path))) return false;
  const isBeside = (other) => other !== path && parentOf(other) === parentOf(path);
  if (Object.keys(facts).some((other) => isBeside(other) && MONEY.test(other))) return true;
  const sums = {};
  for (const row of rows) {
    for (const [name, x] of Object.entries(row)) {
      if (typeof x === "number") sums[name] = (sums[name] ?? 0) + x;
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
