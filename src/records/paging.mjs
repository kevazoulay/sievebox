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
// The link of the next page proves more: when it holds the whole question, the other arguments can be missing.
import { sentAs } from "../guards/params.mjs";
import { sorted } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { canBeId } from "./records.mjs";
import { argumentsOf, canGrow, cutAddress, flat, isIndex, isRange, isSize, sizeOf } from "./args.mjs";

// ---------------------------------------------------------------- the names of the arguments

const PAGE = new Set([ // these count pages
  ..."page pagenumber pagenum pageno pageindex currentpage".split(" "),
  ..."paginationpage searchcriteriacurrentpage".split(" "), // pagination[page]
]);
const ROW = new Set([ // these count records
  ..."offset pageoffset skip start startat startindex from after cursor".split(" "),
  ..."resultoffset recordoffset startrow startrecord startposition firstresult retstart".split(" "),
  ..."sysparmoffset paginationstart skipcount".split(" "),
]);
// A number in these can also be a person, a year or some days.
const VAGUE = new Set(["from", "after"]);
// An argument that turns the page has one of these in its name.
const TURNS =
  /cursor|token|after|before|until|offset|page|paginat|start|skip|next|marker|continu|scroll|bookmark|from|url|link/;
// These names can only be a cursor. So a table can also start in the middle with one of them.
const CURSOR = new Set([
  ..."cursor pagecursor startcursor nextcursor startingafter endingbefore bookmark".split(" "),
  ..."nexttoken nextpagetoken pagetoken paginationtoken continuationtoken resumptiontoken skiptoken".split(
    " ",
  ),
  ..."continue continuation marker startmarker nextmarker pageinfo scrollid scrollparam".split(" "),
  ..."nextrecordsurl pageafter pagebefore".split(" "), // page[after]
]);
// These can hold the id of a record.
const KEYSET = new Set(
  "cursor after before startingafter endingbefore startafter searchafter sinceid maxid afterid beforeid lastid"
    .split(" "),
);

const DATE_OR_TIME = /^\d{4}-\d\d|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|^\d{1,2}:\d\d|^\d{8,}$/;
/** A name that says exactly what it holds: a mark, or the number of a record. "page_id" does not. */
const isExact = (name) => ROW.has(name) || KEYSET.has(name) || CURSOR.has(name);
const isOfPage = (name) => PAGE.has(name) || isExact(name);
/**
 * A cursor is opaque: no space, a digit in it, and not a date. "yesterday", "pricing" and "2026-01-01" are
 * not cursors.
 */
const isOpaque = (v) => typeof v === "string" && !/\s/.test(v) && /\d/.test(v) && !DATE_OR_TIME.test(v);

// ---------------------------------------------------------------- the order of the pages

/**
 * Is this call the first page of its search? `order`: its page number or its offset, null for a cursor. Pages count
 * from 1 and records from 0, and some sources do the other one.
 */
export const isFirstPage = ({ first, order }) => first || (typeof order === "number" && order <= 1);

/**
 * A number in "from" is a guess: a place, or a person. When the search goes on with another argument, it was a
 * person, and this call was the first page.
 */
export const asFilter = (call) => call.isGuess ? { ...call, order: 0, first: true, late: false } : call;

/** The page number or the offset that comes after this call. */
export const orderAfter = ({ order, n }, unit) => order + (unit === "page" ? 1 : n);

/** Two calls have the same arguments, whatever the order of their keys. 100 and "100" are the same. */
const textOf = (x) => canBeId(x) ? String(x) : JSON.stringify(sorted(x)) ?? "";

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
    const { order, first, late, turn, isGuess } = call; // the saved call keeps its place, and its cursor argument
    return { table, order, first, late, turn, isGuess };
  }
  return null;
}

/** A mark in any table is a better proof than a number. */
function nextPage(tables, args) {
  const mine = read(args), gaveLink = new Map();
  let counted = null;
  for (const table of tables) {
    for (const call of table.calls) {
      const theirs = read(call.args), turns = turnsOf(mine, theirs, call.n);
      const marks = turns.filter((turn) => isMarkOf(call, table, turn)); // a wiki gives two of them
      if (marks.length && turns.every((turn) => marks.includes(turn) || isBeside(turn))) {
        return placeAfter(table, call, marks[0].now);
      }
      if (isLinkOf(call, mine, turns)) gaveLink.set(table, call);
      if (turns.length === 1) counted ??= countedPlace(table, call, turns[0], mine, theirs);
    }
  }
  const [giver, ...others] = gaveLink; // two searches can get the same link
  return giver && !others.length ? placeAfter(...giver) : counted;
}
/** `mark`: what the call gave. A number of a page or of a record says its own place. */
function placeAfter(table, call, mark) {
  if (mark && isPlace(mark) && !CURSOR.has(mark.name) && !KEYSET.has(mark.name)) {
    return { table, unit: unitOf(mark), order: Number(mark.v), first: false, late: false };
  }
  const order = call.order === null ? null : orderAfter(asFilter(call), table.unit);
  return { table, order, first: false, late: false };
}

