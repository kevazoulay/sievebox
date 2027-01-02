// Reads the arguments of a call: which one turns the page, and which one is the size of a page. They can stand in an
// object, in the address of a request, or in the text of a query.
import { plain, unpacked } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { DAY } from "../lib/time.mjs";

const SIZE = new Set([
  ..."limit pagelimit pagesize perpage maxresults first size top count rows take pagelen retmax".split(" "),
  ..."hitsperpage resultsperpage itemsperpage recordsperpage maxrecords resultrecordcount rowlimit".split(
    " ",
  ),
  ..."sysparmlimit paginationlimit paginationpagesize searchcriteriapagesize".split(" "), // pagination[limit]
]);
// These are always the size of a page, and it can change on the way. "size" can be a shoe size.
const GROWS = new Set("limit pagelimit pagesize perpage maxresults".split(" "));
export const canGrow = (arg) => isSize(arg) && GROWS.has(arg.name);
// The sizes that sources give to a page when nobody asks for one.
const USUAL = new Set([20, 25, 30, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10_000]);
/** One record for each of 30 days in a row, as in a report: the calendar gives this number, and not a page. */
const isMonth = (rows) =>
  rows.length === 30 && Object.keys(rows[0] ?? {}).some((name) => {
    const isDay = (row) => /^\d{4}-\d\d-\d\d$/.test(row?.[name]);
    const days = rows.every(isDay) ? rows.map((row) => Date.parse(row[name]) / DAY) : [];
    return new Set(days).size === 30 && Math.max(...days) - Math.min(...days) === 29;
  });
/**
 * Do as many records come as in a full page of many sources? Not when the call asked for more, and `total` counts
 * these ones only.
 */
export function isUsual(rows, args, total) {
  const n = rows.length, isAll = total === n && sizeOf(flat(args), n) > n;
  return USUAL.has(n) && !isAll && !isMonth(rows);
}
// An object that only holds arguments: "params" in many tools written in Python, "variables" in GraphQL. A gateway
// puts it in a list: { tools: [{ arguments: { page: 2 } }] }.
const HOLDS = new Set([
  ..."page paging pagination pageinfo params parameters queryparams queryparameters querystring query".split(
    " ",
  ),
  ..."queryargs querybody searchparams urlparams json jsonbody requests calls tasks tools".split(" "),
  ..."variables input inputs body requestbody request payload data options args arguments".split(" "),
]);
const RANGE = new Set("to end until stop endat endindex enddate".split(" "));

/** A page number or an offset: a whole number that is not a date and not an id. */
export function isIndex(v) {
  if (typeof v !== "number" && !(typeof v === "string" && /^\d{1,7}$/.test(v))) return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n < 1e7;
}
export const isSize = (arg) => SIZE.has(arg.name) && isIndex(arg.v) && Number(arg.v) > 0;
/** Beside an end that is a number too, "from" and "start" are a range and not a page. */
export const isRange = (name, flatArgs) =>
  ["from", "start"].includes(name) &&
  [...flatArgs.values()].some((arg) => RANGE.has(arg.name) && isIndex(arg.v));

// ---------------------------------------------------------------- the arguments that stand in a text

