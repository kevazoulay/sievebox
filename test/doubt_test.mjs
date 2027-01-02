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
    // Claude reads the error, or the message
    const said = "Too many requests";
    for (const more of [{ error: said }, { error: { code: 0, message: said } }, { message: said }]) {
      same(await send(end, part(203, null, more)), null);
      has(await look(card), "NOT COMPLETE");
    }
    same(await send(end, part(203, null, { code: 0, message: "No more records" })), null);
    const answer = await look(card);
    isWhole(answer, 203);
    has(answer, "203 records from 4 calls");

    // TikTok gives an "error" in each answer, and Slack a warning. Nothing is wrong, and the list ends here.
    const fine = [
      { error: { code: "ok", message: "", log_id: "a1" } },
      { ok: true, warning: "missing_charset" },
      { errorCode: "0", errorMessage: "정상" },
      { status: "1", message: "OK" },
    ];
    for (const [i, facts] of fine.entries()) {
      const tool = `mcp__videos__list_${i}`, first = await send({}, part(0, "cur100", facts), tool);
      same(await send({ cursor: "cur100" }, part(203, null, facts), tool), null);
      isWhole(await look(first), 100);
    }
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
  const fromOne = (p) => ({ sql: `SELECT * FROM Bill STARTPOSITION ${p * 100 + 1} MAXRESULTS 100` });
  const scim = (p) => ({ count: 100, startIndex: p * 100 + 1 }); // it counts its records from 1
  const scimOrNone = (p) => p ? scim(p) : { count: 100 };
  const ofPerson = (next) => (p) => ({ from: 200, limit: 100, ...(p && next(p)) }); // it can look like an offset
  const pagesOfPerson = ofPerson((p) => ({ page: p + 1 }));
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
    ["a query that counts its records from 1", fromOne, [0, 1, 2], "fine"],
    ["the same, with no first page", fromOne, [1, 2], "no start"],
    ["records from 1", scim, [0, 1, 2], "fine"],
    ["records from 1, with a hole", scim, [0, 2], "hole"],
    ["records from 1, with no first page", scim, [1, 2], "no start"],
    ["no number, then records 101 201", scimOrNone, [0, 1, 2], "fine"],
    ["no number, then records 201", scimOrNone, [0, 2], "hole"],
    [
      "a page in a query with a comment",
      (p) => ({
        query: `-- page ${p}\nSELECT * FROM deal LIMIT 100 OFFSET ${p * 100}`,
      }),
      [1],
      "no start",
    ],
    ..."marker start-marker nextMarker pagination_token page_info resumptionToken continue continuation offset scroll_param"
      .split(" ").map((name) => [
        `a mark in ${name}`,
        (p) => ({ [name]: `itr${p}/rec${p}` }),
        [3],
        "no start",
      ]),
    ["an offset in skipCount", (p) => ({ skipCount: p * 100 }), [3], "no start"],
    ["one slice far in the list", (p) => ({ offset: p * 100 }), [5], "no start"],
    ["a cursor that this table did not give", (p) => ({ cursor: `tok-${p}` }), [3], "no start"],
    ["the same in page[after]", (p) => ({ "page[after]": `tok-${p}` }), [3], "no start"],
    ["a range is not a later page", (p) => ({ from: p * 100, to: p * 100 + 100 }), [5], "fine"],
    ["records from 100, or a person", () => ({ from: 100, limit: 100 }), [1], "no start"],
    ["person 7", () => ({ from: 7, limit: 100 }), [0], "fine"],
    // the search goes on with another argument: it was a person
    ["a person, then page 2", pagesOfPerson, [0, 1], "fine"],
    ["the same, where page 1 comes again", pagesOfPerson, [0, 0, 1], "fine"],
    ["a person, then page 3", pagesOfPerson, [0, 2], "hole"],
    ["a person, then a cursor", ofPerson((p) => ({ cursor: `tok-${p}` })), [0, 1, 2], "fine", (p) => ({
      next_cursor: `tok-${p + 1}`,
    })],
    ["no number, then the page that the source gave", orNone(pageFrom(1)), [0, 1, 2], "fine", (p) => ({
      next_page: p + 2,
    })],
    ["the same, and page 4 comes before page 3", orNone(pageFrom(1)), [0, 1, 3, 2], "fine", (p) => ({
      next_page: p + 2,
    })],
    // 100 records come, and 120 were asked for: the source leaves out some of them
    ["shorter pages", (p) => ({ offset: p * 120, limit: 120 }), [0, 1, 2], "hole"],
    [
      "shorter pages, and the source gives the next offset",
      (p) => ({ offset: p * 120, limit: 120 }),
      [0, 1, 2],
      "fine",
      (p) => ({
        next_offset: (p + 1) * 120,
      }),
    ],
  ];
  for (const [name, argsOf, pages, expected, around = () => ({})] of cases) {
    await withServer(async ({ send, look }) => {
      let card;
      for (const p of pages) card = await send(argsOf(p), bare(p * 100, p * 100 + 100, around(p)));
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

test("records that look the same in two calls: sure with an id, and a doubt without one", async () => {
  const size = (from) => ({ limit: 100, offset: from }), text = "x".repeat(80);
  const payment = (i) => ({ amount: (i % 90) * 10, currency: "EUR", text });
  const line = (i) => ({ id: Math.floor(i / 3), place: i, text });
  const byDay = (i) => ({ id: i % 100, day: Math.floor(i / 100), text });
  const cases = [ // the record number i, the number that the second page starts with, what stands around, the note
    ["the same id and the same values", (i) => ({ id: i, text }), 90, {}, "10 OF THEM COME IN TWO CALLS"],
    ["payments with no id", payment, 100, {}, "50 OF THEM CAN COME TWICE"],
    ["the same, and the source counts all of them", payment, 100, { total: 150 }, null],
    ["a report with one line for each day", byDay, 100, {}, "50 OF THEM CAN COME TWICE"],
    ["a join that the page cuts", line, 100, {}, null],
  ];
  for (const [name, rowOf, second, around, expected] of cases) {
    await withServer(async ({ send, look }) => {
      const part = (from, n) => JSON.stringify({ ...around, rows: records(n, (i) => rowOf(from + i)) });
      const card = await send(size(0), part(0, 100));
      await send(size(100), part(second, 50));
      const note = await look(card), said = /\d+ OF THEM [A-Z ]+/.exec(note)?.[0] ?? null;
      same([name, said], [name, expected]);
      if (around.total) isWhole(note, 150);
    });
  }
});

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

    // In a scroll, the same call gets the next page. The last one is empty.
    const scroll = { scroll_id: "s-1" }, tool = "mcp__search__scroll";
    const first = await send({}, bare(0, 100, { _scroll_id: "s-1" }), tool);
    for (const [from, to] of [[100, 200], [200, 290], [290, 290]]) {
      await send(scroll, bare(from, to, { _scroll_id: "s-1" }), tool);
    }
    const whole = await look(first, "result = [rows.length, rows[289].id]");
    same(value(whole), [290, 290]);
    lacks(whole, "MISSING", "TWO CALLS", "a full page");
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

test("a query that sets its own limit: the source says 'done', and it is done for this slice only", () =>
  withServer(async ({ send, look }) => {
    const queries = [
      "SELECT * FROM deal LIMIT 100",
      "-- the first ones\nSELECT * FROM deal LIMIT 100",
      "SELECT * FROM deal LIMIT 100 -- the first ones",
      "(SELECT * FROM deal) LIMIT 100",
      "SELECT TOP 100 * FROM deal",
      "select distinct top (100) * from deal",
      "SELECT Id FROM Deal LIMIT 100 ALL ROWS",
      "SELECT * FROM deal LIMIT 100 FORMAT JSON",
    ];
    for (const query of queries) {
      const card = await send({ query }, bare(0, 100, { has_more: false }));
      has(await look(card), "100 records from 1 call, the last call returned a full page");
    }
    isWhole(await look(await send({ query: "SELECT * FROM deal" }, bare(0, 100, { has_more: false }))), 100);
  }));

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
      ["next_start_index", { next_start_index: 101 }, true],
      ["next_skip", { paging: { next_skip: 100 } }, true],
      ["next_from", { next_from: "100/2" }, true],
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
      ["more_as_a_text", { has_more: "true" }, true],
      ["end_as_a_text", { has_more: "false", next_cursor: "c2" }, false],
      ["more_as_a_number", { has_next: 1 }, true],
      ["cut_as_a_number", { rows_truncated: 2000 }, true],
      ["records_that_are_left", { count: 100, remaining: 150 }, true],
      ["no_record_that_is_left", { count: 100, remaining: 0 }, false],
      ["questions_that_are_left", { rate: { count: 1, limit: 500, remaining: 499 } }, false],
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
    // The source gives all that it can, and it counts more.
    const both = { total: 1234, totalHits: 100 },
      capped = await send({}, bare(0, 50, both), "mcp__signs__capped");
    await send({ offset: 50 }, bare(50, 100, both), "mcp__signs__capped");
    has(
      await look(capped),
      "the source gives a total of 1,234: if it counts records, the list is NOT COMPLETE",
    );
    // The total is reached: the list is complete, also when each page gives a next offset.
    const tool = "mcp__signs__reached";
    const first = await send({ limit: 100 }, bare(0, 100, { total: 200, next_offset: 100 }), tool);
    await send({ limit: 100, offset: 100 }, bare(100, 200, { total: 200, next_offset: 200 }), tool);
    const answer = await look(first);
    isWhole(answer, 200);
    has(answer, "200 records from 2 calls");
    // but not when it is a minimum: Elasticsearch stops to count at 10,000, and Solr can do the same
    const least = [{ hits: { total: { value: 200, relation: "gte" } } }, {
      numFound: 200,
      numFoundExact: false,
    }];
    for (const [i, around] of least.entries()) {
      const name = `mcp__signs__least_${i}`, card = await send({ limit: 100 }, bare(0, 100, around), name);
      await send({ limit: 100, offset: 100 }, bare(100, 200, around), name);
      has(await look(card), "200 records from 2 calls, the last call returned a full page");
    }
  }));