/**
 * Did this call give a link that stands in the new one? Beside it, an argument can be missing, but not say another
 * thing. A link with a cursor can hold the filters in it. One with a page number must name them: "?page=2" in
 * Laravel leads to other records.
 */
const isLinkOf = (call, mine, turns) =>
  [...mine].some(([key, { name, v, whole = v }]) => {
    const isLink = /^(https?:\/)?\/\S*\?./.test(whole) || /^next\w*(url|link|uri)$/.test(name);
    if (!isLink || !call.marks.includes(whole)) return false;
    const link = cutAddress(whole), canLeaveOut = !isNumbered(link.parts);
    return turns.every(({ key: place, now, then }) =>
      now
        ? place === key || place.startsWith(`${key}?`)
        : canLeaveOut || isPlace(then) || then.v === null || isSaid(link, then)
    );
  });

/**
 * Does a link say this argument? A word can have another name there, as "q" for "query". A number, or "true", must have
 * the same one: two arguments can hold it.
 */
const isSaid = ({ text, parts }, { name, v }) =>
  [v].flat().map(String).every((one) =>
    `/${text}/`.includes(`/${one.replace(/^\/|\/$/g, "")}/`) ||
    Object.entries(parts).some(([part, all]) => {
      const isSameName = norm(part).endsWith(name) ||
        [name, norm(part)].every((name) => isSize({ name, v: one }));
      return [all, ...all.split(/[\n,]/)].includes(one) && (isSameName || !/^(\d+|true|false)$/.test(one));
    })
  );

/**
 * What an argument says. A page that is null or empty is no page yet, but { owner: null } and { owner: "" } can ask for
 * what has no owner.
 */
function saidIn(arg) {
  if (arg?.v === undefined) return "";
  const isBlank = arg.v === null || arg.v === "";
  return isBlank ? isOfPage(arg.name) ? "" : JSON.stringify(arg.v) : textOf(arg.v);
}

/**
 * The arguments that differ between two calls, now and then. The size of a page can change on the way, and a size
 * alone turns no page. But page 2 of 100 records does not come after page 1 of 50. `n`: the records that came then.
 */
function turnsOf(mine, theirs, n) {
  const turns = [...new Set([...mine.keys(), ...theirs.keys()])]
    .map((key) => ({ key, now: mine.get(key), then: theirs.get(key) }))
    .filter(({ now, then }) => saidIn(now) !== saidIn(then));
  const isNumbered = turns.some(({ now, then }) => PAGE.has((now ?? then).name) && isIndex((now ?? then).v));
  const isSame = ({ now, then }) => !isNumbered || (!then && Number(now.v) === n);
  return turns.filter((turn) => ![turn.now, turn.then].every((arg) => !arg || canGrow(arg)) || !isSame(turn));
}

/**
 * Beside its mark, a call can only change the number of its page, as Twilio wants it: it goes up by one. A first call
 * can have none, and some sources count from 0. Or the call leaves out the number of the first page.
 */
function isBeside({ now, then }) {
  if (!now) return then.top && isOfPage(then.name) && Number(then.v) <= 1;
  const step = now.v - (then?.v ?? 0);
  return now.top && PAGE.has(now.name) && (step === 1 || (step === 2 && !then));
}

/** Is this argument a mark that the call gave for its next page? */
function isMarkOf(call, table, { key, now }) {
  if (!now || !canBeId(now.v) || !isNew(table, key, now) || !canBeMark(now)) return false;
  const mark = String(now.v), isNamed = isExact(now.name);
  // A small number can be equal to a mark by chance, and so can the id of a record: "page_id" then asks for what
  // that record holds.
  if (isIndex(now.v) && !(now.top && isOfPage(now.name))) return false;
  if (!isNamed && (!TURNS.test(now.name) || table.calls.some((one) => one.edges?.includes(mark)))) {
    return false;
  }
  if (call.marks.includes(mark)) return true;
  // The id of the last record is a mark too, in an argument that can hold one, if the list did not end there.
  return KEYSET.has(now.name) && call.more !== false && Boolean(call.edges?.includes(mark));
}

