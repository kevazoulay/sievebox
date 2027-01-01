// A script can turn the pages of a source by hand, in a loop of get() or post(). The note after the result says
// when a list did not end. Real APIs turn their pages in each way below. Every record is invented.
import { pass } from "../src/doors/pass.mjs";
import { check } from "../src/doors/schema.mjs";
import { fresh, has, lacks, ok, same, Server, test, value } from "./lib.mjs";

const some = (name, n) => Array.from({ length: n }, (_, i) => ({ id: `${name}${i + 1}` }));
const rows = some("r", 250);
/** A report on some campaigns, one line for each day: the id of a campaign comes again and again. */
const report = (campaigns) => rows.map((_, i) => ({ id: i % campaigns + 1, day: Math.floor(i / campaigns) }));

/** An answer of 100 records at most. `list`: its name for them. `around`: what it says beside them. */
function page(list, from, around, all = rows) {
  const next = from + 100 < all.length ? from + 100 : null;
  return { [list]: all.slice(from, from + 100), ...around(next) };
}
const after = (id) => rows.findIndex((row) => row.id === id) + 1;
const here = (path) => `http://127.0.0.1:${api.addr.port}${path}`; // a link in the door
const isNext = '<https://x.test>; rel="next"'; // the header Link
// a cursor: a text that says nothing to its reader
const mark = (place) => place === null ? null : `t${place}`;
const placeOf = (mark) => Number(mark?.slice(1) ?? 0);
const graph = (from, nameOf = mark) => ({
  data: {
    issues: page(
      "nodes",
      from,
      (next) => ({ pageInfo: { hasNextPage: next !== null, endCursor: nameOf(next) } }),
    ),
  },
});
const GRAPH = {
  list: "data.issues.nodes",
  next: "answer.data.issues.pageInfo.hasNextPage && answer.data.issues.pageInfo.endCursor",
};

/**
 * `ask`: the question of the loop. `list`: where its records are. `next`: the mark of the next page, and
 * `first` the one of the first page. `answer`: what the source says to these parameters, or to this body.
 * `door`: "api" says nothing of the pages.
 */
