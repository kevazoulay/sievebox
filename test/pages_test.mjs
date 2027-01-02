// A script can turn the pages of a source by hand, in a loop of get() or post(). The note after the result says
// when a list did not end. Real APIs turn their pages in each way below. Every record is invented.
import { pass } from "../src/doors/pass.mjs";
import { check } from "../src/doors/schema.mjs";
import { fresh, has, lacks, ok, same, Server, test, value } from "./lib.mjs";

const some = (name, n) => Array.from({ length: n }, (_, i) => ({ id: `${name}${i + 1}` }));
const rows = some("r", 250);
/** Records in an object, each one under its id, as Wikipedia gives them. */
const byId = (some) => Object.fromEntries(some.map(({ id }, i) => [i + 700, { pageid: i + 700, title: id }]));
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

/** A list of links, where only a page that is not the last one has a "next". */
const links = (name, address, path, next) => [
  { [name]: "self", [address]: here(`/${path}`) },
  ...(next ? [{ [name]: "next", [address]: here(`/${path}?skip=${next}&status=active`) }] : []),
];
/** The parameters of the "next" link of such a list, as a script takes them. */
const nextIn = (list, name, address) =>
  `[answer.${list}.find((link) => link.${name} === "next")]
     .map((link) => link && Object.fromEntries(new URL(link.${address}).searchParams))[0]`;
