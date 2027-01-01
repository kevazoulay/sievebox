// What a script read from one door, for the note after its result: which lists, and if each one was read to its
// end. In a doubt the note says "not complete": one look too many costs less than a wrong number.
import { pairsOf } from "../guards/params.mjs";
import { plain } from "../lib/json.mjs";
import {
  edgesOf,
  hasMore,
  isPassed,
  isReached,
  isTroubled,
  marksOf,
  saysError,
  total,
} from "../records/around.mjs";
import { linkIn } from "../records/link.mjs";
import { isNumbered, listOf, marksIn } from "../records/paging.mjs";
import { emptyListIn, findRows, holdsGrid, idsOf, recordsIn } from "../records/records.mjs";

/**
 * `failed`: the questions that got an error. `oldest`: when the oldest answer of the memory came. `lists`: each
 * list with its name (`path`, `filters`), if it goes on after its last page (`goesOn`), how many records came
 * (`read`), how many the source says that it has (`total`), and if that is fewer (`isTwice`).
 * `marks`: what tells a next page, with the list that gave it: a cursor, a number, a link. `ids`: the last record of
 * each page, which can be a cursor too. A zero starts any list.
 */
export const newTally = () => ({
  answers: 0,
  failed: 0,
  records: 0,
  oldest: null,
  lists: new Map(),
  marks: new Map([["0", null]]),
  ids: new Set(["0"]),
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
 * it in one order, because a script can send the link of a next page as a path, or take it apart. A parameter that
 * the door names to turn a page gets the usual name of its kind.
 */
function partsOf(tally, { pages = {} }, { path = "query", query, params, body }) {
  const usual = new Map([[pages.send, "cursor"], [pages.offset, "offset"], [pages.page, "page"]]);
  const [place, text] = String(path).split(/\?(.*)/s), asked = { ...paramsIn(text), ...params };
  const given = Object.entries({ query, ...asked, ...(plain(body) ? body : { body }) });
  const args = Object.fromEntries(given.map(([name, value]) => [usual.get(name) ?? name, value]));
  const { filters, order } = listOf(args, tally), address = new URLSearchParams(pairsOf(asked));
  address.sort();
  return { path: place, filters, order, args, address: `${place}?${address}` };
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

/** One more answer. `asked`: the question. `page`: a text that is the same for the same question. */
export function addTo(tally, door, asked, page, answer, savedAt) {
  tally.answers++;
  if (savedAt) tally.oldest = Math.min(tally.oldest ?? savedAt, savedAt);
  // A list is a path with its filters: two filters on one path are two lists.
  const { body } = answer, question = partsOf(tally, door, asked), { path, filters, order } = question;
  const key = JSON.stringify([path, filters]), known = tally.lists.get(key) ?? giverOf(tally, question);
  // Where its records are: where its first page had them, or where the door says. If not, they are the biggest
  // list of a first page. A later answer with no list at that place is not a page. An answer that is a list
  // needs no place, but when it has two parts: [facts, records].
  const place = known?.place ?? door.pages?.list?.split(".");
  const parts = Array.isArray(body) && place?.[0] in body ? { ...body } : body;
  const inPlace = Array.isArray(parts) ? recordsIn(parts) : place && findRows(parts, place);
  const found = inPlace ?? (known?.place ? null : recordsIn(body) ?? emptyListIn(body));
  if (!found) return;
  // The last page of a list can be empty. An empty page ends a list only when it is a page like the others: it
  // says no error, and it holds no name that they did not have.
  const names = plain(body) ? Object.keys(body) : [], isNew = (name) => known && !known.names.has(name);
  if (!found.rows.length && (saysError(body) || isTroubled(found.rest) || names.some(isNew))) return;
  tally.records += found.rows.length;
  const list = known ?? { path, filters, names: new Set(), pages: new Map(), order: 0 };
  if (!known) tally.lists.set(key, list);
  for (const name of names) list.names.add(name);
  // A page counts once, also when a script asks for it again with another size: its first record tells it. When
  // the ids do not tell the records apart, its question does.
  const first = idsOf(found.rows) ? JSON.stringify(found.rows[0]) : page;
  list.pages.set(first, Math.max(list.pages.get(first) ?? 0, found.rows.length));
  list.read = [...list.pages.values()].reduce((all, n) => all + n, 0);
  // Some sources end with an empty page that leads to itself.
  const next = marksOf(found.rest),
    isOld = next.length > 0 && next.every((mark) => tally.marks.get(mark) === list);
  const leadsBack = isOld && list.read > 0 && !found.rows.length;
  for (const mark of next) {
    tally.marks.set(mark, list);
    const link = linkIn(door, mark, path), linked = link && partsOf(tally, door, link);
    if (link && leadsOn(list, link.params, linked.filters)) tally.marks.set(linked.address, list);
  }
  tally.marks.set(String(list.read), list); // the number of records so far can be the next offset
  for (const id of edgesOf(found.rows.slice(-1))) tally.ids.add(id);
  // A page with no record does not say where the records are, and its total can be all that the script asked.
  if (found.rows.length) {
    const { count } = total(found.rest, found.rows);
    list.place = found.path;
    list.total = (holdsGrid(body, count) ? null : count) ?? list.total;
  }
  // The last page says if there is more. A script can ask for several pages at once: they come in any order.
  if (order >= list.order) {
    const { more, sure } = hasMore(found.rest);
    Object.assign(list, { order, more: more || answer.more, isSure: more && sure });
  }
  // Some sources give a next page on each page: a total that is reached says more than that.
  const sizes = [...list.pages.values()], isWhole = !list.isSure && isReached(list.total, list.read, sizes);
  list.goesOn = Boolean(list.more) && !isWhole && !leadsBack;
  list.isTwice = isPassed(list.total, list.read, sizes);
}