const WAYS = {
  stripe: { // the id of the last record
    ask: 'get("/stripe", mark ? { starting_after: mark } : {})',
    next: "answer.has_more && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.starting_after), (next) => ({ has_more: next !== null })),
  },
  shopify: { // the same, and a header says that there is more
    ask: 'get("/shopify", { limit: 100, since_id: mark })',
    first: "0",
    next: "answer.data.length === 100 && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.since_id), (next) => ({ link: next && isNext })),
  },
  okta: { // the same, under a name that can also hold a date
    ask: 'get("/okta", mark ? { after: mark } : {})',
    next: "answer.data.length === 100 && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.after), (next) => ({ link: next && isNext })),
  },
  accounts: {
    ask: 'get("/accounts", { since: mark })',
    first: "0",
    next: "answer.data.length === 100 && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.since), (next) => ({ link: next && isNext })),
  },
  github: {
    ask: 'get("/github", { per_page: 100, page: mark })',
    first: "1",
    next: "answer.data.length === 100 && mark + 1",
    answer: (q) => page("data", (q.page - 1) * 100, (next) => ({ link: next && isNext })),
  },
  sentry: { // the header names a next page on each page, and says if that one is empty
    ask: 'get("/sentry", { cursor: `0:${out.length}:0` })',
    next: "answer.data.length === 100",
    answer: (q) =>
      page("data", Number(q.cursor.split(":")[1]), (next) => ({
        link: `<https://x.test/1>; rel="previous"; results="false", ${isNext}; results="${next !== null}"`,
      })),
  },
  graphql: { // a cursor in the variables
    ...GRAPH,
    ask: 'post("/graphql/read", { query: "query($after: String) { issues }", variables: { after: mark } })',
    answer: (q) => graph(placeOf(q.variables.after)),
  },
  shortql: { // in the text of the query
    ...GRAPH,
    ask:
      'post("/shortql/read", { query: `{ issues(first: 100${mark ? `, after: "${mark}"` : ""}) { id } }` })',
    answer: (q) => graph(placeOf(/after: "(\w+)"/.exec(q.query)?.[1])),
  },
  deepql: { // deep in an object, and the mark is the id of the last record
    ...GRAPH,
    ask:
      'post("/deepql/read", { query: "q", variables: { input: { status: "open", paging: { NextToken: mark } } } })',
    answer: (q) => graph(after(q.variables.input.paging.NextToken), (next) => next && rows[next - 1].id),
  },
  intercom: {
    ask:
      'post("/intercom/read", { query: { field: "role" }, pagination: { per_page: 100, starting_after: mark } })',
    next: "answer.pages.next?.starting_after",
    answer: (q) =>
      page("data", placeOf(q.pagination.starting_after), (next) => ({
        pages: { total_pages: 3, ...(next ? { next: { starting_after: mark(next) } } : {}) },
      })),
  },
  jsonapi: { // the number of the page, in square brackets
    ask: 'get("/jsonapi", { "page[number]": mark, "page[size]": 100 })',
    first: "1",
    next: "answer.links.next && mark + 1",
    answer: (q) =>
      page(
        "data",
        (q["page[number]"] - 1) * 100,
        (next) => ({ links: { next: next && "https://x.test/2" } }),
      ),
  },
  zendesk: {
    ask: 'get("/zendesk", mark ? { "page[after]": mark } : {})',
    next: "answer.meta.has_more && answer.meta.after_cursor",
    answer: (q) =>
      page("data", placeOf(q["page[after]"]), (next) => ({
        meta: { has_more: next !== null, after_cursor: mark(next ?? 250) },
      })),
  },
  klaviyo: { // the cursor stands only in the link of the next page
    ask: 'get("/klaviyo", mark ? { "page[cursor]": mark } : {})',
    next: 'answer.links.next && new URL(answer.links.next).searchParams.get("page[cursor]")',
    answer: (q) =>
      page("data", placeOf(q["page[cursor]"]), (next) => ({
        links: { next: next && `https://x.test/?page%5Bcursor%5D=${mark(next)}` },
      })),
  },
  elastic: { // the number of the records so far, under a name that can also be a person
    ask: 'post("/elastic/read", { from: out.length, size: 100 })',
    list: "hits.hits",
    next: "answer.hits.total.value > out.length",
    answer: (q) => ({ hits: page("hits", q.from, () => ({ total: { value: 250 } })) }),
  },
  salesforce: { // the path of the next page
    ask: 'get(mark ?? "/salesforce", mark ? {} : { q: "SELECT Id FROM Deal" })',
    next: 'answer.nextRecordsUrl?.replace("/services/v60", "")',
    answer: (_, path) =>
      page("data", Number(path.split("-")[1] ?? 0), (next) => ({
        done: next === null,
        ...(next ? { nextRecordsUrl: `/services/v60/salesforce/01g-${next}` } : {}),
      })),
  },
  opensearch: { // the last record, as a list of its values
    ask: 'post("/opensearch/read", { size: 100, search_after: mark })',
    list: "hits.hits",
    next: "answer.hits.total.value > out.length && [out.at(-1).id]",
    answer: (q) => ({ hits: page("hits", after(q.search_after?.[0]), () => ({ total: { value: 250 } })) }),
  },
  scroll: { // the next pages have a path of their own
    ask:
      'post(mark ? "/scroll/read" : "/search/read", mark ? { scroll_id: mark, scroll: "1m" } : { size: 100 })',
    list: "hits.hits",
    next: "answer.hits.hits.length && answer._scroll_id",
    answer: (q) => {
      const from = placeOf(q.scroll_id);
      return { _scroll_id: mark(from + 100), hits: page("hits", from, () => ({ total: { value: 250 } })) };
    },
  },
  vercel: { // a time
    ask: 'get("/vercel", { until: mark })',
    next: "answer.pagination.next",
    answer: (q) =>
      page("data", Number(q.until ?? 1738368000000) - 1738368000000, (next) => ({
        pagination: { next: next && 1738368000000 + next },
      })),
  },
  backward: { // a number that goes down
    ask: 'get("/backward", mark ? { cursor: mark } : {})',
    next: "answer.next_cursor",
    answer: (q) => page("data", 900 - (q.cursor ?? 900), (next) => ({ next_cursor: next && 900 - next })),
  },
  older: { // the number of the oldest record
    ask: 'get("/older", mark ? { before: mark } : {})',
    next: "answer.next",
    answer: (q) => page("data", 900 - (q.before ?? 900), (next) => ({ next: next && 900 - next })),
  },
  empty: { // a loop that starts with an empty place, and the next one is a number
    ask: 'post("/empty/read", { offset: mark })',
    next: "answer.next_offset",
    answer: (q) => page("data", q.offset ?? 0, (next) => ({ next_offset: next })),
  },
  scryfall: { // a script takes the link apart: it holds the filter, and a parameter more
    ask: 'get("/scryfall", mark ?? { q: "red" })',
    next: "answer.next_page && Object.fromEntries([...new URL(answer.next_page).searchParams].reverse())",
    answer: (q) =>
      page("data", ((q.page ?? 1) - 1) * 100, (next) => ({
        next_page: next && here(`/scryfall?format=json&page=${next / 100 + 1}&q=red`),
      })),
  },
  crates: { // the same with a link that has no path
    ask: 'get("/crates", mark ?? { q: "red", sort: "new" })',
    next: "answer.meta.next_page && Object.fromEntries(new URLSearchParams(answer.meta.next_page))",
    answer: (q) =>
      page("data", ((q.page ?? 1) - 1) * 100, (next) => ({
        meta: { next_page: next && `?sort=new&q=red&page=${next / 100 + 1}&per_page=100` },
      })),
  },
  packed: { // the cursor in the link holds the filter
    ask: 'get("/packed", mark ?? { status: "open" })',
    next: "answer.next && Object.fromEntries(new URL(answer.next).searchParams)",
    answer: (q) =>
      page("data", placeOf(q.key), (next) => ({ next: next && here(`/packed?key=${mark(next)}`) })),
  },
  reddit: { // a bare "after"
    ask: 'get("/reddit", { after: mark })',
    list: "data.children",
    next: "answer.data.after",
    answer: (q) => ({ data: page("children", placeOf(q.after), (next) => ({ after: mark(next) })) }),
  },
  paired: { // a list of two parts: the facts, and the records
    door: "paired",
    ask: 'get("/paired", { sheet: mark })',
    list: "at(1)",
    first: "1",
    next: "answer[0].pages > mark && mark + 1",
    answer: ({ sheet: n = 1 }) => [{ page: Number(n), pages: 3 }, rows.slice((n - 1) * 100, n * 100)],
  },
  marked: { // a number under a name that nobody knows: the door says what it is
    door: "marked",
    ask: 'get("/marked", { position: mark })',
    first: "0",
    next: "answer.next",
    answer: (q) => page("data", Number(q.position), (next) => ({ next })),
  },
  named: {
    door: "named",
    ask: 'get("/named", { row: out.length })',
    next: "answer.total > out.length",
    answer: (q) => page("data", Number(q.row), () => ({ total: 250 })),
  },
  notion: {
    ask: 'post("/notion/read", { page_size: 100, start_cursor: mark })',
    next: "answer.next_cursor",
    answer: (q) => page("data", placeOf(q.start_cursor), (next) => ({ next_cursor: mark(next) })),
  },
  hubspot: { // a cursor that is a number
    ask: 'post("/hubspot/read", { limit: 100, after: mark })',
    next: "answer.paging?.next.after",
    answer: (q) =>
      page("data", Number(q.after), (next) => next ? { paging: { next: { after: String(next) } } } : {}),
  },
  jira: {
    ask: 'get("/jira", { startAt: out.length, maxResults: 100 })',
    next: "answer.total > out.length",
    answer: (q) => page("data", Number(q.startAt), () => ({ total: 250 })),
  },
  airtable: { // an "offset" that is a text
    ask: 'get("/airtable", mark ? { offset: mark } : {})',
    next: "answer.offset",
    answer: (q) => page("data", placeOf(q.offset), (next) => next ? { offset: mark(next) } : {}),
  },
  slack: { // the first mark and the last one are empty
    ask: 'get("/slack", { cursor: mark })',
    first: '""',
    next: "answer.response_metadata.next_cursor",
    answer: (q) =>
      page("data", placeOf(q.cursor || undefined), (next) => ({
        response_metadata: { next_cursor: mark(next) ?? "" },
      })),
  },
  members: { // a list of texts
    ask: 'get("/members", { cursor: mark })',
    list: "members",
    next: "answer.response_metadata.next_cursor",
    answer: (q) =>
      page(
        "members",
        placeOf(q.cursor),
        (next) => ({ ok: true, response_metadata: { next_cursor: mark(next) ?? "" } }),
        rows.map(({ id }) => id),
      ),
  },
  plaid: { // a cursor on the last page too
    ask: 'post("/plaid/read", { cursor: mark, count: 100 })',
    list: "added",
    next: "answer.has_more && answer.next_cursor",
    answer: (q) =>
      page(
        "added",
        placeOf(q.cursor),
        (next) => ({ has_more: next !== null, next_cursor: mark(next ?? 250) }),
      ),
  },
  ckan: { // a link on each page, and a total
    ask: 'get("/ckan", { offset: out.length })',
    list: "result.records",
    next: "answer.result.total > out.length",
    answer: (q) => ({
      result: page("records", Number(q.offset), () => ({
        total: 250,
        _links: { next: `/ckan?offset=${Number(q.offset) + 100}` },
      })),
    }),
  },
  mailgun: { // a link on each page, and the last page is an empty one that leads to itself
    ask: 'get(mark ?? "/mailgun")',
    list: "items",
    next: "answer.items.length && new URL(answer.paging.next).pathname",
    answer: (_, path) => {
      const from = Number(path.split("/")[2] ?? 0);
      return page("items", from, (next) => ({
        paging: { next: `https://x.test/mailgun/${next ?? 250}` },
      }));
    },
  },
  capped: { // the total stops at 200, and the list does not
    ask: 'get("/capped", { page: mark })',
    first: "1",
    next: "answer.has_more && mark + 1",
    answer: (q) => page("data", (q.page - 1) * 100, (next) => ({ total: 200, has_more: next !== null })),
  },
  kubernetes: {
    ask: 'get("/kubernetes", { limit: 100, continue: mark })',
    list: "items",
    next: "answer.metadata.continue",
    answer: (q) =>
      page("items", placeOf(q.continue), (next) => ({ metadata: { continue: mark(next) ?? "" } })),
  },
  wikipedia: { // two marks, in an object that goes back as it is
    ask: 'get("/wikipedia", { list: "categorymembers", ...mark })',
    list: "query.categorymembers",
    next: "answer.continue",
    answer: (q) => {
      const query = page("categorymembers", placeOf(q.cmcontinue), (next) => ({ next }));
      const { next, ...found } = query;
      return { ...(next ? { continue: { cmcontinue: mark(next), continue: "-||" } } : {}), query: found };
    },
  },
  related: { // the records that the list names are more than the list, and the last page has none
    ask: 'get("/related", { page: mark })',
    first: "1",
    next: "answer.meta.more && mark + 1",
    answer: (q) =>
      page("data", ((q.page ?? 1) - 1) * 100, (next) => ({
        ...(next ? { included: rows.slice(0, 130) } : {}),
        meta: { more: next !== null },
      })),
  },
  apollo: {
    ask: 'post("/apollo/read", { page: mark, per_page: 100 })',
    first: "1",
    next: "answer.pagination.total_pages > mark && mark + 1",
    answer: (q) => page("data", (q.page - 1) * 100, () => ({ pagination: { page: q.page, total_pages: 3 } })),
  },
  google: {
    ask: 'post("/google/read", { query: "SELECT campaign.id FROM campaign", pageToken: mark })',
    next: "answer.nextPageToken",
    answer: (q) => page("data", placeOf(q.pageToken), (next) => next ? { nextPageToken: mark(next) } : {}),
  },
  meta: {
    ask: 'get("/meta", mark ? { after: mark } : {})',
    next: "answer.paging.next && answer.paging.cursors.after",
    answer: (q) =>
      page("data", placeOf(q.after), (next) => ({
        paging: { cursors: { after: mark(next ?? 250) }, ...(next ? { next: "https://x.test/2" } : {}) },
      })),
  },
  report: {
    ask: 'get("/report", { page: mark })',
    first: "1",
    next: "answer.total > out.length && mark + 1",
    answer: (q) => page("data", ((q.page ?? 1) - 1) * 100, () => ({ total: 250 }), report(5)),
  },
  daily: { // each page holds the same 100 campaigns, for another day
    ask: 'get("/daily", { page: mark })',
    first: "1",
    next: "answer.total > out.length && mark + 1",
    answer: (q) => page("data", ((q.page ?? 1) - 1) * 100, () => ({ total: 250 }), report(100)),
  },
};