let scrolled = 0; // the pages that a scroll gave: its mark is the same for each one
const bare = (from, headers, rowOf = (row) => row) =>
  Response.json(rows.slice(from, from + 100).map(rowOf), { headers });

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
    answer: (q) => page("data", after(q.since_id), (next) => ({ header: next && isNext })),
  },
  okta: { // the same, under a name that can also hold a date
    ask: 'get("/okta", mark ? { after: mark } : {})',
    next: "answer.data.length === 100 && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.after), (next) => ({ header: next && isNext })),
  },
  accounts: {
    ask: 'get("/accounts", { since: mark })',
    first: "0",
    next: "answer.data.length === 100 && answer.data.at(-1).id",
    answer: (q) => page("data", after(q.since), (next) => ({ header: next && isNext })),
  },
  github: {
    ask: 'get("/github", { per_page: 100, page: mark })',
    first: "1",
    next: "answer.data.length === 100 && mark + 1",
    answer: (q) => page("data", (q.page - 1) * 100, (next) => ({ header: next && isNext })),
  },
  sentry: { // the header names a next page on each page, and says if that one is empty
    ask: 'get("/sentry", { cursor: `0:${out.length}:0` })',
    next: "answer.data.length === 100",
    answer: (q) =>
      page("data", Number(q.cursor.split(":")[1]), (next) => ({
        header: `<https://x.test/1>; rel="previous"; results="false", ${isNext}; results="${next !== null}"`,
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
  twoql: { // the same, and a list in each record has a place of its own
    ...GRAPH,
    ask: 'post("/twoql/read", { query: `{ issues(first: 100${mark ? `, after: "${mark}"` : ""}) ' +
      "{ notes(offset: 0) { id } } }` })",
    answer: (q) => graph(placeOf(/after: "(\w+)"/.exec(q.query)?.[1])),
  },
  shortname: { // a variable with a name of its own: the query says which argument takes it
    ...GRAPH,
    ask:
      'post("/shortname/read", { query: "query($c: String) { issues(after: $c) { id } }", variables: { c: mark } })',
    answer: (q) => graph(placeOf(q.variables.c)),
  },
  monday: { // the items of one board, and the next pages have a query and a place of their own
    ask: `post("/monday/read", mark
      ? { query: "query($m: String) { next_items_page(cursor: $m) { id } }", variables: { m: mark } }
      : { query: "{ boards(ids: 1) { items_page { id } } }" })`,
    list: "data.boards?.[0].items_page.items ?? answer.data.next_items_page.items",
    next: "(answer.data.boards?.[0].items_page ?? answer.data.next_items_page).cursor",
    answer: (q) => {
      const items = page("items", placeOf(q.variables?.m), (next) => ({ cursor: mark(next) }));
      return { data: q.variables ? { next_items_page: items } : { boards: [{ items_page: items }] } };
    },
  },
  board: { // the same board, and each page has its items at the same place, in the only record
    ask: `post("/board/read", {
      query: "query($m: String) { boards { items_page(cursor: $m) { id } } }", variables: { m: mark } })`,
    list: "data.boards[0].items_page.items",
    next: "answer.data.boards[0].items_page.cursor",
    answer: (q) => {
      const items_page = page("items", placeOf(q.variables.m), (next) => ({ cursor: mark(next) }));
      return { data: { boards: [{ items_page }] } };
    },
  },
  deepql: { // deep in an object, and the mark is the id of the last record
    ...GRAPH,
    ask:
      'post("/deepql/read", { query: "q", variables: { search: { status: "open", paging: { NextToken: mark } } } })',
    answer: (q) => graph(after(q.variables.search.paging.NextToken), (next) => next && rows[next - 1].id),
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
  constant: { // a scroll that gives one mark for all its pages
    ask: 'get("/constant", mark ? { scroll_param: mark } : {})',
    next: "answer.data.length && answer.scroll_param",
    answer: (q) => {
      scrolled = q.scroll_param ? scrolled + 100 : 0;
      return page("data", scrolled, () => ({ scroll_param: "s-1", total: 250 }));
    },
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
    counts: 0, // a list of texts holds no record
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
  nested: { // the same as "graphql", with more names above the list, as in the queries of GitHub
    ask: 'post("/nested/read", { query: "q", variables: { after: mark } })',
    list: "data.repository.defaultBranchRef.target.history.nodes",
    next: "answer.data.repository.defaultBranchRef.target.history.pageInfo.endCursor",
    answer: (q) => {
      const { issues } = graph(placeOf(q.variables.after)).data;
      return { data: { repository: { defaultBranchRef: { target: { history: issues } } } } };
    },
  },
  fhir: { // the link of the next page stands in a list of links
    ask: 'get("/fhir", mark ?? { status: "active" })',
    list: "entry",
    next: nextIn("link", "relation", "url"),
    answer: (q) =>
      page("entry", Number(q.skip ?? 0), (next) => ({ link: links("relation", "url", "fhir", next) })),
  },
  stac: {
    ask: 'get("/stac", mark ?? { status: "active" })',
    list: "features",
    next: nextIn("links", "rel", "href"),
    answer: (q) =>
      page("features", Number(q.skip ?? 0), (next) => ({ links: links("rel", "href", "stac", next) })),
  },
  arcgis: {
    ask: 'get("/arcgis", { resultOffset: out.length, resultRecordCount: 100 })',
    list: "features",
    next: "answer.exceededTransferLimit",
    answer: (q) =>
      page("features", Number(q.resultOffset), (next) => next ? { exceededTransferLimit: true } : {}),
  },
  moved: { // the link of the next page has another form of the path, and the script keeps its own
    ask: 'get("/moved/all.json", { term: "red", ...mark })',
    next: "answer.next_page_url && Object.fromEntries(new URL(answer.next_page_url).searchParams)",
    answer: (q) =>
      page("data", ((q.page ?? 1) - 1) * 100, (next) => ({
        next_page_url: next && here(`/moved/all/?locale=en&page=${next / 100 + 1}&term=red`),
      })),
  },
  formatted: { // the link of the next page has a number, and it loses the format
    ask: 'get("/formatted", mark ?? { f: "json", term: "red" })',
    next:
      "answer.next_collection_link && Object.fromEntries(new URL(answer.next_collection_link).searchParams)",
    answer: (q) =>
      page("data", Number(q.offset ?? 0), (next) => ({
        next_collection_link: next && here(`/formatted?offset=${next}&term=red`),
      })),
  },
  counted: { // a bare list, where each record is a list too, and its total in a header
    ask: 'get("/counted", { _page: mark, page: mark })',
    list: "slice()",
    first: "1",
    next: "answer.length === 100 && mark + 1",
    answer: (q) => bare((q.page - 1) * 100, { "x-total-count": "250" }, ({ id }) => [id, "red"]),
  },
  ranged: {
    ask: 'get("/ranged", { offset: out.length })',
    list: "slice()",
    next: "answer.length === 100",
    answer: (q) => bare(Number(q.offset), { "content-range": `${q.offset}-${Number(q.offset) + 99}/250` }),
  },
  wiki_pages: { // no list: an object holds the records, each one under its id
    ask: 'get("/wiki_pages", { generator: "categorymembers", ...(mark ? { gcmcontinue: mark } : {}) })',
    list: "query && Object.values(answer.query.pages)",
    next: "answer.continue?.gcmcontinue",
    answer: (q) => {
      const { data, ...around } = page(
        "data",
        placeOf(q.gcmcontinue),
        (next) =>
          next ? { continue: { gcmcontinue: mark(next), continue: "gcmcontinue||" } } : { batchcomplete: "" },
      );
      return { ...around, query: { pages: byId(data) } };
    },
  },
  csv: { // a text, and a header says that there is more
    ask: 'get("/csv", { page: mark })',
    first: "1",
    list: 'trim().split("\\n").slice(1)',
    next: 'answer.trim().split("\\n").length > 100 && mark + 1',
    answer: (q) => {
      const { data, link } = page("data", (q.page - 1) * 100, (next) => next ? { link: isNext } : {});
      return new Response(tableOf(data), link ? { headers: { link } } : {});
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
  // the names that Strapi, Magento and ServiceNow give to the number of a page, or of a record
  ...Object.fromEntries(
    ["pagination[page]", "searchCriteria[currentPage]"].map((name, i) => [`page_${i}`, {
      ask: `get("/page_${i}", { "${name}": mark })`,
      first: "1",
      next: "answer.total > out.length && mark + 1",
      answer: (q) => page("data", (q[name] - 1) * 100, () => ({ total: 250 })),
    }]),
  ),
  ...Object.fromEntries(
    ["pagination[start]", "sysparm_offset"].map((name, i) => [`row_${i}`, {
      ask: `get("/row_${i}", { "${name}": out.length })`,
      next: "answer.total > out.length",
      answer: (q) => page("data", Number(q[name]), () => ({ total: 250 })),
    }]),
  ),
};

const tableOf = (some) => `id,day\n${some.map(({ id }) => `${id},2026-01-01\n`).join("")}`;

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

const failed = (status) => Response.json({ error: "no" }, { status }), FAILED = failed(400);
const EMPTY = [ // first pages with no list, and each one says that the list is empty
  {},
  new Response(null, { status: 204 }),
  { data: null, next: null, errors: [] },
  { data: null, paging: { page: 1, has_more: false } },
  { meta: { result_count: 0 } },
  { kind: "list", resultSizeEstimate: 0 },
];
const UNCLEAR = [ // and these do not say it: the door can name a wrong place
  { kind: "list" },
  { paging: { page: 1, has_more: false } },
  { code: 40001, message: "no", data: null },
  { items: rows.slice(0, 1), data: null, deleted: { count: 0 } },
  { total: 5 },
  { data: {} },
];
/** Lists for all(): what the source answers to these parameters. */
const WHOLE = {
  ...Object.fromEntries([...EMPTY, ...UNCLEAR].map((body, i) => [`first-${i}`, () => body])),
  // one record on a page, and no id
  single: ({ page: n = 1 }) => ({ data: n < 4 ? [{ day: Number(n) }] : [] }),
  // the same page again after another one: with no id, these can be two records
  seesaw: ({ page: n = 1 }) => ({ data: n < 4 ? [{ day: n % 2 }] : [] }),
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
  // the same for a filter, where the page has a name of its own
  lost: ({ p = 1, status }) => {
    const all = status ? rows : [...rows, ...some("x", 150)], from = (p - 1) * 100;
    return {
      data: all.slice(from, from + 100),
      next: from + 100 < all.length ? `/lost?p=${Number(p) + 1}` : null,
    };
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
  // after their last page, these sources answer an error, and the first page says where the list ends
  wordpress: ({ page: n = 1 }) =>
    n > 3 ? FAILED : bare((n - 1) * 100, { link: `<https://x.test>; rel="${n < 3 ? "next" : "prev"}"` }),
  openfda: ({ offset = 0 }) =>
    offset >= 250 ? FAILED : page("data", Number(offset), () => ({ meta: { results: { total: 250 } } })),
  flagged: ({ page: n = 1 }) =>
    n > 3 ? FAILED : page("data", (n - 1) * 100, (next) => ({ has_more: next !== null })),
  numbered: ({ page: n = 1 }) =>
    n > 3 ? FAILED : page("data", (n - 1) * 100, () => ({ page: Number(n), total_pages: 3 })),
  headed: ({ page: n = 1 }) => n > 3 ? FAILED : bare((n - 1) * 100, { "x-total-count": "250" }),
  // the total counts one page only
  counted: ({ page: n = 1 }) =>
    bare((n - 1) * 100, n < 3 ? { "x-total-count": "100", link: isNext } : { "x-total-count": "50" }),
  // the same total of one page, and the second page fails
  cut: ({ page: n = 1 }) => n > 1 ? FAILED : bare(0, { "x-total-count": "100", link: isNext }),
  rick: ({ page: n = 1 }) =>
    n > 3 ? FAILED : page("data", (n - 1) * 100, (next) => ({ info: { next: next && "https://x.test" } })),
  // after its last page, this one sends nothing, and the next one leaves out its list
  zoho: ({ page: n = 1 }) =>
    n > 3
      ? new Response(null, { status: 204 })
      : page("data", (n - 1) * 100, (next) => ({ info: { more_records: next !== null } })),
  leaves: ({ page: n = 1 }) => ({ kind: "list", ...(n > 3 ? {} : page("data", (n - 1) * 100, () => ({}))) }),
  blank: ({ page: n = 1 }) => n > 3 ? { data: "" } : page("data", (n - 1) * 100, () => ({})),
  spaces: ({ page: n = 1 }) => n > 3 ? { data: " \n" } : page("data", (n - 1) * 100, () => ({})),
  // these two give a code with each page, and "No transactions found" or nothing after the last one
  coded: ({ page: n = 1 }) => page("data", (n - 1) * 100, () => ({ errorCode: "S10000", errorMsg: "OK" })),
  worded: ({ page: n = 1, most = 3 }) =>
    n > most
      ? { status: "0", message: "No transactions found", data: [] }
      : page("data", (n - 1) * 100, () => ({ status: "1", message: "OK" })),
  // these two stop on the way: after a page that says "more", and after a first page of an odd size
  halted: ({ cursor }) =>
    placeOf(cursor) > 100
      ? { code: 40100, message: "Too many requests", data: [] }
      : page("data", placeOf(cursor), (next) => ({ code: 0, message: "OK", next_cursor: mark(next) })),
  odd: ({ page: n = 1 }) => ({ message: n > 1 ? "Too many requests" : "Page 1", data: n > 1 ? [] : three }),
  // but these three are no page: the source is busy
  words: ({ page: n = 1 }) => n > 2 ? { data: "busy" } : page("data", (n - 1) * 100, () => ({})),
  busy: ({ page: n = 1 }) => n > 2 ? new Response("busy") : page("data", (n - 1) * 100, () => ({})),
  slow: ({ page: n = 1 }) => n > 2 ? { message: "slow down" } : page("data", (n - 1) * 100, () => ({})),
  // each answer holds an "error" which says that nothing is wrong, also the last one, which is empty
  tiktok: ({ cursor }) =>
    page("data", placeOf(cursor), () => ({
      next_cursor: cursor && placeOf(cursor) > 200 ? null : mark(placeOf(cursor) + 100),
      error: { code: "ok", message: "", log_id: "a1" },
    })),
  // the last page gives the mark of the page before it, and says that nothing is there
  contacts: ({ position = 0 }) =>
    page("data", Number(position), (next) => ({ "has-more": next !== null, next: next ?? Number(position) })),
  // the source gives no more than two pages, and the header of the second one names no next one
  stars: ({ page: n = 1 }) =>
    n > 2 ? failed(422) : bare((n - 1) * 100, { link: `<https://x.test>; rel="${n < 2 ? "next" : "prev"}"` }),
  // and this one gives its last page again
  lichess: ({ page: n = 1 }) => {
    const last = Math.min(n, 3);
    return page("data", (last - 1) * 100, (next) => ({ nextPage: next && last + 1 }));
  },
  // a list of ids, and a list of records beside it
  pubmed: ({ offset = 0 }) => ({
    result: {
      count: "250",
      ids: rows.slice(Number(offset), Number(offset) + 100).map(({ id }) => id),
      terms: [{ from: "a", to: "b" }, { from: "c", to: "d" }],
    },
  }),
  // an error before the end, where the source says that more comes, or says nothing of it
  limited: ({ page: n = 1 }) =>
    n > 1 ? { data: [], error: { code: 0, message: "Too many requests" } } : page("data", 0, () => ({})),
  broken: ({ page: n = 1 }) => n > 2 ? FAILED : page("data", (n - 1) * 100, () => ({ total: 250 })),
  silent: ({ page: n = 1 }) => n > 2 ? FAILED : page("data", (n - 1) * 100, () => ({ truncated: false })),
  // the end of what the source gives, which is not the end of the list: it counts more records
  pixabay: ({ page: n = 1 }) =>
    n > 3 ? FAILED : page("data", (n - 1) * 100, () => ({ total: 900, totalHits: 250 })),
  github_search: ({ page: n = 1 }) =>
    n > 3 ? failed(422) : page("data", (n - 1) * 100, (next) => ({
      total: 900,
      header: `<https://x.test>; rel="${next ? "next" : "prev"}"`,
    })),
  // after the last page, an error that says nothing of the list: the key, or the source itself
  locked: ({ page: n = 1 }) => n > 3 ? failed(403) : page("data", (n - 1) * 100, () => ({ total: 250 })),
  down: ({ page: n = 1 }) => n > 3 ? failed(500) : page("data", (n - 1) * 100, () => ({ total: 250 })),
  // a bare "last" can speak of something else: the link wins
  latest: ({ cursor }) =>
    page("data", placeOf(cursor), (next) => ({ last: true, next: next && `/latest?cursor=${mark(next)}` })),
  // a link with many parameters
  crowded: () => ({ data: rows, next: `/crowded?${some("a", 100_000).map(({ id }) => id).join("&")}` }),
  // many lists that stand apart, and a text that opens tags and closes none
  groups: () => ({
    data: rows,
    groups: Object.fromEntries(some("g", 20_000).map(({ id }) => [id, { name: id, data: some(id, 2) }])),
  }),
  tags: () => new Response(`<k ${"b".repeat(2_000_000)}${"<k>".repeat(700_000)}`),
  name: () => new Response(`<${"k-".repeat(1_000_000)}`),
  lines: () => new Response("Accepted" + "\n".repeat(300_000), { status: 202 }),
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
  "a round total, and a full last page": { // it can be a cap
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, 500), total: 1000 }),
    says: "there may be more",
  },
  "a round total, and a last page that is shorter": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, page === "3" ? 200 : 400), total: 1000 }),
  },
  ...Object.fromEntries(
    [ // a total that is reached, beside the word that it is a minimum, or that it is exact
      ["a minimum, as in Elasticsearch", { total: { value: 90, relation: "gte" } }, "there may be more"],
      ["a minimum, as in Solr", { numFound: 90, numFoundExact: false }, "there may be more"],
      ["exact, as in Elasticsearch", { total: { value: 90, relation: "eq" } }],
      ["exact, as in Solr", { numFound: 90, numFoundExact: true }],
    ].map(([name, around, says]) => [`a total that is ${name}`, {
      ask: ["{ size: 45, offset: 0 }", "{ size: 45, offset: 45 }"],
      answer: ({ offset }) => ({ data: rows.slice(Number(offset), Number(offset) + 45), ...around }),
      says,
    }]),
  ),
  "more records than a total that is a minimum, to the end": {
    ask: ["{ offset: 0 }", "{ offset: 100 }", "{ offset: 200 }"],
    answer: ({ offset }) => page("data", Number(offset), () => ({ total: { value: 200, relation: "gte" } })),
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
  ...Object.fromEntries(
    [["an id", (row) => row], ["no id", ({ id }) => ({ word: id })]].map(([name, rowOf]) => [
      `a whole list of records with ${name}, then a look at one of them for the total`,
      {
        ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }", "{ limit: 1 }"],
        answer: ({ page: n = 1, limit = 100 }) => {
          const from = (n - 1) * 100;
          return { data: rows.slice(from, from + Number(limit)).map(rowOf), total: 250 };
        },
      },
    ]),
  ),
  // the source gives 50 records at most for one question, and the script goes on by its own number
  ...Object.fromEntries(
    Object.entries({
      "to an empty page": () => ({}),
      "where a flag says the end": (next) => ({ has_more: next !== null }),
      "where the source gives the next place": (next) => ({ next_start: next }),
    }).map(([name, around]) => [`a place that leaves out some records, ${name}`, {
      ask: [0, 100, 200, 300].map((start) => `{ start: ${start}, limit: 100 }`),
      answer: ({ start: from }) => {
        const next = Number(from) + 50;
        return { data: rows.slice(Number(from), next), ...around(next < rows.length ? next : null) };
      },
      says: "NOT COMPLETE: some records of /cap",
    }]),
  ),
  "a source that gives 10 records, whatever the script asks": {
    ask: ["{ offset: 0, limit: 100 }", "{ offset: 100, limit: 100 }"],
    answer: ({ offset }) => ({ data: rows.slice(Number(offset), Number(offset) + 10) }),
    says: "NOT COMPLETE: some records of /cap",
  },
  "a page number that is left out": {
    ask: ["{}", "{ page: 2 }", "{ page: 4 }"],
    answer: ({ page: n = 1 }) => ({ data: some(`p${n}-`, n === "4" ? 9 : 90) }),
    says: "NOT COMPLETE: some records of /cap",
  },
  "an empty page that is far after the last records": {
    ask: ["{ offset: 0, limit: 1000 }", "{ offset: 1000, limit: 1000 }"],
    answer: ({ offset }) => ({ data: offset === "0" ? rows.slice(0, 100) : [] }),
    says: "there may be more",
  },
  "a source that gives 100 records, and counts as many for each page as the script asks": {
    ask: ["{ page: 1, limit: 1000 }", "{ page: 2, limit: 1000 }"],
    answer: ({ page }) => ({ data: page === "1" ? rows.slice(0, 100) : [] }),
    says: "there may be more",
  },
  "a list that ends with an empty page": {
    ask: ["{ page: 1, limit: 100 }", "{ page: 2, limit: 100 }"],
    answer: ({ page }) => ({ data: page === "1" ? rows.slice(0, 100) : [] }),
  },
  "places that the source gives, and that count something else": {
    ask: ["{}", "{ start: 857 }", "{ start: 1930 }"],
    answer: ({ start = 0 }) => ({
      data: some(`s${start}-`, 100),
      next_start: { 0: 857, 857: 1930 }[start] ?? null,
    }),
  },
  "a source that hides some records, and counts them": {
    ask: [0, 100, 200].map((offset) => `{ offset: ${offset}, limit: 100 }`),
    answer: ({ offset }) => ({
      data: rows.slice(Number(offset), Number(offset) + 100).filter((_, i) => (i + Number(offset)) % 31 > 2),
    }),
  },
  "an empty page in the middle, where the source hides all": {
    ask: [0, 100, 200].map((offset) => `{ offset: ${offset}, limit: 100 }`),
    answer: ({ offset }) => ({
      data: offset === "100" ? [] : rows.slice(Number(offset), Number(offset) + 100),
    }),
  },
  "pages that start with the same record, with no id": {
    ask: ["{}", "{ page: 1 }", "{ page: 2 }"],
    answer: ({ page = 1 }) => ({ data: [{ word: "a" }, { word: `b${page}` }], total: 4 }),
  },
  "a whole list, and a source that does not read the page number": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: () => ({ data: rows.slice(0, 90), total: 90 }),
    says: "SOME RECORDS COME TWICE: /cap",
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
  "a page number that the source does not read": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: () => ({ data: rows.slice(0, 100) }),
    says: "SOME RECORDS COME TWICE: /cap",
  },
  "a first page with no number, then page 1": {
    ask: ["{}", "{ page: 1 }", "{ page: 2 }"],
    answer: ({ page = 1 }) => ({ data: some(`p${page}-`, page === "2" ? 60 : 90) }),
  },
  "page 0 and page 1, which are the same page": {
    ask: ["{ page: 0 }", "{ page: 1 }"],
    answer: () => ({ data: rows.slice(0, 100) }),
    says: "SOME RECORDS COME TWICE: /cap",
  },
  "no page number and page 2, which are the same page": {
    ask: ["{}", "{ page: 2 }"],
    answer: () => ({ data: rows.slice(0, 100) }),
    says: "SOME RECORDS COME TWICE: /cap",
  },
  "a look with no number, then page 0 and page 1, which are the same page": {
    ask: ["{}", "{ page: 0 }", "{ page: 1 }"],
    answer: () => ({ data: rows.slice(0, 100) }),
    says: "SOME RECORDS COME TWICE: /cap",
  },
  "a place that also counts the records that the source hides": {
    ask: ["{ start: 0 }", "{ start: 90 }"],
    answer: ({ start }) => ({
      data: rows.slice(Number(start), Number(start) + 100).filter((_, i) => i % 10),
    }),
    says: "SOME RECORDS CAN COME TWICE: 9 ids of /cap",
  },
  "a script that asks for the second page too soon": {
    ask: ["{ start: 0 }", "{ start: 20 }"],
    answer: ({ start }) => ({ data: rows.slice(Number(start), Number(start) + 100) }),
    says: "SOME RECORDS CAN COME TWICE: 80 ids of /cap",
  },
  "an offset that goes up by one, as if it were a page number": {
    ask: ["{ offset: 0 }", "{ offset: 1 }"],
    answer: ({ offset }) => ({
      data: rows.slice(Number(offset), Number(offset) + 100).map(({ id }) => ({ id, stage: "open" })),
      total: 200,
    }),
    says: "SOME RECORDS CAN COME TWICE: 99 ids of /cap",
  },
  "the same for two lists, one page of each at a time": {
    ask: [0, 1].flatMap((offset) => [7, 8].map((owner) => `{ owner: ${owner}, offset: ${offset} }`)),
    answer: ({ owner, offset }) => {
      const from = Number(offset) + (owner === "8" ? 100 : 0);
      return { data: rows.slice(from, from + 90), total: 180 };
    },
    says: "SOME RECORDS CAN COME TWICE: 89 ids of /cap",
  },
  "the same, where each record has a score, which changes": {
    ask: ["{ offset: 0 }", "{ offset: 1 }"],
    answer: ({ offset }) => ({
      data: rows.slice(Number(offset), Number(offset) + 100)
        .map(({ id }, i) => ({ id, score: (i * 7 + Number(offset)) % 50 })),
      total: 200,
    }),
    says: "SOME RECORDS CAN COME TWICE: 99 ids of /cap",
  },
  "the same, on pages of three records": {
    ask: ["{ offset: 0 }", "{ offset: 1 }", "{ offset: 2 }"],
    answer: ({ offset }) => ({
      data: rows.slice(Number(offset), Number(offset) + 3).map(({ id }, i) => ({ id, rank: i + 1 })),
      total: 9,
    }),
    says: "SOME RECORDS CAN COME TWICE: 4 ids of /cap",
  },
  "a new record on top, while a script reads the list": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({ data: n === "1" ? rows.slice(0, 100) : rows.slice(99, 130), total: 131 }),
    says: "SOME RECORDS CAN COME TWICE: 1 id of /cap",
  },
  "a new record on top, where the one that comes again has changed": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({
      data: (n === "1" ? rows.slice(0, 100) : rows.slice(99, 130)).map(({ id }) => ({ id, likes: n })),
    }),
    says: "SOME RECORDS CAN COME TWICE: 1 id of /cap",
  },
  "the same, where the source counts as many records as came: one of them is missing": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({ data: n === "1" ? rows.slice(0, 100) : rows.slice(99, 130), total: 131 }),
    says: "gave 130 records, and the source says 131 in total",
  },
  "the same, where that record has changed too": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({
      data: (n === "1" ? rows.slice(0, 100) : rows.slice(99, 130)).map(({ id }) => ({ id, likes: n })),
      total: 131,
    }),
    says: "gave 130 records, and the source says 131 in total",
  },
  "the same id by right: the source counts a line for each day": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({ data: rows.slice(0, 90).map(({ id }) => ({ id, day: n })), total: 180 }),
  },
  "the same, where the values change too": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({
      data: rows.slice(0, 100 - n * 10).map(({ id }) => ({ id, clicks: id * n, day: `2026-01-0${n}` })),
    }),
  },
  "the same, where the source gives no total": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page: n }) => ({ data: rows.slice(0, 100 - n * 10).map(({ id }) => ({ id, day: n })) }),
  },
  "the same, where a day takes two pages": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }", "{ page: 4 }"],
    answer: ({ page: n }) => ({
      data: rows.slice(n % 2 * 90, n % 2 * 90 + 90).map(({ id }) => ({ id, day: Math.ceil(n / 2) })),
      total: 360,
    }),
  },
  // campaigns for each of four days: a day does not end with its page
  ...Object.fromEntries(
    [[100], [130], [190], [100, 400], [130, 520], [190, 760], [198, 792], [199, 796], [225, 900]].map(
      ([size, total]) => {
        const days = [1, 2, 3, 4].map((n) => `2026-01-0${n}`);
        const lines = days.flatMap((day) => some("x", size).map(({ id }) => ({ id, clicks: 5, day })));
        return [`a report of ${size} campaigns, ${total ? "with a" : "with no"} total`, {
          ask: Array.from({ length: Math.ceil(lines.length / 100) }, (_, i) => `{ page: ${i + 1} }`),
          answer: ({ page: n }) => ({
            data: lines.slice((n - 1) * 100, n * 100),
            ...(total ? { total } : { has_more: n * 100 < lines.length }),
          }),
        }];
      },
    ),
  ),
  "the same, where a day takes two pages, and no total": { // this can be a list that moves too
    ask: [1, 2, 3, 4].map((n) => `{ page: ${n} }`),
    answer: ({ page: n }) => {
      const lines = ["2026-01-01", "2026-01-02"].flatMap((day) =>
        rows.slice(0, 190).map(({ id }) => ({ id, day }))
      );
      return { data: lines.slice((n - 1) * 95, n * 95), has_more: n < 4 };
    },
    says: "SOME RECORDS CAN COME TWICE: 190 ids of /cap",
  },
  "a scroll of records with no id": {
    ask: ["{}", '{ scroll_param: "s-1" }', '{ scroll_param: "s-1" }'],
    answer: (q) => {
      const { data, ...around } = WAYS.constant.answer(q);
      return { ...around, data: data.map(({ id }) => ({ word: id })) };
    },
  },
  "a total that counts each page": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, 70), total: 70 }),
    says: "there may be more",
  },
  "fewer records than the script asked, and a total that counts them": {
    ask: ["{ limit: 500 }"],
    answer: () => ({ data: rows.slice(0, 50), total: 50 }),
  },
  "an error beside the records": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, 90 / page), errors: page === "1" ? [{ line: 1 }] : [] }),
    says: "THE SOURCE GAVE AN ERROR beside the records of /cap",
  },
  "more errors than records": {
    ask: ["{}"],
    answer: () => ({
      data: { orders: { nodes: rows.slice(0, 2) } },
      errors: some("e", 9).map(() => ({ line: 1 })),
    }),
    says: "THE SOURCE GAVE AN ERROR beside the records of /cap",
    counts: 2,
  },
  "the same, and a second try that gives them all": {
    ask: ["{ limit: 90 }", "{ limit: 95 }"],
    answer: ({ limit }) =>
      limit === "90" ? { data: rows.slice(0, 40), errors: [{ line: 1 }] } : { data: rows.slice(0, 90) },
  },
  "the same, in an answer with an id, which can be the one of the request": {
    ask: ["{}"],
    answer: () => ({ id: "req-81", error: "Stopped after 10 seconds", data: rows.slice(0, 90) }),
    says: "THE SOURCE GAVE AN ERROR beside",
  },
  "a query that failed, with an id and no record": {
    ask: ["{}"],
    answer: () => ({ id: "query-81", error: "Syntax error", data: [] }),
    says: "1 question got an error",
  },
  "an error in place of the next page, with the code 0": {
    ask: ["{}", '{ cursor: "t1" }'],
    answer: ({ cursor }) =>
      cursor
        ? { data: [], next_cursor: null, error: { code: 0, message: "Too many requests" } }
        : { data: rows.slice(0, 90), next_cursor: "t1" },
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "an error that comes as a good answer, in place of the second page": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => page === "1" ? { data: rows.slice(0, 90) } : { error: "Too many requests" },
    says: "1 question got an error",
  },
  "the error of JSON-RPC, which gives an id to each answer": {
    ask: ["{}"],
    answer: () => ({ jsonrpc: "2.0", id: 1, error: { code: 200, message: "Server Error" } }),
    says: "1 question got an error",
  },
  "a job with no list, and the error is its own": {
    ask: ["{}"],
    answer: () => ({ id: 12, status: "failed", error: "Step 3 failed" }),
  },
  "one record for each of 30 days": {
    ask: ["{ limit: 500 }"],
    answer: () => ({
      data: rows.slice(0, 30).map((_, i) => ({ date_start: new Date(864e5 * i).toISOString().slice(0, 10) })),
    }),
  },
  "two errors in place of the next page": {
    ask: ["{}", '{ cursor: "t1" }'],
    answer: ({ cursor }) =>
      cursor ? { errors: [{ line: 1 }, { line: 2 }] } : { data: rows.slice(0, 100), next_cursor: "t1" },
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "the same, for a page that has a question of its own": {
    ask: ["{}", '{ q: "next", cursor: "t1" }'],
    answer: ({ cursor }) =>
      cursor
        ? { message: "Not valid", details: [{ line: 1 }, { line: 2 }] }
        : { data: rows.slice(0, 100), next_cursor: "t1" },
    says: "NOT COMPLETE: the last answer of /cap",
  },
  "a last page that leaves out its list, and still holds another one": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({
      ...(page === "1" ? { data: rows.slice(0, 90) } : {}),
      facets: [{ name: "a" }, { name: "b" }],
    }),
    counts: 90,
  },
  "a full last page, after a page that gave a mark": {
    ask: ["{ limit: 50 }", '{ limit: 50, cursor: "t1" }'],
    answer: ({ cursor }) =>
      cursor ? { data: rows.slice(50, 100) } : { data: rows.slice(0, 50), next_cursor: "t1" },
  },
  "all that the source gives, and a bigger total beside it": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }"],
    answer: ({ page: n }) => page("data", (n - 1) * 100, () => ({ total: 900, totalHits: 250 })),
    says: "gives a total of 900: if it counts records, the list is NOT COMPLETE",
  },
  "the same, where the bigger total is an amount": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }"],
    answer: ({ page: n }) =>
      page("data", (n - 1) * 100, () => ({ total: 900, total_count: 250, currency: "EUR" })),
  },
  "as many records as the script asked, and no word on the others": {
    ask: ["{ page: 1, per_page: 70 }"], // 100 is a usual number, and 70 is not
    answer: () => ({ data: rows.slice(0, 70) }),
    says: "there may be more",
  },
  ...Object.fromEntries(
    "rowLimit sysparm_limit pagination[limit] pagination[pageSize] searchCriteria[pageSize] limit_page_length"
      .split(" ")
      .map((name) => [`as many records as "${name}" says`, {
        ask: [`{ "${name}": 70 }`],
        answer: () => ({ data: rows.slice(0, 70) }),
        says: "there may be more",
      }]),
  ),
  ...Object.fromEntries(
    Object.entries({
      "the text of a query": '{ query: "{ issues(first: 70) { id } }" }',
      "a variable": '{ query: "query($n: Int) { issues(first: $n) { id } }", variables: { n: 70 } }',
      "a list of questions": "{ requests: [{ limit: 70 }] }",
    }).map(([name, params]) => [`as many records as ${name} says`, {
      ask: [params],
      answer: () => ({ data: rows.slice(0, 70) }),
      says: "there may be more",
    }]),
  ),
  "a usual number of records, and no word on the others": {
    ask: ["{}"],
    answer: () => ({ data: rows.slice(0, 30) }),
    says: "there may be more",
  },
  "a usual number of records on a last page that is shorter": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, page === "1" ? 100 : 50) }),
  },
  "a last page as long as the one before, and no word on the others": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => ({ data: some(`p${page}-`, 70) }),
    says: "there may be more",
  },
  "as many records as a number that is no size": {
    ask: ["{ min_score: 42, account: 42, max_age_days: 42, page_id: 42 }"],
    answer: () => ({ data: rows.slice(0, 42) }),
  },
  "pages that stand in the text of a query, and a last page that leaves out its list": {
    ask: [1, 101, 201].map((n) => `{ query: "select * from Bill startposition ${n} maxresults 100" }`),
    answer: ({ query }) => {
      const from = Number(/startposition (\d+)/.exec(query)[1]) - 1;
      return { time: "now", ...(from < 200 ? { data: rows.slice(from, from + 100) } : {}) };
    },
  },
  // the source changes the order of its records between two questions
  "two pages that start with the same record": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }", "{ page: 3 }"],
    answer: ({ page }) => ({
      data: page === "3" ? [rows[40], ...rows.slice(80, 119)] : rows.slice(40 * page - 40, 40 * page),
      total: 120,
    }),
    says: "1 minute ago, SOME RECORDS CAN COME TWICE: 1 id of /cap",
  },
  "pages that come again with one new record each": {
    ask: ["{ page: 1 }", "{ page: 2 }", "{ page: 3 }", "{ page: 4 }"],
    answer: ({ page }, from = page % 2 ? 0 : 50) => ({
      data: page < 3
        ? rows.slice(from, from + 50)
        : [...rows.slice(from, from + 49), rows[150 + Number(page)]],
      total: 200,
    }),
    says: "SOME RECORDS CAN COME TWICE: 98 ids of /cap",
  },
  "the keys of a Cosmos chain, to the end": {
    ask: ["{}", "{ 'pagination.key': 'FAI1' }", "{ 'pagination.key': 'FAI2' }"],
    answer: (asked) => {
      const page = Number(asked["pagination.key"]?.at(-1) ?? 0),
        next_key = page < 2 ? `FAI${page + 1}` : null;
      return {
        data: rows.slice(90 * page, 90 * page + 90 - 20 * page),
        pagination: { next_key, total: "0" },
      };
    },
  },
  "a page that is not ready, and has no list": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) =>
      page === "1" ? { status: "ready", data: rows.slice(0, 37) } : { status: "processing" },
    says: "NOT COMPLETE: the source did not finish its work when it answered /cap",
  },
  "a look at the first page, which then comes in another order": {
    ask: ["{}", "{ page: 1 }", "{ page: 2 }"],
    answer: ({ page = 1 }, [first, ...others] = rows.slice(40 * page - 40, 40 * page)) => ({
      data: page === 1 ? [first, ...rows.slice(100, 139)] : [first, ...others],
      total: 250,
    }),
    says: "in 3 answers, NOT COMPLETE: /cap",
  },
  // a list of 37 records, and a script that turns its pages by 100
  ...Object.fromEntries(
    ["{ offset: 0, limit: 100 }", "{}"].flatMap((first) =>
      [{}, { total: 37 }].map((
        around,
      ) => [`a short list and its empty page: ${first}, ${Object.keys(around)}`, {
        ask: [first, "{ offset: 100, limit: 100 }", "{ offset: 200, limit: 100 }"],
        answer: ({ offset = "0" }) => ({ data: offset === "0" ? rows.slice(0, 37) : [], ...around }),
      }])
    ),
  ),
  "50 records, their total, and an empty page": {
    ask: ["{ offset: 0, limit: 100 }", "{ offset: 100, limit: 100 }"],
    answer: ({ offset }) => ({ data: offset === "0" ? rows.slice(0, 50) : [], total: 50 }),
  },
  "a mark of the next page in the offset, as in HubSpot": {
    ask: ["{}", "{ offset: 16562 }", "{ offset: 48113 }"],
    answer: ({ offset = 0 }) => {
      const next = { 0: 16562, 16562: 48113 }[offset];
      return { data: some(`h${offset}-`, 100), hasMore: next !== undefined, offset: next ?? 99999 };
    },
  },
  "the offset of the question in the answer": {
    ask: ["{ offset: 0, limit: 400 }", "{ offset: 400, limit: 400 }"],
    answer: ({ offset }) => ({
      data: rows.slice(0, 100).map(({ id }) => ({ id: offset + id })),
      offset: Number(offset),
    }),
    says: "NOT COMPLETE: some records of /cap",
  },
  "another list in each answer, always the same, with no id": {
    ask: [0, 100, 200].map((offset) => `{ offset: ${offset} }`),
    answer: ({ offset }) => ({
      open: { nodes: rows.slice(Number(offset), Number(offset) + 100), totalCount: 250 },
      closed: { nodes: some("c", 40).map(({ id }) => ({ title: id })), totalCount: 100 },
    }),
    says: "gave 40 records, and the source says 100 in total",
  },
  "a header that says nothing of the pages": {
    ask: ["{}"],
    answer: () => Response.json(rows.slice(0, 100), { headers: { "x-truncated": "false" } }),
    says: "there may be more",
  },
  // texts: a table with two records for each page, and three pages
  ...Object.fromEntries(
    Object.entries({
      "a table with numbers": ["id,name", (n) => `${n},a`],
      "a table of words": ["name,city", (n) => `n${n},Paris`],
      "a table with no names": [null, (n) => `n${n},Paris`],
      "a table with years as names": ["name,2025,2026", (n) => `n${n},5,6`],
    }).flatMap(([name, [names, line]]) =>
      [[3], [2, "NOT COMPLETE: /cap"]].map(([last, says]) => [`${name}, ${last} pages of 3`, {
        ask: [1, 2, 3].slice(0, last).map((page) => `{ page: ${page} }`),
        answer: ({ page }) => {
          const lines = [2 * page - 1, 2 * page].map(line);
          return new Response([...(names ? [names] : []), ...lines].join("\n"), {
            headers: { "x-total-count": "6" },
          });
        },
        says,
      }])
    ),
  ),
  "a table with no names, and an empty cell at the top of a page": {
    ask: ["{ page: 1 }", "{ page: 2 }"],
    answer: ({ page }) => {
      const lines = page === "1" ? ["ann,1", "bob,2"] : ["cleo,", "dan,4"];
      return new Response(lines.join("\n"), { headers: { "x-total-count": "4" } });
    },
  },
  "a table with a line for each day of a month": {
    ask: ["{}"],
    answer: () =>
      new Response(`day,n\n${some("", 30).map(({ id }) => `2026-11-${id.padStart(2, "0")},5`).join("\n")}`),
  },
  "a text after a full page": {
    ask: ["{ page: 1, limit: 100 }", "{ page: 2, limit: 100 }"],
    answer: ({ page }) => page === "1" ? { data: rows.slice(0, 100) } : "busy",
    says: "there may be more",
  },
  "a total that can be an amount": {
    ask: ["{}"],
    answer: () => ({ data: rows.slice(0, 100), total: 250, currency: "EUR" }),
    says: "if it counts records, the list is NOT COMPLETE",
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
  "the same in a filter": ["{}", '{ filter: { from: "100" } }'],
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

/** One answer, if it says that more exists, and for some of them how many records it holds. */
const ONE = {
  "an empty page before the others": [{ files: [], nextPageToken: "t1" }, true],
  "the question how many": [{ items: [], total: 250 }, false],
  "one record with some words": [{ id: "r1", tags: ["a", "b"], total: 99 }, false],
  "a thing with a cursor of its own": [{ id: 5, theme: "dark", cursor: "pointer" }, false],
  "the next step of a form": [{ step: 1, next: "address" }, false],
  "rows that are lists, and their columns": [
    { data: { cols: [{ name: "day" }, { name: "n" }], rows: rows.map((_, i) => [i, 1]) }, row_count: 250 },
    false,
  ],
  // the names that real sources give to their total, or to the mark of their next page
  ...Object.fromEntries(
    [
      ["number_of_results", 250],
      ["num_rows_total", 250],
      ["found", 250],
      ["opensearch:totalResults", "250"],
      ["@total", "250"],
      ["totalFound", 250],
      ["estimatedTotalHits", 250],
      ["numberMatched", 250],
      ["nbResults", 250],
      ["recordsFiltered", 250],
      ["next_batch", "t1"],
      ["nextPageKey", "t1"],
      ["pageKey", "t1"],
      ["search_cutoff", true],
      ["continuation", "t1"],
      ["$skipToken", "t1"],
      ["nextPageNumber", 2],
      ["next_page_offset", 101],
      ["moreDataAvailable", true],
      ["endOfRecords", false],
    ].map(([name, v]) => [name, [{ data: rows.slice(0, 100), [name]: v }, true]]),
  ),
  "the next key of a Cosmos chain": [
    { validators: rows.slice(0, 90), pagination: { next_key: "FAI=", total: "0" } },
    true,
  ],
  "no next key": [{ validators: rows.slice(0, 90), pagination: { next_key: null, total: "0" } }, false],
  "an empty page key, as in Alchemy": [{ result: { transfers: rows.slice(0, 90), pageKey: "" } }, false],
  "the total of Tableau": [
    { pagination: { pageNumber: "1", totalAvailable: "250" }, users: { user: rows.slice(0, 90) } },
    true,
  ],
  "the records before a filter, and those after it": [
    { data: rows, recordsTotal: 900, recordsFiltered: 250 },
    false,
  ],
  "an estimate beside a flag that says the end": [
    { data: rows, estimated_total: 254, has_more: false },
    false,
  ],
  "a page that counts from 0, its total, and a time": [
    { data: rows.slice(0, 100), page: 1, nbPages: 2, nbHits: 250, timings: { total: 300 } },
    true,
  ],
  "a time that is called a total": [{ data: rows.slice(0, 100), timings: { total: 300 } }, false],
  "a count beside the list, and a total that stands deeper": [
    { data: rows.slice(0, 100), hits: 250, stats: { total: 100 } },
    true,
  ],
  "the parts of a search engine, which are more than its hits": [
    { _shards: { total: 900 }, hits: { total: { value: 250 }, hits: rows } },
    false,
  ],
  "a total that stands far from the list": [
    { data: rows.slice(0, 100), stats: { by: { day: { all: { total: 300 } } } } },
    false,
  ],
  "the number of the last page, and a cursor": [
    { data: rows.slice(0, 100), page: 3, pages: 3, next_cursor: "t1" },
    true,
  ],
  "the number of the pages, and a flag of something else": [
    { data: rows.slice(0, 100), page: 1, total_pages: 3, filters: { has_more: false } },
    true,
  ],
  "the number of pages, and some numbers of other things": [
    { data: rows.slice(0, 100), total_page_count: 250, found: true, total_bytes: 9000, totalTimeMs: 300 },
    false,
  ],
  "the facts in a list of one object": [
    { messages: [{ status: "ok", count: 100, total: "250" }], collection: rows.slice(0, 100) },
    true,
  ],
  "the facts in a list of one object, and no record": [
    { messages: [{ status: "ok", count: 0, total: "0" }], collection: [] },
    false,
    0,
  ],
  "one message, which is a record and not a fact": [
    { ok: true, messages: [{ type: "message", text: "hello" }], has_more: true },
    true,
    1,
  ],
  "one record that stands deep, and a next page": [
    { data: { issues: { nodes: rows.slice(0, 1), pageInfo: { hasNextPage: true } } }, errors: [] },
    true,
    1,
  ],
  "one record that stands deep, with a mark in it": [
    { data: { issues: { edges: [{ cursor: "t1", node: { id: "r1" } }] } } },
    false,
    1,
  ],
  "one record that stands deep, and a total that can be an amount": [
    { data: { invoice: { lines: rows.slice(0, 1), total: 900 } } },
    false,
    1,
  ],
  "the comments of one issue, and a next page of them": [
    { data: { issues: { nodes: [{ id: "r1", comments: { nodes: rows.slice(0, 9), next: "t1" } }] } } },
    true,
    9,
  ],
  "one record, and a list of links": [
    { link: [{ relation: "self", url: "/a" }, { relation: "next", url: "/b" }], entry: rows.slice(0, 1) },
    true,
  ],
  "a list of links that are records": [
    { data: rows.map(({ id }) => ({ rel: "nofollow", url: id })), total: 900 },
    true,
  ],
  "records with a place in a row, and no address": [
    { data: rows.slice(0, 100).map(({ id }, i) => ({ rel: i ? "other" : "first", id })), total: 900 },
    true,
  ],
  "the stars of a product, which are no records": [
    { count: 1250, average: 4.2, ratings: { 1: { count: 50 }, 2: { count: 100 }, 3: { count: 1100 } } },
    false,
  ],
  "records by id, and one that does not exist": [
    {
      continue: { plcontinue: "5|0" },
      query: { pages: { "-1": { title: "Nothing" }, 736: { pageid: 736 } } },
    },
    true,
    2,
  ],
  "a list of ids, as in PubMed": [{ esearchresult: { count: "250", idlist: ["5001", "5002"] } }, true, 2],
  "a list of ids, and how the source read two words of the question": [
    {
      esearchresult: {
        count: "3",
        idlist: ["5001", "5002", "5003"],
        translationset: [{ from: "a", to: "b" }, { from: "c", to: "d" }],
      },
    },
    false,
    3,
  ],
  "things with the names that the question gave them": [
    { data: Object.fromEntries(some("repo", 50).map(({ id }) => [id, { id: `R_${id}` }])) },
    false,
    0,
  ],
  "a number that says if this is the last page": [{ is_last_page: 0, data: rows.slice(0, 90) }, true],
  "the same number at the end": [{ is_last_page: 1, data: rows.slice(0, 90) }, false],
  "two lists in one answer: the total of the other one": [
    { data: { other: { totalCount: 900, nodes: rows.slice(0, 2) }, mine: { nodes: rows, totalCount: 250 } } },
    true,
  ],
  "two lists in one answer, which are whole": [
    { data: { other: { totalCount: 2, nodes: rows.slice(0, 2) }, mine: { nodes: rows, totalCount: 250 } } },
    false,
  ],
  "the values of a filter, which are more than those that came": [
    { results: rows, total: 250, facets: { brand: { total: 57, results: rows.slice(0, 9) } } },
    false,
  ],
  "records in an object, each one under its id, and a next page": [
    { continue: { gcmcontinue: "p|2", continue: "-||" }, query: { pages: byId(rows.slice(0, 40)) } },
    true,
    40,
  ],
  "no record, and the mark of a next page": [
    { batchcomplete: "", continue: { gcmcontinue: "p|2", continue: "-||" } },
    true,
  ],
  "a list that stands under nine names": [
    "abcdefgh".split("").reduce((held, name) => ({ [name]: held }), { nodes: rows.slice(0, 90), next: "t1" }),
    true,
    90,
  ],
  // a sign can also be a text or a number
  ...Object.fromEntries(
    [
      ["has_more", "true", true],
      ["has_more", "false", false],
      ["has_next", 1, true],
      ["has_next", 0, false],
      ["rows_truncated", 2000, true],
      ["total", "1,250", true],
    ].map(([name, v, isMore]) => [`${name}: ${v}`, [{ data: rows.slice(0, 90), [name]: v }, isMore]]),
  ),
  "the number of the records that are left": [
    { response: { cursor: 0, results: rows.slice(0, 90), count: 90, remaining: 160 } },
    true,
  ],
  "no record that is left": [
    { response: { cursor: 160, results: rows.slice(0, 90), count: 90, remaining: 0 } },
    false,
  ],
  "the number of the questions that are left": [
    { data: rows.slice(0, 90), rate: { count: 1, limit: 100, remaining: 99 } },
    false,
  ],
  "the same number alone": [{ data: rows.slice(0, 90), rate: { remaining: 99 } }, false],
};

const some90 = rows.slice(0, 90), lines90 = some90.map((row) => JSON.stringify(row)).join("\n");
/** What the headers say of the next page, and texts that are lists: the answer, its headers, if more exists. */
const SENT = {
  "a mark of the next page": [some90, { "x-ms-continuationtoken": "t1" }, true],
  "the number of the next page": [some90, { "x-next-page": "2" }, true],
  "no number of a next page": [some90, { "x-next-page": "" }, false],
  "the page and the number of pages": [some90, { "x-page": "1", "x-total-pages": "3" }, true],
  "an object that says more": [some90, { "x-pagination": '{"TotalCount":250,"HasNext":true}' }, true],
  "an object that says the end": [some90, { "x-pagination": '{"TotalCount":90,"HasNext":false}' }, false],
  "an object that gives a total": [some90, { "x-pagination": '{"TotalCount":250}' }, true],
  "a full page, and no more": [rows.slice(0, 100), { "x-has-more": "false" }, false, 100],
  "the total of Copper": [some90, { "x-pw-total": "250" }, true],
  "the questions that are left": [
    some90,
    { "x-ratelimit-remaining": "99", "x-ratelimit-limit": "100", "x-request-id": "r1" },
    false,
  ],
  "a table, and a link": [tableOf(some90), { link: isNext }, true],
  "a table, and a total": [tableOf(some90), { "x-total-count": "250" }, true],
  "a table, and its own total": [tableOf(some90), { "x-total-count": "90" }, false],
  "a table, and no word on the others": [tableOf(some90), {}, false],
  "a table that holds the end of a line in quotes": [
    `id,text\n${some90.map(({ id }) => `${id},"two\nlines"\n`).join("")}`,
    { "x-total-count": "90" },
    false,
  ],
  "lines of JSON, and a total": [lines90, { "x-total-count": "250" }, true],
  "lines of JSON, and their own total": [lines90, { "x-total-count": "90" }, false],
  "an object that says nothing of the pages": [some90, { "x-quota": '{"count":250,"period":"day"}' }, false],
};

/** What a source answers before its work is done, its status, and the name of that work. */
const WORKING = {
  databricks: [{ statement_id: "01ef-5a", status: { state: "PENDING" } }, 200, "01ef-5a"],
  bigquery: [{ jobReference: { jobId: "job_5a", location: "EU" }, jobComplete: false }, 200, "job_5a"],
  athena: [{ QueryExecution: { QueryExecutionId: "5a-01", Status: { State: "RUNNING" } } }, 200, "5a-01"],
  elastic: [
    { id: "Fm5a", is_partial: true, is_running: true, response: { hits: { hits: [] } } },
    200,
    "Fm5a",
  ],
  snowflake: [{ statementHandle: "01b2-5a", message: "Asynchronous execution in progress." }, 202, "01b2-5a"],
  exports: [{ id: 12, status: "queued" }, 202, "12"],
  esql: [{ id: "Fm5c", is_running: true }, 200, "Fm5c"],
  esql_lists: [
    { id: "Fm5d", is_running: true, documents_found: 0, columns: [], values: [] },
    200,
    "Fm5d",
  ],
  druid: [
    { queryId: "query-5a", state: "ACCEPTED", schema: [{ name: "a" }, { name: "b" }] },
    200,
    "query-5a",
  ],
  cloudwatch: [{ status: "Scheduled", queryLanguage: "CWLI", results: [] }],
  github: [{}, 202],
  nothing: [null, 202],
  state: [{ status: "running", data: [], has_more: true }, 200],
  firecrawl: [{ success: true, status: "scraping", total: 36, completed: 0, data: [] }],
  part: [{ status: "running", data: rows.slice(0, 20) }, 202],
  text: ["Accepted", 202],
  thing: [{ export: { id: "E-5", status: "running", columns: ["a", "b"] } }, 202],
  named_list: [{ status: "running", products: [], error: "not ready" }],
  rows_of_cells: [{ status: "Running", results: [[{ field: "a", value: "1" }]] }], // CloudWatch
  echo: [{ status: "running", results: [], params: { ids: [5, 6] } }],
  first_rows: [{ query_id: "Q-5", status: "running", data: rows.slice(10, 47), total: 37 }],
  first_hits: [
    { id: "Fm5b", is_partial: true, is_running: true, response: { hits: { hits: rows.slice(0, 20) } } },
    200,
    "Fm5b",
  ],
};
/** And good answers that hold the same words, or the same status. */
const DONE = {
  search: [{ job_id: "J-7", report_id: 44, status: "running", data: rows.slice(0, 90), has_more: true }],
  order: [{ id: 5, status: "pending", amount: 3 }],
  bare_order: [{ order: "A-5", status: "processing", amount: 3 }],
  match: [{ match: "a-b", status: "scheduled", results: [] }],
  invitation: [{ email: "a@b.example", status: "accepted", items: [] }],
  job_ad: [{ job: "Cook", job_language: "fr", status: "scheduled", items: [] }],
  orders: [{ data: [{ id: 5, status: "pending" }, { id: 6, status: "pending" }] }],
  job: [{ id: 5, run_id: 7, status: "in_progress", steps: [{ status: "queued" }, { status: "queued" }] }],
  databricks: [{ statement_id: "01ef-5a", status: { state: "SUCCEEDED" }, result: { rows: [[1], [2]] } }],
  metabase: [{ status: "completed", data: { rows: [[1], [2]], cols: [{ name: "a" }, { name: "b" }] } }, 202],
  table: [tableOf(some90), 202],
  // a thing that waits, beside an empty list
  zone: [{ success: true, errors: [], messages: [], result: { id: "z5", status: "pending" } }],
  json_api: [{ data: { type: "orders", id: "5", attributes: { status: "pending" } }, included: [] }],
  refunds: [{ order: { id: 5, status: "processing" }, refunds: [] }],
  order_and_list: [{ order: { id: 5, status: "pending" }, results: [] }],
  survey: [{ survey: { id: 3, state: "not_started" }, answers: [] }],
  parcel: [{ tracking_number: "1Z-5", status: "pending", events: [] }],
  clock: [{ id: 5, hours: 2.1, is_running: true }],
  clock_with_tags: [{ id: 5, hours: 2.1, is_running: true, tags: [] }],
  house: [{ state: "RUNNING", components: ["light", "sun"], allowed: [] }], // as Home Assistant says it
  queue: [{ name: "orders", state: "running", messages: 0, consumer_details: [] }], // RabbitMQ
  connector: [{ name: "invented", connector: { state: "RUNNING" }, tasks: [], type: "sink" }], // Kafka
  cluster: [{ cluster_id: "12-ab", cluster_name: "etl", state: "RUNNING", init_scripts: [] }], // Databricks
  servers: [{ status: "running", results: rows.slice(0, 3) }],
  bigquery: [{ jobReference: { jobId: "job_5a" }, jobComplete: true, totalRows: "0" }],
  elastic: [{ is_partial: false, is_running: false, response: { hits: { hits: [] } } }],
  ids_of_the_question: [{ results: [], total: 0, params: { ids: some("i", 50).map(({ id }) => id) } }],
  ids_beside_rows: [{ ids: [5, 6], total: 37, rows: some("i", 37).map(({ id }) => ({ name: id })) }],
  device: [{ isRunning: true, sessions: rows.slice(0, 37) }],
};

const three = some("r", 3);
/** Answers with the status 200 and no record, in the words of real sources. */
const ERRORS = {
  graphql: { errors: [{ message: "Throttled", locations: [{ line: 1, column: 2 }] }] },
  graphql_two: { data: null, errors: [{ message: "Throttled" }, { message: "Access denied" }] },
  graphql_half: { data: { orders: null }, errors: [{ message: "Access denied", path: ["orders"] }] },
  quickbooks: { Fault: { Error: [{ Message: "Busy", code: "3001" }], type: "ThrottleExceeded" } },
  baidu: { error_code: 17, error_msg: "Request limit reached" },
  wechat: { errcode: 40001, errmsg: "invalid credential" },
  exception: { exception: "RateLimit", data: [] },
  failure: { status: "failure", data: [] },
  overpass: { version: 0.6, elements: [], remark: 'runtime error: Query timed out in "query" at line 1' },
  google_maps: { error_message: "You have exceeded your quota.", results: [], status: "OVER_QUERY_LIMIT" },
  google_places: { html_attributions: [], results: [], status: "INVALID_REQUEST" },
};
const MESSAGES = {
  tiktok: { code: 40100, message: "Too many requests", request_id: "r1", data: {} },
  lark: { code: 1254290, msg: "TooManyRequest", data: { items: [], total: 0 } },
  instagram: { meta: { code: 429, error_message: "Too many requests" }, data: [] },
  refused: { message: "Unauthorized" },
  brackets: "Rate limit exceeded (100 per minute)",
  etherscan: { status: "0", message: "NOTOK", result: "Max rate limit reached" },
  alpha_vantage: { Note: "Our standard call frequency is 5 calls per minute." },
  jira: { errorMessages: ["The value does not exist."], errors: {} },
  problem: { type: "about:blank", title: "Too Many Requests", status: 429, detail: "Wait one minute" },
  warning: { data: [], warnings: ["Timed out"] },
  facts: { message: "Too many requests", data: [], meta: { version: "v1" } },
  not_ok: { message: "The service is not OK", data: [] },
  oklahoma: { message: "No service in Oklahoma", data: [] },
  page: "<!DOCTYPE html>\n<html><body>Please sign in</body></html>",
  php: '<br />\n<b>Warning</b>: in /x.php<br />\n{"data": [{"id": 1}]}',
  not_a_number: '[\n  {"id": 1, "score": NaN}\n]',
  cut: '{"data": [{"id": 1, "name": "Inv',
  sentence: "Trop de requêtes, réessayez.",
};
/** Good answers: some of them hold no record, a message, or an error that is their own. */
const GOOD = {
  records: { data: three, message: "Page 1 of 1" },
  empty: { data: [] },
  ok: { code: 0, message: "ok", data: [] },
  none_left: { code: 200, message: "No more records", data: [] },
  none_found: { success: true, message: "No record", data: [] },
  status: { status: "success", message: "No record", data: [] },
  fetched: { message: "Successfully fetched", data: [] },
  zeros: { errcode: 0, errmsg: "成功", list: [] },
  no_error: { data: [], error: null, errors: [], error_code: "0", error_message: "" },
  count: { jobs: [], summary: { total: 0, errors: 0 } },
  tracker: { errors: [{ id: 1, message: "Crash" }, { id: 2, message: "Crash" }] },
  tracker_one: { errors: [{ id: 1, message: "Crash" }] },
  tracker_again: { errors: [{ id: 1, at: "10:00" }, { id: 1, at: "10:05" }] },
  job: { id: 5, status: "failed", message: "Wrong file" },
  commit: { sha: "ab12", message: "First commit", parents: [], author: { name: "Invented" } },
  container: { Id: "ab12", Args: [], State: { Error: "No such file" } },
  alert: { sid: "NO12", error_code: "11200", log_level: "error" },
  deployment: { id: "d1", errorCode: "BUILD_FAILED", alias: [] },
  build: { id: "b1", status: "TIMEOUT", steps: some("s", 3) },
  event: { message: "Started it", metadata: { name: "x.1" } },
  // a code or a message that says "OK", whatever its name is
  amap: { errcode: 10000, errmsg: "OK", data: [] },
  okay: { errcode: 10000, message: "Okay", data: [] },
  coded: { success: true, errorCode: "S0000", data: three },
  other_code: { errorCode: "A1", data: three },
  weather: { cod: "200", message: "accurate", list: [] },
  tencent: { status: 0, message: "query ok", data: [] },
  slack: { ok: true, messages: [], warning: "missing_charset" },
  address: { data: [], common: { errorCode: "0", errorMessage: "정상" } },
  // the name of a message, and data in it
  track: { message: { header: { status_code: 200 }, body: { track: { track_id: 15 } } } },
  counts: { message: 120, call: 30 },
  grammar: { matches: [], warnings: { incompleteResults: false } },
  series: { message: ["No data for 2027"], results: { series: [{ name: "X", data: rows.slice(0, 24) }] } },
  methods: { methods: { toString: "gives a text" } },
  blank: { data: " ", message: " " },
  city: { city: "Paris", sky: "clear all day" },
  word: { sky: "clear" },
  table: "id,name\n1,Invented\n",
  header: "First name,Last name",
  lines: '{"id": 1}\n{"id": 2}\n',
  settings: "[package]\nname = 1",
  readme: '<img src="logo.png">\n\n# Invented\n\nIt does nothing.',
  piece: "<b>Invented</b>",
};

/** Nothing in XML says which tags are the records. The first one says that it is XML, and a header does for the others. */
const XML = {
  rows: '<?xml version="1.0"?><rows><row id="1"/></rows>',
  storage:
    "<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>a</Key></Contents></ListBucketResult>",
  feed:
    '<rss version="2.0"><channel><item><description><![CDATA[<p>a<br>b</p>]]></description></item></channel></rss>',
  error: '<answer xmlns:i="urn:x"><Error i:nil="true"/><orders/></answer>',
};

const seen = new Set(), asks = {};
const api = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (request) => {
  const { pathname, searchParams } = new URL(request.url), name = pathname.split("/")[1];
  if (pathname.endsWith("/two")) {
    const isFirst = !seen.has(pathname), [, , key = "r100"] = Object.values(LISTS)[Number(name)];
    seen.add(pathname);
    return Response.json({ data: rows.slice(0, isFirst ? 100 : 40), next_cursor: isFirst ? key : null });
  }
  if (name === "empty-list") return Response.json(ONE[searchParams.get("name")][0]);
  // the last of three pages answers first
  if (name === "together") {
    const from = Number(searchParams.get("offset"));
    await new Promise((done) => setTimeout(done, 200 - from));
    return Response.json(page("data", from, (next) => ({ has_more: next !== null })));
  }
  if (name === "sent") {
    const [body, headers] = SENT[searchParams.get("name")];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { headers });
  }
  // the work of these is done when a script asks for the third time, or asks for the work by its name
  if (name === "work") {
    const [, , work, id] = pathname.split("/"), isDone = ++asks[work] > 2 || id;
    const [body, status = 200] = isDone ? [{ status: "done", data: rows.slice(0, 90) }] : WORKING[work];
    return body ? Response.json(body, { status }) : new Response(null, { status });
  }
  if (name === "done") {
    const [body, status = 200] = DONE[pathname.split("/")[2]];
    return Response.json(body, { status });
  }
  const asked = request.method === "POST" ? await request.json() : Object.fromEntries(searchParams);
  if (name === "said") {
    const body = { ...ERRORS, ...MESSAGES, ...GOOD, ...XML }[asked.name] ?? { data: three };
    const isXml = Object.hasOwn(XML, asked.name) && asked.name !== "rows";
    const headers = isXml ? { "content-type": "application/atom+xml; charset=utf-8" } : {};
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { headers });
  }
  if (name.startsWith("cap-")) {
    const said = Object.values(TRAPS)[name.slice(4)].answer(asked);
    return said instanceof Response ? said : Response.json(said);
  }
  const answer = WHOLE[name] ?? (name === "search" ? WAYS.scroll : WAYS[name]).answer;
  const said = answer(asked, pathname), isWhole = said instanceof Response;
  if (isWhole || Array.isArray(said)) return isWhole ? said.clone() : Response.json(said);
  const { header: link, ...body } = said;
  return Response.json(body, link ? { headers: { link } } : {});
});

