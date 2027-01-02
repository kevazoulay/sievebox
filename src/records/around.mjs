// Reads the small facts around the records: is there a next page, how many records exist, what went wrong.
// `facts` is a flat object: { "paging.next_cursor": "abc", "total": 1200 }.
import { json, plain, unpacked } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { mask } from "./mask.mjs";
import { canBeId, ID_NAMES, isErrorName } from "./records.mjs";

// total-results, and "opensearch:totalResults" or "@total" where the source wrote XML before
const lastOf = (path) => path.split(".").at(-1).replace(/^(@|\w+:)/, "").replaceAll("-", "_");
const parentOf = (path) => path.split(".").slice(0, -1).join(".");
const last2 = (path) => path.split(".").slice(-2).join(".").replaceAll("-", "_"); // has-more
/** The path of another name that stands beside this one. */
const besideOf = (path, name) => [parentOf(path), name].filter(Boolean).join(".");
const depthOf = (path) => path.split(".").length;

// ---------------------------------------------------------------- the next page

// The names that sources give to the mark of their next page: a cursor, a link, the next offset.
const MARKS =
  "cursor token key page (page|records?|results?|collection)_?(token|cursor|key|ur[il]|href|link|number|offset) " +
  "start_?(at|index)? offset skip from ur[il] href link marker batch range continuation_?token";
const NEXT = new RegExp(
  String.raw`(next_?(${MARKS.replaceAll(" ", "|")})|next\.((starting_?)?after|href|link|url)` +
    String.raw`|(^|\.)(_*next|more_\w+_url)|continue|resumption_?token)$`,
  "i",
);
const OFFSET = /(^|\.)(offset|data\.after)$/i; // a cursor when it is a text, as in Airtable and in Reddit
// no "next" in the name: it can also be the mark of this page
const BARE = /(^|\.)\$?(cursor|bookmark|continuation|page_?key|(page|skip|continuation)_?token)$/i;
const END_CURSOR = /((end|after)_?cursor|cursors\.after|scroll_?(id|param))$/i;
const SAYS_MORE = new RegExp(
  String
    .raw`((^|\.|(ha(s|ve)|is)_?)more(_?(page|item|record|result|data|row)s?)?(_?(available|in_collection))?` +
    "|has_?next(_?page)?|exceeded_?transfer_?limit)$",
  "i",
);
const SAYS_END = /((^|\.)(is_?last(_?page)?|last_?page)|end_?of_?(stream|records|results|list|data))$/i;
const IS_LAST = /(^|\.)is_?last(_?page)?$/i; // "last_page: 7" counts the pages
const IS_CUT = /(truncated|incomplete_?(results|search)|search_cutoff)$/i, IS_DONE = /(^|\.)(done|last)$/i;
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
//   pages   the number of this page, and the number of all the pages.
//   state   "done" can speak of a job, and "truncated" of a text: only what they say of "more" is a flag.
//   number  some sources give a "next_offset" on every page.
//   end     an empty mark of a next page.
//   bare    a "cursor" can also be the mark of this page.
const KINDS = ["flag", "cursor", "pages", "state", "number", "end", "bare"];
const state = (more) => ({ kind: more ? "flag" : "state", more });
/** True or false, also as a text: XML and a header have no other form. Undefined: another value. */
const flagOf = (v) => /^(true|yes|y)$/i.test(v) || (/^(false|no|n)$/i.test(v) ? false : undefined);