/** The loop that an agent writes. It ends with the list, or after `most` pages. */
const loop = ({ door = "api", ask, list = "data", next, first = "null" }, most) =>
  `const out = [];
   let mark = ${first}, n = 0;
   do {
     const answer = await sources.${door}.${ask};
     out.push(...answer.${list});
     mark = ${next};
   } while (mark && ++n < ${most});
   result = out.length`;

/** Lists for all(): what the source answers to these parameters. */
const WHOLE = {
  // one record on a page, and no id
  single: ({ page: n = 1 }) => ({ data: n < 4 ? [{ day: Number(n) }] : [] }),
  // the link of the next page holds a parameter that the script did not write
  linked: ({ cursor }) =>
    page("data", placeOf(cursor), (next) => ({ next: next && `/linked?sort=id&cursor=${mark(next)}` })),
  // after its last page comes an empty one, which leads to itself
  tail: ({ cursor }) =>
    page("data", placeOf(cursor), (next) => ({ next: `/tail?cursor=${mark(next ?? 250)}` })),
  // the last page gives the link of a next one, and says that nothing is there
  stream: ({ cursor }) =>
    page("data", placeOf(cursor), (next) => ({
      end_of_stream: next === null,
      next: `/stream?cursor=${mark(placeOf(cursor) + 100)}`,
    })),
  // after its last page, this source gives its first one again
  wraps: ({ page: n = 1 }) => page("data", (n - 1) % 3 * 100, () => ({})),
  // no id, and the marks turn in a circle
  circle: ({ position = "a" }) => ({ data: [{ day: position }], next: position === "a" ? "b" : "a" }),
  // the link of the next page has a path of its own and a number: it loses the size that the script asked
  laravel: ({ page: n = 1, limit = 100 }) => {
    const from = (n - 1) * limit, data = rows.slice(from, from + Number(limit));
    return { data, next: from + data.length < 250 ? `/laravel/more?page=${Number(n) + 1}` : null };
  },
  // a link with a cursor holds the filters, and the source takes no filter beside it
  strict: ({ cursor, status }) =>
    cursor && status
      ? { data: [] }
      : page("data", placeOf(cursor), (next) => ({ next: next && `/strict?cursor=${mark(next)}` })),
  // the name of the link holds a dot
  odata: ({ cursor }) =>
    page(
      "value",
      placeOf(cursor),
      (next) => next ? { "@odata.nextLink": here(`/odata?cursor=${mark(next)}`) } : {},
    ),
  // a bare "last" can speak of something else: the link wins
  latest: ({ cursor }) =>
    page("data", placeOf(cursor), (next) => ({ last: true, next: next && `/latest?cursor=${mark(next)}` })),
  // a link with many parameters
  crowded: () => ({ data: rows, next: `/crowded?${some("a", 100_000).map(({ id }) => id).join("&")}` }),
  // many facts around the records
  counts: () => ({
    data: rows,
    ...Object.fromEntries(
      rows.flatMap(({ id }) => some(id, 20)).map(({ id }) => [id, { start: 0, count: 7 }]),
    ),
  }),
};