const door = (name, pages, base = "") =>
  check({
    name,
    about: "an invented source",
    url: here(base),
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
    // the link of the next page is the address of the door itself, as in FHIR
    door("related", { list: "entry", next: "link.next.url", link: true }, "/fhir"),
    door("placed", { list: "entry", next: "link.1.url", link: true }, "/fhir"),
    door("bare", { page: "page" }),
    door("moving", { list: "data", offset: "offset" }),
    door("scrolling", { list: "data", next: "scroll_param", send: "scroll_param" }),
    door("cursors", { list: "data", next: "next_cursor", send: "cursor" }),
    door("ids", { list: "result.ids", offset: "offset" }),
  ];
  const server = new Server(fresh(), { SIEVEBOX_ALLOW: (await Promise.all(doors.map(pass))).join(",") });
  for (const one of doors) await server.call("door", { action: "add", door: one });
  return { server, run: (code) => server.call("run", { code }) };
}
const isAlert = (answer) => answer.includes("NOT COMPLETE");
const DOUBTS = ["NOT COMPLETE", "TWICE", "may be more", "AN ERROR", "got an error"];

test("a loop over the pages of a real API: no alert when it ends, and one when it stops too early", async () => {
  const { server, run } = await start();
  for (const [name, way] of Object.entries(WAYS)) {
    const whole = await run(loop(way, 99)), part = await run(loop(way, 2));
    same([name, value(whole), isAlert(whole)], [name, 250, false]);
    has(whole, `: ${way.counts ?? 250} records in `); // the count of the desk, and not the one of the script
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
  for (const [name, [, more, records]] of Object.entries(ONE)) {
    const answer = await run(
      `result = Object.keys(await sources.api.get("/empty-list", { name: "${name}" })).length`,
    );
    same([name, isAlert(answer)], [name, more]);
    if (records !== undefined) has(answer, `(read api: ${records} records in 1 answer`);
  }
  for (const [name, [, , more, records = 90]] of Object.entries(SENT)) {
    const answer = await run(`await sources.api.get("/sent", { name: "${name}" }); result = 1`);
    same([name, isAlert(answer)], [name, more]);
    has(answer, `(read api: ${records} records in 1 answer`);
    lacks(answer, "may be more");
  }
  await server.close();
});

test("an answer that comes before the work is done: the note says so, and a script can wait for the end", async () => {
  const { server, run } = await start();
  const ask = (path) => `await sources.api.get("/work/${path}")`;
  for (const [name, [, , id]] of Object.entries(WORKING)) {
    const early =
      `NOT COMPLETE: the source did not finish its work when it answered /work/${name}: ask it again`;
    asks[name] = 0;
    const note = await run(`${ask(name)}; result = 1`);
    has(note, early);
    lacks(note, "more pages", ...DOUBTS.slice(1));
    // The memory keeps no such answer: the same question gets the next one.
    asks[name] = 0;
    const whole = await run(
      `let answer, n = 0;
       do { answer = ${ask(name)}; } while (answer?.status !== "done" && ++n < 9);
       result = [n, answer.data.length]`,
    );
    same([name, value(whole)], [name, [2, 90]]);
    lacks(whole, ...DOUBTS);
    if (!id) continue;
    // A script can also ask for the work by the name that the source gave it.
    for (const second of [ask(`${name}/${id}`), `await sources.api.get("/done/job", { job: "${id}" })`]) {
      asks[name] = 0;
      lacks(
        await run(`await sources.api.get("/work/${name}", { q: 312 }); ${second}; result = 1`),
        ...DOUBTS,
      );
    }
  }
  // What the source said of its pages counts, also when a later question holds a name of that answer.
  const search =
    `await sources.api.get("/done/search"); await sources.api.get("/done/order", { report: 44 })`;
  has(
    await run(`${search}; result = 1`),
    "NOT COMPLETE: the last answer of /done/search said that more pages",
  );
  for (const name of Object.keys(DONE).filter((name) => name !== "search")) {
    lacks(await run(`await sources.api.get("/done/${name}"); result = 1`), ...DOUBTS);
  }
  await server.close();
});

test("a long text in a question, such as an image, and an answer with many facts do not stop the server", async () => {
  const { server, run } = await start();
  const questions = {
    'post("/apollo/read", { page: 3, image: "a".repeat(150_000) })': 50,
    'post("/apollo/read", { page: 3, query: "SELECT" + " ".repeat(100_000) + "id" })': 50,
    'post("/apollo/read", { page: 3, query: "{ a(w: {" + " page: 1 ".repeat(20_000) + "})}" })': 50,
    'post("/apollo/read", { page: 3, data: JSON.parse(`{"data":`.repeat(500) + "1" + "}".repeat(500)) })': 50,
    'get("/counts")': 250,
    'get("/crowded")': 250,
    'get("/groups")': 250,
    'get("/tags")': 0,
    'get("/name")': 0,
    'get("/lines")': 0,
  };
  for (const [ask, records] of Object.entries(questions)) {
    const from = Date.now();
    same([ask, value(await run(`result = (await sources.api.${ask}).data?.length ?? 0`))], [ask, records]);
    ok(Date.now() - from < 10_000, `${ask} took ${Date.now() - from} ms`);
  }
  await server.close();
});

test("a script that read too little or too much: the note says it, whatever the last answer says", async () => {
  const { server, run } = await start();
  for (const [i, { ask, says, counts }] of Object.values(TRAPS).entries()) {
    const answer = await run(
      `let link, n = 0;
       for (const paramsOf of [${ask.map((params) => `() => (${params})`)}]) {
         const { data = [], next } = await sources.api.get("/cap-${i}", paramsOf());
         link = Object.fromEntries(new URLSearchParams(next ?? ""));
         n += data.length;
       }
       result = n`,
    );
    if (says) has(answer, says);
    else lacks(answer, ...DOUBTS);
    if (counts) has(answer, `: ${counts} records in `);
  }
  await server.close();
});

test("an answer with the status 200 and no record: the note says so, and nothing about a good answer", async () => {
  const { server, run } = await start();
  const ask = (door, name) => `await sources.${door}.get("/said", { name: "${name}" })`;
  const noteOf = (name, again = "") => run(`${ask("api", name)}; ${again}; result = 1`);
  const error = "1 question got an error", message = "1 answer with no record, but a message or a text";
  for (const name of Object.keys(ERRORS)) has(await noteOf(name), "(read api: 0 records in 1 answer", error);
  for (const name of Object.keys(MESSAGES)) {
    has(await noteOf(name), `(read api: 0 records in 1 answer, ${message}: check it)`);
  }
  for (const name of Object.keys(GOOD)) {
    const note = await noteOf(name);
    has(note, "1\n(read api: ");
    lacks(note, "got an error", "with no record", "GAVE AN ERROR", "in XML");
  }
  for (const name of Object.keys(XML)) {
    const note = await noteOf(name);
    has(note, "0 records in 1 answer, 1 answer in XML: this note counts no record there, so check the total");
    lacks(note, ...DOUBTS, "with no record");
  }
  for (const name of ["tracker", "tracker_again"]) has(await noteOf(name), "2 records in 1 answer");
  has(await noteOf("series"), "24 records in 1 answer");
  // a script that asks for errors gets them as its records
  for (const [name, n] of [["graphql_two", 2], ["graphql", 1]]) {
    const answer = await run(
      `const asked = ["/said/errors", { name: "${name}" }]; await sources.api.get(...asked);
       result = (await sources.bare.all(...asked, { max: ${n} })).length`,
    );
    same([name, value(answer)], [name, n]);
    has(answer, `(read api: ${n} records in 1 answer;`);
  }
  // the first answer was an error: the second one still shows where its records are
  has(await noteOf("graphql_two", ask("api", "three")), "3 records in 2 answers");
  for (const name of ["graphql", "graphql_two", "exception"]) {
    has(
      await run(`result = await sources.bare.all("/said", { name: "${name}" })`),
      "Error: The source bare gave an error and no record at /said",
    );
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
    "paged/seesaw": [3],
    "paired/paired": [250],
    "linked/linked": [250],
    "linked/tail": [250],
    "linked/stream": [250],
    "linked/latest": [250],
    "linked/laravel": [250, "{ limit: 50 }"],
    "linked/lost": [250, '{ status: "open" }'],
    "linked/strict": [250, '{ status: "open" }'],
    "dotted/odata": [250],
    "related/Patient": [250, '{ status: "active" }'],
    "placed/Patient": [250, '{ status: "active" }'],
    "bare/wordpress": [250],
    "moving/openfda": [250],
    "paged/flagged": [250],
    "paged/numbered": [250],
    "bare/headed": [250],
    "bare/counted": [250],
    "paged/rick": [250],
    "paged/lichess": [250],
    "paged/zoho": [250],
    "paged/leaves": [250],
    "paged/blank": [250],
    "paged/spaces": [250],
    "paged/coded": [250],
    "paged/worded": [250],
    "marked/contacts": [250],
    "cursors/tiktok": [250],
    "scrolling/constant": [250],
    ...Object.fromEntries(EMPTY.map((_, i) => [`paged/first-${i}`, [0]])),
    "ids/pubmed": [250],
  };
  for (const [place, [records, params]] of Object.entries(lists)) {
    const answer = await all(place, params);
    same([place, value(answer), isAlert(answer)], [place, records, false]);
    lacks(answer, "got an error", "TWICE", "may be more", "GAVE AN ERROR", "with no record");
  }
  // the same message while the list can go on: the source can be busy
  const busy = { "paged/worded": [200, "{ most: 2 }"], "cursors/halted": [200], "paged/odd": [3] };
  for (const [place, [records, params]] of Object.entries(busy)) {
    has(await all(place, params), `${records}\n`, "1 answer with no record, but a message or a text");
  }
  const errors = {
    "paged/broken": 400,
    "paged/silent": 400,
    "paged/pixabay": 400,
    "paged/github_search": 422,
    "paged/locked": 403,
    "paged/down": 500,
    "bare/stars": 422,
    "bare/cut": 400,
  };
  for (const [place, status] of Object.entries(errors)) {
    has(await all(place), `Error: The source answered ${status}`);
  }
  for (const name of ["busy", "slow", "words", ...UNCLEAR.map((_, i) => `first-${EMPTY.length + i}`)]) {
    has(await all(`paged/${name}`), `Error: No list in the answer of paged /${name} at "data"`);
  }
  has(await all("paged/limited"), "gave an error and no record at /limited, after 100 records");
  // all() checks its pages itself: to ask for one of them again gives no second number to a page
  const second = 'await sources.paged.get("/numbered", { page: 2 })';
  const whole = 'await sources.paged.all("/numbered")';
  for (const code of [`${second}; ${whole}`, `${whole}; ${second}`]) {
    lacks(await run(`${code}; result = 1`), "TWICE");
  }
  // the end of a list in one call says nothing of the same list in the next call
  const again = await run(
    'await sources.paged.all("/lichess"); result = (await sources.paged.all("/lichess")).length',
  );
  same(value(again), 250);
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
