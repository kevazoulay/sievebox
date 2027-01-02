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
    "a page inside a filter": [{ filter: { page: 1 } }, { filter: { page: 2 } }],
    "another filter, and the next page": [
      { params: { stage: "a", page: 1 } },
      { params: { stage: "b", page: 2 } },
    ],
    "an id in an address": [{ url: "https://a.test/notes?deal=1" }, { url: "https://a.test/notes?deal=2" }],
    "a range in an address": [{ url: "https://a.test/logs?start=0&end=100" }, {
      url: "https://a.test/logs?start=100&end=200",
    }],
    "two lists of ids in an address": [{ url: "https://a.test/deals?id=7&id=1&page=1" }, {
      url: "https://a.test/deals?id=7&id=2&page=2",
    }],
    "two addresses with the same words in them": [{ url: "https://a.test/deals?text=x&page=1" }, {
      url: "https://a.test/notes?text=x&page=2",
    }],
    "a number in a filter of a query, after a bracket in a text": [
      { query: '{ logs(where: { q: "}", page: 1 }) { id } }' },
      { query: '{ logs(where: { q: "}", page: 2 }) { id } }' },
    ],
    "a number in a filter of a query": [{ query: "{ logs(where: { data: { page: 1 } }) { id } }" }, {
      query: "{ logs(where: { data: { page: 2 } }) { id } }",
    }],
    "a page in a text that holds quotes": [{ query: '{ logs(q: "say \\"page: 1\\"") { id } }' }, {
      query: '{ logs(q: "say \\"page: 2\\"") { id } }',
    }],
    "two names that differ by a comma": [{ query: '{ deals(org: "Quaxe, Inc", page: 1) { id } }' }, {
      query: '{ deals(org: "Quaxe Inc", page: 2) { id } }',
    }],
    "a variable that stands in a filter": [
      { query: "query($s: Int) { logs(filter: { start: $s }) { id } }", variables: { s: 0 } },
      { query: "query($s: Int) { logs(filter: { start: $s }) { id } }", variables: { s: 100 } },
    ],
    "the filter of a collection": [{ collection: "chunks", query: { page: 1 } }, {
      collection: "chunks",
      query: { page: 2 },
    }],
    "an address that is a filter": [{ landing_page: "https://shop.test/list?page=1" }, {
      landing_page: "https://shop.test/list?page=2",
    }],
    "what has no owner, then everything": [{ owner: "" }, { page: 2 }],
    "what has no owner, in another form": [{ owner: null }, { page: 2 }],
    "a person, after everybody": [{}, { from: 101 }],
    "person 300, after everybody": [{ limit: 100 }, { limit: 100, from: 300 }],
    "two people": [{ limit: 100, from: 100 }, { limit: 100, from: 200 }],
    "two people, and the number of the page": [{ from: 0, page: 1 }, { from: 100, page: 1 }],
    "the second record, after the first page": [{}, { start: 1 }],
    "an offset that leaves out one record": [{ limit: 100 }, { limit: 100, offset: 101 }],
    "two queries in one": [
      { query: "(SELECT id FROM a) UNION (SELECT id FROM b LIMIT 100 OFFSET 0)" },
      { query: "(SELECT id FROM a) UNION (SELECT id FROM b LIMIT 100 OFFSET 100)" },
    ],
    // these signs stand in a text or in a name: they start no comment
    ...Object.fromEntries(
      [["'", "'"], ['"', '"'], ["`", "`"], ["[", "]"], ["$$", "$$"], ["q'[Quaxe's ", "]'"]].map(
        ([open, close]) => [
          `the sign of a comment between ${open} and ${close}`,
          ["won", "lost"].map((word, i) => ({
            query: `SELECT * FROM deal WHERE name = ${open}a -- ${word}${close}`,
            page: i + 1,
          })),
        ],
      ),
    ),
    "a text that holds the start of a comment, and a comment that holds the end of one": [
      { query: "SELECT * FROM deal WHERE name = '/*' AND stage = 'won' -- */", page: 1 },
      { query: "SELECT * FROM deal WHERE name = '/*' AND stage = 'lost' -- */", page: 2 },
    ],
    "two tables with the sign of a comment in their names": [
      { query: "SELECT * FROM acme--eu.deals", page: 1 },
      { query: "SELECT * FROM acme--eu.leads", page: 2 },
    ],
    "minus minus 5, in MySQL": [
      { query: "SELECT * FROM deal WHERE amount > 0 --5", page: 1 },
      { query: "SELECT * FROM deal WHERE amount > 0 --9", page: 2 },
    ],
    "two comments that MySQL runs": [
      { query: "SELECT * FROM deal /*! WHERE stage = 3 */", page: 1 },
      { query: "SELECT * FROM deal /*! WHERE stage = 4 */", page: 2 },
    ],
    "the same, at the start": [
      { query: "/*! WITH deal AS (SELECT 3) */ SELECT * FROM deal", page: 1 },
      { query: "/*! WITH deal AS (SELECT 4) */ SELECT * FROM deal", page: 2 },
    ],
    "the same, in MariaDB": [
      { query: "SELECT * FROM deal /*M! WHERE stage = 3 */", page: 1 },
      { query: "/*M! WITH deal AS (SELECT 4) */ SELECT * FROM deal", page: 2 },
    ],
    "the same in MariaDB, at the start": [
      { query: "/*M! WITH deal AS (SELECT 3) */ SELECT * FROM deal", page: 1 },
      { query: "/*M! WITH deal AS (SELECT 4) */ SELECT * FROM deal", page: 2 },
    ],
    "the same in MariaDB, at the end": [
      { query: "SELECT * FROM deal /*M! WHERE stage = 3 */", page: 1 },
      { query: "SELECT * FROM deal /*M! WHERE stage = 4 */", page: 2 },
    ],
    "the deals with no owner, then page 2 of all of them": [{ owner: null, page: 1 }, { page: 2 }],
    "the same, in an object": [{ filter: { owner: null }, offset: 0 }, { filter: {}, offset: 100 }],
    "a count that is a filter, with an offset": [{ count: 5, offset: 0 }, { count: 10, offset: 100 }],
    "two tools at once, and one of them changes": [
      { tools: [{ name: "deals", arguments: { page: 1 } }, { name: "notes" }] },
      { tools: [{ name: "deals", arguments: { page: 2 } }, { name: "calls" }] },
    ],
    // records 51 to 100 would be missing
    "page 2 of 100 records, after page 1 of 50": [{ page: 1, per_page: 50 }, { page: 2, per_page: 100 }],
    "page 2 of 70 records, after a page of 100": [{}, { page: 2, per_page: 70 }],
    "page 2 with no size, after page 1 of 70": [{ page: 1, per_page: 70 }, { page: 2 }],
    "a question that only looks like a query": [{ q: "query speed page: 1" }, { q: "query speed page: 2" }],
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
    // the link of the next page holds a filter too
    "a page with the id of the owner": [{ limit: 100 }, { limit: 100, page_id: "P-4711" }, {
      next: "https://api.example/x?owner=P-4711&cursor=tok-1",
    }],
    // the name of another page is not a mark
    "a page asked by its name": [{}, { page: "pricing" }, { next_page: "pricing" }],
    "the next page of a guide": [{ page: "/guide/start" }, { page: "/guide/install" }, {
      next_page: "/guide/install",
    }],
    "what the last record holds, and its id is the cursor": [{}, { page_id: String(list[99].id) }, {
      next_cursor: String(list[99].id),
    }],
    "a small number in an argument that only has the name of a page in it": [{}, { min_pages: 2 }, {
      next_page: 2,
    }],
    "the same for an offset": [{}, { linked_person_id: 100 }, { next_start: 100 }],
    "a person, and the source gave a cursor": [{}, { from: 100 }, { next_cursor: "tok-1" }],
    "a person, after a list that ends": [{}, { from: 100 }, { has_more: false }],
    "what comes after the last record, when the list ends there": [{}, { after: String(list[99].id) }, {
      has_more: false,
    }],
    "a mark, beside a filter that has the name of a page": [
      { filter: { page: 1 } },
      { filter: { page: 2 }, cursor: "tok-1" },
      { next_cursor: "tok-1" },
    ],
    "the same in a filter": [{}, { filter: { page: 2 } }, { next_page: 2 }],
    "page 2 of 70 records, and the source said 2": [{}, { page: 2, page_size: 70 }, { next_page: 2 }],
    "a date that stands in the link of the next page too": [
      { after: "2026-03-01" },
      { after: "2026-03-01", before: "2026-03-01" },
      { next: "https://a.test/deals?after=2026-03-01&page=2" },
    ],
    "the link of the next page with another question": [{ q: "x" }, {
      q: "y",
      next_url: "https://a.test/deals?page=2",
    }, { next: "https://a.test/deals?page=2" }],
    // in Laravel, such a link can lose what the call asked: it then leads to the records of another question
    "a link with a page number, and without the filter": [{ url: "https://a.test/deals?stage=won" }, {
      url: "https://a.test/deals?page=2",
    }, { next_page_url: "https://a.test/deals?page=2" }],
    "the same, in another argument": [{ stage: "won" }, { next_page_url: "https://a.test/deals?page=2" }, {
      next_page_url: "https://a.test/deals?page=2",
    }],
    "the same, where the filter is a number": [{ owner: 2 }, { next_url: "https://a.test/deals?page=2" }, {
      next_url: "https://a.test/deals?page=2",
    }],
    ...Object.fromEntries(
      [
        ["in an argument with another name", { stage: "won" }, "next_page", "page=2"],
        ["in the argument of a cursor", { stage: "won" }, "cursor", "page=2"],
        ["with a name of its own for the page", { stage: "won" }, "next_url", "p=2"],
        ["the same, beside a size", { stage: "won" }, "next_url", "per_page=100&p=2"],
        ["the same, beside a word", { stage: "won" }, "next_url", "from=web&p=2"],
        ["with one filter of two that are true", { open: true, mine: true }, "next_url", "open=true&page=2"],
        ["with one filter of two words", { stage: "won", kind: "b2b" }, "next_url", "stage=won&page=2"],
        ["with one word of two", { labels: ["bug", "ui"] }, "next_url", "labels=bug&page=2"],
        ["with the number in a name that is another one", { owner: 7 }, "next_url", "floor=7&page=2"],
      ].map(([name, first, place, query]) => {
        const next = `https://a.test/deals?${query}`;
        return [`a link that left out a filter, ${name}`, [first, { [place]: next }, { next }]];
      }),
    ),
    "a link with a page number, and without the size": [{ stage: "won", limit: 100 }, {
      url: "https://a.test/deals?stage=won&page=2",
    }, { next: "https://a.test/deals?stage=won&page=2" }],
    // some sources read a cursor as a place only: without its filter, it gives the records of another question
    "a cursor without the question": [{ q: "x" }, { cursor: "tok-1" }, { next_cursor: "tok-1" }],
    "the same, for a filter with the name of a page": [{ filter: { page: 1 } }, { cursor: "tok-1" }, {
      next_cursor: "tok-1",
    }],
    "a cursor without the number of the page": [{ page: 3 }, { cursor: "tok-1" }, { next_cursor: "tok-1" }],
    "a cursor with another year": [{ year: 2025 }, { year: 2026, cursor: "tok-1" }, { next_cursor: "tok-1" }],
    "a cursor, two pages later": [{ page: 1 }, { page: 3, cursor: "tok-1" }, { next_cursor: "tok-1" }],
    "a cursor with another question": [{ q: "x" }, { q: "y", cursor: "tok-1" }, { next_cursor: "tok-1" }],
    "a cursor with another date": [{ after: "2026-01-01" }, { after: "2026-02-01", cursor: "tok-1" }, {
      next_cursor: "tok-1",
    }],
    "a query with two lists that have a cursor each": [
      { query: '{ a(after: "t1") { b(after: "t1") { id } } }' },
      { query: '{ a(after: "t2") { b(after: "t1") { id } } }' },
      { next_cursor: "t2" },
    ],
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
  // an id that is a text, and the source gives it as its cursor too
  const data = fresh(), rows = list.slice(0, 100).map((deal) => ({ ...deal, id: `m_${deal.id}` }));
  const first = await post(data, TOOL, {}, JSON.stringify({ rows, next_cursor: rows[99].id }));
  const held = await post(
    data,
    TOOL,
    { page_id: rows[99].id },
    JSON.stringify({ rows: list.slice(100, 200) }),
  );
  ok(!sameTable(first, held), "what a record holds went into the table of that record");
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