/**
 * Scripts that read too little or too much, while the last answer says "end" or the total is there, and some that
 * read well. `ask`: the parameters of each question, where `link` is the next page that the answer before gave.
 * `says`: the alert, or nothing.
 */
const TRAPS = {
  "a total that is a cap, and a next page": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, 500), total: 1000, next: `?page=${Number(page) + 1}` }),
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "a total that counts the page": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => {
      const data = some(`p${page}-`, page === "1" ? 97 : 100);
      return { data, total: data.length, next: `?page=${Number(page) + 1}` };
    },
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "one page that counts itself": {
    ask: ["{}"],
    answer: () => ({ data: rows.slice(0, 100), total: 100, next: "?page=2" }),
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "two pages that count themselves, to the end": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => {
      const data = some(`p${page}-`, page === "1" ? 100 : 97);
      return { data, total: data.length, next: page === "1" ? "?page=2" : null };
    },
  },
  "a list that is longer than the cap of its total": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }"],
    answer: ({ page }) => ({
      data: some(`p${page}-`, 500),
      total: 1000,
      next: page === "3" ? null : "?page=3",
    }),
  },
  "an empty page that leads to a page of another list": {
    ask: ['{ kind: "a" }', '{ kind: "a", cursor: "t1" }', '{ kind: "b" }', '{ kind: "b", cursor: "t2" }'],
    answer: ({ kind, cursor }) =>
      kind === "a"
        ? { data: some(`a${cursor}-`, 100), next_cursor: cursor ? null : "t1" }
        : { data: cursor ? [] : some("b", 100), next_cursor: cursor ? "t1" : "t2" },
    says: "?kind=b said that more pages exist",
  },
  "a look at some records, then one page": {
    ask: ["{ limit: 50 }", "{ limit: 100 }"],
    answer: ({ limit }) => ({ data: rows.slice(0, limit), total: 150 }),
    says: "gave 100 records, and the source says 150 in total",
  },
  "a whole list, then a look at some records": {
    ask: ["{ limit: 100 }", "{ limit: 50 }"],
    answer: ({ limit }) => ({ data: rows.slice(0, limit), total: 100 }),
  },
  "a link that loses the filter": {
    ask: ['{ status: "open" }', "link"],
    answer: ({ page, status }) => ({ data: some(`${status}${page}-`, 100), next: page ? null : "?page=2" }),
    says: "?status=open said that more pages exist",
  },
  "a link that loses the size of the page": {
    ask: ["{ limit: 20 }", "link", "link"],
    answer: ({ page = 1, limit = 10 }) => ({
      data: rows.slice((page - 1) * limit, page * limit).map(({ id }) => ({ word: id })),
      total: 30,
      next: page * limit < 30 ? `?page=${Number(page) + 1}` : null,
    }),
    says: "SOME RECORDS CAN COME TWICE: /cap",
  },
};

