// What a script read from one door, for the note after its result: which lists, and if each one was read to its
// end. In a doubt the note says "not complete": one look too many costs less than a wrong number.
import { pairsOf } from "../guards/params.mjs";
import { plain } from "../lib/json.mjs";
import {
  edgesOf,
  hasMore,
  isPart,
  isPassed,
  isReached,
  isThing,
  isTroubled,
  marksOf,
  onlyTalks,
  saysError,
  total,
} from "../records/around.mjs";
import { asksFor, isUsual } from "../records/args.mjs";
import { linkIn } from "../records/link.mjs";
import { isNumbered, listOf, marksIn } from "../records/paging.mjs";
import { deepIn, emptyListIn, holdsGrid, idsOf, leftOut, recordsAt, recordsIn } from "../records/records.mjs";

/**
 * `failed`: the questions that got an error. `talks`: the answers with a message in place of data. `oldest`: when the
 * oldest answer of the memory came. `lists`: each list with its name (`path`, `filters`), if it goes on after its last
 * page (`goesOn`), how many records came (`read`), how many the source says that it has (`total`, or `maybe` when this
 * can be an amount), if that is fewer (`isTwice`), how many ids came on two pages (`twice`), if they do so by right
 * (`isReport`) or not (`hasMoved`), if two page numbers gave the same page (`isAgain`), if an error stands beside its
 * records (`isPart`), and if the last page holds as many records as the script asked while nothing speaks of the others
 * (`isFull`).
 * `marks`: what tells a next page, with the list that gave it: a cursor, a number, a link. `ids`: the last record of
 * each page, which can be a cursor too. A zero starts any list. `last`: the last page of the lists read last.
 */
export const newTally = () => ({
  answers: 0,
  failed: 0,
  talks: 0,
  records: 0,
  oldest: null,
  lists: new Map(),
  marks: new Map([["0", null]]),
  ids: new Set(["0"]),
  last: new Map(),
});

/** The parameters that stand in a path. A name that comes twice keeps its two values. */
function paramsIn(text) {
  const params = {};
  for (const [name, value] of new URLSearchParams(text)) {
    params[name] = Object.hasOwn(params, name) ? `${params[name]},${value}` : value;
  }
  return params;
}

/**
 * What a question asks. `path` and `filters`: the name of its list. `order`: the place of its page. `address`: all of
 * it in one order, because a script can send the link of a next page as a path, or take it apart. That link can write
 * the path in another way: with ".json" or a "/" at its end, or without. A parameter that the door names to turn a
 * page gets the usual name of its kind. `isAll`: all() names its list, and not the page of it.
 */
function partsOf(tally, { pages = {} }, { path = "query", query, params, body, isAll }) {
  const usual = new Map([[pages.send, "cursor"], [pages.offset, "offset"], [pages.page, "page"]]);
  const [place, text] = String(path).split(/\?(.*)/s), asked = { ...paramsIn(text), ...params };
  const given = Object.entries({ query, ...asked, ...(plain(body) ? body : { body }) });
  const args = Object.fromEntries(given.map(([name, value]) => [usual.get(name) ?? name, value]));
  const { filters, order } = listOf(args, tally), address = new URLSearchParams(pairsOf(asked));
  address.sort();
  return {
    path: place,
    filters,
    order: isAll ? undefined : order,
    args,
    address: `${place.replace(/(\.json)?\/?$/, "")}?${address}`,
  };
}

/** The list that gave the link of this question, its path, or a mark that stands in it. */
const giverOf = ({ marks, ids }, { path, args, address }) =>
  marks.get(address) ?? [...marks].findLast(([mark]) => mark.endsWith(path))?.[1] ??
    marksIn(args, ids).map((mark) => marks.get(mark)).find(Boolean);

/**
 * Does a link lead to the next page of this list? One with a page number can leave out a filter, as in Laravel:
 * "?page=2" then leads to other records. One with a cursor can hold the filters in it.
 */
function leadsOn(list, params, filters) {
  const said = new Map(filters);
  return !isNumbered(params) || list.filters.every(([name, text]) => said.get(name) === text);
}

/**
 * A report gives the same campaigns again, for another day: one field then changes in each of them, and a page holds one
 * day or two. A rank changes too, but each record has its own. `pairs`: each record that came again, before and now.
 */
const isOfReport = (pairs) =>
  Object.keys(pairs[0][1]).some((name) => {
    const days = new Set(), most = Math.min(2, pairs.length - 1 || 1);
    return pairs.every((pair) => {
      const [before, now] = pair.map((row) => JSON.stringify(row[name]));
      return before !== now && days.add(now).size <= most;
    });
  });

/**
 * Which records of the page before come again on this one? One or two of them can be records that changed. `last`: the
 * last page of each list, where `now` takes its place: its records by their id.
 */
function compare(last, list, now, isNew) {
  const before = (isNew && last.get(list)) || new Map();
  const pairs = [...now].filter(([id]) => before.has(id)).map(([id, row]) => [before.get(id), row]);
  if (pairs.length && !isOfReport(pairs)) list.hasMoved = true;
  else if (pairs.length > 2) list.isReport = true;
  last.delete(list);
  last.set(list, now);
  if (last.size > 10) last.delete(last.keys().next().value); // a script can read thousands of lists
}

