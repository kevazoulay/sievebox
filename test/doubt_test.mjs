// What sievebox says before Claude trusts a number: is the list complete, is a page missing, is it old?
import { has, lacks, makeOlder, ok, same, sameTable, test, value, withServer } from "./lib.mjs";
import { bare, list, page, records } from "./data.mjs";

const SOURCE_HAS_MORE = "NOT COMPLETE: the source has more";

/** The answer of a script that counts the records: their number, and no doubt about it. */
function isWhole(answer, n) {
  same(value(answer), n);
  lacks(answer, "NOT COMPLETE", "MISSING", "TWO CALLS");
}

// ---------------------------------------------------------------- the end of the list

test("a short last page joins the table. An empty page ends the list, but not when it holds an error", () =>
  withServer(async ({ send, look }) => {
    const rows = list.slice(0, 203);
    const part = (from, next_cursor, more) =>
      JSON.stringify({ data: rows.slice(from, from + 100), paging: { next_cursor }, ...more });
    const card = await send({ limit: 100 }, part(0, "cur100"));
    await send({ limit: 100, cursor: "cur100" }, part(100, "cur200"));
    has(await look(card), SOURCE_HAS_MORE);
    const last = await send({ limit: 100, cursor: "cur200" }, part(200, "cur203"));
    ok(sameTable(card, last));
    has(last, "3 more records in table");

    const end = { limit: 100, cursor: "cur203" };
    // Claude reads the error
    same(await send(end, part(203, null, { error: "Quota used: wait a minute" })), null);
    has(await look(card), "NOT COMPLETE");
    same(await send(end, part(203, null)), null);
    const answer = await look(card);
    isWhole(answer, 203);
    has(answer, "203 records from 4 calls");
  }));

test("the newest page says if the list goes on", () =>
  withServer(async ({ send, look }) => {
    const tool = "mcp__hub__list";
    const part = (from, around) => JSON.stringify({ results: list.slice(from, from + 100), ...around });
    const next = (after) => ({
      paging: { next: { after, link: `https://api.example/deals?after=${after}` } },
    });
    const first = await send({}, part(0, next("100")), tool);
    has(first, '"paging.next.after":"100"', '"paging.next.link":"https://api.example/deals?after=100"');
    await send({ after: "100" }, part(100, next("200")), tool);
    has(await look(first), SOURCE_HAS_MORE);
    const last = await send({ after: "200" }, part(200), tool); // this source says nothing on its last page
    lacks(last, "More pages exist", "NOT COMPLETE");
    isWhole(await look(first), 300);
  }));

test("an empty page far after the last records does not end the list", () =>
  withServer(async ({ send, look }) => {
    const card = await send({ limit: 100 }, bare(0, 100, { has_more: true }));
    await send({ limit: 100, offset: 100 }, bare(100, 200, { has_more: true }));
    same(await send({ limit: 100, offset: 1000 }, JSON.stringify({ data: [], has_more: false })), null);
    has(await look(card), `200 records from 3 calls, ${SOURCE_HAS_MORE}`);
  }));

test("has_more: true wins over a total that is reached: a total can be a cap", () =>
  withServer(async ({ send, look }) => {
    const around = { total: 200, has_more: true };
    const card = await send({ limit: 100 }, bare(0, 100, around));
    await send({ limit: 100, offset: 100 }, bare(100, 200, around));
    has(await look(card), SOURCE_HAS_MORE);
  }));

test("a page in the middle that says nothing does not end the list", () =>
  withServer(async ({ send, look }) => {
    const card = await send({}, bare(0, 100, { next_cursor: "c1" }));
    await send({ cursor: "c1" }, bare(100, 200, { next: "c2" }));
    await send({ cursor: "c2" }, bare(200, 300, { next_cursor: "c3" }));
    has(await look(card), `300 records from 3 calls, ${SOURCE_HAS_MORE}`);
  }));

// ---------------------------------------------------------------- a page that is missing

