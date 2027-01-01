// Which calls are the pages of one search? sievebox must be sure: two searches in one table give a wrong
// sum, and nothing says so.
// The name of an argument proves nothing: "start" can be a place, "page" can be an id, "first" can be a first
// name. So a call joins a table only with a proof. Its arguments are the arguments of a call of that table,
// but for one. That one has the name of a page argument, and it holds
//   - a mark that the source gave for its next page (a cursor, a link, the id of its last record), or
//   - a number that goes on with the pages of the table: page 3 after page 2, offset 200 after offset 100.
// And a mark counts only in an argument that the first call of the table did not have: the first page of a
// search has no cursor. If the first call has `page: "home"`, then `page` is a filter in this tool, and
// `page: "pricing"` is another search.
import { sentAs } from "../guards/params.mjs";
import { sorted } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { canBeId } from "./records.mjs";
import { flat, isIndex, isRange, isSize, sizeOf } from "./args.mjs";

// ---------------------------------------------------------------- the names of the arguments

const PAGE = new Set("page pagenumber pagenum pageno pageindex".split(" ")); // these count pages
// these count records
const ROW = new Set("offset pageoffset skip start startat startindex from after cursor".split(" "));
// A size that can change with the page. "size" is not here: it can be a shoe size.
const GROWS = new Set("limit pagelimit pagesize perpage maxresults".split(" "));
// An argument that turns the page has one of these in its name.
const TURNS =
  /cursor|token|after|before|until|offset|page|start|skip|next|marker|continu|scroll|bookmark|from|url|link/;
// These names can only be a cursor. So a table can also start in the middle with one of them.
const CURSOR = new Set([
  ..."cursor pagecursor startcursor nextcursor startingafter endingbefore bookmark".split(" "),
  ..."nexttoken nextpagetoken pagetoken continuationtoken skiptoken scrollid nextrecordsurl".split(" "),
  ..."pageafter pagebefore".split(" "), // page[after]
]);
// These can hold the id of a record.
const KEYSET = new Set(
  "cursor after before startingafter endingbefore startafter searchafter sinceid maxid afterid beforeid lastid"
    .split(" "),
);

const DATE_OR_TIME = /^\d{4}-\d\d|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|^\d{1,2}:\d\d|^\d{8,}$/;
/**
 * A cursor is opaque: no space, a digit in it, and not a date. "yesterday", "pricing" and "2026-01-01" are
 * not cursors.
 */
const isOpaque = (v) => typeof v === "string" && !/\s/.test(v) && /\d/.test(v) && !DATE_OR_TIME.test(v);

// ---------------------------------------------------------------- the order of the pages

/** Pages count from 1, records from 0. Some sources count their pages from 0 too. */
const startOfUnit = (unit) => unit === "page" ? 1 : 0;

/** Is this call the first page of its search? `order`: its page number or its offset, null for a cursor. */
export const isFirstPage = ({ first, order }, unit) =>
  first || (typeof order === "number" && order <= startOfUnit(unit));

/** The page number or the offset that comes after this call. */
export const orderAfter = ({ order, n }, unit) => order + (unit === "page" ? 1 : n);

/** Two calls have the same arguments, whatever the order of their keys. */
const textOf = (x) => JSON.stringify(sorted(x)) ?? "";

// ---------------------------------------------------------------- the place of a call

/**
 * Where a call goes. `tables`: the tables of this session and this tool, each with its calls.
 * Returns null for a new search. If not: the table, and the place of this call among its pages.
 */
export const placeOf = (tables, args) => sameCall(tables, args) ?? nextPage(tables, args);

function sameCall(tables, args) {
  const whole = textOf(args);
  for (const table of tables) {
    const call = table.calls.find((one) => textOf(one.args) === whole);
    if (!call) continue;
    const { order, first, late, turn } = call; // the saved call keeps its place, and its cursor argument
    return { table, order, first, late, turn };
  }
  return null;
}

/** A mark in any table is a better proof than a number. */
function nextPage(tables, args) {
  const mine = flat(args);
  let counted = null;
  for (const table of tables) {
    for (const call of table.calls) {
      const theirs = flat(call.args), turn = turnOf(mine, theirs);
      if (!turn) continue;
      const giver = giverOf(table, turn);
      if (giver) {
        const order = giver.order === null ? null : orderAfter(giver, table.unit);
        return { table, order, first: false, late: false };
      }
      counted ??= countedPlace(table, call, turn, mine, theirs);
    }
  }
  return counted;
}

/**
 * The one argument that differs between two calls, now and then. null when more than one differs, or none.
 * The size of a page can change on the way. But a size alone turns no page.
 */
function turnOf(mine, theirs) {
  const canGrow = (arg) => !arg || (isSize(arg) && GROWS.has(arg.name));
  const turns = [...new Set([...mine.keys(), ...theirs.keys()])]
    .map((key) => ({ key, now: mine.get(key), then: theirs.get(key) }))
    .filter(({ now, then }) => textOf(now?.v) !== textOf(then?.v) && !(canGrow(now) && canGrow(then)));
  return turns.length === 1 ? turns[0] : null;
}

/** The call of the table that gave the mark which this call sends back. */
function giverOf(table, { key, now }) {
  if (!now || !TURNS.test(now.name) || !canBeId(now.v) || !isNew(table, key, now) || !canBeMark(now)) return;
  const mark = String(now.v);
  // The id of the last record is a mark too, in an argument that can hold one, and after a page that can have
  // a next one: it does not say "end", and it is not shorter than the other pages.
  const longest = Math.max(...table.calls.map((call) => call.n));
  const gaveId = (call) => call.more !== false && call.n >= longest && call.edges?.includes(mark);
  return table.calls.find((call) => call.marks.includes(mark) || (KEYSET.has(now.name) && gaveId(call)));
}