test("an error beside the records: some of them can be missing, and the card and the note say it", () =>
  withServer(async ({ send, look }) => {
    const cases = [ // what stands beside the records, and if it is an error
      ["graphql", { errors: [{ message: "One part took too long" }] }, true],
      ["one_error", { error: { code: 7 } }, true],
      ["no_success", { success: false }, true],
      ["not_ok", { ok: false }, true],
      ["shards", { _shards: { total: 5, failed: 2 } }, true],
      ["timed_out", { timed_out: true }, true],
      ["a_part_of_the_work", { is_partial: true }, true],
      ["a_time_that_ended", { meta: { status: "timeout" } }, true],
      ["a_part_of_solr", { responseHeader: { status: 0, partialResults: true } }, true],
      ["a_remark_of_overpass", { remark: 'runtime error: Query timed out in "query" at line 1' }, true],
      ["another_remark", { remark: "Runtime errors of the week" }, false],
      ["nothing_wrong", { errors: [], error: null, success: true, ok: true, timed_out: false }, false],
      ["an_error_that_is_fine", { error: { code: "ok", message: "", log_id: "a1" } }, false],
      ["the_same_with_a_message", { error: { code: "ok", message: "Done" } }, false],
      ["the_same_with_a_number", { error: { code: 0, message: "" } }, false],
      ["a_number_and_a_word", { error: { code: 0, message: "Success" } }, false],
      ["a_number_and_a_message", { error: { code: 0, message: "One part took too long" } }, true],
      ["a_number_of_errors", { tests: 90, errors: 1 }, false],
      ["an_id_of_the_request", { id: "req-81", errors: [{ message: "One part took too long" }] }, true],
      ["whole_shards", { _shards: { total: 5, failed: 0 } }, false],
      ["a_job_that_failed", { status: "failed" }, false],
      ["a_build_whose_time_ended", { id: "b1", status: "TIMEOUT" }, false],
    ];
    for (const [name, around, isPart] of cases) {
      const card = await send({}, bare(0, 90, around), `mcp__signs__${name}`);
      const said = [
        card.includes("gives an error beside"),
        (await look(card)).includes("GAVE AN ERROR beside"),
      ];
      same([name, ...said], [name, isPart, isPart]);
    }
    // a connector can put the answer of its source one level down
    const nodes = list.slice(0, 90),
      held = {
        a_body: { status: 200, body: { timed_out: true, nodes } },
        a_text: {
          ok: true,
          text: JSON.stringify({ errors: [{ message: "One part took too long" }], nodes }),
        },
      };
    for (const [name, answer] of Object.entries(held)) {
      has(await look(await send({}, JSON.stringify(answer), `mcp__signs__${name}`)), "GAVE AN ERROR beside");
    }
    const errors = list.slice(0, 90).map((deal) => ({ level: "fatal", deal })); // here they are the records
    const card = await send({}, JSON.stringify({ errors, next: null }), "mcp__signs__events");
    has(card, "90 records saved");
    lacks(card + await look(card), "AN ERROR", "an error");
  }));