/** What one fact says of a next page: the kind of the sign, and if there is more. */
function signOf(path, v, facts) {
  const name = last2(path), left = numberIn(v), isCut = IS_CUT.test(name);
  const saysMore = SAYS_MORE.test(name) || (left >= 0 && isLeft(path, facts));
  // a number can say it too: has_next: 1, remaining: 213, and rows_truncated: 2000 in Metabase
  const flag = flagOf(v) ?? (left >= 0 && (saysMore || isCut || IS_LAST.test(name)) ? left > 0 : undefined);
  if (flag !== undefined) {
    if (saysMore) return { kind: "flag", more: flag };
    if (isCut) return state(flag);
    if (SAYS_END.test(name)) return { kind: "flag", more: !flag };
    if (IS_DONE.test(name)) return state(!flag);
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
 * words (has_more). A next offset alone is a weaker sign: some sources always give one. `isEnd`: it says that the
 * list ends here. To say nothing more of a next page is not enough, and "truncated: false" can speak of a text.
 */
export function hasMore(facts) {
  const signs = Object.entries(facts).map(([path, v]) => ({
    ...signOf(path, v, facts),
    depth: depthOf(path),
  }))
    .filter(({ kind }) => kind);
  const page = factOf(facts, "page", "currentpage");
  const pages = factOf(facts, "totalpages", "totalpage", "pagecount", "lastpage", "pages");
  const [at, last] = [page, pages].map(({ v }) => numberIn(v));
  if (at >= 0 && last >= 0) signs.push({ kind: "pages", more: at < last, depth: pages.depth });
  // A flag that says "end" under a mark of a next page speaks of something else, such as the values of a filter.
  const isMarkOfNext = ({ kind, more }) => more && ["cursor", "pages", "number"].includes(kind);
  const top = signs.filter(isMarkOfNext).reduce((least, { depth }) => Math.min(least, depth), Infinity);
  const said = signs.filter(({ kind, more, depth }) => kind !== "flag" || more || depth <= top);
  const strongest = KINDS.find((kind) => said.some((sign) => sign.kind === kind));
  const more = strongest ? said.some((sign) => sign.kind === strongest && sign.more) : null;
  return {
    more,
    sure: strongest === "flag",
    isEnd: more === false && ["flag", "pages", "end"].includes(strongest),
  };
}

/** The first fact with one of these names, wherever it stands: its value, and how deep it is. */
function factOf(facts, ...names) {
  const isNamed = ([path]) => names.includes(lastOf(path).toLowerCase().replace(/[^a-z]/g, ""));
  const [path = "", v] = Object.entries(facts).find(isNamed) ?? [];
  return { v, depth: depthOf(path) };
}

// ---------------------------------------------------------------- the total

const THINGS = "(record|result|item|row|object|document|doc|hit|entrie|element|matche)s?";
const TOTAL = new RegExp(
  `^((estimated_?)?total(_?(size|count|number|found|${THINGS}(_?count)?))?` +
    "|(num_?rows|results|hits)_?total|records_?filtered)$", // "recordsTotal" counts them before the filter
  "i",
);
const ESTIMATE = /estimate/i; // estimated_total, resultSizeEstimate
// it can also count this page only
const COUNT = new RegExp(
  `^_*(count|${THINGS}_?count|(num(ber)?|nb)_?(of_?)?(${THINGS}|found|matched)|found|hits)$`,
  "i",
);
const MONEY = /(amount|subtotal|tax|vat|price|balance|currency|paid|due)$/i;
const LEFT = new RegExp(`^(remaining_?${THINGS}(_?count)?|${THINGS}_?remaining)$`, "i");

/** A whole number, also as a text: "250" or "1,250". If not, -1. */
const numberIn = (v) => /^(\d+|\d{1,3}(,\d{3})+)$/.test(v) ? Number(String(v).replaceAll(",", "")) : -1;

/** Does this fact count the records that are left? A bare "remaining" can count questions: Bubble gives a count beside it. */
const isLeft = (path, facts) =>
  LEFT.test(lastOf(path)) ||
  (/^remaining$/i.test(lastOf(path)) && Object.hasOwn(facts, besideOf(path, "count")) &&
    !Object.hasOwn(facts, besideOf(path, "limit")));

/**
 * Is this total a minimum? Elasticsearch stops to count at 10,000 and then says "gte" beside it. Solr can do the same:
 * numFoundExact: false.
 */
const isMinimum = (path, facts) =>
  facts[besideOf(path, "relation")] === "gte" || facts[`${path}Exact`] === false;

/**
 * The number of records that the source says it has: `count`. `isLeast`: it has as many, or more. A bare "total" can be
 * an amount too. Then it is `maybe`, and Claude is told so. The same for an estimate, and for one that is bigger than
 * the count beside it.
 */
export function total(facts, rows) {
  const numbers = Object.entries(facts).map(([path, fact]) => ({ path, v: numberIn(fact) }))
    .filter(({ v }) => v >= rows.length);
  // The most exact name wins: a bare "total" can also be an amount, or the parts of a search engine. The facts come
  // from the nearest to the farthest: a count beside the list wins over a bare total that stands deeper.
  const bare = numbers.find(({ path }) => isBare(path));
  const counted = numbers.find(({ path, v }) => v > rows.length && isCount(path, facts));
  const found = numbers.find(({ path }) => isTotal(path) && !isBare(path)) ??
    (bare && !(counted && depthOf(counted.path) < depthOf(bare.path)) ? bare : counted);
  if (!found) return { count: null, maybe: null };
  const { path, v } = found;
  if (ESTIMATE.test(lastOf(path)) || canBeAmount(path, v, facts, rows)) return { count: null, maybe: v };
  // In Pixabay, "total" counts every image, and "totalHits" counts those that it gives: 500 at most.
  const isBigger = bare?.v > v && parentOf(bare.path) === parentOf(path) &&
    !canBeAmount(bare.path, bare.v, facts, rows);
  return { count: v, maybe: isBigger ? bare.v : null, isLeast: isMinimum(path, facts) };
}

/** Does this fact count records? */
const counts = ([path, v]) =>
  numberIn(v) >= 0 && (isTotal(path) || [COUNT, ESTIMATE].some((names) => names.test(lastOf(path))));
/** Does the source count no record at all? */
export const saysNone = (facts) =>
  Object.entries(facts).some((fact) => counts(fact) && String(fact[1]) === "0");
/** Do these facts speak of a list: how many records it has, or if there are more? */
export const speaksOfList = (facts) => Object.entries(facts).some(counts) || hasMore(facts).more !== null;

/** A total such as 5,000 or 10,000 can be a cap: once as many records came, it says nothing of the others. */
export const isRound = (total) => total % 1000 === 0;
/**
 * Did as many records come as the source counts? A total that is not bigger than any page counts one page, and a
 * round one can be a cap: they say nothing of the list. `sizes`: the number of records of each page.
 */
export const isReached = (total, records, sizes) =>
  records === total && !isRound(total) && sizes.some((size) => size < total);

/** Did more records come than the source counts? Then some of them came twice. */
export const isPassed = (total, records, sizes) =>
  records > total && !isRound(total) && sizes.every((size) => size < total);

const TIME = /(time|timing|duration|latency)\w*\.total$/i; // milliseconds
const isBare = (path) => /^total$/i.test(lastOf(path)) && !TIME.test(path);
const isTotal = (path) =>
  (TOTAL.test(lastOf(path)) && !TIME.test(path)) ||
  /(^|\.)(total\.value|pagination\.totalAvailable)$/i.test(path);

/** A "count" beside a "start" is the size of a page, and not a number of records. */
const isCount = (path, facts) =>
  COUNT.test(lastOf(path)) && !(lastOf(path) === "count" && Object.hasOwn(facts, besideOf(path, "start")));

/** A bare "total" with a money fact beside it, or that is the sum of a field of the records. */
function canBeAmount(path, v, facts, rows) {
  if (!isBare(path)) return false;
  const isBeside = (other) => other !== path && parentOf(other) === parentOf(path);
  if (Object.keys(facts).some((other) => isBeside(other) && MONEY.test(other))) return true;
  const sums = {};
  for (const row of rows.filter(plain)) {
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

/**
 * Does an error say that nothing is wrong? TikTok gives one in each answer: its code is then "ok". A code 0 says it too,
 * but not beside a message: PHP gives that code to an error that has none.
 */
const isFine = (x) =>
  plain(x)
    ? isFine(x.code) && (!x.message || isFine(x.message) || String(x.code) !== "0")
    : /^(0|ok|none|success)$/i.test(x);

const WELL = new RegExp(
  "^((success|ok)=true|(err(or)?)?(code?|no)=(0+|2\\d\\d|ok|success)|status=(2\\d\\d|ok|success)" +
    "|(message|msg|err(or)?(msg|message))=.*(?<!not )\\b(ok(ay)?\\b|success).*)$",
  "is",
);
/** Does this fact say that all went well? The codes, the messages and the warnings beside it are then no alert. */
const isWell = ([path, x]) => typeof x !== "object" && WELL.test(`${norm(lastOf(path))}=${x}`);

/** Does the source say that something went wrong? An empty page that holds an error does not end the list. */
export function isTroubled(facts) {
  const all = Object.entries(facts), well = new Set(all.filter(isWell).map(([path]) => parentOf(path)));
  return all.some(([path, v]) => {
    const name = norm(lastOf(path)), [top] = path.split(".");
    if (/^(success|ok)$/.test(name) && v === false) return true;
    const isError = /^(errors?|fault|exception)$/.test(norm(top)) || /^errors?$/.test(name);
    const isHint = /^warnings?$/.test(norm(top)) || /^error(message|code)$/.test(name);
    const whole = { code: facts[`${top}.code`], message: facts[`${top}.message`] };
    return Boolean(v) && ![v, whole].some(isFine) && (isError || (isHint && !well.has(parentOf(path))));
  });
}

/** A value that says something: not false, and not empty. */
export const holds = (value) =>
  Boolean(value) && (typeof value !== "object" || Object.keys(value).length > 0);

/**
 * The same for a whole answer, by its first names. One of them can hold a list, and the facts have no list. Overpass
 * gives what it found before its time ended, with { remark: "runtime error: Query timed out" }.
 */
const holdsError = (body) =>
  body.success === false || body.ok === false || /^runtime error:/.test(body.remark) ||
  Object.entries(body).some(([name, x]) => isErrorName(name) && holds(x) && !isFine(x));
const OWN_ID = /^(_?id|uuid|guid|[gsu]id|sha)$/i;
/** A thing, such as a job, has an id, and its error is its own. JSON-RPC gives an id too. */
export const isThing = (body) =>
  !("jsonrpc" in body) && Object.entries(body).some(([name, x]) => OWN_ID.test(name) && canBeId(x));
/** The code of an error, in an answer that is no thing. Some sources give a code to a good answer too. */
function givesCode(body) {
  const all = Object.entries(body), isCode = (name) => /^err(or)?(code|no)$/.test(norm(name));
  return !isThing(body) && !all.some(isWell) && all.some(([name, x]) => isCode(name) && holds(x));
}
// The last ones are those of Google Maps, such as OVER_QUERY_LIMIT.
const FAILED =
  /^(error|fail(ed|ure)?|over_\w+_limit|max_\w+_exceeded|invalid_request|request_denied|unknown_error)$/i;
export const saysError = (body) =>
  plain(body) && (holdsError(body) || FAILED.test(body.status) || givesCode(body));

const TALK = /^(message|msg|detail|warnings?|err(or)?(msg|messages?))$/;
/** One text or more: a message. An object in "message" is data, as in Crossref. */
const isText = (x) => Array.isArray(x) ? x.some(isText) : typeof x === "string" && /\S/.test(x);

/** A web page, JSON that is broken, or one short sentence. Each line of a text can be JSON of its own. */
function isNoData(text) {
  const start = text.trim();
  return /^<(!doctype html|html|br)\b/i.test(start) ||
    /^([\p{L}\d'’"()/%&;?.!:-]+,? ){1,60}[\p{L}\d'’"()/%&;?.!:-]+$/u.test(start) ||
    (/^(\[\s*){0,9}\{\s*["']/.test(start) && !json(start.split("\n", 1)[0]));
}

/** Does an object hold a value, at any depth? { "items": [], "total": 0 } holds none. */
const isFilled = (x) => x !== null && typeof x === "object" ? Object.values(x).some(isFilled) : Boolean(x);

/**
 * Does a source talk, in place of giving data? A busy one can do so in a good answer: TikTok in "message", and Alpha
 * Vantage in the only name of its answer. `facts`: what stands around a list with no record. Undefined: no list.
 */
export function onlyTalks(body, facts) {
  if (typeof body === "string") return isNoData(body);
  if (!plain(body) || isThing(body)) return false;
  if (facts && isTroubled(facts)) return true;
  const all = Object.entries(body), isTalk = ([name, x]) => TALK.test(norm(name)) && isText(x);
  if (all.some(isWell)) return false;
  if (all.length === 1 && typeof all[0][1] === "string") return isTalk(all[0]) || /\S\s+\S/.test(all[0][1]);
  const isData = (one) => !isTalk(one) && typeof one[1] === "object" && isFilled(one[1]);
  return all.some(isTalk) && (facts !== undefined || !all.some(isData));
}

/**
 * Did the time of the source end, or does it still work? Datadog says "timeout", Elasticsearch "is_partial", and Solr
 * "partialResults". The time of a thing, such as a build, is its own.
 */
const isCutShort = (x) =>
  x?.timed_out === true || x?.is_partial === true || x?._shards?.failed > 0 ||
  Boolean(x?.responseHeader?.partialResults) ||
  (/^time(d_?)?out$/i.test(x?.status) && !isThing(x));
/**
 * Does an error stand beside these records, or beside what holds them? GraphQL gives what it could read, and
 * Elasticsearch what its other parts hold: some records can be missing. `path`: where the records are. They can be
 * errors themselves, and a number only counts some.
 */
export function isPart(body, [name, ...path]) {
  if (!plain(body)) return false;
  const beside = Object.entries(body).filter(([key, x]) => key !== name && typeof x !== "number");
  return holdsError(Object.fromEntries(beside)) || [body, body.meta].some(isCutShort) ||
    isPart(unpacked(body[name]), path);
}
