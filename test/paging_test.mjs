// Which calls are the pages of one search? Two searches must never share a table: their sum would be wrong,
// and nothing would say so.
import {
  fresh,
  has,
  lacks,
  ok,
  post,
  same,
  sameTable,
  tableOf,
  test,
  TOOL,
  value,
  withServer,
} from "./lib.mjs";
import { bare, leaks, list, page, records } from "./data.mjs";

/**
 * One call after another in a new data folder: each one gives the next 100 records.
 * `around(i)`: what the source says around the records of the call number i.
 */
async function cardsOf(calls, around = () => ({})) {
  const data = fresh(), cards = [];
  for (const [i, args] of calls.entries()) {
    cards.push(await post(data, TOOL, args, bare(i * 100, i * 100 + 100, around(i))));
  }
  return cards;
}
const apart = async (name, calls, around) =>
  ok(!sameTable(...await cardsOf(calls, around)), `${name}: two searches went into one table`);
const together = async (name, calls, around) =>
  ok(sameTable(...await cardsOf(calls, around)), `${name}: a page did not join its table`);

test("the pages of one search go into one table, and the next cards are short", async () => {
  const data = fresh(), cards = [];
  for (const from of [0, 100, 200]) {
    const args = { limit: 100, cursor: from ? `cur${from}` : undefined };
    cards.push(await post(data, TOOL, args, page(from, from + 100)));
  }
  ok(sameTable(...cards));
  has(cards[2], "100 more records in table", "3 calls so far", "Same fields as before.", "More pages exist.");
  ok(cards[2].length < 320, `a next card has ${cards[2].length} characters`);
  same(leaks(...cards), []);
});

// ---------------------------------------------------------------- two searches

test("two searches never share a table: the name of an argument proves nothing", async () => {
  const customers = (offset) =>
    "SELECT * FROM orders WHERE customer IN " +
    `(SELECT id FROM customers LIMIT 10 OFFSET ${offset}) ORDER BY id`;
  const pairs = { // each argument has the name of a page
    "dates, day first": [{ after: "01-01-2026" }, { after: "01-06-2026" }],
    "dates with slashes": [{ after: "2026/01/01" }, { after: "2026/06/01" }],
    "dates with no sign": [{ after: "20260101" }, { after: "20260601" }],
    "a year": [{ after: 2025 }, { after: 2026 }],
    "words for a date": [{ after: "yesterday" }, { after: "last week" }],
    "times": [{ after: "10:00" }, { after: "12:00" }],
    "page is an id": [{ page: 48213 }, { page: 51177 }],
    "page is a path": [{ page: "/pricing" }, { page: "/docs" }],
    "start is a place": [{ start: "Paris" }, { start: "Lyon" }],
    "first is a first name": [{ first: "Quaxe" }, { first: "Klemau" }],
    "limit is a filter": [{ limit: 5000 }, { limit: 10000 }],
    "a range": [{ from: 0, to: 100 }, { from: 100, to: 200 }],
    "a size that is a filter, with a page": [{ size: 42, page: 1 }, { size: 43, page: 2 }],
    "a subquery with its own OFFSET": [{ query: customers(0) }, { query: customers(10) }],
    "start inside a filter": [{ filter: { start: 100 } }, { filter: { start: 200 } }],
    "another filter": [{ limit: 100 }, { limit: 100, stage: "won" }],
  };
  for (const [name, calls] of Object.entries(pairs)) await apart(name, calls);
});

test("a value that the source gave is not a page in an argument that is a filter", async () => {
  const cases = {
    // an argument that the first call has already is a filter of this tool, also with the name of a page
    "the children of a page, then of its first child": [
      { limit: 100, page_id: "root" },
      { limit: 100, page_id: String(list[0].id) },
      {},
    ],
    "the followers of a user, then of the last follower": [
      { limit: 100, from: "user_a" },
      { limit: 100, from: String(list[99].id) },
      { has_more: true },
    ],
    "a page of the docs, then the page that it names as the next one": [
      { limit: 100, page: "home" },
      { limit: 100, page: "pricing" },
      { next_page: "pricing" },
    ],
    // the name of another page is not a mark
    "a page asked by its name": [{}, { page: "pricing" }, { next_page: "pricing" }],
    // "ticket" is not the name of a page: the comments of the next ticket are another search
    "the next ticket": [{ ticket: "T-4711" }, { ticket: "T-4712" }, {
      next_ticket: "T-4712",
      next: "T-4712",
    }],
  };
  // what the source says counts on the first page only
  for (const [name, [first, second, around]] of Object.entries(cases)) {
    await apart(name, [first, second], (i) => i === 0 ? around : {});
  }
});

test("a mark joins its table in the argument of a page only, and another tool is another table", async () => {
  const data = fresh(), next = bare(100, 200);
  const first = await post(data, TOOL, { q: "x" }, bare(0, 100, { next_offset: 100 }));
  const filter = await post(data, TOOL, { q: "x", min_amount: 100 }, next);
  ok(!sameTable(first, filter), "a filter was read as a page");
  const second = await post(data, TOOL, { q: "x", offset: 100 }, next);
  ok(sameTable(first, second), "the next offset did not join its table");
  const other = await post(data, "mcp__crm__search_deals", { q: "x" }, bare(0, 100));
  ok(!sameTable(first, other), "another tool went into the same table");
});

// ---------------------------------------------------------------- the pages of one search

