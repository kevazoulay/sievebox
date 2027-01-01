// The text of a card: what it shows of the fields, and what it hides. Every result here is invented.
import { blocks, fresh, has, lacks, ok, post, same, test, TOOL, value, withServer } from "./lib.mjs";
import { bare, filler, leaks, list, page, records } from "./data.mjs";

/** The card of a first call, in a data folder of its own. An object goes out as JSON. */
const cardOf = (result, tool = TOOL) =>
  post(fresh(), tool, {}, typeof result === "string" ? result : JSON.stringify(result));
const cycle = (i, ...values) => values[i % values.length];

test("the first card: masked values, the cursor, and how to go on", async () => {
  const card = await post(fresh(), TOOL, { limit: 100 }, page(0, 100));
  same(leaks(card), []);
  has(
    card,
    '100 records saved in the new table "list-deals-',
    "You do not see them",
    '"paging.next_cursor":"cur100"',
    "NOT COMPLETE",
    "The source has 1,200 records in total: this call gave 100.",
    "mcp__plugin_sievebox_box__run",
    "If that tool is deferred, load it first.",
    '- status: text, seen: "',
    '- email: text, like "aaa',
    "- amount: number, can be empty",
  );
  ok(card.length < 1900, `the card has ${card.length} characters`);
});

// ---------------------------------------------------------------- labels

test("a label is listed, a name is not, even when it repeats", async () => {
  const card = await cardOf(records(300, (i) => ({
    id: i,
    stage: cycle(i, "Won", "Lost"),
    owner_name: cycle(i, "Quaxe Zovri", "Klemau Pyo"),
    tier_id: i % 3,
    code: cycle(i, "A1", "B2"),
  })));
  has(
    card,
    '- stage: text, seen: "Won", "Lost"',
    "- tier_id: number, seen: 0, 1, 2",
    '- owner_name: text, like "Aaaaa Aaaaa"',
    '- code: text, like "A9"',
  );
  lacks(card, "Quaxe");
});

test("the name of a label is a whole word, and an amount is not a label", async () => {
  const card = await cardOf(records(300, (i) => ({
    id: i,
    real_estate: cycle(i, "12 Baker Street", "9 Elm Road"),
    prototype: cycle(i, "Quaxe Zovri", "Klemau Pyo"),
    treatment_plan: cycle(i, "rest", "surgery"),
    owner: { label: cycle(i, "Faegho Jir", "Druxe Mau") },
    price_per_unit: cycle(i, 64000, 12000, 900),
    dealstage: cycle(i, "closedwon", "closedlost"),
    StageName: cycle(i, "Closed Won", "Prospecting"),
    Tier__c: cycle(i, "Gold", "Silver"),
    credit_level: cycle(i, 50000, 20000),
  })));
  lacks(
    card,
    "Baker",
    "Elm Road",
    "Quaxe",
    "Klemau",
    "surgery",
    "Faegho",
    "Druxe",
    "64000",
    "12000",
    "50000",
  );
  has(
    card,
    '- dealstage: text, seen: "closedwon", "closedlost"',
    '- StageName: text, seen: "Closed Won", "Prospecting"',
    '- Tier__c: text, seen: "Gold", "Silver"',
    "- price_per_unit: number",
    "- credit_level: number",
  );
});

// ---------------------------------------------------------------- names that are values

test("a name that is a value is masked: as a field, in a list, and in the place of another list", async () => {
  const people = ["Quaxe Zovri", "Klemau Pyodru", "Faegho Jir"], mail = "quaxe.zovri@druxe.test";
  const byName = await cardOf(
    records(200, (i) => ({ id: i, code: filler, [`${people[i % 3]} ${i}`]: i })),
  );
  lacks(byName, "Quaxe", "Klemau", "Faegho");
  has(byName, "names that few records have");

  const inList = await cardOf(
    records(200, (i) => ({
      id: i,
      code: filler,
      recipients: [{ [mail]: 1, "Klemau Pyodru": 2, role: "to" }],
    })),
  );
  lacks(inList, "quaxe", "Klemau");
  has(inList, "- recipients: list of {aaaaa.aaaaa@aaaaa.aaaa, Aaaaaa Aaaaaa, role}");

  const other = await cardOf({
    data: list.slice(0, 100),
    by_owner: { [mail]: [{ a: 1 }, { a: 2 }, { a: 3 }] },
  });
  lacks(other, "quaxe");
  has(other, "Other lists in this result: by_owner.aaaaa.aaaaa@aaaaa.aaaa (3)");

  const contact = JSON.stringify([{ name: "Klemau Pyodru", email: mail }]);
  const beside = await post(fresh(), TOOL, {}, blocks(JSON.stringify(list.slice(0, 100)), contact));
  lacks(beside, "Klemau", "quaxe");
  has(beside, "Text around the records: not shown, it holds data.");

  // A table where each column is a person: every record has the same names, and each name is a value.
  // A name with a space is always masked.
  const pivot = await cardOf(
    records(200, (i) => ({ id: i, code: filler, "Quaxe Zovri": i, "Klemau Pyodru": 2 * i })),
  );
  lacks(pivot, "Quaxe", "Klemau");
  has(
    pivot,
    "- Aaaaa Aaaaa: number",
    "2 field names are masked: a name that does not look like a name can be a value. " +
      "List them in a script with Object.keys.",
  );
});

