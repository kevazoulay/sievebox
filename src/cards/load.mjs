// Reads a table back for a script: every record, and every doubt about the list. Is a page missing? Does a
// record come twice? Is the list complete?
import { readJson, stat } from "../lib/disk.mjs";
import { isReached } from "../records/around.mjs";
import { canBeId, ID_NAMES } from "../records/records.mjs";
import { asFilter, isFirstPage, orderAfter } from "../records/paging.mjs";
import { about, callFiles, folderOf, rowsFile } from "./tables.mjs";

const MOST_COMPARED = 200_000; // records

/** Every record of a table, page after page, and what sievebox can say of the table. */
export function load(table) {
  const pages = pagesOf(table), unit = about(table)?.unit;
  const rows = pages.flatMap((page) => page.rows), { twice, alike } = countTwice(pages, rows);
  const different = rows.length - twice;
  const gap = hasGap(pages, unit), noStart = hasNoStart(pages);
  const last = lastPage(pages, unit), total = newest(pages, "total"), maybe = newest(pages, "maybe");
  const isLeast = pages.some((page) => page.isLeast);
  const whole = gap || noStart ? false : isWhole(pages, last, { total, maybe, different, isLeast });
  // as many records as the call asked for, or a usual number, or as many as the longest page before it
  const isLongest = pages.every((page) => page.n <= last?.n);
  const isFull = last?.reached || ((last?.usual || pages.length > 1) && isLongest);
  return {
    rows,
    around: pages.map((page) => page.around),
    calls: pages.length,
    unit,
    twice,
    alike: total === different ? 0 : alike, // the source counts them all: they are different records
    gap,
    noStart,
    from: pages[0]?.order,
    whole,
    total: total > different ? total : 0,
    maybe: whole !== true && maybe > different ? maybe : 0, // a "total" that can be a count or an amount
    isFull: whole === null && Boolean(isFull),
    isPart: pages.some((page) => page.isPart),
    isOn: pages.some((page) => page.isOn), // until the same call comes again, when the work is done
    age: Date.now() - Math.min(...pages.map((page) => page.last)), // of the oldest page
  };
}

/** The pages in the order of the source. A page with no number comes first, in the order of the calls. */
function pagesOf(table) {
  const dir = folderOf(table);
  if (!stat(dir)) {
    throw new Error(
      `No table "${table}". Its session is over, or the name is wrong. Call the connector again.`,
    );
  }
  const calls = callFiles(dir).map(readJson);
  const pages = (calls.length > 1 ? calls.map(asFilter) : calls)
    .map((call) => ({ ...call, ...readJson(rowsFile(dir, call.id)) }));
  return pages.sort((a, b) => (a.order ?? -1) - (b.order ?? -1) || a.at - b.at);
}

const hasNumber = (page) => typeof page.order === "number";

/**
 * A hole: the next page starts after the end of this one. An empty page proves nothing. And when the source itself
 * gave the place of the next page, nothing is missing there.
 */
function hasGap(pages, unit) {
  const numbered = pages.filter((page) => hasNumber(page) && page.n > 0);
  return numbered.some((page, i) => {
    if (i === 0) return false;
    const before = numbered[i - 1];
    const slack = before.first ? 1 : 0; // a first call with no number: the source can count from 0 or from 1
    return page.order > orderAfter(before, unit) + slack && !before.marks.includes(String(page.order));
  });
}

const hasNoStart = (pages) => pages.some((page) => page.late) && !pages.some(isFirstPage);

/**
 * The page that says if the list goes on. An empty page far after the last records proves nothing: Claude
 * asked too far. It does not end the list.
 */
function lastPage(pages, unit) {
  const end = pages.findLast((page) => hasNumber(page) && page.n > 0);
  return pages.findLast((page) =>
    page.n > 0 || !end || !hasNumber(page) || page.order <= orderAfter(end, unit)
  );
}

/**
 * The records that come in two calls: the same id, and the same values. `alike`: they can be the same, and they can
 * be different by right: two lines with no id, or one id for each day of a report. In one call, a record can come
 * twice by right, as in a join: its id then tells no record apart.
 */
function countTwice(pages, rows) {
  const found = { twice: 0, alike: 0 }, before = new Map();
  if (rows.length > MOST_COMPARED) return found;
  const isKey = (name) =>
    pages.every((page) =>
      page.rows.every((row) => canBeId(row[name])) &&
      new Set(page.rows.map((row) => row[name])).size === page.n
    );
  const key = ID_NAMES.find(isKey), textOf = (row) => JSON.stringify(row);
  for (const page of pages) {
    const here = new Map(page.rows.map((row) => [key ? row[key] : textOf(row), row]));
    for (const [id, row] of here) {
      const same = before.get(id);
      if (same) found[key && textOf(same) === textOf(row) ? "twice" : "alike"]++;
      before.set(id, row);
    }
  }
  return found;
}

/** The total of the source can change: the page that came last says the newest one. */
function newest(pages, name) {
  const saying = pages.filter((page) => page[name]).sort((a, b) => b.last - a.last);
  return saying[0]?.[name] ?? 0;
}

/**
 * Is the list complete? null: the source does not say. A total that is reached decides, but not one that can count
 * one page only, and not a minimum. If not, the last page decides: it says "more", it says "end", or it stopped saying
 * "more".
 */
function isWhole(pages, last, { total, maybe, different, isLeast }) {
  // "has_more: true" wins over a total: a total can be a cap
  if (last?.more === true && last.sure) return false;
  // with a bigger total beside it, the count can be all that the source gives: it decides nothing
  const counted = maybe > different || isLeast ? 0 : total;
  if (isReached(counted, different, pages.map((page) => page.n))) return true;
  if (total > different || last?.more === true) return false;
  return last?.more === false || pages.some((page) => page.more === true) ? true : null;
}