test("a page that is missing is announced", async () => {
  const pageFrom = (first) => (p) => ({ page: p + first });
  const offset = (p) => ({ offset: p * 100, limit: 100 });
  const orNone = (argsOf) => (p) => p ? argsOf(p) : {}; // the first call has no number
  const start = orNone((p) => ({ start: p * 100 }));
  const cases = [ // the arguments of a page, the pages in the order of the calls, what the note says
    ["pages 1 2 3", pageFrom(1), [0, 1, 2], "fine"],
    ["pages 0 1 2", pageFrom(0), [0, 1, 2], "fine"],
    ["pages 1 2 4", pageFrom(1), [0, 1, 3], "hole"],
    ["pages 2 3 4", pageFrom(1), [1, 2, 3], "no start"],
    ["pages in another order", pageFrom(1), [2, 0, 1], "fine"],
    ["offsets 0 100 200", offset, [0, 1, 2], "fine"],
    ["offsets 0 100 300", offset, [0, 1, 3], "hole"],
    ["offsets 0 200 400 for pages of 100", offset, [0, 2, 4], "hole"],
    ["offsets 0 and 200 only", offset, [0, 2], "hole"],
    ["offsets 100 200", offset, [1, 2], "no start"],
    ["no number, then 100 200", start, [0, 1, 2], "fine"],
    ["no number, then 200 300", start, [0, 2, 3], "hole"],
    ["no number, then pages 2 3", orNone(pageFrom(1)), [0, 1, 2], "fine"],
    ["no number, then pages 3 4", orNone(pageFrom(1)), [0, 2, 3], "hole"],
    // the first record has the id 1, and page 1 is not that record
    ["no number, then pages 1 2", orNone(pageFrom(0)), [0, 1, 2], "fine"],
    ["one slice far in the list", (p) => ({ offset: p * 100 }), [5], "no start"],
    ["a cursor that this table did not give", (p) => ({ cursor: `tok-${p}` }), [3], "no start"],
    ["a range is not a later page", (p) => ({ from: p * 100, to: p * 100 + 100 }), [5], "fine"],
  ];
  for (const [name, argsOf, pages, expected] of cases) {
    await withServer(async ({ send, look }) => {
      let card;
      for (const p of pages) card = await send(argsOf(p), bare(p * 100, p * 100 + 100));
      const note = await look(card);
      let said = "fine";
      if (note.includes("A PAGE IS MISSING")) said = "hole";
      else if (note.includes("THE FIRST PAGE IS NOT")) said = "no start";
      same([name, said], [name, expected]);
    });
  }
});

test("a table that starts in the middle, with a cursor in `after`: it says so, and the next pages join it", () =>
  withServer(async ({ send, look }) => {
    const LATE = "This call asks for a later page. The pages before it are not in this table.";
    const first = await send({ after: "cus_QZ100" }, bare(100, 200, { next_cursor: "cus_QZ200" }));
    has(first, LATE);
    ok(sameTable(first, await send({ after: "cus_QZ200" }, bare(200, 300))));
    has(await look(first), "200 records from 2 calls, THE FIRST PAGE IS NOT IN THIS TABLE");
    for (const filter of ["2026-01-01", "yesterday", "10:00"]) { // a filter, not a later page
      await withServer(async (other) =>
        lacks(await other.send({ after: filter }, bare(0, 100)), "later page")
      );
    }
  }));

test("a later page that is not a page of its table is left alone", () =>
  withServer(async ({ send, look }) => {
    const card = await send({}, bare(0, 100, { next_cursor: "c1" }));
    const errors = [{ code: 429, text: "x".repeat(60) }, { code: 500, text: "y".repeat(60) }];
    same(await send({ cursor: "c1" }, JSON.stringify({ errors })), null); // its list is not at the same place
    ok((await look(card)).startsWith("100\n(read list-deals-"), "an error list became records of the table");
  }));

// ---------------------------------------------------------------- a page that comes again

const MINUTE = 6e4;
/** The first three pages of the list, by cursor. Then all of them become this much older. */
async function threePages({ data, send }, age) {
  const card = await send({ limit: 100 }, page(0, 100));
  for (const from of [100, 200]) await send({ limit: 100, cursor: `cur${from}` }, page(from, from + 100));
  makeOlder(data, card, age);
  return card;
}

