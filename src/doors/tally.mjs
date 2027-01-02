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
  isRound,
  isThing,
  isTroubled,
  marksOf,
  onlyTalks,
  saysError,
  speaksOfList,
  total,
} from "../records/around.mjs";
import { asksFor, flat, isUsual, sizeOf } from "../records/args.mjs";
import { linesIn } from "../records/lines.mjs";
import { linkIn } from "../records/link.mjs";
import { isNumbered, listOf, marksIn, orderAfter } from "../records/paging.mjs";
import {
  deepIn,
  emptyListIn,
  holdsGrid,
  idsIn,
  idsOf,
  leftOut,
  listAt,
  listed,
  noListIn,
  recordsAt,
  recordsIn,
} from "../records/records.mjs";
import { idsOfWork, isUndone } from "../records/work.mjs";

/**
 * `failed`: the questions that got an error. `talks`: the answers with a message in place of data. `unread`: those in
 * XML. `oldest`: when the oldest answer of the memory came. `lists`: each list with its name (`path`, `filters`), if it
 * goes on after its last page (`goesOn`), how many records came (`read`), how many the source says that it has (`total`,
 * or `maybe` when this can be an amount), if that is fewer (`isTwice`), how many ids came on two pages (`twice`), if
 * they do so by right (`isReport`) or not (`hasMoved`), if two page numbers gave the same page (`isAgain`), if records
 * are missing between two pages (`hasHole`), if an error stands beside its records (`isPart`), and if the last page
 * holds as many records as the script asked while nothing speaks of the others (`isFull`).
 * `marks`: what tells a next page, with the list that gave it: a cursor, a number, a link. `ids`: the last record of
 * each page, which can be a cursor too. A zero starts any list. `last`: the last page of the lists read last.
 * `undone`: the questions that the source answered before its work was done, and that the script did not ask again.
 */