/** Two questions on one path that read two lists. */
const LISTS = {
  "two filters": ['{ status: "open" }', '{ status: "won" }'],
  "no filter, then one": ["{}", '{ status: "won" }'],
  "a filter in an object": ['{ filter: { status: "open" } }', '{ filter: { status: "won" } }'],
  "a filter deep in a list": ['{ groups: [{ filters: ["open"] }] }', '{ groups: [{ filters: ["won"] }] }'],
  "two queries": ['{ query: "{ issues { id } }" }', '{ query: "{ teams { id } }" }'],
  "two dates": ['{ since: "2026-01-01" }', '{ since: "2026-02-01" }'],
  "two dates in the name of a cursor": ['{ after: "2026-01-01" }', '{ after: "2026-02-01" }'],
  "two times": ["{ before: 1735689600 }", "{ before: 1738368000 }"],
  "two ranges": ["{ from: 1, to: 50 }", "{ from: 51, to: 60 }"],
  "two ranges of years with one end": ["{ start: 2020, end: 2026 }", "{ start: 2024, end: 2026 }"],
  "two persons": ["{ from: 12 }", "{ from: 57 }"],
  "two numbers of days": ["{ after: 7 }", "{ after: 30 }"],
  "two pages with a name": ['{ page: "home" }', '{ page: "pricing" }'],
  "two addresses": ['{ url: "https://a.test/1" }', '{ url: "https://a.test/2" }'],
  "two sizes of a shoe": ["{ size: 42 }", "{ size: 43 }"],
  // the mark of the first list is "r100", the id of its last record, and it gave 100 records
  "the children of the last record": ["{}", '{ parent: "r100" }'],
  "the posts of the page with the number 100": ["{}", '{ page_id: "100" }'],
  "the messages from the person with the number 100": ["{}", '{ input: { filter: { from: "100" } } }'],
  "the posts of the page that is the last record": ["{}", '{ page_id: "r100" }'],
  "the children of a record with the key of the mark": ["{}", '{ parent: "P-100" }', "P-100"],
  "the records since the first one": ["{}", '{ since: "r1" }'],
  "the details of the last record": [
    '{ query: "{ issues }" }',
    "{ query: '{ issue(id: \"r100\") { notes } }' }",
  ],
  "an owner with the number 100": ["{}", "{ owner_id: 100 }"],
  "at least 100 views of a page": ["{}", "{ min_page_views: 100 }"],
};