test("the same call again takes the place of its first result", () =>
  withServer(async ({ send, look }) => {
    const card = await send({ limit: 100 }, page(0, 100));
    await send({ limit: 100, cursor: "cur100" }, page(100, 200));
    const again = await send({ limit: 100 }, page(0, 100));
    ok(sameTable(card, again));
    has(again, ": the same call again, so they take the place of its first result. 2 calls so far.");
    lacks(again, "more records");
    const answer = await look(card, "result = [rows.length, rows[0].id, rows[199].id]");
    same(value(answer), [200, 1, 200]); // the first page is still the first page
    lacks(answer, "TWO CALLS", "ago");
  }));

test("the search starts again later: the pages of the first run go", () =>
  withServer(async (server) => {
    const { send, look } = server, card = await threePages(server, 5 * MINUTE);
    const now = list.slice(0, 150); // the source has 150 records now
    has(
      await send({ limit: 100 }, page(0, 100, now)),
      "The search starts again from its first page: 2 older pages left the table. Get the next pages again.",
      "1 calls so far",
    );
    await send({ limit: 100, cursor: "cur100" }, page(100, 150, now));
    const answer = await look(card);
    isWhole(answer, 150);
    has(answer, "150 records from 2 calls");
  }));

test("the search starts again eight times at once: each call gets its card, and the old pages go once", () =>
  withServer(async (server) => {
    const { send, look } = server, card = await threePages(server, 5 * MINUTE);
    const cards = await Promise.all(records(8, () => send({ limit: 100 }, page(0, 100))));
    ok(cards.every(Boolean), "a call was left alone");
    ok(sameTable(card, ...cards));
    same(value(await look(card)), 100);
  }));

test("the first page comes again with other records: the source changed, and the other pages go at once", () =>
  withServer(async (server) => {
    const { send, look } = server, card = await threePages(server, MINUTE / 6);
    has(await send({ limit: 100 }, page(0, 100)), "3 calls so far"); // the same records: nothing goes
    const now = list.slice(1, 201); // one record left the source
    has(
      await send({ limit: 100 }, page(0, 100, now)),
      "The search starts again from its first page: 2 older pages left the table.",
    );
    await send({ limit: 100, cursor: "cur100" }, page(100, 200, now));
    const answer = await look(card);
    isWhole(answer, 200);
    has(answer, "200 records from 2 calls");
  }));

test("a page comes again and now says the end: the pages after it go", () =>
  withServer(async (server) => {
    const { send, look } = server, card = await threePages(server, MINUTE / 3);
    has(await send({ limit: 100 }, page(0, 100)), "3 calls so far"); // the first page is the same
    has( // the same records, but the source ends here now
      await send({ limit: 100, cursor: "cur100" }, page(100, 200, list.slice(0, 200))),
      "This page changed at the source: 1 page after it left the table.",
    );
    const answer = await look(card);
    isWhole(answer, 200);
    has(answer, "200 records from 2 calls");
  }));

test("a page comes again with a smaller total: the pages after it go", () =>
  withServer(async ({ data, send, look }) => {
    const sendPage = (p, total) =>
      send({ limit: 100, ...(p ? { offset: p * 100 } : {}) }, bare(p * 100, p * 100 + 100, { total }));
    const card = await sendPage(0, 300);
    for (const p of [1, 2]) await sendPage(p, 300);
    makeOlder(data, card, MINUTE / 3);
    has(await sendPage(1, 200), "This page changed at the source: 1 page after it left the table.");
    const answer = await look(card);
    isWhole(answer, 200);
    has(answer, "200 records from 2 calls");
  }));

test("an old table says its age", () =>
  withServer(async ({ data, send, look }) => {
    const card = await send({}, page(0, 100));
    makeOlder(data, card, 180 * MINUTE);
    has(await look(card), "saved 3 hours ago: call the connector again if the data can change");
  }));

// ---------------------------------------------------------------- the signs of the sources