test("a source that gives records before its work is done: the card and the note say it", () =>
  withServer(async ({ send, look }) => {
    const DOUBT = "did not finish its work", job = (state) => ({ statement_id: "s1", status: { state } });
    const cases = [
      ["databricks", job("RUNNING"), true],
      ["bigquery", { jobComplete: false, jobReference: { jobId: "j1" } }, true],
      ["elastic", { id: "e1", is_partial: true, is_running: true }, true],
      ["the_same_when_done", job("SUCCEEDED"), false],
      ["a_search", { search_id: "s1", is_running: true }, true],
      ["an_order", { order_id: 7, status: "pending" }, false],
      ["a_bank_statement", { statement_id: "b1", status: "pending" }, false],
    ];
    for (const [name, around, isOn] of cases) {
      const card = await send({}, bare(0, 90, around), `mcp__signs__${name}`), note = await look(card);
      same([name, card.includes(DOUBT), note.includes(DOUBT)], [name, isOn, isOn]);
    }
    // a connector can wrap its JSON in a text
    const wrapped = JSON.stringify({ result: bare(0, 90, job("RUNNING")) });
    has(await look(await send({}, wrapped, "mcp__signs__wrapped")), DOUBT);
    // a later page hides nothing: some records of the first one can be missing. The same call again takes its place
    const first = { limit: 90 }, pages = "mcp__signs__pages", next_cursor = "c90";
    await send(first, bare(0, 90, { ...job("RUNNING"), next_cursor, error: "one part failed" }), pages);
    const last = await send({ ...first, cursor: "c90" }, bare(90, 150, job("SUCCEEDED")), pages);
    has(await look(last), DOUBT, "AN ERROR");
    await send(first, bare(0, 90, { ...job("SUCCEEDED"), next_cursor }), pages);
    const whole = await look(last);
    isWhole(whole, 150);
    lacks(whole, "AN ERROR");
  }));