// A comment can hold the number of the page: "-- page 2". At the start of a query, it is a comment for sure. At the
// end too, when no sign after it can close a text or a name that holds it. MySQL runs what stands in /*! */, and
// MariaDB in /*M! */.
const AT_START = /^(?:\s|--[^\n]*\n|\/\*(?!M?!)[^]*?\*\/)+/;
const AT_END = /(?:--(?!\S)[^\n'"`\]$]*|\/\*(?!M?!)[^*'"`\]$]*\*\/\s*;?)$/;
/** A query without these two comments. Another one stays: each page then gets its own table. */
function uncommented(query) {
  const text = query.replace(AT_START, "").trimEnd();
  return text.slice(0, -200) + text.slice(-200).replace(AT_END, ""); // on a long text, this form is slow
}
const isQuery = (text) => /^[\s(]*(select|with)\b/i.test(text);

// LIMIT and OFFSET at the end of a query, in the forms that databases use. Inside the query they belong to a
// subquery: that is a filter, not a page.
const FETCH = String.raw`fetch\s+(?:next|first)\s+(?<limit>\d+)\s+rows?\s+only`;
const TAILS = [
  String.raw`limit\s+(?<offset>\d+)\s*,\s*(?<limit>\d+)`, // MySQL: LIMIT offset, count
  String.raw`offset\s+(?<offset>\d+)\s+rows?(?:\s+${FETCH})?`,
  FETCH,
  String.raw`limit\s+(?<limit>\d+)(?:\s+offset\s+(?<offset>\d+))?`,
  String.raw`offset\s+(?<offset>\d+)(?:\s+limit\s+(?<limit>\d+))?`,
  String.raw`(?:startposition\s+(?<position>\d+)\s+)?maxresults\s+(?<limit>\d+)`, // QuickBooks: it counts from 1
].map((form) => new RegExp(String.raw`\s+${form}(?:\s+all\s+rows|\s+format\s+\w+)?\s*;?\s*$`, "i"));

// What stands in a text: `text` is the rest of it, and `parts` the arguments.

// A whole query in brackets: (select ... limit 10). Inside, a bracket can hold words only, such as count(id).
const IN_BRACKETS = /^\( ?([^()]*(?:\([^()]*\)[^()]*)*)\) ?;?$/;
/** A query without its tail: `limit` and `offset` are texts, or undefined. */
function cutTail(query) {
  const line = query.replace(/\s+/g, " ").trim(); // also because a long run of spaces would take the forms minutes
  const text = IN_BRACKETS.exec(line)?.[1].trimEnd() ?? line;
  const found = TAILS.map((form) => form.exec(text)).find(Boolean);
  if (!found) {
    return { text, parts: { limit: /^[ (]*select (?:distinct )?top ?\(? ?(\d+)/i.exec(text)?.[1] } };
  }
  const { position, ...tail } = found.groups;
  const parts = position ? { ...tail, offset: String(position - 1) } : tail;
  return { text: text.slice(0, found.index), parts };
}

// The names of an address. Another argument that holds one is a filter: { landing_page: "https://...?page=2" }.
const ADDRESS = /^(next\w*|request|api|relative|full)?(url|uri|link|href|path|endpoint|route|resource)$/;

/** An address without its parameters: "/deals?status=open&page=2". A name can come twice. */
export function cutAddress(address) {
  const [text, query] = address.split(/\?(.*)/s);
  const named = Object.groupBy(new URLSearchParams(query), ([name]) => name);
  const parts = Object.entries(named).map(([name, all]) => [name, all.map(([, v]) => v).join("\n")]);
  return { text, parts: Object.fromEntries(parts) };
}

const TEXT = String.raw`"(?:[^"\\]|\\[^])*(?:"|\\?$)`; // in quotes. One that stays open takes the rest.
const QUOTED = new RegExp(`(${TEXT})`);
const PIECE = new RegExp(
  String.raw`${TEXT}|[(){}]|(?<![\w$])(\w{1,80})\s*:\s*(${TEXT}|\$\w+|\d+|null)`,
  "g",
);
/**
 * The arguments in the text of a GraphQL query. `isFilter`: it does not stand in "( )", or there in an object that
 * holds arguments: (where: { page: 2 }).
 */
function argumentsIn(query) {
  const found = [], open = []; // for each bracket that is open: can an argument of the page stand in it?
  for (const piece of query.matchAll(PIECE)) {
    const { 0: text, 1: name, 2: value, index } = piece;
    if (name) found.push({ text, name, value, index, isFilter: !open.at(-1) });
    else if (text === ")" || text === "}") open.pop();
    else if (text === "(") open.push(true);
    else if (text === "{") {
      const [, holder] = /(\w*)\s*:?\s*$/.exec(query.slice(Math.max(0, index - 50), index));
      open.push(open.at(-1) && HOLDS.has(norm(holder)));
    }
  }
  return found;
}

/**
 * A GraphQL query without the argument that turns its page: (first: 50, after: "abc"). With two of them, one list
 * holds another one, and the query stays whole. Spaces and commas mean nothing there, but in quotes.
 */
function cutTurn(query) {
  const turns = argumentsIn(query).filter(({ name, value, isFilter }) =>
    !isFilter && !value.startsWith("$") && /^(after|before|cursor|offset|skip|page|start)$/.test(name)
  );
  const [{ text: turn, name, value, index }, isOne] = [turns[0] ?? {}, turns.length === 1];
  const rest = isOne ? `${query.slice(0, index)} ${query.slice(index + turn.length)}` : query;
  const short = (code) => code.replace(/[\s,]+/g, " ").replace(/ ?([(){}:[\]]) ?/g, "$1").replace("()", "");
  const text = rest.split(QUOTED).map((piece, i) => i % 2 ? piece : short(piece)).join("");
  return { text, parts: isOne ? { [name]: value === "null" ? null : value.replaceAll('"', "") } : {} };
}

/** The argument that takes each variable of a GraphQL query: "c" is "after" in "issues(after: $c)". In a filter: "". */
export function argumentsOf(query) {
  const taken = new Map();
  for (const { name, value, isFilter } of typeof query === "string" ? argumentsIn(query) : []) {
    const variable = value.startsWith("$") && value.slice(1);
    if (variable) taken.set(variable, isFilter ? "" : name);
  }
  return taken;
}

/** The arguments that stand in the value of this one. `sign`: what stands there before their names. */
function cut(v, name) {
  if (typeof v !== "string") return { text: v, parts: {} };
  const query = uncommented(v);
  if (isQuery(query)) return { sign: " ", ...cutTail(query) };
  if (ADDRESS.test(name) && /^[^\s?{]+\?[^\s?=]+=/.test(v)) return { sign: "?", ...cutAddress(v) };
  if (/^\s*(#[^\n]*\n\s*)*(query\b|\{)/.test(v)) return { sign: " ", ...cutTurn(v) };
  return { text: v, parts: {} };
}

// ---------------------------------------------------------------- all the arguments

/**
 * The arguments as a flat map: { v, name, top, whole }. `top`: the argument stands at the top, or in an object that
 * only holds arguments, or in a text. Another object is a filter: its names say nothing of the page. `whole`: the
 * text that held more arguments. `before` and `nameOf` are for an object in the arguments.
 */
export function flat(args, before = "", nameOf = (key) => key) {
  const out = new Map(), taken = argumentsOf(args.query);
  // beside the name of a collection or of an index, "query" is a filter: MongoDB, Elasticsearch
  const isStore = Object.keys(args).some((key) => /^(collection|index|table|model|database)/.test(norm(key)));
  const inside = {
    page: (key) => `page${key}`, // page: { number: 2 }
    variables: (key) => taken.get(key) ?? key,
  };
  for (const [key, given] of Object.entries(args)) {
    const name = norm(nameOf(key)), place = before + key;
    const inIt = HOLDS.has(name) && !(isStore && name === "query") && unpacked(given);
    const held = Array.isArray(inIt) && inIt.length === 1 ? inIt[0] : inIt;
    if (plain(held)) {
      for (const [inner, arg] of flat(held, `${place}.`, inside[name])) out.set(inner, arg);
    } else if (plain(given)) {
      for (const [inner, v] of Object.entries(given)) {
        out.set(`${place}.${inner}`, { v, name: norm(inner), top: false });
      }
    } else {
      const { text, sign, parts } = cut(given, name);
      out.set(place, { v: text, name, top: true, ...(text !== given && { whole: given }) });
      for (const [part, v] of Object.entries(parts)) {
        if (v !== undefined) out.set(`${place}${sign}${part}`, { v, name: norm(part), top: true });
      }
    }
  }
  return out;
}

/**
 * Does a question, or its answer, hold the mark of a scroll? Elasticsearch and Intercom give one mark for all the
 * pages: the same question then gets the next page.
 */
export const isScroll = (x) =>
  plain(x) && [...flat(x).values()].some(({ name, v }) => /^scroll(id|param)$/.test(name) && v);

/** A query that sets its own LIMIT: "done" then only says that this slice is whole. */
export const hasOwnLimit = (args) => [...flat(args).keys()].some((key) => key.endsWith(" limit"));

/** A name that sievebox does not know can hold the size of a page: "rows_per_page", "limit_page_length". */
const isLikeSize = (name) =>
  /limit|size|perpage|(?<!ac|dis)count(?!r)|rows|records|results|items|entries|lines|length|^(max|num)$/
    .test(name) &&
  !/min|hour|day|week|month|year|id$|(?<!per)page(num|no|number)?$/.test(name);

/** The number of records that a call asks for, or null if it does not say it. `n`: the number that came. */
export function sizeOf(flatArgs, n) {
  const sizes = [...flatArgs.values()].filter((arg) => arg.top && isSize(arg));
  const size = sizes.find((arg) => Number(arg.v) === n) ?? sizes[0];
  return size ? Number(size.v) : null;
}

/**
 * Does a call ask for this number of records? The size can also stand in the text of a query, or deep in a body:
 * "(first: 50)", { requests: [{ limit: 50 }] }. A small number can be equal to it by chance.
 */
export function asksFor(args, n) {
  const text = JSON.stringify(args).replaceAll("\\", "");
  const named = [...text.matchAll(/(?<![\w$[\]-])([\w$[\]-]{3,40})"?[\s:=(]+"?(\d{1,7})\b/g)];
  return [...flat(args).values()].some((arg) => isSize(arg) && Number(arg.v) === n) ||
    named.some(([, name, v]) =>
      Number(v) === n && (SIZE.has(norm(name)) || (n >= 10 && isLikeSize(norm(name))))
    );
}