/** The first call of the table did not have this argument, or the table started in the middle with it. */
function isNew(table, key, now) {
  const { args, turn } = startOfTable(table);
  return CURSOR.has(now.name) || turn === key || (flat(args).get(key)?.v ?? "") === "";
}
const startOfTable = ({ calls }) => calls.reduce((a, b) => b.at < a.at ? b : a);

/** In "page", a mark is a number, a link or a long token: "pricing" is the name of another page. */
function canBeMark({ name, v }) {
  const text = String(v);
  return !PAGE.has(name) || /^\d+$|^https?:\/\//.test(text) || (text.length >= 16 && isOpaque(v));
}

function unitOf({ name }) {
  if (PAGE.has(name)) return "page";
  return ROW.has(name) ? "row" : null;
}
const isPlace = (arg) => Boolean(arg.top && unitOf(arg)) && isIndex(arg.v);

/** The arguments of a call. Beside a sure place, a number in "from" is a filter: { from: 100, page: 2 }. */
function read(args) {
  const all = flat(args), isSure = [...all.values()].some((arg) => isPlace(arg) && !VAGUE.has(arg.name));
  for (const arg of all.values()) if (isSure && VAGUE.has(arg.name)) arg.top = false;
  return all;
}

/**
 * Do these parameters, those of a link, name their page with a number? Under a name that sievebox does not know, a
 * number is a page too, when no cursor stands beside it: "?p=2".
 */
export function isNumbered(params) {
  const all = [...flat(params).values()], numbers = all.filter((arg) => isIndex(arg.v));
  const isCursor = ({ name, v }) => CURSOR.has(name) || (TURNS.test(name) && isOpaque(v) && !isIndex(v));
  const hasCursor = all.some(isCursor);
  return numbers.some((arg) => unitOf(arg) || !(hasCursor || isSize(arg)));
}

/** The place of a number that goes on with the pages of the table, or null when it does not. */
function countedPlace(table, call, { key, now, then }, mine, theirs) {
  const arg = now ?? then; // one of the two calls can be the first page, with no such argument
  const unit = unitOf(arg);
  if (!arg.top || !unit || (table.unit && table.unit !== unit) || isRange(arg.name, mine)) return null;
  if ([now, then].some((one) => one && !isIndex(one.v))) return null;
  const start = unit === "page" ? 1 : 0, to = Number(now?.v ?? start), from = Number(then?.v ?? start);
  const step = unit === "page" ? 1 : sizeOf(theirs, call.n) ?? call.n;
  if (VAGUE.has(arg.name) && !isSureFrom(table, call, key, { from, to })) return null;
  const isOnGrid = (first) => {
    const far = (now?.v ?? first) - (then?.v ?? first);
    // or right after the last record: a source can give fewer records than Claude asked for
    return step && (far % step === 0 || far === call.n);
  };
  // SCIM counts its records from 1, and its first call can give no number: 101 then goes on from nothing
  const isFromOne = arg.name.startsWith("start") && to + from > 1 && isOnGrid(1);
  const isFar = Math.abs(to - from) / step > 500; // 500 pages away: another search
  if (isFar || !(isOnGrid(start) || isFromOne)) return null;
  return { table, unit, order: now ? to : 0, first: !now, late: false };
}

/**
 * Is a number in "from" a place? Yes in a search that began with "from: 0". If it began with none, the number must go
 * on right after the last record, and the list did not end there. And the source gave no other mark.
 */
function isSureFrom(table, call, key, { from, to }) {
  const began = flat(startOfTable(table).args).get(key);
  const isAsGiven = !call.marks.length || call.marks.includes(String(to));
  return isAsGiven && (began ? Number(began.v) === 0 : call.more !== false && to - from === call.n);
}

// ---------------------------------------------------------------- the list that a call reads

/**
 * What a call reads. `filters`: its arguments as they are sent, without those that turn the page. `order`: the
 * number of its page, or its offset; null when it gives none. `unit`: what that number counts. `isBare`: no argument names
 * a page. `known`: the marks that the source gave for its next pages (`marks`), and the ids of the last records of its
 * pages (`ids`).
 * In a doubt an argument is a filter. Two lists are then counted apart, and a note can say "not complete" once
 * too much. To take two lists for one is worse: the end of the second one would hide that the first one has more.
 */