/** One more answer. `asked`: the question. `page`: a text that is the same for the same question. */
export function addTo(tally, door, asked, page, answer, savedAt) {
  tally.answers++;
  if (savedAt) tally.oldest = Math.min(tally.oldest ?? savedAt, savedAt);
  // A list is a path with its filters: two filters on one path are two lists.
  const { body } = answer, question = partsOf(tally, door, asked), { path, filters, order, args } = question;
  const key = JSON.stringify([path, filters]), same = tally.lists.get(key);
  const known = same ?? giverOf(tally, question);
  // Where its records are: where its first page had them, or where the door says. If not, they are the biggest list
  // of a first page, or of a page that has a question of its own, as in Monday. And a page can leave out its list.
  const inPlace = recordsAt(body, known?.place ?? door.pages?.list?.split("."));
  const found = inPlace ??
    (same?.place ? null : recordsIn(body, path) ?? emptyListIn(body) ?? deepIn(body)) ??
    (known?.place ? leftOut(body, known.place) : null);
  // An error can come as a good answer, and a message too: a script then takes it for an empty list. After the end of a
  // list, "No transactions found" is no alert.
  const isEmpty = !found?.rows.length, hadEnded = known?.pages.size > 1 && !known.isFull && !known.goesOn;
  if (isEmpty && saysError(body) && (found || !isThing(body))) tally.failed++;
  else if (isEmpty && !hadEnded && onlyTalks(body, found?.rest)) tally.talks++;
  if (!found) return;
  // The last page of a list can be empty, or have its list at another place. It ends the list only when it is a page
  // like the others: it says no error, and it holds no name that they did not have.
  const names = plain(body) ? Object.keys(body) : [], isNew = (name) => known && !known.names.has(name);
  const isOdd = isEmpty || (known?.place && !inPlace);
  if (isOdd && (saysError(body) || isTroubled(found.rest) || names.some(isNew))) return;
  tally.records += found.rows.length;
  const list = known ?? { path, filters, names: new Set(), pages: new Map(), ids: new Set(), order: 0 };
  if (!known) tally.lists.set(key, list);
  for (const name of names) list.names.add(name);
  // A page counts once, also when a script asks for it again with another size: its first record tells it. When
  // the ids do not tell the records apart, its question does.
  const n = found.rows.length, ids = idsOf(found.rows), first = ids ? JSON.stringify(found.rows[0]) : page;
  const seen = list.pages.get(first) ?? { n: 0, order };
  // A look with no page number, then page 0 or page 1: that is one page. Two page numbers are two pages.
  const orders = [seen.order, order], isLook = orders.includes(null) && Math.max(...orders) <= 1;
  if (n && seen.order !== order && !isLook && !orders.includes(undefined)) list.isAgain = true;
  // A second try takes the place of the first one, and of its error.
  const isCut = n > 0 && isPart(body, found.path);
  list.pages.set(first, { order: seen.order ?? order, n: Math.max(seen.n, n), isPart: isCut });
  const sizes = [...list.pages.values()].map((one) => one.n),
    came = sizes.reduce((all, size) => all + size, 0);
  if (!ids) list.ids = null;
  for (const id of list.ids ? ids : []) list.ids.add(id);
  compare(tally.last, list, new Map(ids?.map((id, i) => [id, found.rows[i]])), !seen.n);
  // Some sources end with an empty page that leads to itself.
  const next = marksOf(found.rest),
    isOld = next.length > 0 && next.every((mark) => tally.marks.get(mark) === list);
  const leadsBack = isOld && came > 0 && !n;
  for (const mark of next) {
    tally.marks.set(mark, list);
    const link = linkIn(door, mark, path), linked = link && partsOf(tally, door, link);
    if (link && leadsOn(list, link.params, linked.filters)) tally.marks.set(linked.address, list);
  }
  tally.marks.set(String(came), list); // the number of records so far can be the next offset
  for (const id of edgesOf(found.rows.slice(-1))) tally.ids.add(id);
  const { more, sure } = hasMore(found.rest), says = more || (answer.more ?? more);
  // A page with no record does not say where the records are, and its total can be all that the script asked.
  if (n) list.place ??= found.path;
  if (n && !found.isDeep) {
    const { count, maybe } = total(found.rest, found.rows);
    list.total = (holdsGrid(body, count) ? null : count) ?? answer.total ?? list.total;
    if (list.total > n) list.hasTotal = true; // if not, it can count one page only
    list.maybe = sure && !more ? null : maybe; // "has_more: false" wins over an estimate, and over an amount
  }
  // A list can move while a script reads it: a record then comes again, and another one can be missing. In a report, ids
  // come again by right. When a day takes many pages, two pages in a row do not show it, but the source counts each line.
  const again = list.ids ? came - list.ids.size : 0, isCounted = list.total === came && again > came / 3;
  list.twice = !list.hasMoved && (list.isReport || isCounted) ? 0 : again;
  list.read = came - list.twice;
  list.isPart = [...list.pages.values()].some((one) => one.isPart);
  if (says) list.namesNext = true; // the page of this source that names no next one is then the last one
  // The last page says if there is more. A script can ask for several pages at once: they come in any order.
  if ((order ?? 0) >= list.order) {
    Object.assign(list, { order: order ?? 0, more: says, isSure: more && sure });
    // a query of a database sets its own LIMIT: that is no doubt
    const isSilent = Boolean(door.url) && !list.namesNext && !list.hasTotal && says == null;
    const isLongest = n === Math.max(...sizes) && (isUsual(found.rows, args, list.total) || sizes.length > 1);
    list.isFull = isSilent && n > 0 && (asksFor(args, n) || isLongest);
  }
  // Some sources give a next page on each page: a total that is reached says more than that.
  const isWhole = !list.isSure && isReached(list.total, list.read, sizes);
  list.goesOn = Boolean(list.more) && !isWhole && !leadsBack;
  list.isTwice = isPassed(list.total, list.read, sizes);
}