test("two searches get the same mark: each next page joins its own search", async () => {
  const at = "https://a.test/deals", link = `${at}?page=2`;
  const cases = { // what the two searches ask, what a next page adds, and what the source says around each page
    "two dates": [{ from: "2026-01-01" }, { from: "2026-06-01" }, { page: 2 }, { next_page: 2 }],
    "two months": [
      { after: "2026-01-01", before: "2026-02-01" },
      { after: "2026-02-01", before: "2026-03-01" },
      { offset: 100 },
      { next_offset: 100 },
    ],
    "two people": [{ from: "quaxe@a.test" }, { from: "klemau@a.test" }, { offset: 100 }, {
      next_offset: 100,
    }],
    "two years": [{ from: 2025 }, { from: 2026 }, { cursor: "0:100:0" }, { next_cursor: "0:100:0" }],
    "two sizes of a shoe": [{ size: 42 }, { size: 43 }, { page: 2 }, { next_page: 2 }],
    "two accounts": [{ account: "a", path: at }, { account: "b", path: at }, { path: link }, { next: link }],
    "two bodies": [{ url: at, body: { stage: "won" } }, { url: at, body: { stage: "lost" } }, {
      url: link,
    }, { next: link }],
    "two searches by a variable": [
      ...["2026-01-01", "2026-06-01"].map((since) => ({
        query: "query($since: Date, $c: String) { deals(created: { after: $since }, after: $c) { id } }",
        variables: { since },
      })),
      { variables: { c: "tok-1" } },
      { pageInfo: { hasNextPage: true, endCursor: "tok-1" } },
    ],
  };
  for (const [name, [one, two, next, around]] of Object.entries(cases)) {
    const nextOf = (args) => ({
      ...args,
      ...next,
      ...(next.variables && { variables: { ...args.variables, ...next.variables } }),
    });
    const cards = await cardsOf([one, two, nextOf(two), nextOf(one)], (i) => i < 2 ? around : {});
    const [a, b, nextB, nextA] = cards.map(tableOf);
    same([name, a === b, nextA === a, nextB === b], [name, false, true, true]);
  }
  // Nothing says which search the link alone goes on with.
  const next = `${at}?cursor=tok-1`, calls = [{ q: "x" }, { q: "y" }, { next_url: next }];
  const [a, b, alone] = (await cardsOf(calls, () => ({ next }))).map(tableOf);
  ok(alone !== a && alone !== b, "a link that two searches got went into the table of one of them");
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
  const query = "query($c: String) { deals(after: $c) { id } }";
  await together(
    "a cursor in a variable with a name of its own",
    [{ query, variables: {} }, { query, variables: { c: "tok-1" } }],
    () => ({ endCursor: "tok-1" }),
  );
  await together(
    "a cursor in the text of a query",
    [{ query: "{ deals { id } }" }, { query: '{ deals(after: "tok-1") { id } }' }, {
      query: '{ deals( after:"tok-2" ) {id} }',
    }],
    (i) => ({ endCursor: `tok-${i + 1}` }),
  );
  await together(
    "a cursor in an address",
    [{ url: "https://a.test/deals?limit=100" }, { url: "https://a.test/deals?limit=100&cursor=tok-1" }],
    () => ({ next_cursor: "tok-1" }),
  );
  await together(
    "a cursor, and the number of its page",
    [{ size: 100 }, { size: 100, page: 1, pageToken: "tok-1" }, { size: 100, page: 2, pageToken: "tok-2" }],
    (i) => ({ next_page_token: `tok-${i + 1}` }),
  );
  await together(
    "page 2 and its cursor, after a first call with no number",
    [{ size: 100 }, { size: 100, page: 2, pageToken: "tok-1" }],
    () => ({ next_page_token: "tok-1" }),
  );
  await together(
    "a cursor in the place of page 1",
    [{ limit: 100, page: 1 }, { limit: 100, cursor: "tok-1" }],
    () => ({ next_cursor: "tok-1" }),
  );
  const wiki = { cmcontinue: "page|4a4f|100", continue: "-||" };
  await together("the two marks of a wiki", [{ cmlimit: 100 }, { cmlimit: 100, ...wiki }], () => ({
    continue: wiki,
  }));
  // the link of the next page holds its whole question
  const link = "https://a.test/deals?q=x&sort=id&cursor=tok-1";
  await together("the link alone", [{ q: "x" }, { next_url: link }], () => ({ next: link }));
  await together(
    "the link in place of the address",
    [{ url: "https://a.test/deals?q=x" }, { url: link }],
    () => ({ next: link }),
  );
  const numbered = "https://a.test/v1/deals?filter[stage]=won&per_page=100&page=2";
  await together(
    "a link with a page number that says all that the call asked",
    [{ list: "deals", stage: "won", limit: 100, page: 1, owner: null, cursor: "" }, { next_url: numbered }],
    () => ({ next: numbered }),
  );
  const linked = { // the first call, and the link
    "a link that names the path of the first call": [
      { path: "/v1/deals?stage=won" },
      "https://a.test/v1/deals?stage=won&page=2",
    ],
    "a link with two words in one parameter": [
      { labels: ["bug", "ui"], state: "open" },
      "https://a.test/issues?labels=bug,ui&state=open&page=2",
    ],
    "a link with a word under another name, and a number under its name": [
      { query: "x", owner: 7 },
      "https://a.test/deals?q=x&filter[owner]=7&page=2",
    ],
    "a link with a cursor, and a number that is no page": [
      { q: "x" },
      "https://a.test/deals?v=2&cursor=bmVzdA",
    ],
    "a link with a number as its cursor": [{ q: "x" }, "https://a.test/v1.0/messages?$skiptoken=10447"],
    "a link with a size, and a mark under a name that says nothing": [
      { q: "x" },
      "https://a.test/deals?limit=100&k=eyJpZCI6MTAwfQ",
    ],
  };
  for (const [name, [first, next]] of Object.entries(linked)) {
    await together(name, [first, { next_url: next }], () => ({ next }));
  }
  await together(
    "a scroll, which gives one mark for all its pages",
    [{ limit: 100 }, { limit: 100, scroll_param: "s-1" }, { limit: 100, scroll_param: "s-1" }],
    () => ({ scroll_param: "s-1" }),
  );
  await together(
    "the link of Salesforce",
    [{ q: "SELECT Id FROM Deal" }, { nextRecordsUrl: "/query/01g-100" }],
    () => ({ nextRecordsUrl: "/query/01g-100" }),
  );
  await together(
    "the cursor of Zendesk",
    [{ "page[size]": 100 }, { "page[size]": 100, "page[after]": "eyJvIjoi" }],
    () => ({ meta: { has_more: true, after_cursor: "eyJvIjoi" } }),
  );
  await together(
    "a cursor that stands in the link of the next page",
    [{ top: 100 }, { top: 100, skiptoken: "10447" }],
    () => ({ "@odata.nextLink": "https://graph.example/v1.0/messages?$top=100&$skiptoken=10447" }),
  );
  await together("the id of the last record as a cursor", [
    { limit: 100 },
    { limit: 100, starting_after: String(list[99].id) },
    { limit: 100, starting_after: String(list[199].id) },
  ]);
  await together("the same, with a name of Shopify", [
    { limit: 100 },
    { limit: 100, since_id: String(list[99].id) },
  ]);
  await together(
    "the id of the last record as the token of a page",
    [{}, { page_token: String(list[99].id) }],
    () => ({ next_page_token: String(list[99].id) }),
  );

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
    "page numbers, beside a cursor that is null": [{ page: 1, cursor: null }, { page: 2 }],
    "page numbers, and then the size that came": [{}, { page: 2, per_page: 100 }, { page: 3, per_page: 100 }],
    "records counted from 1": [{ count: 100, startIndex: 1 }, { count: 100, startIndex: 101 }],
    "the same, after a first call with no number": [{ count: 100 }, { count: 100, startIndex: 101 }, {
      count: 100,
      startIndex: 201,
    }],
    "page numbers from 0, with records that start at id 1": [{}, { page: 1 }, { page: 2 }],
    "offsets": [{ limit: 100 }, { limit: 100, offset: 100 }, { limit: 100, offset: 200 }],
    "offsets and a new page size": [{ limit: 100 }, { limit: 50, offset: 100 }],
    "fewer records than the call asked for": [{ limit: 1000 }, { limit: 1000, offset: 100 }, {
      limit: 1000,
      offset: 200,
    }],
    "a size in a filter, beside the limit": [{ filter: { size: 30 }, limit: 1000 }, {
      filter: { size: 30 },
      limit: 1000,
      offset: 1000,
    }],
    "a count that is a filter, beside the limit": [{ count: 30, limit: 100 }, {
      count: 30,
      limit: 100,
      offset: 200,
    }],
    "offsets, and the size of a shoe": [{ size: 42, count: 100 }, { size: 42, count: 100, offset: 100 }],
    "offsets, and a size in a filter": [
      { collection: "shoes", query: { size: 42 }, skip: 0 },
      { collection: "shoes", query: { size: 42 }, skip: 100 },
    ],
    "records from 0": [{ size: 100, from: 0 }, { size: 100, from: 200 }, { size: 100, from: 100 }],
    "records from 100, after a first call with no number": [{ size: 100 }, { size: 100, from: 100 }, {
      size: 100,
      from: 200,
    }],
    "records from 0, beside two dates": [{ start: 0, start_date: "2026-01-01", end_date: "2026-12-31" }, {
      start: 100,
      start_date: "2026-01-01",
      end_date: "2026-12-31",
    }],
    "in the body of a search": [{ index: "deals", query_body: { from: 0, size: 100 } }, {
      index: "deals",
      query_body: { from: 100, size: 100 },
    }],
    "a page object": [{ page: { number: 1, size: 100 } }, { page: { number: 2, size: 100 } }],
    "one value as a number, then as a text": [{ owner: 7, page: 1 }, { owner: "7", page: 2 }],
    "in an object that holds the arguments": [{ params: { limit: 100 } }, {
      params: { limit: 100, offset: 100 },
    }],
    "deep in two of them": [{ body: { paging: { page: 1 } } }, { body: { paging: { page: 2 } } }],
    "in the one tool that a gateway runs": [{ tools: [{ name: "deals", arguments: { page: 1 } }] }, {
      tools: [{ name: "deals", arguments: { page: 2 } }],
    }],
    "in an object that is a text": [{ params: '{"page":1}' }, { params: '{"page":2}' }],
    "in the variables of a query": [{ query: "q", variables: { offset: 0 } }, {
      query: "q",
      variables: { offset: 100 },
    }],
    "in the text of a query": [{ query: "{ deals(limit: 100) { id } }" }, {
      query: "{ deals(limit: 100, offset: 100) { id } }",
    }],
    "in the text of a query, after a bracket in a text": [
      { query: '{ deals(tags: ["a)"], page: 1) { id } }' },
      { query: '{ deals(tags: ["a)"], page: 2) { id } }' },
    ],
    "in the text of a query with a comment": [{ query: "# all of them\nquery { deals(page: 1) { id } }" }, {
      query: "# all of them\nquery { deals(page: 2) { id } }",
    }],
    "in an address with words of its own": [{ url: "/deals?text=x&sign=y" }, {
      url: "/deals?text=x&sign=y&page=2",
    }],
    "in an object in the text of a query": [{ query: "{ deals(pagination: { page: 1 }) { id } }" }, {
      query: "{ deals(pagination: { page: 2 }) { id } }",
    }],
    "in an address": [{ url: "https://a.test/deals?limit=100" }, {
      url: "https://a.test/deals?limit=100&page=2",
    }],
    "in a path": [{ path: "/deals?start=0" }, { path: "/deals?start=100" }, { path: "/deals?start=200" }],
    "an offset in a query": [
      { query: "SELECT Id FROM Deal LIMIT 100" },
      { query: "SELECT Id FROM Deal LIMIT 100 OFFSET 100" },
    ],
    "a query that says its page in a comment": [
      { query: "-- page 1\nSELECT Id FROM Deal LIMIT 100 OFFSET 0" },
      { query: "/* page 2 */ SELECT Id FROM Deal LIMIT 100 OFFSET 100 -- the next ones" },
    ],
    "the same, where both stand at the end": [
      { query: "SELECT Id FROM Deal LIMIT 100 /* page 1 */" },
      { query: "SELECT Id FROM Deal LIMIT 100 OFFSET 100 /* page 2 */;" },
    ],
    "the same, for a name that holds the sign of a comment": [
      { query: "SELECT * FROM `acme--eu.deals` ORDER BY id LIMIT 100 -- page 1" },
      { query: "SELECT * FROM `acme--eu.deals` ORDER BY id LIMIT 100 OFFSET 100 -- page 2" },
    ],
    "a query in brackets": [{ query: "(SELECT Id FROM Deal) LIMIT 100" }, {
      query: "(SELECT Id FROM Deal) LIMIT 100 OFFSET 100",
    }],
    "a query in brackets, with its page": [
      { query: "(SELECT lower(Id) FROM Deal LIMIT 100 OFFSET 0)" },
      { query: "(SELECT lower(Id) FROM Deal LIMIT 100 OFFSET 100);" },
    ],
    "what has no owner": [{ owner: "", page: 1 }, { owner: "", page: 2 }],
    "a cursor that is empty on the first page": [{ cursor: "", page: 1 }, { page: 2 }],
    "a query with LIMIT offset, count": [
      query("LIMIT 0, 100"),
      query("LIMIT 100, 100"),
      query("LIMIT 200, 100"),
    ],
    "a query with OFFSET FETCH": [
      query("ORDER BY id OFFSET 0 ROWS FETCH NEXT 100 ROWS ONLY"),
      query("ORDER BY id OFFSET 100 ROWS FETCH NEXT 100 ROWS ONLY"),
    ],
    "a query of QuickBooks, which counts from 1": [
      query("STARTPOSITION 1 MAXRESULTS 100"),
      query("STARTPOSITION 101 MAXRESULTS 100"),
    ],
    "the same, after a first call with no number, in QuickBooks": [
      query("MAXRESULTS 100"),
      query("STARTPOSITION 101 MAXRESULTS 100"),
    ],
    "a query that starts with WITH": [withQuery("LIMIT 100"), withQuery("LIMIT 100 OFFSET 100")],
  };
  for (const [name, calls] of Object.entries(searches)) await together(name, calls);
  await together(
    "the number is also a mark",
    searches["records from 0"].slice(0, 1).concat({ size: 100, from: 100 }),
    () => ({
      next_from: 100,
    }),
  );
});