export const newTally = () => ({
  answers: 0,
  failed: 0,
  talks: 0,
  unread: 0,
  undone: new Map(),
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
 * What a question asks. `path` and `filters`: the name of its list. `order`: the place of its page, and `unit`: what it
 * counts. `address`: all of it in one order, because a script can send the link of a next page as a path, or take it
 * apart. That link can write the path in another way: with ".json" or a "/" at its end, or without. A parameter that
 * the door names to turn a page gets the usual name of its kind. `isAll`: all() names its list, and not the page of it.
 * `isStart`: the question names no page, so it gets the first one. all() says it for its own pages.
 */
function partsOf(tally, { pages = {} }, { path = "query", query, params, body, isAll, isStart }) {
  const usual = new Map([[pages.send, "cursor"], [pages.offset, "offset"], [pages.page, "page"]]);
  const [place, text] = String(path).split(/\?(.*)/s), asked = { ...paramsIn(text), ...params };
  const given = Object.entries({ query, ...asked, ...(plain(body) ? body : { body }) });
  const args = Object.fromEntries(given.map(([name, value]) => [usual.get(name) ?? name, value]));
  const { filters, order, unit, isBare } = listOf(args, tally);
  const address = new URLSearchParams(pairsOf(asked));
  address.sort();
  return {
    path: place,
    filters,
    order: isAll ? undefined : order,
    unit: isAll && pages.page ? "page" : unit,
    isStart: isAll ? Boolean(isStart) : isBare,
    isAll,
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

/**
 * Did the source answer before its work was done? `page`: the question, as a text. To ask it again, or to ask for the
 * work by its name, takes the place of the first answer. A short name, such as 12, must be a whole part of the path, or
 * a whole value. And a script can write "Fm5c==" as "Fm5c%3D%3D".
 */
function isWorkOn({ undone }, { path, filters }, page, answer, emptyList) {
  const parts = [...path.split("/"), ...filters.map(([, value]) => value)];
  const isIn = (id) =>
    /^\d+$/.test(id)
      ? page.match(/\d+/g)?.includes(id) // 1234 is no part of 5551234001
      : page.includes(id) || page.includes(encodeURIComponent(id.toWellFormed()));
  const isNamed = (id) => parts.includes(id) || id.endsWith(path) || (id.length > 3 && isIn(id));
  for (const [asked, { ids }] of undone) if (asked === page || ids.some(isNamed)) undone.delete(asked);
  const isOn = isUndone(answer, page, emptyList);
  // a name that this question held before the answer came is no name of the work
  if (isOn) undone.set(page, { path, filters, ids: idsOfWork(answer).filter((id) => !isNamed(id)) });
  return isOn;
}

/** A page with no list that gives the mark of a next one. Google gives it when its first records do not match. */
function bareIn(body) {
  const page = plain(body) && !isThing(body) ? noListIn(body) : null;
  const isMarked = ([path, v]) => v && /(token|cursor|more|continu\w*)$/i.test(path);
  return page && hasMore(page.rest).more && Object.entries(page.rest).some(isMarked) ? page : null;
}

/** The list of an answer that is no later page. A list of ids wins over things that have none, when they are fewer. */
function firstListIn(body, path) {
  const records = recordsIn(body, path), ids = idsIn(body, speaksOfList);
  const isMore = records && (idsOf(records.rows) || records.rows.length > ids?.rows.length);
  if (ids && !isMore) return ids;
  return records ?? emptyListIn(body) ?? deepIn(body) ?? bareIn(body);
}

/**
 * Which page is this? Its first record (`text`) tells it, also when a script asks for it again with another size. When
 * the ids do not tell the records apart, its question does (`page`). But a question that names no page gets the first
 * one, whatever its size is, and so does page 1. And two pages can start with the same record, when a source changes the
 * order of its records between two questions: the second one then brings records that did not come before.
 */
function nameOfPage(list, question, text, ids, page) {
  const isFirst = ({ isStart, order }) => isStart || order === 0 || order === 1;
  const isSameStart = (one) => (one.isStart || question.isStart) && isFirst(one) && isFirst(question);
  if (!ids) return [...list.pages].find(([, one]) => one.text === text && isSameStart(one))?.[0] ?? page;
  const one = list.pages.get(text), isMoved = one && (question.isAll || one.order !== question.order);
  const isOther = isMoved && !isSameStart(one) && ids.some((id) => !list.ids?.has(id));
  if (isOther) list.hasMoved = true;
  return isOther || list.pages.has(page) ? page : text;
}

/** Was this list read to its end, with no doubt? */
const isWhole = ({ read, total, maybe, goesOn, isFull, isPart, hasHole }) =>
  read > 0 && !goesOn && !isFull && !isPart && !hasHole && !(total > read) && !(maybe > read);

/** The place after this page. A question with no number gets the first one: a source counts from 0 or from 1. */
const endOf = (page, unit) => orderAfter(page, unit) + (page.order === null ? 1 : 0);

/**
 * Are some records missing between two pages? A source can give 500 records at most for one question, while the script
 * goes on by 1,000. A page that is a little shorter than the others is no sign: the source can hide some records, and
 * count them. And a place that the source gave (`places`) is right. `empties`: the places of the empty pages.
 */
function findHole({ pages, places, empties, unit }) {
  const all = [...pages.values()].filter(({ n }) => n > 0), longest = Math.max(...all.map(({ n }) => n));
  const isCap = ({ n, usual }) =>
    n === longest && (usual || all.filter((page) => page.n === n).length > Math.max(1, all.length / 2));
  const some = all.filter(({ order, isStart }) => typeof order === "number" || isStart)
    .sort((a, b) => a.order - b.order);
  // all() finds the place of its pages itself. And numbers that do not start at the first page can be ids.
  if (all.some(({ order }) => order === undefined) || !(some[0]?.order <= 1)) return false;
  return some.slice(1).some(({ order }, i) => {
    const before = some[i], end = endOf(before, unit);
    if (order <= end || places.has(String(order)) || empties.some((at) => at >= end && at < order)) {
      return false;
    }
    return unit === "page" || isCap(before) || 2 * before.n <= order - before.order;
  });
}

/**
 * Does the empty page at the end prove nothing? The script asked far after the last records. Or the source gave 100 of the
 * 1,000 records that the script asked for, and it can still count 1,000 for each page.
 */
function isTooFar({ pages, empties, last, filled, unit }) {
  if (!filled?.usual || last.n) return false;
  if (empties.length && Math.min(...empties) > endOf(filled, unit)) return true;
  const isOnly = [...pages.values()].filter(({ n }) => n > 0).length === 1;
  return isOnly && unit === "page" && filled.size > filled.n;
}

/** The other lists of this answer, each with its own total: they are counted apart. `at`: where they stand. */
function addSides(tally, key, list, { sides = [] }, body) {
  for (const { path: at, rows, rest } of sides) {
    const { count } = total(rest, rows), name = JSON.stringify(at);
    if (count === null) continue; // nothing says that some are missing
    const { path, filters } = list, side = list.sides.get(name) ?? { path, filters, at, sizes: new Map() };
    list.sides.set(name, side);
    tally.lists.set(key + name, Object.assign(side, { total: count }));
  }
  for (const side of list.sides.values()) {
    const rows = listAt(body, side.at);
    if (!Array.isArray(rows)) continue;
    // this list can come back as it is, while the script turns the pages of the other one
    const first = JSON.stringify(idsOf(rows) ? rows[0] : rows);
    side.sizes.set(first, Math.max(rows.length, side.sizes.get(first) ?? 0));
    side.read = [...side.sizes.values()].reduce((all, size) => all + size, 0);
  }
}

const newList = (path, filters) => ({
  path,
  filters,
  names: new Set(),
  pages: new Map(),
  ids: new Set(),
  sides: new Map(),
  places: new Set(),
  empties: [],
  slack: 0,
});

/**
 * Keeps the marks that an answer gives for the next page of its list. Returns if it gave them all before. `order`: the
 * place of this page. HubSpot gives the place of the next one in "offset", and other sources repeat this one there.
 */
function keepMarks(tally, door, list, { path, order }, rest) {
  const next = marksOf(rest), isOld = next.length > 0 && next.every((mark) => tally.marks.get(mark) === list);
  for (const mark of next) {
    tally.marks.set(mark, list);
    const link = linkIn(door, mark, path), linked = link && partsOf(tally, door, link);
    list.places.add(String(linked ? linked.order : mark));
    if (link && leadsOn(list, link.params, linked.filters)) tally.marks.set(linked.address, list);
  }
  for (const [name, v] of Object.entries(rest)) {
    if (/(^|\.)offset$/i.test(name) && Number(v) !== order) list.places.add(String(v));
  }
  return isOld;
}

/** One more answer. `asked`: the question. `page`: a text that is the same for the same question. */
export function addTo(tally, door, asked, page, answer, savedAt) {
  tally.answers++;
  if (savedAt) tally.oldest = Math.min(tally.oldest ?? savedAt, savedAt);
  // A list is a path with its filters: two filters on one path are two lists.
  const question = partsOf(tally, door, asked), { path, filters, order, unit, args } = question;
  const key = JSON.stringify([path, filters]), same = tally.lists.get(key);
  const known = same ?? giverOf(tally, question);
  const body = listed(answer.body);
  // Where its records are: where its first page had them, or where the door says. If not, they are the biggest list
  // of a first page, or of a page that has a question of its own, as in Monday. And a page can leave out its list.
  const inPlace = linesIn(body, answer.more != null || answer.total != null, known?.columns) ??
    recordsAt(body, known?.place ?? door.pages?.list?.split("."));
  const found = inPlace ?? (same?.place ? null : firstListIn(body, path)) ??
    (known?.place ? leftOut(body, known.place, known.areById) : null);
  // An error can come as a good answer, and a message too: a script then takes it for an empty list. After the end of a
  // list, "No transactions found" is no alert.
  const isEmpty = !found?.rows.length, hadEnded = known?.pages.size > 1 && !known.isFull && !known.goesOn;
  const isOwn = plain(body) && isThing(body);
  const emptyList = found && isEmpty ? found.path.at(-1) : undefined;
  const isOn = isWorkOn(tally, question, page, { ...answer, body }, emptyList);
  if (isEmpty && !isOn) {
    if (saysError(body) && (found || !isOwn)) tally.failed++;
    else if (answer.isXml) tally.unread++;
    else if (!hadEnded && onlyTalks(body, found?.rest)) tally.talks++;
  }
  if (!found || (isOn && isEmpty)) return;
  // The last page of a list can be empty, or have its list at another place. It ends the list only when it is a page
  // like the others: it says no error, and it holds no name that they did not have.
  const names = plain(body) ? Object.keys(body) : [], isNew = (name) => known && !known.names.has(name);
  const isOdd = isEmpty || (known?.place && !inPlace);
  if (isOdd && (saysError(body) || isTroubled(found.rest) || names.some(isNew))) return;
  tally.records += found.rows.length;
  const list = known ?? newList(path, filters);
  if (!known) tally.lists.set(key, list);
  for (const name of names) list.names.add(name);
  list.columns ??= found.columns;
  const isOld = keepMarks(tally, door, list, question, found.rest);
  // A page counts once, also when a script asks for it again.
  const n = found.rows.length, ids = idsOf(found.rows), text = JSON.stringify(found.rows[0]);
  // The first answer of a work has the name of its question: the same question then gets the whole answer.
  const first = isOn ? page : nameOfPage(list, question, text, ids, page),
    seen = list.pages.get(first) ?? { n: 0, order };
  if (!question.isAll) addSides(tally, key, list, found, body);
  // A look with no page number, then page 0 or page 1: that is one page. Two page numbers are two pages.
  const orders = [seen.order, order], isLook = orders.includes(null) && Math.max(...orders) <= 1;
  const isTwoPages = n > 0 && seen.order !== order && !isLook && !orders.includes(undefined);
  if (isTwoPages) list.isAgain = true;
  // One more look at a list that was read to its end, such as get(path, { limit: 1 }) for its total, changes nothing.
  const isKnown = question.isStart && ids !== null && ids.every((id) => list.ids?.has(id));
  if (n && (isKnown || seen.n >= n) && isWhole(list)) return;
  // A second try takes the place of the first one, and of its error.
  const isCut = n > 0 && !isOn && isPart(body, found.path);
  const { more, sure } = hasMore(found.rest), says = more || (answer.more ?? more);
  const one = {
    order: seen.order ?? order,
    n: Math.max(seen.n, n),
    isPart: isCut,
    isStart: seen.isStart || question.isStart,
    ...(ids ? {} : { text }),
    more: says,
    isSure: more && sure,
    isAsked: asksFor(args, n),
    size: sizeOf(flat(args), n),
  };
  list.pages.set(first, one);
  list.unit ??= unit;
  // The last page says if there is more. A script can ask for several pages at once: they come in any order.
  const isLater = (other) => !other || (one.order ?? 0) >= (other.order ?? 0);
  if (isLater(list.last)) list.last = one;
  if (n && isLater(list.filled)) list.filled = one;
  if (!n && typeof order === "number") list.empties.push(order);
  const sizes = [...list.pages.values()].map((one) => one.n),
    came = sizes.reduce((all, size) => all + size, 0);
  if (!ids) list.ids = null;
  for (const id of list.ids ? ids : []) list.ids.add(id);
  compare(tally.last, list, new Map(ids?.map((id, i) => [id, found.rows[i]])), !seen.n);
  const leadsBack = isOld && came > 0 && !n; // some sources end with an empty page that leads to itself
  tally.marks.set(String(came), list); // the number of records so far can be the next offset
  for (const id of edgesOf(found.rows.slice(-1))) tally.ids.add(id);
  // A page with no record does not say where the records are, and its total can be all that the script asked.
  if (n) list.place ??= found.path;
  if (n) list.areById ??= plain(listAt(answer.body, found.path));
  if (n && !found.isDeep) {
    const { count, maybe, isLeast } = total(found.rest, found.rows);
    list.total = (holdsGrid(body, count) ? null : count) ?? answer.total ?? list.total;
    list.isLeast = isLeast;
    if (list.total > n) list.hasTotal = true; // if not, it can count one page only
    list.maybe = sure && !more ? null : maybe; // "has_more: false" wins over an estimate, and over an amount
  }
  // A list can move while a script reads it: a record then comes again, and another one can be missing. In a report, ids
  // come again by right. When a day takes many pages, two pages in a row do not show it, but the source counts each line.
  const all = Math.max(came, list.ids?.size ?? 0), again = list.ids ? all - list.ids.size : 0;
  const isCounted = list.total === came && again > came / 3;
  list.twice = !list.hasMoved && (list.isReport || isCounted) ? 0 : again;
  list.read = all - list.twice;
  list.slack = found.slack ?? list.slack;
  if (list.total > list.read && list.total <= list.read + list.slack) list.total = list.read;
  list.isPart = [...list.pages.values()].some((one) => one.isPart);
  if (says) list.namesNext = true; // the page of this source that names no next one is then the last one
  one.usual = isUsual(found.rows, args, list.total);
  const last = isTooFar(list) ? list.filled : list.last;
  // A query of a database sets its own LIMIT: that is no doubt. A total says nothing more once it is reached, when it is
  // a minimum or when it can be a cap.
  const isOpen = list.read >= list.total && (list.isLeast || isRound(list.total));
  const isSilent = Boolean(door.url) && !list.namesNext && (!list.hasTotal || isOpen) && last.more == null;
  const isLongest = last.n === Math.max(...sizes) && (last.usual || sizes.length > 1);
  list.isFull = !isOn && isSilent && last.n > 0 && (last.isAsked || isLongest);
  // Some sources give a next page on each page: a total that is reached says more than that.
  const isEnd = !last.isSure && !list.isLeast && isReached(list.total, list.read, sizes);
  list.goesOn = Boolean(last.more) && !isEnd && !leadsBack;
  list.hasHole = Boolean(door.url) && !isEnd && findHole(list);
  list.isTwice = !list.isLeast && isPassed(list.total, list.read, sizes);
}
