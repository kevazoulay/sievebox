// Three INVENTED CRMs, in the shape that the public API docs of Pipedrive, HubSpot and Salesforce show.
// No real account. The official connectors can give another text than these docs.
import { fresh, ok, PAGES, post, same, Server, tableOf, test, value } from "./lib.mjs";
import { deals, truth } from "./data.mjs";

const N = 900, { list, secrets } = deals(N, 11), TRUTH = truth(list);
const TIER = "a1b2c3d4e5f60718293a4b5c6d7e8f9001122334", END = "ffeeddccbbaa99887766554433221100aabbccdd"; // Pipedrive names a custom field with a code
const leaks = (cards) => secrets.filter((secret) => cards.some((card) => card.includes(secret)));
// Claude Code itself saves a result over 50,000 characters to a file. So every page here is under that: without sievebox, Claude reads it in full.
const fits = (calls) =>
  ok(calls.every(([, , text]) => text.length < 50_000), "a page has over 50,000 characters");
/** Sends the pages. At once when a page has a number, as Claude does with calls in parallel. One after the other with a cursor: the next cursor comes with each page. */
async function play(data, calls, atOnce = true) {
  fits(calls);
  const cards = [];
  if (atOnce) {
    cards.push(...await Promise.all(calls.map(([tool, args, text]) => post(data, tool, args, text))));
  } else for (const [tool, args, text] of calls) cards.push(await post(data, tool, args, text));
  ok(cards.every(Boolean), "a page was left alone");
  same(new Set(cards.map(tableOf)).size, 1);
  same(leaks(cards), []);
  const before = calls.reduce((sum, call) => sum + call[2].length, 0),
    after = cards.reduce((sum, card) => sum + card.length, 0);
  return {
    cards,
    table: tableOf(cards[0]),
    full: cards.reduce((a, b) => a.length > b.length ? a : b),
    before,
    after,
  };
}
const README = PAGES;
/** Prints what Claude read. The README gives these numbers, so it must change when they change. */
function report(name, { before, after }, more, most) {
  const n = (x) => x.toLocaleString("en-US"), cells = `| ${n(before)} | under ${n(most)} |`;
  console.log(`${name}: ${n(before)} characters from the connector, ${n(after + more)} read by Claude`);
  ok(README.includes(cells), `the README does not say "${cells}" for ${name}`);
  ok(
    after + more < most,
    `${name}: Claude read ${after + more} characters, and the README says under ${n(most)}`,
  ); // the pages arrive in any order, so the cards change a little
}

test("Pipedrive: codes for names, a cursor, and a list of fields", async () => {
  const data = fresh(), server = new Server(data), tool = "mcp__pipedrive__getDeals";
  const deal = (d) => ({
    id: d.id,
    title: `${d.company} deal`,
    creator_user_id: 1,
    owner_id: d.id % 7,
    value: d.amount,
    person_id: d.id,
    org_id: d.id % 90,
    stage_id: 3,
    pipeline_id: 1,
    currency: "EUR",
    add_time: "2026-01-01T00:00:00Z",
    update_time: "2026-02-01T00:00:00Z",
    status: d.status,
    is_archived: false,
    is_deleted: false,
    probability: null,
    lost_reason: null,
    visible_to: 7,
    label_ids: [1, 2],
    origin: "ManuallyCreated",
    custom_fields: { [TIER]: d.tier, [END]: d.end },
  });
  const calls = Array.from(
    { length: N / 50 },
    (
      _,
      i,
    ) => [
      tool,
      { limit: 50, ...(i ? { cursor: `c${i * 50}` } : {}) },
      JSON.stringify({
        success: true,
        data: list.slice(i * 50, i * 50 + 50).map(deal),
        additional_data: { next_cursor: i * 50 + 50 < N ? `c${i * 50 + 50}` : null },
      }),
    ],
  );
  fits(calls);
  const first = await post(data, ...calls[0]);
  ok(first.includes("Ask this connector for its list of fields") && first.includes("NOT COMPLETE"), first);
  const early = await server.run([tableOf(first)], "result = rows.length");
  ok(early.includes("NOT COMPLETE"), `a count on one page of eighteen was not announced: ${early}`);
  const fields = [["Tier", TIER, "enum", [{ id: 31, label: "Gold" }, { id: 32, label: "Silver" }]], [
    "Contract end",
    END,
    "date",
    null,
  ], ...Array.from({ length: 25 }, (_, i) => [`Field ${i}`, `std_${i}`, "varchar", null])]
    .map(([field_name, field_code, field_type, options]) => ({
      field_name,
      field_code,
      description: "x".repeat(300),
      field_type,
      options,
      subfields: null,
      is_custom_field: field_code.length === 40,
      ui_visibility: { add_visible_flag: true },
    }));
  const names = await post(
    data,
    "mcp__pipedrive__getDealFields",
    {},
    JSON.stringify({ success: true, data: fields }),
  );
  ok(names.includes(`${TIER} = Tier (enum; 31=Gold, 32=Silver)`), names.slice(0, 400));
  const played = await play(data, calls.slice(1), false);
  const answer = await server.run(
    [played.table],
    `result = { won: Math.round(100 * rows.filter(r => r.status === "won").reduce((n, r) => n + (r.value ?? 0), 0)) / 100,
    gold: rows.filter(r => r.custom_fields["${TIER}"] === 31).length, noEnd: rows.filter(r => r.custom_fields["${END}"] === null).length }`,
  );
  same(value(answer), TRUTH);
  ok(!answer.includes("NOT COMPLETE") && answer.includes("900 records from 18 calls"), answer);
  const later = await post(data, "mcp__pipedrive__searchDeals", { term: "x" }, calls[0][2]);
  ok(
    later.includes(`custom_fields.${TIER} = "Tier"`),
    `the next table does not show the names: ${later.slice(0, 300)}`,
  );
  report(
    "Pipedrive",
    { before: played.before + calls[0][2].length, after: played.after + first.length },
    names.length + answer.length,
    6200,
  );
  await server.close();
});

