// Reads a table back for a script: every record, and every doubt about the list. Is a page missing? Does a
// record come twice? Is the list complete?
import { readJson, stat } from "../lib/disk.mjs";
import { canBeId, ID_NAMES } from "../records/records.mjs";
import { isFirstPage, orderAfter } from "./paging.mjs";
import { about, callFiles, folderOf, rowsFile } from "./tables.mjs";

const MOST_COMPARED = 200_000; // records

/** Every record of a table, page after page, and what sievebox can say of the table. */
export function load(table) {
  const pages = pagesOf(table), unit = about(table)?.unit;
  const rows = pages.flatMap((page) => page.rows), twice = countTwice(pages, rows);
  const different = rows.length - twice;
  const gap = hasGap(pages, unit), noStart = hasNoStart(pages, unit);
  const last = lastPage(pages, unit), total = newest(pages, "total"), maybe = newest(pages, "maybe");
  const whole = gap || noStart ? false : isWhole(pages, last, total, different);
  return {
    rows,
    around: pages.map((page) => page.around),
    calls: pages.length,
    unit,
    twice,
    gap,
    noStart,
    from: pages[0]?.order,
    whole,
    total: total > different ? total : 0,
    maybe: whole !== true && maybe > different ? maybe : 0, // a "total" that can be a count or an amount
    atLimit: whole === null && Boolean(last?.reached),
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
  const pages = callFiles(dir).map(readJson).map((call) => ({
    ...call,
    ...readJson(rowsFile(dir, call.id)),
  }));
  return pages.sort((a, b) => (a.order ?? -1) - (b.order ?? -1) || a.at - b.at);
}

const hasNumber = (page) => typeof page.order === "number";

/** A hole: the next page starts after the end of this one. An empty page proves nothing. */
function hasGap(pages, unit) {
  const numbered = pages.filter((page) => hasNumber(page) && page.n > 0);
  return numbered.some((page, i) => {
    if (i === 0) return false;
    const before = numbered[i - 1];
    // A first call with no page number, then page 2: the source counts its pages from 1.
    const slack = unit === "page" && before.first ? 1 : 0;
    return page.order > orderAfter(before, unit) + slack;
  });
}

const hasNoStart = (pages, unit) =>
  pages.some((page) => page.late) && !pages.some((page) => isFirstPage(page, unit));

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

/** The records that come in two calls. In one call, a record can come twice by right: a join, for example. */
function countTwice(pages, rows) {
  if (rows.length > MOST_COMPARED) return 0;
  const key = ID_NAMES.find((name) => rows.every((row) => canBeId(row[name])));
  const before = new Set();
  let twice = 0;
  for (const page of pages) {
    const here = new Set(page.rows.map((row) => key ? row[key] : JSON.stringify(row)));
    for (const one of here) {
      if (before.has(one)) twice++;
      before.add(one);
    }
  }
  return twice;
}

/** The total of the source can change: the page that came last says the newest one. */
function newest(pages, name) {
  const saying = pages.filter((page) => page[name]).sort((a, b) => b.last - a.last);
  return saying[0]?.[name] ?? 0;
}

/**
 * Is the list complete? null: the source does not say. A total that counts more than one page is the count of
 * the whole list: it decides. If not, the last page decides: it says "more", it says "end", or it stopped
 * saying "more".
 */
function isWhole(pages, last, total, different) {
  // "has_more: true" wins over a total: a total can be a cap
  if (last?.more === true && last.sure) return false;
  const countsAll = total > 0 && pages.some((page) => page.n < total);
  if (countsAll && different >= total) return true;
  if (total > different || last?.more === true) return false;
  const isEnd = last?.more === false || pages.some((page) => page.more === true);
  if (isEnd || (total > 0 && different >= total)) return true;
  return null;
}
