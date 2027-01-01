// Which results does sievebox take, and in which form does it give them back?
import { blocks, fresh, has, hook, ok, post, raw, same, test, TOOL } from "./lib.mjs";
import { leaks, list, page, records } from "./data.mjs";

const big = page(0, 100);

test("it leaves alone what is not a big list of records", async () => {
  const some = (n, make) => JSON.stringify(list.slice(0, n).map(make));
  const mail = ({ id, email, note }) => ({ id, from: email, body: `${note}. `.repeat(8) });
  const message = ({ id, email, note }) => ({
    id,
    user: email,
    channel: "C0123456789",
    ts: "1767000000.000100",
    team: "T0123456789",
    type: "message",
    thread_ts: "1767000000.000100",
    reply_count: 3,
    permalink: `https://chat.example/archives/C0123456789/p${id}`,
    reactions: [{ name: "eyes", count: 2 }],
    text: note,
  });
  const csv = list.slice(0, 300).map((d) => `${d.id},${d.person},${d.amount}`);
  const markdown = list.slice(0, 300).map((d) => `| ${d.id} | ${d.person} | ${d.amount} |`);
  const wide = Object.fromEntries(records(150, (i) => [`field_number_${i}`, "x".repeat(30)]));
  const sheet = list.slice(0, 200).map((d) => [d.id, d.person, d.amount]);
  const cases = [
    ["a small list", "mcp__a__small", JSON.stringify(list.slice(0, 5))],
    ["plain text", "mcp__a__text", "Hello world. ".repeat(1000)],
    ["one big record", "mcp__a__one", JSON.stringify({ id: 1, text: "x".repeat(9000) })],
    ["an image", "mcp__a__image", [{ type: "image", data: "x".repeat(9000) }]],
    ["an image and a text", "mcp__a__mixed", [{ type: "image", data: "x" }, ...blocks(big)]],
    ["its own tool", "mcp__plugin_sievebox_box__run", big],
    ["a tool that is not a connector", "Bash", big],
    ["an object that I do not know", "mcp__a__object", raw({ content: blocks(big), isError: false })],
    ["Code Mode gives a parsed object", "mcp__a__parsed", raw(JSON.parse(big))],
    ["a list of numbers", "mcp__a__numbers", JSON.stringify({ values: records(5000, (i) => i) })],
    ["a list of lists", "mcp__a__sheet", JSON.stringify({ values: sheet })],
    ["CSV", "mcp__a__csv", `id,person,amount\n${csv.join("\n")}`],
    [
      "a markdown table",
      "mcp__a__markdown",
      `| id | person | amount |\n|---|---|---|\n${markdown.join("\n")}`,
    ],
    ["text to read", "mcp__a__mail", some(60, mail)],
    // more data than text, but the text is what Claude wants
    ["chat messages", "mcp__a__chat", some(80, message)],
    ["two lists", "mcp__a__two", JSON.stringify({ deals: list.slice(0, 60), people: list.slice(60, 100) })],
    ["more fields than data", "mcp__a__wide", JSON.stringify([wide, wide])],
    ["Code Mode is on", "mcp__a__code", big, { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: "1" }],
    ["the user said to skip it", "mcp__Slack__search", big, { SIEVEBOX_SKIP: "notion, slack" }],
  ];
  const data = fresh();
  for (const [name, tool, response, env] of cases) {
    ok(await post(data, tool, {}, response, env) === null, `${name}: sievebox changed it`);
  }
  const stopped = fresh(false); // the server does not run: Claude could not read a table
  ok(await post(stopped, TOOL, {}, big) === null, "the server does not run, but sievebox took the result");
  has(await post(data, "mcp__a__notes", {}, big), "- note: text"); // a short note in a deal is data
});

test("the result keeps its kind: text blocks stay blocks, a string stays a string", async () => {
  const data = fresh();
  const outputOf = async (tool_input, tool_response, env) =>
    (await hook("PostToolUse", { tool_name: TOOL, tool_input, tool_response }, data, env)).out;
  const asBlocks = await outputOf({}, blocks(big)), { updatedToolOutput } = asBlocks.hookSpecificOutput;
  ok(Array.isArray(updatedToolOutput) && updatedToolOutput[0].type === "text");
  same(asBlocks.hookSpecificOutput.hookEventName, "PostToolUse");
  const LINE =
    /^sievebox: 100 records, [\d,]+ characters, stayed out of the context\. Claude read a card of [\d,]+ characters\.$/;
  ok(LINE.test(asBlocks.systemMessage), asBlocks.systemMessage);
  same(typeof (await outputOf({ q: 1 }, big)).hookSpecificOutput.updatedToolOutput, "string");

  const quiet = await outputOf({ q: 2 }, big, { SIEVEBOX_QUIET: "1" });
  ok(quiet.hookSpecificOutput && !("systemMessage" in quiet), "SIEVEBOX_QUIET did not stop the line");
  const loud = await outputOf({ q: 3 }, big, { SIEVEBOX_QUIET: "0" });
  ok("systemMessage" in loud, "SIEVEBOX_QUIET=0 stopped the line");
});

test("it finds the list in the forms that connectors use", async () => {
  const data = fresh(), rows = list.slice(0, 80), text = JSON.stringify(rows);
  const soql = JSON.stringify({ totalSize: 80, done: true, records: rows }, null, 2);
  const forms = {
    sentence: `Here are the deals:\n${text}\nShowing 80 of 1200.`,
    brackets_before: `Deals [page 1]: ${text}`,
    pretty: `SOQL query results:\n\n${soql}`,
    lines: rows.map((row) => JSON.stringify(row)).join("\n"),
    fence: "```json\n" + text + "\n```",
    inside_a_text: JSON.stringify({ ok: true, result: text }),
    two_blocks: blocks("Found 80 deals.", text),
    a_block_for_each: blocks(...rows.map((row) => JSON.stringify(row))),
    deep: JSON.stringify({ response: { body: { items: rows } } }),
  };
  for (const [name, response] of Object.entries(forms)) {
    const card = await post(data, `mcp__forms__${name}`, {}, response);
    ok(card?.includes("80 records saved"), `${name}: ${card?.slice(0, 200)}`);
    same(leaks(card), []);
    if (name === "sentence") has(card, "Text around the records: Here are the deals: Showing 80 of 1200.");
  }
});

test("a field that was empty gets its description when a value comes", async () => {
  const data = fresh();
  const rows = records(200, (i) => ({
    id: i,
    name: "x".repeat(60),
    lost_reason: i < 100 ? null : "price",
  }));
  const first = JSON.stringify({ data: rows.slice(0, 100), next_cursor: "b" });
  has(await post(data, TOOL, {}, first), "Empty in these records: lost_reason");
  const second = JSON.stringify({ data: rows.slice(100) });
  has(await post(data, TOOL, { cursor: "b" }, second), "New fields:\n- lost_reason: text");
});