/** One answer whose list holds no record, and if more exists. */
const EMPTY = {
  "an empty page before the others": [{ files: [], nextPageToken: "t1" }, true],
  "the question how many": [{ items: [], total: 250 }, false],
  "one record with some words": [{ id: "r1", tags: ["a", "b"], total: 99 }, false],
  "rows that are lists, and their columns": [
    { data: { cols: [{ name: "day" }, { name: "n" }], rows: rows.map((_, i) => [i, 1]) }, row_count: 250 },
    false,
  ],
};

const seen = new Set();
const api = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (request) => {
  const { pathname, searchParams } = new URL(request.url), name = pathname.split("/")[1];
  if (pathname.endsWith("/two")) {
    const isFirst = !seen.has(pathname), [, , key = "r100"] = Object.values(LISTS)[Number(name)];
    seen.add(pathname);
    return Response.json({ data: rows.slice(0, isFirst ? 100 : 40), next_cursor: isFirst ? key : null });
  }
  if (name === "empty-list") return Response.json(EMPTY[searchParams.get("name")][0]);
  // the last of three pages answers first
  if (name === "together") {
    const from = Number(searchParams.get("offset"));
    await new Promise((done) => setTimeout(done, 200 - from));
    return Response.json(page("data", from, (next) => ({ has_more: next !== null })));
  }
  const asked = request.method === "POST" ? await request.json() : Object.fromEntries(searchParams);
  if (name.startsWith("cap-")) return Response.json(Object.values(TRAPS)[name.slice(4)].answer(asked));
  const answer = WHOLE[name] ?? (name === "search" ? WAYS.scroll : WAYS[name]).answer;
  const said = answer(asked, pathname), { link, ...body } = Array.isArray(said) ? { link: null } : said;
  if (Array.isArray(said)) return Response.json(said);
  return Response.json(body, link ? { headers: { link } } : {});
});