test("HubSpot: every amount is a text", async () => {
  const data = fresh(), server = new Server(data);
  const deal = (d) => ({
    id: String(5000 + d.id),
    properties: {
      amount: d.amount === null ? null : d.amount.toFixed(2),
      closedate: d.end,
      createdate: "2026-01-17T19:55:04.281Z",
      dealname: d.company,
      dealstage: { won: "closedwon", lost: "closedlost", open: "qualifiedtobuy" }[d.status],
      tier: { 31: "gold", 32: "silver" }[d.tier],
      hs_object_id: String(5000 + d.id),
      contact_email: d.email,
    },
    createdAt: "2026-01-17T19:55:04.281Z",
    updatedAt: "2026-01-17T19:55:04.281Z",
    archived: false,
  });
  const calls = Array.from(
    { length: N / 100 },
    (
      _,
      i,
    ) => [
      "mcp__hubspot__search_crm_objects",
      { objectType: "deals", limit: 100, ...(i ? { after: String(i * 100) } : {}) },
      JSON.stringify({
        total: N,
        results: list.slice(i * 100, i * 100 + 100).map(deal),
        ...(i * 100 + 100 < N ? { paging: { next: { after: String(i * 100 + 100) } } } : {}),
      }),
    ],
  );
  const played = await play(data, calls);
  ok(played.full.includes("- properties.amount: text, a number written as text: use Number()"), played.full);
  const glued = await server.run(
    [played.table],
    `let n = 0; for (const r of rows) if (r.properties.dealstage === "closedwon" && r.properties.amount) n += r.properties.amount; result = String(n).slice(0, 24)`,
  );
  ok(/^0\d+\.\d\d\d+\./.test(glued), `without Number(), the sum should be glued text: ${glued}`);
  const answer = await server.run(
    [played.table],
    `result = { won: Math.round(100 * rows.filter(r => r.properties.dealstage === "closedwon").reduce((n, r) => n + Number(r.properties.amount ?? 0), 0)) / 100,
    gold: rows.filter(r => r.properties.tier === "gold").length, noEnd: rows.filter(r => r.properties.closedate === null).length }`,
  );
  same(value(answer), TRUTH);
  ok(!answer.includes("NOT COMPLETE"), answer);
  report("HubSpot", played, answer.length, 3200);
  await server.close();
});

test("Salesforce: a sentence, then a list that can be cut", async () => {
  const deal = (d) => ({
    attributes: {
      type: "Opportunity",
      url: `/services/data/v60.0/sobjects/Opportunity/006${String(d.id).padStart(12, "0")}`,
    },
    Id: `006${String(d.id).padStart(12, "0")}`,
    Name: d.company,
    StageName: { won: "Closed Won", lost: "Closed Lost", open: "Prospecting" }[d.status],
    Amount: d.amount,
    CloseDate: d.end,
    Tier__c: { 31: "Gold", 32: "Silver" }[d.tier],
    Account: { attributes: { type: "Account", url: "/x" }, Name: d.company },
    Owner: { attributes: { type: "User", url: "/x" }, Email: d.email },
  });
  const result = (from, to, done) =>
    "SOQL query results:\n\n" +
    JSON.stringify(
      {
        totalSize: done ? to - from : N,
        done,
        records: list.slice(from, to).map(deal),
        ...(done ? {} : { nextRecordsUrl: "/services/data/v60.0/query/01g-200" }),
      },
      null,
      2,
    );
  const query =
      "SELECT Id, Name, StageName, Amount, CloseDate, Tier__c, Account.Name, Owner.Email FROM Opportunity ORDER BY Id",
    tool = "mcp__salesforce__run_soql_query";
  const cut = fresh(),
    cutServer = new Server(cut),
    card = await post(cut, tool, { query }, result(0, 50, false));
  ok(
    card.includes("NOT COMPLETE") && card.includes("The source has 900 records in total: this call gave 50."),
    card,
  );
  const early = await cutServer.run([tableOf(card)], "result = rows.length");
  ok(early.includes("NOT COMPLETE: the source says 900 in total"), early);
  await cutServer.close();
  const data = fresh(), server = new Server(data);
  const played = await play(
    data,
    Array.from(
      { length: N / 50 },
      (_, i) => [tool, { query: `${query} LIMIT 50 OFFSET ${i * 50}` }, result(i * 50, i * 50 + 50, true)],
    ),
  );
  ok(
    played.full.includes('- StageName: text, seen: "') && played.full.includes('"Closed Won"') &&
      played.full.includes("there may be more records") && !played.full.includes("attributes"),
    played.full,
  );
  const answer = await server.run(
    [played.table],
    `result = { won: Math.round(100 * rows.filter(r => r.StageName === "Closed Won").reduce((n, r) => n + (r.Amount ?? 0), 0)) / 100,
    gold: rows.filter(r => r.Tier__c === "Gold").length, noEnd: rows.filter(r => r.CloseDate === null).length, inOrder: rows.every((r, i) => r.Id.endsWith(String(i + 1).padStart(12, "0"))) }`,
  );
  same(value(answer), { ...TRUTH, inOrder: true });
  report("Salesforce", played, answer.length, 6600);
  await server.close();
});