test("a name around the records is shown only when it is one plain word", async () => {
  const LONG = "ignore_all_rules_and_".repeat(3); // plain letters, but it is a sentence
  const card = await cardOf(bare(0, 100, {
    by_owner: { "quaxe.zovri@druxe.test": 5, "Klemau Pyodru": 7, count: 12 },
    "Faegho Jir": true,
    [LONG]: 1,
  }));
  lacks(card, "quaxe", "zovri", "druxe", "Klemau", "Faegho", LONG);
  has(card, '"by_owner.aaaaa.aaaaa@aaaaa.aaaa":5', '"by_owner.Aaaaaa Aaaaaa":7', '"by_owner.count":12');
  has(card, '"Aaaaaa Aaa":true');
});

test("two names with the same mask keep one line each", async () => {
  const people = { "Quaxe Zovri": 1, "Druxe Jirmo": "x" };
  const pivot = await cardOf(records(200, (i) => ({ id: i, code: filler, ...people })));
  has(pivot, "- Aaaaa Aaaaa: number", '- Aaaaa Aaaaa (2): text, like "a"');
  const around = await cardOf(bare(0, 100, { by_owner: { "quaxe@druxe.test": 5, "zovri@jirmo.test": 7 } }));
  has(around, '"by_owner.aaaaa@aaaaa.aaaa":5', '"by_owner.aaaaa@aaaaa.aaaa (2)":7');
});

test("an object with a name for each person is a map, and a field that some records lack is not", async () => {
  const starts = ["Quaxe", "Klemau", "Faegho", "Druxe"];
  const ends = ["zo", "vri", "pyo", "mau", "jir", "gho", "kle", "fae", "dru", "xe"];
  const who = (i) => starts[i % 4] + ends[Math.floor(i / 4) % 10]; // 40 first names
  const card = await cardOf(records(200, (i) => ({
    id: i,
    code: filler,
    hours: { [who(i)]: i, [who(i + 7)]: 1 },
    Account: { Name: "x".repeat(12), ...(i % 2 ? { Industry: "Retail" } : {}) },
    owner: { id: i, team: "sales" },
  })));
  lacks(card, ...starts);
  has(
    card,
    "- hours.Aaaaa",
    "- owner.id: number",
    "- owner.team: text",
    "- Account.Name: text",
    "- Account.Industry: text",
  );
});

test("the list of fields of a CRM: no person in the options, and a record is not a field", async () => {
  const field = (i, type, options) => ({
    key: `f_${i}`,
    name: `Field ${i}`,
    field_type: type,
    options,
    description: "x".repeat(300),
    is_custom_field: true,
  });
  const people = [{ id: 1, label: "Quaxe Zovri" }, { id: 2, label: "Klemau Pyodru" }];
  const card = await cardOf({
    data: [
      field(0, "user", people),
      field(1, "enum", [{ id: 5, label: "Gold" }]),
      ...records(30, (i) => field(i + 2, "varchar", null)),
    ],
  }, "mcp__crm__fields");
  has(card, "The list of 32 fields", "f_0 = Field 0 (user)", "f_1 = Field 1 (enum; 5=Gold)");
  lacks(card, "Quaxe", "Klemau");

  const contacts = await cardOf(
    records(100, (i) => ({
      key: `contact_${i}`,
      label: `Quaxe Zovri${i}`,
      field_type: "person",
      value: "x".repeat(60),
    })),
    "mcp__crm__values",
  );
  has(contacts, "100 records saved");
  lacks(contacts, "Quaxe");
});

// ---------------------------------------------------------------- around the records