const door = (name, pages) =>
  check({
    name,
    about: "an invented source",
    url: `http://127.0.0.1:${api.addr.port}`,
    read: ["GET /**", "POST /*/read"],
    pages,
  });
async function start() {
  const doors = [
    door("api"),
    door("paged", { list: "data", page: "page" }),
    door("named", { list: "data", offset: "row" }),
    door("marked", { list: "data", next: "next", send: "position" }),
    door("linked", { list: "data", next: "next", link: true }),
    door("paired", { list: "1", page: "sheet" }),
    door("dotted", { list: "value", next: "@odata.nextLink", link: true }),
  ];
  const server = new Server(fresh(), { SIEVEBOX_ALLOW: (await Promise.all(doors.map(pass))).join(",") });
  for (const one of doors) await server.call("door", { action: "add", door: one });
  return { server, run: (code) => server.call("run", { code }) };
}
const isAlert = (answer) => answer.includes("NOT COMPLETE");

test("a loop over the pages of a real API: no alert when it ends, and one when it stops too early", async () => {
  const { server, run } = await start();
  for (const [name, way] of Object.entries(WAYS)) {
    const whole = await run(loop(way, 99)), part = await run(loop(way, 2));
    same([name, value(whole), isAlert(whole)], [name, 250, false]);
    same([name, value(part), isAlert(part)], [name, 200, true]);
  }
  // A script can ask for several pages at once: the page that answers last is not always the last one.
  const together = (...places) =>
    run(
      `const ask = (offset) => sources.api.get("/together", { offset });
       result = (await Promise.all(${JSON.stringify(places)}.map(ask))).flatMap(({ data }) => data).length`,
    );
  const whole = await together(0, 100, 200), part = await together(0, 100);
  same([value(whole), isAlert(whole), value(part), isAlert(part)], [250, false, 200, true]);
  for (const [name, [, more]] of Object.entries(EMPTY)) {
    const answer = await run(
      `result = Object.keys(await sources.api.get("/empty-list", { name: "${name}" })).length`,
    );
    same([name, isAlert(answer)], [name, more]);
  }
  await server.close();
});

