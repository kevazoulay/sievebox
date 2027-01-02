// The life of a session: who saw which fields, what goes when it ends, and what stays on the disk.
import {
  exists,
  fresh,
  has,
  hook,
  ok,
  post,
  same,
  sameTable,
  tableOf,
  test,
  TOOL,
  withServer,
} from "./lib.mjs";
import { leaks, list, page, records } from "./data.mjs";
import { sleep } from "../src/lib/time.mjs";

const ALL_FIELDS = "Fields:\n- id: number", RUN = "mcp__plugin_sievebox_box__run";
const NO_START = "THE FIRST PAGE IS NOT IN THIS TABLE";
const filesIn = (dir) => [...Deno.readDirSync(dir)].map((file) => file.name);
const startSession = (data, session_id, source) => hook("SessionStart", { session_id, source }, data);

// ---------------------------------------------------------------- what each reader saw

test("a subagent gets the fields once for itself, and each reader gets a field that is new for it", async () => {
  const data = fresh(), agent_id = "agent-7";
  const send = (args, response, reader = {}) => post(data, TOOL, args, response, {}, reader);
  const first = await send({}, page(0, 100));
  const sub = await send({ cursor: "cur100" }, page(100, 200), { agent_id, agent_type: "Explore" });
  ok(sameTable(first, sub));
  has(
    sub,
    "100 more records in table",
    "You do not see them",
    ALL_FIELDS,
    RUN,
    "If that tool is deferred, load it first.",
  );
  same(leaks(sub), []);

  const NEW = "New fields:\n- churn_risk: text";
  const extra = JSON.stringify({
    data: list.slice(200, 300).map((deal) => ({ ...deal, churn_risk: "x".repeat(8) })),
    paging: { next_cursor: "cur300" },
  });
  has(await send({ cursor: "cur200" }, extra, { agent_id }), NEW);
  has(await send({ cursor: "cur300" }, extra), NEW); // the main session did not see what the subagent saw
  has(await send({ cursor: "cur300" }, extra), "Same fields as before.");
});

test("after a compaction, the next card shows the fields again", async () => {
  const data = fresh();
  await post(data, TOOL, {}, page(0, 100));
  has(await post(data, TOOL, { cursor: "cur100" }, page(100, 200)), "Same fields as before.");
  same((await startSession(data, "s1", "compact")).out, null);
  has(await post(data, TOOL, { cursor: "cur200" }, page(200, 300)), "100 more records", ALL_FIELDS, RUN);
});

// ---------------------------------------------------------------- the end

test("the session ends: its records go, and only its records", () =>
  withServer(async ({ data, send, look }) => {
    const sendAs = (session_id) => post(data, TOOL, {}, page(0, 100), {}, { session_id });
    const end = (session_id) => hook("SessionEnd", { session_id }, data);
    const tables = () => filesIn(`${data}/tables`).length;
    const card = await send({}, page(0, 100));
    await sendAs("s2");
    await end("another");
    ok((await look(card)).startsWith("100"), "another session deleted the table");
    await end("s1");
    ok((await look(card)).startsWith('Error: No table "'));
    same(tables(), 1); // the table of s2 stays

    const resumed = await startSession(data, "s1", "resume");
    has(resumed.out.hookSpecificOutput.additionalContext, "were deleted");
    same((await startSession(data, "s1", "resume")).out, null); // said once
    same(await sendAs("another"), null); // a hook that still runs after the end saves nothing
    same(tables(), 1);

    // after a resume, a page must not look like a full table
    const again = await send({ cursor: "cur100" }, page(100, 200));
    has(
      again,
      "saved in the new table",
      "This call asks for a later page. The pages before it are not in this table.",
    );
    has(await look(again), NO_START);
    // "page" can be an id: the note says where the table starts
    const late = await send({ page: 4711 }, page(0, 100));
    has(await look(late), `${NO_START}: it starts at page 4,711`);
  }));

test("old tables go at the start of a session, new ones stay", async () => {
  const data = fresh(), card = await post(data, TOOL, {}, page(0, 100));
  const dir = `${data}/tables/${tableOf(card)}`;
  await startSession(data, "s9", "startup");
  ok(exists(dir));
  const twoDaysAgo = new Date(Date.now() - 2 * 864e5);
  Deno.utimeSync(dir, twoDaysAgo, twoDaysAgo);
  await startSession(data, "s9", "startup");
  ok(!exists(dir), "a table of two days ago is still there");
});

// ---------------------------------------------------------------- what stays on the disk

test("stats says what happened, and why a result was left alone", () =>
  withServer(async ({ data, server, send, look }) => {
    ok((await server.call("stats", {})).startsWith("sievebox filtered nothing yet."));
    const card = await send({}, page(0, 100));
    await send({}, "Hello world. ".repeat(1000), "mcp__docs__read");
    await look(card, "result = 1");
    has(
      await server.call("stats", {}),
      "sievebox filtered 1 connector result:",
      "characters stayed out of the context",
      "- crm list_deals:",
      "filtered, 100 records",
      "- docs read: 13,000 characters, left alone: not a list of records",
    );
    same(leaks(Deno.readTextFileSync(`${data}/log.jsonl`)), []);
    const before = await server.call("stats", {});
    await server.run([], "result = 'x'.repeat(9000)"); // it reads no table: no connector result stayed out
    same(await server.call("stats", {}), before);
  }));

test("the log becomes shorter, and a line that another hook adds meanwhile stays", async () => {
  const data = fresh(), log = `${data}/log.jsonl`, HOOKS = 20;
  const old = JSON.stringify({ at: "2026-01-01", did: "filtered", tool: TOOL, chars: 10, out: 1, n: 1 });
  Deno.writeTextFileSync(log, `${old}\n`.repeat(100_000)); // long, so that to shorten it takes a moment
  const add = async (i) => {
    await sleep(i * 15); // some of them write while the log is shortened
    await post(data, `mcp__late__hook_${i}`, {}, "small");
  };
  await Promise.all([startSession(data, "s9", "startup"), ...records(HOOKS, add)]);
  const text = Deno.readTextFileSync(log), lines = text.trim().split("\n").map((line) => JSON.parse(line));
  same(lines[0].did, "before");
  same(records(HOOKS, (i) => `mcp__late__hook_${i}`).filter((tool) => !text.includes(`"${tool}"`)), []);
});

test("the files are for this user only", async () => {
  const data = fresh(), card = await post(data, TOOL, {}, page(0, 100));
  const modeOf = (path) => (Deno.statSync(path).mode & 0o777).toString(8);
  const dir = `${data}/tables/${tableOf(card)}`, files = filesIn(dir);
  same([`${data}/tables`, dir, `${data}/log.jsonl`].map(modeOf), ["700", "700", "600"]);
  same(files.map((name) => name.split("-")[0]).sort(), ["about.json", "call", "rows", "seen"]);
  ok(files.includes("seen-main"), files.join(" "));
  for (const name of files) same([name, modeOf(`${dir}/${name}`)], [name, "600"]);
});