test("a total that can be an amount, and a full page: sievebox says that it does not know", () =>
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
    const pageOf = (from, to) => JSON.stringify(list.slice(from, to));
    const full = [ // as many records as the call asked for, or as many as sources give when nobody asks
      [{ limit: 70 }, 70],
      [{ query: "{ deals(first: 70) { id } }" }, 70],
      [{}, 100],
    ];
    for (const [i, [args, n]] of full.entries()) {
      const card = await send(args, pageOf(0, n), `mcp__signs__full_${i}`);
      has(card, "This call returned a full page: there may be more records");
      has(await look(card), "the last call returned a full page: there may be more records");
    }
    // A total that is not bigger than any page can count that page only.
    for (const [i, args] of [{ limit: 70 }, { limit: 70, page: 2 }].entries()) {
      const rows = list.slice(i * 70, i * 70 + 70), tool = "mcp__signs__own_total";
      const card = await send(args, JSON.stringify({ total: 70, rows }), tool);
      has(card, "This call returned a full page: there may be more records");
      const note = await look(card);
      same(value(note), i * 70 + 70);
      has(note, "the last call returned a full page: there may be more records");
    }
    const small = await send({ limit: 100 }, JSON.stringify({ total: 50, rows: list.slice(0, 50) }));
    lacks(small + await look(small), "may be more");
    // One record for each of 30 days: the calendar gives their number, and not a page.
    const day = (i) => new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10);
    const days = { // the number of each day, and if the page can be a full one
      in_a_row: [(i) => i, false],
      from_the_last: [(i) => 29 - i, false],
      every_other: [(i) => i * 2, true],
      one_comes_twice: [(i) => i === 9 ? 8 : i, true],
    };
    for (const [name, [dayOf, isFull]] of Object.entries(days)) {
      const report = list.slice(0, 30).map((deal, i) => ({ day: day(dayOf(i)), deal }));
      const card = await send({ limit: 500 }, JSON.stringify(report), `mcp__signs__${name}`);
      same([name, (card + await look(card)).split("a full page").length], [name, isFull ? 3 : 1]);
    }
    // but 100 days of a year can be all that the source gives
    const begin = list.slice(0, 100).map((deal, i) => ({ day: day(i), deal }));
    const year = { since: "2026-02-01", until: "2027-01-31", limit: 1000 };
    has(await send(year, JSON.stringify(begin), "mcp__signs__year"), "a full page: there may be more");
    const month = begin.map((line, i) => ({ ...line, day: day(i % 30) })); // and so can 100 lines of one month
    has(await send({}, JSON.stringify(month), "mcp__signs__month"), "a full page: there may be more");
    const other = await send({}, pageOf(0, 90), "mcp__signs__other");
    lacks(other + await look(other), "may be more");
    const two = [[100, 150, false], [70, 140, true], [70, 130, false]]; // the last page is as long as the first one
    for (const [middle, end, isFull] of two) {
      const tool = `mcp__signs__two_${middle}_${end}`,
        first = await send({ page: 1 }, pageOf(0, middle), tool);
      await send({ page: 2 }, pageOf(middle, end), tool);
      const note = await look(first);
      same([middle, end, note.includes("a full page: there may be more")], [middle, end, isFull]);
    }
  }));