test("arguments with a strange form: the hook still gives a card", async () => {
  const open = '"'.repeat(3001), long = `{ deals(q: "${'\\\\"'.repeat(20_000)}`;
  for (
    const query of [
      { toString: "x" },
      "{ logs(start: 09:00, page: 01) { id } }",
      '{ deals(after: "a\\"b") { id } }',
      `{ deals(${open}) }`,
      `{ deals(${'"\\'.repeat(30_000)}`,
      long,
      `SELECT 1 /*${"/*".repeat(50_000)}`,
      `SELECT 1 ${"-- ".repeat(30_000)}'`,
      `SELECT '${"'".repeat(50_001)}`,
      "-- only a comment",
    ]
  ) {
    const before = performance.now(), [card] = await cardsOf([{ query, page: 1 }]);
    ok(
      card && performance.now() - before < 2000,
      `no card, or too slow: ${JSON.stringify(query).slice(0, 60)}`,
    );
  }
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

test("the last id is the cursor, and some pages are shorter: nothing is missing", async () => {
  for (const limit of [50, 100]) { // Claude asks for fewer, or the source gives fewer
    await withServer(async ({ send, look }) => {
      let card, last;
      for (const [from, to] of [[0, 100], [100, 150], [150, 200], [200, 230]]) {
        const rows = list.slice(from, to).map((deal) => ({ ...deal, id: deal.id + 5000 }));
        card = await send({ limit: from ? limit : 100, after: last }, JSON.stringify(rows));
        last = rows.at(-1).id;
      }
      const answer = await look(card);
      same([limit, value(answer)], [limit, 230]);
      lacks(answer, "MISSING", "FIRST PAGE");
    });
  }
});
