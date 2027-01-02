// What a script read, one answer after the other, and what the note says of it. All in memory: each case shows one
// rule of the counter. Every record is invented.
import { check } from "../src/doors/schema.mjs";
import { addTo, newTally } from "../src/doors/tally.mjs";
import { noteAfter } from "../src/tools/note.mjs";
import { has, lacks, test } from "./lib.mjs";

const ids = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
const byId = (n) => Object.fromEntries(ids(n).map((row) => [row.id, row]));
const bare = (...numbers) => numbers.map((n) => ({ n })); // records with no id
const table = (n) => `id,n\n${ids(n).map(({ id }) => `${id},7`).join("\n")}`;
const least = { value: 6, relation: "gte" };

const MORE = "NOT COMPLETE: the last answer of /a said that more pages exist";
const HOLE = "NOT COMPLETE: some records of /a are missing between two pages";
const WORK = "NOT COMPLETE: the source did not finish its work when it answered /a";
const FULL = "/a gave a full page: there may be more";
const only = (n, total) => `NOT COMPLETE: /a gave ${n} records, and the source says ${total} in total`;

/** `says`: what the note must say. Each answer: its parameters or its path, its body, and what its headers say. */
const READS = {
  // ---- the same page again: the second try takes the place of the first one
  "the same page, now with no error": {
    answers: [[{}, { data: ids(3), errors: ["busy"] }], [{}, { data: ids(3) }]],
  },
  "page 2 again, now with no error": {
    answers: [[{ page: 2 }, { data: ids(1), errors: ["busy"] }], [{ page: 2 }, { data: ids(2) }]],
  },
  "the same page, now the last one": {
    answers: [[{}, { data: ids(3), has_more: true }], [{}, { data: ids(3), has_more: false }]],
  },
  "the same full page, now the last one": {
    answers: [[{}, { data: ids(100) }], [{}, { data: ids(100), has_more: false }]],
  },
  "the same page, and a smaller total": {
    answers: [[{}, { data: ids(3), total: 5 }], [{}, { data: ids(3), total: 3 }]],
  },
  "the same page, and a smaller estimate": {
    answers: [[{}, { data: ids(3), estimated_total: 5 }], [{}, { data: ids(3), estimated_total: 3 }]],
  },
  "one more look at a whole list with no ids": {
    answers: [[{ offset: 0 }, { data: bare(1, 2) }], [{ limit: 1 }, { data: bare(1) }]],
  },
  "one more look, and a new record": {
    says: [MORE],
    answers: [[{}, { data: ids(3), has_more: false }], [{ limit: 1 }, { data: ids(1, 9), has_more: true }]],
  },
  "no cursor, an empty one, and null": {
    answers: [{}, { cursor: "" }, { cursor: null }].map((asked) => [asked, { data: bare(1, 2), total: 2 }]),
  },
  "two pages that start with the same words": {
    answers: [[{}, { data: bare(1, 2), total: 4 }], [{ cursor: "c2" }, { data: bare(1, 3), total: 4 }]],
  },
  "page 2, then page 1, with the same words": {
    answers: [[{ page: 2 }, { data: bare(1), total: 2 }], [{}, { data: bare(1), total: 2 }]],
  },
  // ---- the end of a list
  "a cursor on each page, and a total that is reached": {
    answers: [
      [{}, { data: ids(3), total: 3, next_cursor: "c3" }],
      [{ cursor: "c3" }, { data: [], total: 3, next_cursor: "c4" }],
    ],
  },
  "a total that is only a minimum": {
    says: [MORE],
    answers: [
      [{}, { data: ids(3), total: least, next_cursor: "c3" }],
      [{ cursor: "c3" }, { data: ids(3, 4), total: least, next_cursor: "c6" }],
    ],
  },
  "the number of this page, and not how many there are": {
    says: [FULL],
    answers: [[{ per_page: 100 }, { data: ids(100), page: 1 }]],
  },
  "all() gets 50 of 100, then an empty page": {
    isAll: true,
    answers: [[{ limit: 100 }, { data: ids(50), has_more: true }], [{}, { data: [], has_more: false }]],
  },
  "records by id, and {} at the end": {
    says: ["2 records in 2 answers"],
    answers: [[{}, { data: byId(2), next_cursor: "c2" }], [{ cursor: "c2" }, {
      data: {},
      next_cursor: null,
    }]],
  },
  "a question for the total only": { answers: [[{ limit: 0 }, { data: [] }]] },
  "37 days, and 37 records": { answers: [[{ days_limit: 37 }, { data: ids(37) }]] },
  "a first page with no record, two times": {
    says: [MORE],
    answers: [[{}, { data: [], next_cursor: "c1" }], [{}, { data: [], next_cursor: "c1" }]],
  },
  "pages in any order, and an empty one at the end": {
    answers: [[{ offset: 100 }, ids(100, 101)], [{ offset: 0 }, ids(100)], [{ offset: 200 }, []]],
  },
  "an empty page with no number, then one that is too far": {
    says: [FULL],
    answers: [[{}, { data: [] }], [{ page: 1 }, { data: ids(100) }], [{ page: 5 }, { data: [] }]],
  },
  "an object in place of the list is no end": {
    says: [MORE],
    answers: [[{}, { data: byId(3), has_more: true }], [{ page: 2 }, { data: { id: 5 }, has_more: false }]],
  },
  "{} in place of a list, and not of records by id, is no end": {
    says: [MORE],
    answers: [[{}, { data: ids(3), has_more: true }], [{ page: 2 }, { data: {} }]],
  },
  // ---- pages that are missing
  "a source gives 90, and the script goes on by 100": {
    says: [HOLE],
    answers: [90, 90, 20].map((n, i) => [{ offset: 100 * i }, { data: ids(n, 100 * i + 1) }]),
  },
  "37 records, and the script goes on by 100": {
    says: [HOLE],
    answers: [[{ offset: 0 }, { data: ids(37) }], [{ offset: 100 }, { data: ids(70, 101), has_more: false }]],
  },
  "the same, then a look that gives the total": {
    answers: [
      [{ offset: 0 }, { data: ids(37) }],
      [{ offset: 100 }, { data: ids(70, 101), has_more: false }],
      [{ limit: 1 }, { data: ids(1), total: 107 }],
    ],
  },
  "page 1 and page 3, and the total is reached": {
    answers: [[{ page: 1 }, { data: ids(10), total: 20 }], [{ page: 3 }, { data: ids(10, 11), total: 20 }]],
  },
  "two numbers that are ids": {
    answers: [[{ page: 700 }, { data: ids(1) }], [{ page: 950 }, { data: ids(1, 2), has_more: false }]],
  },
  // ---- a work that takes time
  "the link of the work": {
    answers: [
      [{}, { status: "running", status_url: "https://api.example/v1/jobs/12", data: [] }],
      ["/jobs/12", { data: ids(3) }],
    ],
  },
  "the name of the work, in a query": {
    answers: [
      [{}, { jobReference: { jobId: "eu:job_5a" }, jobComplete: false }],
      [{ sql: "SELECT * FROM TABLE(RESULT_SCAN('eu:job_5a'))" }, { data: ids(3) }],
    ],
  },
  "the name of the work, coded for an address": {
    answers: [[{}, { id: "Fm5c==", is_running: true }], ["/a/Fm5c%3D%3D", { data: ids(3) }]],
  },
  "a work with no link, and another question": {
    says: [WORK],
    answers: [[{}, { status: "running", next_url: null, data: [] }], [{ q: 1, cursor: null }, {
      data: ids(3),
    }]],
  },
  "a work, then the records of the person who asked for it": {
    says: [WORK],
    answers: [
      [{}, { job_id: "j9f8a", user: { id: 77012 }, account_id: 55501, status: "running", data: [] }],
      [{ owner: 77012, account: 55501 }, { data: ids(3) }],
    ],
  },
  "a work with a number, then a longer number that holds it": {
    says: [WORK],
    answers: [[{}, { job_id: 1234, status: "running", data: [] }], [{ owner: 5551234001 }, { data: ids(3) }]],
  },
  "a work with a number, in a query": {
    answers: [[{}, { query_id: 1234, status: "running", data: [] }], [{ sql: "select result(1234)" }, {
      data: ids(3),
    }]],
  },
  "a question that holds the word itself": {
    answers: [[{ state: "running" }, { status: "running", data: [] }]],
  },
  "a thing that runs, with an empty list": { answers: [[{}, { id: 5, status: "running", results: [] }]] },
  "a thing with a token, that runs": { answers: [[{}, { session_token: "t1", status: "running" }]] },
  // ---- what counts as a record
  "a list, and other records by id": {
    says: ["3 records in 1 answer"],
    answers: [[{}, { data: { items: ids(3) }, users: byId(5) }]],
  },
  "records by id that hold lists": {
    says: ["2 records in 1 answer"],
    answers: [[{}, { pages: { 7: { id: 7, images: bare(1, 2, 3) }, 8: { id: 8, images: bare(4) } } }]],
  },
  "a side list that page 2 does not have, and page 3 has with no total": {
    says: ["NOT COMPLETE: notes.items of /a gave 2 records, and the source says 4 in total"],
    answers: [
      [{}, { deals: { items: ids(3), totalCount: 6 }, notes: { items: ids(2, 90), totalCount: 4 } }],
      [{ page: 2 }, { deals: { items: ids(3, 4), totalCount: 6 } }],
      [{ page: 3 }, { deals: { items: [], totalCount: 6 }, notes: { items: ids(2, 90) } }],
    ],
  },
  "ids, and a total one level down": {
    says: ["2 records in 1 answer"],
    answers: [[{}, { ids: [5, 6], total: { value: 2 } }]],
  },
  "ids, and a few records that have one": {
    says: ["2 records in 1 answer", only(2, 9)],
    answers: [[{}, { ids: [5, 6, 7], rows: ids(2), total: 9 }]],
  },
  "ids, and a cursor": {
    says: ["2 records in 1 answer", MORE],
    answers: [[{}, { ids: [5, 6], next_cursor: "c2" }]],
  },
  "ids, and numbers of other things": {
    says: ["0 records in 1 answer"],
    answers: [[{}, { ids: [5, 6], offset: 37, params: { total: 3 } }]],
  },
  "lines of JSON": {
    says: ["3 records in 1 answer"],
    answers: [[{}, '{"a":1,"b":2}\n{"a":3,"b":4}\n{"a":5,"b":6}']],
  },
  "one line of JSON, and a header on the pages": {
    says: ["1 records in 1 answer"],
    answers: [[{}, '{"a":1}', { more: false }]],
  },
  "lines of JSON, and one line on the last page": {
    says: ["3 records in 2 answers"],
    answers: [[{}, '{"a":1}\n{"a":2}', { total: 3 }], [{ page: 2 }, { a: 3 }, { total: 3 }]],
  },
  "lines of JSON, then an error": {
    says: ["2 records in 2 answers", "1 question got an error"],
    answers: [[{}, '{"a":1}\n{"a":2}'], [{ page: 2 }, { error: "busy" }]],
  },
  "one column, with its name on each page": {
    says: ["4 records in 2 answers"],
    answers: [[{}, "email\na@b.example\nc@b.example", { total: 4 }], [
      { page: 2 },
      "email\ne@b.example\nf@b.example",
      { total: 4 },
    ]],
  },
  "one column where each cell is in quotes": {
    says: ["3 records in 2 answers"],
    answers: [[{}, '"email"\n"a@b.example"\n"c@b.example"', { total: 3 }], [
      { page: 2 },
      '"email"\n"two\nlines"',
      { total: 3 },
    ]],
  },
  "the names of a table, and no record": {
    says: ["0 records in 1 answer"],
    answers: [[{}, "id,name", { total: 0 }]],
  },
  "lines of one cell, and a total": { says: [only(2, 5)], answers: [[{}, "r1\nr2", { total: 5 }]] },
  "a table of one record, and a total": { says: [only(1, 2)], answers: [[{}, "a,b\n1,2", { total: 2 }]] },
  "a table, then its first line alone": {
    says: ["100 records in 2 answers"],
    answers: [[{ page: 1 }, table(100)], [{ page: 2 }, "id,n"]],
  },
  "a web page, and a total": {
    says: ["0 records in 1 answer"],
    answers: [[{}, "<p>Hi</p>", { total: 2 }]],
  },
};

const DOUBTS = [
  "NOT COMPLETE",
  "TWICE",
  "may be more",
  "AN ERROR",
  "got an error",
  "a total of",
  "with no record",
];

test("each rule of the counter: what a script read, and what the note says of it", () => {
  const url = "https://api.example/v1", read = ["GET /**"];
  const door = check({ name: "api", about: "an invented source", url, read });
  for (const [what, { says = [], isAll, answers }] of Object.entries(READS)) {
    const tally = newTally();
    for (const [i, [asked, body, signs]] of answers.entries()) {
      const question = typeof asked === "string"
        ? { path: asked, params: {} }
        : { path: "/a", params: asked };
      addTo(tally, door, { ...question, isAll, isStart: !i }, JSON.stringify(question), { body, ...signs });
    }
    const note = noteAfter([], [["api", tally]], 'get("/a")');
    try {
      has(note, ...says);
      lacks(says.reduce((rest, text) => rest.replace(text, ""), note), ...DOUBTS);
    } catch (error) {
      throw new Error(`${what}: ${error.message}`);
    }
  }
});