test("the signs of 'more' that sources use", () =>
  withServer(async ({ send, look }) => {
    const pagination = (more) => ({ additional_data: { pagination: { start: 0, limit: 100, ...more } } });
    const cases = [ // what stands around the records, and if the card and the note say NOT COMPLETE
      ["pipedrive_v1", pagination({ more_items_in_collection: true, next_start: 100 }), true],
      ["pipedrive_v1_end", pagination({ more_items_in_collection: false }), false],
      ["airtable", { offset: "itrAbc/recDef" }, true],
      ["links", { links: { next: "https://api.example/x?page=2" } }, true],
      ["links_end", { links: { next: null } }, false],
      ["next_url", { next: "https://api.example/x?page=2" }, true],
      ["next_page_uri", { next_page_uri: "/x?page=2" }, true],
      ["next_uri", { pagination: { next_uri: "/x?page=2" } }, true],
      ["next_href", { next_href: "https://api.example/x?page=2" }, true],
      ["continue", { metadata: { continue: "k2" } }, true],
      ["continue_in_a_wiki", { continue: { cmcontinue: "p|2", continue: "-||" } }, true],
      ["odata", { __next: "https://api.example/x?page=2" }, true],
      ["cursor", { cursor: "c2" }, true],
      ["cursor_end", { cursor: null }, false],
      ["bookmark", { bookmark: "b2" }, true],
      ["page_token", { pageToken: "t2" }, true],
      ["continuation_token", { continuationToken: "t2" }, true],
      ["more_topics_url", { topics: { more_topics_url: "/latest?page=1" } }, true],
      ["a_cursor_after_the_end", { cursor: "c2", has_more: false }, false],
      ["the_cursor_of_this_page", { cursor: "c2", next_cursor: null }, false],
      ["graphql", { pageInfo: { hasNextPage: true, endCursor: "Y3Vyc29y" } }, true],
      ["is_last", { isLast: false }, true],
      ["truncated", { IsTruncated: true }, true],
      ["truncated_small", { truncated: true }, true],
      ["more", { more: true }, true],
      ["more_records", { info: { page: 1, more_records: true } }, true],
      ["more_pages", { page_context: { page: 1, has_more_page: true } }, true],
      ["more_items", { hasMoreItems: true }, true],
      ["more_results", { more_results: true }, true],
      ["a_name_with_a_hyphen", { "has-more": true }, true],
      ["last", { last: false }, true],
      ["last_end", { last: true }, false],
      ["last_with_a_link", { last: true, next: "https://api.example/x?page=2" }, true], // the last of what?
      ["last_page_with_a_link", { is_last_page: true, next: "https://api.example/x?page=2" }, false],
      ["end_with_a_cursor", { has_more: false, next_cursor: "c2" }, false],
      ["end_above_a_cursor", { has_more: false, paging: { next_cursor: "c2" } }, false],
      ["end_beside_a_link", { meta: { has_more: false }, links: { next: "https://api.example/2" } }, false],
      ["end_under_a_bare_cursor", { cursor: "c2", paging: { has_more: false } }, false],
      // the end of the values of a filter
      ["end_of_something_else", { next_cursor: "c2", facets: { brand: { has_more: false } } }, true],
      ["end_of_it_beside_a_number", { next_page: 2, facets: { brand: { has_more: false } } }, true],
      ["might_have_more", { mightHaveMore: false, next_cursor: "c2" }, false],
      ["end_of_a_stream", { end_of_stream: true, next_page: "https://api.example/x?start=2" }, false],
      ["cut_at_the_end", { has_more: false, truncated: true }, true],
      ["not_cut_but_a_cursor", { truncated: false, next_cursor: "c2" }, true],
      ["a_page_with_all_results_but_a_cursor", { incomplete_results: false, next_cursor: "c2" }, true],
      ["last_page", { last_page: false }, true],
      ["incomplete", { incomplete_results: true }, true],
      ["dynamo", { LastEvaluatedKey: { id: { S: "k1" } } }, true],
      ["page_of_pages", { page: 1, total_pages: 13 }, true],
      ["last_page_of_pages", { page: 13, total_pages: 13 }, false],
      ["page_of_the_last", { meta: { current_page: 1, last_page: 3 } }, true],
      ["page_of_a_total", { page_info: { page: 1, total_page: 3 } }, true],
      ["done_but_a_next_token", { done: true, nextPageToken: "t2" }, true],
      ["the_end_but_a_next_offset", { has_more: false, next_offset: 100 }, false],
      ["done_but_a_next_offset", { done: true, next_offset: 100 }, false],
      ["a_number_offset_says_nothing", { offset: 100, limit: 100 }, false],
      ["also_as_a_text", { offset: "100", limit: "100" }, false],
      ["the_offset_of_a_time_zone", { timezone: { offset: "+01:00" } }, false],
      ["the_size_of_a_page", { paging: { start: 0, count: 200 } }, false],
      ["a_total_beside_that_size", { paging: { count: 200, total: 100 } }, false],
      ["total_of_this_page", { total: 100, has_more: true }, true],
    ];
    for (const [name, around, expected] of cases) {
      const card = await send({}, bare(0, 100, around), `mcp__signs__${name}`);
      const said = [card, await look(card)].map((text) => text.includes("NOT COMPLETE"));
      same([name, ...said], [name, expected, expected]);
    }
  }));