test("a page joins its table with the mark that the source gave", async () => {
  await together(
    "a cursor of the source",
    [{}, { cursor: "tok-1" }, { cursor: "tok-2" }],
    (i) => ({ next: `tok-${i + 1}` }),
  );
  await together(
    "a cursor that is a long number",
    [{}, { cursor: "17000000001" }, { cursor: "17000000002" }],
    (i) => ({ next_cursor: `1700000000${i + 1}` }),
  );
  await together(
    "a cursor inside an object",
    [{ options: { q: "x" } }, { options: { q: "x", cursor: "tok-1" } }],
    () => ({ meta: { next_cursor: "tok-1" } }),
  );
  await together(
    "a link to the next page",
    [{}, { url: "https://api.example/x?page=2" }],
    () => ({ links: { next: "https://api.example/x?page=2" } }),
  );
  await together(
    "the cursor of the end of a page",
    [{ first: 100 }, { first: 100, after: "Y3Vyc29yOjEwMA" }],
    () => ({ pageInfo: { hasNextPage: true, endCursor: "Y3Vyc29yOjEwMA" } }),
  );
  await together("the id of the last record as a cursor", [
    { limit: 100 },
    { limit: 100, starting_after: String(list[99].id) },
    { limit: 100, starting_after: String(list[199].id) },
  ]);

  // a bare list: no limit, no sign of "more"
  const data = fresh(), cards = [];
  for (const [i, args] of [{}, { after: "m_100" }, { after: "m_200" }].entries()) {
    const rows = list.slice(i * 100, i * 100 + 100).map((deal) => ({ ...deal, id: `m_${deal.id}` }));
    cards.push(await post(data, TOOL, args, JSON.stringify(rows)));
  }
  ok(sameTable(...cards), "the id of the last record of a bare list did not join its table");
});

test("a page joins its table with a number that goes on", async () => {
  const query = (tail) => ({ sql: `SELECT id FROM deal ${tail}` });
  const withQuery = (tail) => ({ sql: `WITH d AS (SELECT * FROM deal) SELECT id FROM d ${tail}` });
  const searches = {
    "page numbers": [{ page: 1 }, { page: 2 }, { page: 3 }],
    "page numbers after a first call with none": [{}, { page: 2 }, { page: 3 }],
    "page numbers from 0, with records that start at id 1": [{}, { page: 1 }, { page: 2 }],
    "offsets": [{ limit: 100 }, { limit: 100, offset: 100 }, { limit: 100, offset: 200 }],
    "offsets and a new page size": [{ limit: 100 }, { limit: 50, offset: 100 }],
    "a page object": [{ page: { number: 1, size: 100 } }, { page: { number: 2, size: 100 } }],
    "an offset in a query": [
      { query: "SELECT Id FROM Deal LIMIT 100" },
      { query: "SELECT Id FROM Deal LIMIT 100 OFFSET 100" },
    ],
    "a query with LIMIT offset, count": [
      query("LIMIT 0, 100"),
      query("LIMIT 100, 100"),
      query("LIMIT 200, 100"),
    ],
    "a query with OFFSET FETCH": [
      query("ORDER BY id OFFSET 0 ROWS FETCH NEXT 100 ROWS ONLY"),
      query("ORDER BY id OFFSET 100 ROWS FETCH NEXT 100 ROWS ONLY"),
    ],
    "a query that starts with WITH": [withQuery("LIMIT 100"), withQuery("LIMIT 100 OFFSET 100")],
  };
  for (const [name, calls] of Object.entries(searches)) await together(name, calls);
});

test("a table starts in the middle and its first call comes again: the next page still joins it", async () => {
  const start = { after: "cus_QZ100" }, next = { after: "cus_QZ200" };
  const around = (i) => ({ next_cursor: i < 2 ? "cus_QZ200" : null });
  await together("the start, the start again, the next page", [start, start, next], around);
  // the proof stays as strong: the source did not give this cursor
  await apart("a cursor that the source did not give", [start, start, { after: "cus_QZ900" }], around);
});

// ---------------------------------------------------------------- pages that arrive together

test("ten pages at once: the fields come once, and every page is saved in the order of the source", () =>
  withServer(async ({ send, look }) => {
    const cards = await Promise.all(
      records(10, (i) => send({ limit: 100, offset: i * 100 }, page(i * 100, i * 100 + 100))),
    );
    same(cards.filter((card) => card.includes("Fields:")).length, 1);
    ok(sameTable(...cards));
    const answer = await look(
      cards[0],
      "result = [rows.length, rows[0].id, rows[999].id, rows.every((r, i) => r.id === i + 1)]",
    );
    same(value(answer), [1000, 1, 1000, true]);
    lacks(answer, "MISSING", "TWO CALLS");
  }));

test("eleven hooks at once: the table keeps the new fields of each one", async () => {
  const data = fresh(), pageOf = (p) => ({ limit: 100, offset: p * 100 });
  const rowsOf = (p) => list.slice(p * 100, p * 100 + 100).map((deal) => ({ ...deal, [`new_${p}`]: p }));
  const sendPage = (p) => post(data, TOOL, pageOf(p), JSON.stringify(rowsOf(p)));
  const card = await sendPage(0), dir = `${data}/tables/${tableOf(card)}`;
  await Promise.all(records(11, (i) => sendPage(i + 1)));
  const { fields } = JSON.parse(Deno.readTextFileSync(`${dir}/about.json`));
  const lost = records(12, (p) => `new_${p}`).filter((name) => !(name in fields));
  same(lost, []);
});

test("three pages at once, and the last one is short: it joins its table", () =>
  withServer(async ({ send, look }) => {
    const rows = list.slice(0, 203);
    const cards = await Promise.all(
      [0, 100, 200].map((from) =>
        send({ limit: 100, offset: from }, JSON.stringify({ data: rows.slice(from, from + 100), total: 203 }))
      ),
    );
    ok(cards.every(Boolean), "a page was left alone");
    ok(sameTable(...cards));
    const answer = await look(cards[0]);
    same(value(answer), 203);
    lacks(answer, "NOT COMPLETE", "MISSING");
  }));
