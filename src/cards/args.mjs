// Reads the arguments of a call: which one turns the page, which one is the size of a page, and the LIMIT and
// the OFFSET that stand inside a query.
import { plain } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";

const SIZE = new Set("limit pagelimit pagesize perpage maxresults first size top count rows".split(" "));
const WRAP = new Set("paging pagination pageinfo page".split(" ")); // an object that only holds the page
const RANGE = new Set("to end until stop endat endindex enddate".split(" "));

/** A page number or an offset: a whole number that is not a date and not an id. */
export function isIndex(v) {
  if (typeof v !== "number" && !(typeof v === "string" && /^\d{1,7}$/.test(v))) return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n < 1e7;
}
export const isSize = (arg) => SIZE.has(arg.name) && isIndex(arg.v) && Number(arg.v) > 0;
/** Beside an end, "from" and "start" are a range and not a page. */
export const isRange = (name, flatArgs) =>
  ["from", "start"].includes(name) && [...flatArgs.values()].some((arg) => RANGE.has(arg.name));

// ---------------------------------------------------------------- a query

const isQuery = (v) => typeof v === "string" && /^\s*(select|with)\b/i.test(v);

// LIMIT and OFFSET at the end of a query, in the forms that databases use. Inside the query they belong to a
// subquery: that is a filter, not a page.
const FETCH = String.raw`fetch\s+(?:next|first)\s+(?<limit>\d+)\s+rows?\s+only`;
const TAILS = [
  String.raw`limit\s+(?<offset>\d+)\s*,\s*(?<limit>\d+)`, // MySQL: LIMIT offset, count
  String.raw`offset\s+(?<offset>\d+)\s+rows?(?:\s+${FETCH})?`,
  FETCH,
  String.raw`limit\s+(?<limit>\d+)(?:\s+offset\s+(?<offset>\d+))?`,
  String.raw`offset\s+(?<offset>\d+)(?:\s+limit\s+(?<limit>\d+))?`,
].map((form) => new RegExp(String.raw`\s+${form}\s*;?\s*$`, "i"));

/** Where the tail of a query starts, and what it says. `limit` and `offset` are texts, or undefined. */
function tailOf(query) {
  for (const form of TAILS) {
    const found = form.exec(query);
    if (found) return { at: found.index, limit: found.groups.limit, offset: found.groups.offset };
  }
  return null;
}

/** A query that sets its own LIMIT: "done" then only says that this slice is whole. */
export const hasOwnLimit = (args) => Object.values(args).some((v) => isQuery(v) && tailOf(v)?.limit);

// ---------------------------------------------------------------- all the arguments

/**
 * The arguments as a flat map, one level into an object: { v, name, top }. `top`: the argument stands at the
 * top, or in an object that only holds the page. The tail of a query becomes arguments of its own.
 */
export function flat(args) {
  const out = new Map();
  for (const [key, v] of Object.entries(args)) {
    const name = norm(key);
    if (plain(v)) {
      for (const [inner, x] of Object.entries(v)) {
        const innerName = name === "page" ? `page${norm(inner)}` : norm(inner); // page: { number: 2 }
        out.set(`${key}.${inner}`, { v: x, name: innerName, top: WRAP.has(name) });
      }
    } else if (isQuery(v)) {
      const tail = tailOf(v), body = tail ? v.slice(0, tail.at) : v;
      out.set(key, { v: body.replace(/\s+/g, " ").trim(), name, top: true });
      for (const part of ["limit", "offset"]) {
        if (tail?.[part]) out.set(`${key} ${part}`, { v: Number(tail[part]), name: part, top: true });
      }
    } else out.set(key, { v, name, top: true });
  }
  return out;
}

/** The number of records that a call asks for, or null if it does not say it. */
export function sizeOf(flatArgs) {
  const size = [...flatArgs.values()].find(isSize);
  return size ? Number(size.v) : null;
}