test("a total: one line on the card, and NOT COMPLETE in the note of a script", () =>
  withServer(async ({ send, look }) => {
    const cases = [
      ["count", { count: 1234 }, "1,234"],
      ["rows", { rowCount: 1234 }, "1,234"],
      ["elements", { totalElements: 1234 }, "1,234"],
      ["number", { total_number: 1234 }, "1,234"],
      ["found", { numFound: 1234 }, "1,234"],
      ["rows_of_a_set", { resultSetMetaData: { numRows: 1234 } }, "1,234"],
      ["hits", { nbHits: 1234 }, "1,234"],
      ["results", { "total-results": 1234 }, "1,234"],
      [
        "beside_the_parts_of_an_engine",
        { _shards: { total: 120 }, hits: { total: { value: 1234 } } },
        "1,234",
      ],
      ["beside_an_amount", { total: 5000, currency: "EUR", total_count: 1234 }, "1,234"],
      ["found_from_a_start", { response: { numFound: 1234, start: 0 } }, "1,234"],
      ["text", { meta: { total: "1234" } }, "1,234"],
      ["end_but_a_bigger_total", { has_more: false, total_count: 500 }, "500"],
      // a money fact in another object says nothing about this total
      ["total_far_from_money", { total: 1200, account: { currency: "EUR" } }, "1,200"],
    ];
    for (const [name, around, total] of cases) {
      const card = await send({}, bare(0, 100, around), `mcp__signs__${name}`);
      lacks(card, "NOT COMPLETE");
      has(await look(card), `NOT COMPLETE: the source says ${total} in total`);
    }
    // The total is reached: the list is complete, also when each page gives a next offset.
    const tool = "mcp__signs__reached";
    const first = await send({ limit: 100 }, bare(0, 100, { total: 200, next_offset: 100 }), tool);
    await send({ limit: 100, offset: 100 }, bare(100, 200, { total: 200, next_offset: 200 }), tool);
    const answer = await look(first);
    isWhole(answer, 200);
    has(answer, "200 records from 2 calls");
  }));

test("a total that can be an amount, and a list of exactly its limit: sievebox says that it does not know", () =>
  withServer(async ({ send, look }) => {
    const lines = records(120, (i) => ({ id: i, label: "x".repeat(60), amount: 90 }));
    const invoices = [
      ["sum", { total: 10800, lines }], // the sum of a field
      ["text", { total: 10800, lines: lines.map((line) => ({ ...line, amount: "90.00" })) }],
      ["money", { total: 5000, currency: "EUR", lines }], // a money fact beside it
    ];
    for (const [name, invoice] of invoices) {
      const card = await send({}, JSON.stringify(invoice), `mcp__invoice__${name}`);
      const note = await look(card);
      lacks(card + note, "NOT COMPLETE: the source");
      has(card, "sievebox does not know if it counts records or an amount");
      has(note, "if it counts records, the list is NOT COMPLETE");
    }
    const full = await send({ limit: 100 }, JSON.stringify(list.slice(0, 100)), "mcp__signs__limit");
    has(full, "exactly its limit");
    has(await look(full), "the last call returned exactly its limit: there may be more records");
  }));