/** The first call of the table did not have this argument, or the table started in the middle with it. */
function isNew(table, key, now) {
  const start = table.calls.reduce((a, b) => b.at < a.at ? b : a);
  const before = flat(start.args).get(key)?.v ?? "";
  return CURSOR.has(now.name) || before === "" || start.turn === key;
}

/** In "page", a mark is a number, a link or a long token: "pricing" is the name of another page. */
function canBeMark({ name, v }) {
  const text = String(v);
  return !PAGE.has(name) || /^\d+$|^https?:\/\//.test(text) || (text.length >= 16 && isOpaque(v));
}

function unitOf({ name }) {
  if (PAGE.has(name)) return "page";
  return ROW.has(name) ? "row" : null;
}

/** Do these parameters name their page with a number? */
export const isNumbered = (params) => [...flat(params).values()].some((arg) => unitOf(arg) && isIndex(arg.v));

/** The place of a number that goes on with the pages of the table, or null when it does not. */
function countedPlace(table, call, { now, then }, mine, theirs) {
  const arg = now ?? then; // one of the two calls can be the first page, with no such argument
  const unit = unitOf(arg);
  if (!arg.top || !unit || (table.unit && table.unit !== unit) || isRange(arg.name, mine)) return null;
  if ([now, then].some((one) => one && !isIndex(one.v))) return null;
  const from = Number(then?.v ?? startOfUnit(unit)), to = Number(now?.v ?? startOfUnit(unit));
  const step = unit === "page" ? 1 : sizeOf(theirs) ?? call.n;
  const isOnGrid = step && (to - from) % step === 0;
  if (!isOnGrid || Math.abs(to - from) / step > 500) return null; // 500 pages away: another search
  return { table, unit, order: now ? to : 0, first: !now, late: false };
}

// ---------------------------------------------------------------- the list that a call reads

/**
 * What a call reads. `filters`: its arguments as they are sent, without those that turn the page. `order`: the
 * number of its page, or its offset; with none, it is the first page. `known`: the marks that the source gave for
 * its next pages (`marks`), and the ids of the last records of its pages (`ids`).
 * In a doubt an argument is a filter. Two lists are then counted apart, and a note can say "not complete" once
 * too much. To take two lists for one is worse: the end of the second one would hide that the first one has more.
 */
export function listOf(args, known) {
  const mine = flat(args), filters = [];
  let order = 0;
  for (const [key, arg] of mine) {
    const isNumber = unitOf(arg) && isIndex(arg.v) && !isRange(arg.name, mine);
    // a number in these three can also be a person, some days or an id: only a mark makes it a place
    if (isNumber && !["from", "after", "cursor"].includes(arg.name)) order = Number(arg.v);
    else if (arg.v !== undefined && !turnsPage(arg, known)) filters.push([key, sentAs(arg.v)]);
  }
  return { filters: filters.sort(([a], [b]) => a < b ? -1 : 1), order };
}

function turnsPage({ name, v }, { marks, ids }) {
  const isAlwaysMark = (CURSOR.has(name) || KEYSET.has(name)) && !["after", "before"].includes(name);
  if (isAlwaysMark || (name !== "size" && isSize({ name, v }))) return true;
  if (v === null || v === "") return TURNS.test(name); // a loop can start with an empty mark
  // The id of a record is a mark too, in an argument that can hold one. "since" can also hold a date.
  if (ids.has(String(v)) && (KEYSET.has(name) || name === "since")) return true;
  return marks.has(String(v)) && canTurn(name, v, ids);
}

/**
 * Can an argument with this name turn the page with this mark? A small number, or the id of a record, can be equal
 * to a mark by chance: the name must then say exactly what it holds. "page_id" does not.
 */
function canTurn(name, v, ids) {
  if (ROW.has(name) || KEYSET.has(name) || CURSOR.has(name)) return true;
  return TURNS.test(name) && !isIndex(v) && !ids.has(String(v));
}

/**
 * The texts that stand in a call after a name that turns a page: also in the text of a GraphQL query, such as
 * (after: "abc"), and deep in an object. A small number there is the id of a record, whatever its name.
 */
export function marksIn(args, ids) {
  const text = JSON.stringify(args).replaceAll("\\", "");
  // A name has 80 characters at most: a body can hold a word of a million letters, such as an image.
  const named = [...text.matchAll(/(?<![\w-])([\w-]{1,80})"?\s*:\s*"(?=([^"]+)")/g)];
  return named.filter(([, name, v]) => !isIndex(v) && canTurn(norm(name), v, ids)).map(([, , v]) => v);
}

// ---------------------------------------------------------------- the first call of a table

/** The place of the first call of a new table. `late`: it asks for a later page, and the start is missing. */
export function startOf(args) {
  const mine = flat(args);
  for (const [key, arg] of mine) {
    const { v, name, top } = arg;
    if (!top || isRange(name, mine)) continue;
    const unit = unitOf(arg);
    if (unit && isIndex(v)) {
      return { unit, order: Number(v), first: false, late: Number(v) > startOfUnit(unit) };
    }
    const isCursor = (CURSOR.has(name) && typeof v === "string" && v) || (KEYSET.has(name) && isOpaque(v));
    // `turn`: the argument that holds the cursor. The next pages of this table send their cursor in it.
    if (isCursor) return { order: null, first: false, late: true, turn: key };
  }
  return { order: 0, first: true, late: false };
}