export function listOf(args, known) {
  const mine = flat(args), filters = [];
  let order = null, unit, hasMark = false;
  for (const [key, arg] of mine) {
    const isNumber = unitOf(arg) && isIndex(arg.v) && !isRange(arg.name, mine);
    // a number in these three can also be a person, some days or an id: only a mark makes it a place
    if (isNumber && !["from", "after", "cursor"].includes(arg.name)) {
      [order, unit] = [Number(arg.v), unitOf(arg)];
    } else if (arg.v === undefined || isFormat(arg)) continue;
    else if (!turnsPage(arg, known)) filters.push([key, sentAs(arg.v)]);
    else if (!isSize(arg) && arg.v !== null && arg.v !== "") hasMark = true;
  }
  return {
    filters: filters.sort(([a], [b]) => a < b ? -1 : 1),
    order,
    unit,
    isBare: order === null && !hasMark,
  };
}

/** "format=json" filters nothing, and the link of a next page can add it or leave it out. */
const isFormat = ({ name, v }) =>
  /^(f|fo|wt|alt|format|fmt|output|outputformat|retmode)$/.test(name) && /json$/i.test(v);

function turnsPage({ name, v, top }, { marks, ids }) {
  const isAlwaysMark = (CURSOR.has(name) || KEYSET.has(name)) && !["after", "before"].includes(name);
  if (isAlwaysMark || (name !== "size" && isSize({ name, v }))) return true;
  if (v === null || v === "") return TURNS.test(name); // a loop can start with an empty mark
  // The id of a record is a mark too, in an argument that can hold one. "since" can also hold a date.
  if (ids.has(String(v)) && (KEYSET.has(name) || name === "since")) return true;
  // in an object that is a filter, a small number is no place: { filter: { from: 100 } } is a person
  return marks.has(String(v)) && (top || !isIndex(v)) && canTurn(name, v, ids);
}

/**
 * Can an argument with this name turn the page with this mark? A small number, or the id of a record, can be equal
 * to a mark by chance: the name must then say exactly what it holds.
 */
const canTurn = (name, v, ids) => isExact(name) || (TURNS.test(name) && !isIndex(v) && !ids.has(String(v)));

/** The cursors that stand in a link to a next page: "?$skiptoken=10447" in Microsoft Graph. */
export const marksInLink = (link) =>
  [...new URLSearchParams(/\?(.*)/s.exec(link)?.[1])]
    .filter(([name, v]) => v && canTurn(norm(name), v, new Set())).map(([, v]) => v);

/**
 * The texts that stand in a call after a name that turns a page: also in the text of a GraphQL query, such as
 * (after: "abc"), and deep in an object. A small number there is the id of a record, whatever its name.
 */
export function marksIn(args, ids) {
  const text = JSON.stringify(args).replaceAll("\\", ""), taken = argumentsOf(args.query);
  // A name has 80 characters at most: a body can hold a word of a million letters, such as an image.
  const named = [...text.matchAll(/(?<![\w-])([\w-]{1,80})"?\s*:\s*"(?=([^"]+)")/g)];
  return named.filter(([, name, v]) => !isIndex(v) && canTurn(norm(taken.get(name) ?? name), v, ids))
    .map(([, , v]) => v);
}

// ---------------------------------------------------------------- the first call of a table

/** The place of the first call of a new table. `late`: it asks for a later page, and the start is missing. */
export function startOf(args) {
  const mine = read(args);
  for (const [key, arg] of mine) {
    const { v, name, top } = arg;
    if (!top || isRange(name, mine)) continue;
    const isGuess = VAGUE.has(name), place = { order: Number(v), first: false, late: Number(v) > 1 };
    if (isPlace(arg) && !isGuess) return { unit: unitOf(arg), ...place };
    if (isPlace(arg) && v % sizeOf(mine) === 0) return { ...place, isGuess };
    const isCursor = (CURSOR.has(name) && typeof v === "string" && v) ||
      ((KEYSET.has(name) || name === "offset") && isOpaque(v));
    // `turn`: the argument that holds the cursor. The next pages of this table send their cursor in it.
    if (isCursor) return { order: null, first: false, late: true, turn: key };
  }
  return { order: 0, first: true, late: false };
}
