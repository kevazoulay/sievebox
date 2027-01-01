// The whole way, as in a session: the demo connector answers, the hook filters, the box computes.
import {
  blocks,
  fresh,
  McpProgram,
  ok,
  PAGES,
  post,
  ROOT,
  same,
  Server,
  tableOf,
  test,
  value,
} from "./lib.mjs";
import { DEALS } from "../examples/demo-crm/server.mjs";

/** Calls the demo connector as Claude Code does: a program that speaks MCP. No permission. */
async function connector(args) {
  const file = `${ROOT}/examples/demo-crm/server.mjs`;
  const program = new McpProgram("deno", ["run", "--quiet", "--no-prompt", "--no-config", file]);
  await program.ask("initialize", {});
  const text = await program.call("list_deals", args);
  await program.close();
  return text;
}

test("the demo: 1,000 invented deals, 10 pages, the right answer, and what Claude read", async () => {
  const data = fresh(), server = new Server(data), cards = [];
  let cursor, before = 0;
  do { // page after page, as Claude does
    const args = cursor ? { cursor } : {}, text = await connector(args);
    before += text.length;
    ok(
      text.length < 50_000,
      "a page has over 50,000 characters: Claude Code itself saves such a result to a file",
    );
    cards.push(await post(data, "mcp__demo-crm__list_deals", args, blocks(text)));
    cursor = JSON.parse(text).additional_data.next_cursor;
  } while (cursor);
  same(cards.length, 10);
  const start = performance.now();
  const answer = await server.run(
    [tableOf(cards[0])],
    `const open = rows.filter(r => r.status === "open" && r.value > 50000), byStage = {};
for (const r of open) byStage[r.stage] = (byStage[r.stage] ?? 0) + 1;
result = { byStage, won: rows.filter(r => r.status === "won").reduce((sum, r) => sum + r.value, 0) };`,
  );
  console.log(`one script on 1,000 records: ${Math.round(performance.now() - start)} ms`);
  const open = DEALS.filter((d) => d.status === "open" && d.value > 50000), byStage = {};
  for (const d of open) byStage[d.stage] = (byStage[d.stage] ?? 0) + 1;
  const won = DEALS.filter((d) => d.status === "won").reduce((sum, d) => sum + d.value, 0);
  same(value(answer), { byStage, won });
  ok(
    answer.includes("1,000 records from 10 calls") && !answer.includes("NOT COMPLETE") &&
      !answer.includes("TWICE"),
    answer,
  );
  const after = cards.reduce((sum, card) => sum + card.length, 0) + answer.length;
  // The README gives these numbers. If the plugin changes, this test says that the README must change too.
  const readme = PAGES, n = (x) => x.toLocaleString("en-US");
  console.log(
    `demo: ${n(before)} characters from the connector, ${
      n(after)
    } read by Claude. Open deals over 50,000 by stage: ${JSON.stringify(byStage)}. Won: ${n(won)}`,
  );
  for (
    const number of [
      n(before),
      n(after),
      n(won),
      ...Object.entries(byStage).map(([stage, count]) => `${stage} ${count}`),
    ]
  ) ok(readme.includes(number), `the README does not say "${number}"`);
  await server.close();
});