test("a long text in a question, such as an image, and an answer with many facts do not stop the server", async () => {
  const { server, run } = await start();
  const questions = {
    'post("/apollo/read", { page: 3, image: "a".repeat(150_000) })': 50,
    'post("/apollo/read", { page: 3, query: "SELECT" + " ".repeat(100_000) + "id" })': 50,
    'get("/counts")': 250,
    'get("/crowded")': 250,
  };
  for (const [ask, records] of Object.entries(questions)) {
    const from = Date.now();
    same([ask, value(await run(`result = (await sources.api.${ask}).data.length`))], [ask, records]);
    ok(Date.now() - from < 3000, `${ask} took ${Date.now() - from} ms`);
  }
  await server.close();
});

test("a script that read too little or too much: the note says it, whatever the last answer says", async () => {
  const { server, run } = await start();
  for (const [i, { ask, says }] of Object.values(TRAPS).entries()) {
    const answer = await run(
      `let link, n = 0;
       for (const paramsOf of [${ask.map((params) => `() => (${params})`)}]) {
         const { data, next } = await sources.api.get("/cap-${i}", paramsOf());
         link = Object.fromEntries(new URLSearchParams(next ?? ""));
         n += data.length;
       }
       result = n`,
    );
    if (says) has(answer, says);
    else lacks(answer, "NOT COMPLETE", "TWICE");
  }
  await server.close();
});

test("all() reads a list to its end, and it stops when the same records come again", async () => {
  const { server, run } = await start();
  const all = (place, params = "{}") => {
    const [door, path] = place.split("/");
    return run(`result = (await sources.${door}.all("/${path}", ${params})).length`);
  };
  const lists = { // the number of records, and the parameters of the script
    "paged/report": [250],
    "paged/single": [3],
    "paired/paired": [250],
    "linked/linked": [250],
    "linked/tail": [250],
    "linked/stream": [250],
    "linked/latest": [250],
    "linked/laravel": [250, "{ limit: 50 }"],
    "linked/strict": [250, '{ status: "open" }'],
    "dotted/odata": [250],
  };
  for (const [place, [records, params]] of Object.entries(lists)) {
    const answer = await all(place, params);
    same([place, value(answer), isAlert(answer)], [place, records, false]);
  }
  // In the last one nothing is wrong, but nothing tells it from a source that gives its first page again and
  // again. So the error says what to do.
  for (const place of ["paged/wraps", "marked/circle", "paged/daily"]) {
    has(await all(place), "gave the same page twice", "If this is a report", "write the loop with get()");
  }
  await server.close();
});

test("two lists on one path: the end of the second one does not hide that the first one has more", async () => {
  const { server, run } = await start();
  for (const [name, [first, second]] of Object.entries(LISTS)) {
    const path = `"/${Object.keys(LISTS).indexOf(name)}/two"`; // the desk remembers an answer: each pair has its path
    const answer = await run(
      `await sources.api.get(${path}, ${first});
       result = (await sources.api.get(${path}, ${second})).data.length`,
    );
    same([name, value(answer), isAlert(answer)], [name, 40, true]);
    if (name === "a filter in an object") has(answer, "the last answer of /2/two?filter.status=open said");
  }
  await server.close();
  await api.shutdown();
});