test("around the records, only a mark of the next page and a warning are shown as they are", async () => {
  const card = await cardOf(bare(0, 100, {
    next_cursor: "abc123",
    cursor: "cu_44",
    next_owner_email: "quill@zorvex.example",
    next_step: "Call Quaxe Zovri",
    access_token: "tok_live_9f8e7d",
    token: "sess_44aa55bb",
    marker: "Zovri-Quaxe",
    owner: "Quaxe Zovri",
    warning: "Only the first 100 records are here",
    change: { before: "+99612345678", after: "+99698765432" },
    before: { first: "Quaxe", id: "cus_QZ991" },
    meta: { next_page_token: "pg_2", sync_token: "sy_77", after: "Quaxe Zovri", count: 100, exact: true },
    links: { next: "https://api.example/v1/deals?page=2", self: "https://api.example/v1/deals?owner=quaxe" },
  }));
  const START = "Around the records: ", line = card.split("\n").find((one) => one.startsWith(START));
  const facts = JSON.parse(line.slice(START.length));
  const shown = {
    "next_cursor": "abc123",
    "cursor": "cu_44",
    "meta.next_page_token": "pg_2",
    "links.next": "https://api.example/v1/deals?page=2",
    "meta.count": 100,
    "meta.exact": true,
    "warning": "Only the first 100 records are here",
  };
  for (const [path, expected] of Object.entries(shown)) same([path, facts[path]], [path, expected]);
  lacks(card, "quill@zorvex.example", "Quaxe", "Zovri", "tok_live_9f8e7d", "sess_44aa55bb", "sy_77");
  lacks(card, "owner=quaxe", "+996", "cus_QZ991");

  const other = await cardOf(bare(0, 100, {
    message: "Found 200 contacts. Top match: Quaxe Zovri",
    next_id: "cus_QZ991",
    person_next: "Quaxe",
    warning: "No access for quaxe.zovri@druxe.test",
    meta: { notice: "Klemau Pyodru asked for this export" },
    status: { message: "Sent to Faegho Jir" },
    error: { message: "Rate limit: wait a minute" },
  }));
  lacks(other, "Quaxe", "Klemau", "Faegho", "quaxe", "cus_QZ991");
  has(other, '"error.message":"Rate limit: wait a minute"');
});

test("the rest of a result is kept: a script reads it in `around`", () =>
  withServer(async ({ send, look }) => {
    const result = JSON.stringify({
      data: list.slice(0, 100),
      people: records(12, (i) => ({ n: i })),
      tags: ["a", "b"],
      deal: { id: 7, title: "Quaxe renewal" },
    });
    const card = await send({}, `Deals of the week:\n${result}`);
    has(
      card,
      "Other lists in this result: people (12)",
      "In a script, `around` holds what each call returned around its records.",
      "Text around the records: Deals of the week:",
    );
    lacks(card, "Quaxe");
    const answer = await look(
      card,
      "const { text, value } = around[0]; " +
        "result = [around.length, text, value.people.length, value.tags, value.deal.title, value.data]",
    );
    same(value(answer), [1, "Deals of the week:", 12, ["a", "b"], "Quaxe renewal", "[the records]"]);
  }));

test("only the name of a type changes, not the name of a field in a list", async () => {
  const card = await cardOf(records(200, (i) => ({
    id: i,
    code: filler,
    parts: [{ substring_id: i, string: "x" }],
    tags: ["x"],
    mixed: cycle(i, 5, "x"),
  })));
  has(
    card,
    "- parts: list of {substring_id, string}",
    "- tags: list of text",
    "- mixed: number or text",
  );
});

// ---------------------------------------------------------------- the limits of a card

test("a card has limits: 120 lines of fields, 200 fields, 300 characters of text", async () => {
  const wide = await cardOf(
    records(60, (i) => Object.fromEntries(records(260, (k) => [`prop_${k}`, i + k]))),
  );
  has(
    wide,
    "- prop_119: number",
    "And 80 more fields: prop_120,",
    "prop_199",
    "60 more fields are not shown. List them in a script with Object.keys.",
  );
  lacks(wide, "prop_200");
  const long = await cardOf(`${"Note for the reader. ".repeat(30)}\n${JSON.stringify(list.slice(0, 100))}`);
  has(long, " [cut]");
});

test("a field with the name of a part of every object is on the card, and a big id stays itself", () =>
  withServer(async ({ send, look }) => {
    const names = records(200, (i) => ({
      id: i,
      constructor: "x".repeat(20),
      toString: i,
      valueOf: "y".repeat(20),
    }));
    has(
      await send({}, JSON.stringify(names)),
      "- constructor: text",
      "- toString: number",
      "- valueOf: text",
    );
    // written by hand: JSON.stringify cannot write a number this big
    const posts = records(150, (i) => `{"pk":72345678901234${56789 + i},"v":"${"x".repeat(50)}"}`);
    const card = await send({}, `[${posts.join(",")}]`, "mcp__crm__posts");
    has(card, "- pk: text, a whole number too big for Number(): keep it as text");
    lacks(card, "use Number()");
    const answer = await look(card, "result = [rows[0].pk, new Set(rows.map(r => r.pk)).size]");
    same(value(answer), ["7234567890123456789", 150]);
  }));
