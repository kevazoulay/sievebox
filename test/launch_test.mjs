// How the plugin starts: with the least permissions, and with no harm when something is missing.
import {
  blocks,
  fresh,
  has,
  hook,
  HOOKS,
  MCP,
  McpProgram,
  ok,
  PAGES,
  rawHook,
  ROOT,
  same,
  Server,
  tableOf,
  test,
} from "./lib.mjs";
import { ENVIRONMENT } from "../src/lib/env.mjs";
import { LABELS } from "../src/records/fields.mjs";

const commands = Object.fromEntries(
  Object.entries(HOOKS).map(([event, [{ hooks: [{ command }] }]]) => [event, command]),
);
const readFile = (file) => Deno.readTextFileSync(`${ROOT}/${file}`);
const readJson = (file) => JSON.parse(readFile(file));
const server = MCP.args.join(" ");
const big = JSON.stringify(
  Array.from({ length: 300 }, (_, i) => ({ id: i, status: "open", code: "x".repeat(30) })),
);

test("no process of the plugin can reach the network or the rest of the disk", () => {
  for (const [name, command] of [...Object.entries(commands), ["server", server]]) {
    for (
      const flag of [
        "--allow-net",
        "--allow-all",
        " -A",
        "--allow-ffi",
        "--allow-sys",
        "--allow-import",
        "--allow-read ",
        "--allow-write ",
        "--allow-env ",
        "--allow-run ",
      ]
    ) ok(!`${command} `.includes(flag), `${name} has ${flag}`);
    for (const flag of ["--no-prompt", "--no-remote", "--no-npm", "--no-config", "--no-lock"]) {
      ok(command.includes(flag), `${name} has no ${flag}`);
    }
    same([...command.matchAll(/--allow-(read|write)=\\?"?([^\s"\\]+)/g)].map((m) => m[2]), [
      "${CLAUDE_PLUGIN_DATA}",
      "${CLAUDE_PLUGIN_DATA}",
    ]);
  }
  for (const command of Object.values(commands)) {
    ok(!command.includes("--allow-run"), "a hook can start a program");
  }
  ok(
    server.includes("--allow-run=deno") && !/--allow-run=deno[,\w]/.test(server),
    "the server can start more than Deno",
  );
  // The box starts with the flags of these two files: none of them opens anything.
  const box = readFile("src/box/box.mjs") + readFile("src/lib/pipe.mjs");
  ok(!/--allow|"-A"/.test(box), "the box gets a permission");
  ok(box.includes("clearEnv: true"), "the box gets the environment");
});

test("without Deno, the hooks do nothing, and the session start says why", async () => {
  const data = fresh(), none = { PATH: "/nowhere" };
  const post = await hook(
    "PostToolUse",
    { tool_name: "mcp__crm__list", tool_input: {}, tool_response: blocks(big) },
    data,
    none,
  );
  same([post.code, post.out, post.err], [0, null, ""]);
  const end = await hook("SessionEnd", {}, data, none);
  same([end.code, end.out, end.err], [0, null, ""]);
  const start = await hook("SessionStart", { source: "startup" }, data, none);
  same(start.code, 0);
  ok(
    start.out.systemMessage.startsWith("sievebox is off: Claude Code does not find the program deno."),
    JSON.stringify(start.out),
  );
  same([...Deno.readDirSync(data)].map((f) => f.name), ["alive"]); // nothing was written
});

test("with Deno, a normal session start says nothing", async () => {
  for (const source of ["startup", "resume", "clear", "compact", "fork"]) {
    const start = await hook("SessionStart", { source }, fresh());
    same([start.code, start.out, start.err], [0, null, ""]);
  }
});

test("a broken input gives the normal result, not an error for the user", async () => {
  const data = fresh();
  for (
    const input of [
      "not json",
      "",
      "null",
      "[]",
      '{"hook_event_name":"PostToolUse"}',
      '{"hook_event_name":"PostToolUse","tool_name":"mcp__a__b","tool_response":null}',
      '{"hook_event_name":"PostToolUse","tool_name":"mcp__a__b","tool_input":"text","tool_response":[null]}',
      '{"hook_event_name":"Other"}',
    ]
  ) {
    const { code, out } = await rawHook("PostToolUse", input, data);
    same([input, code, out], [input, 0, ""]);
  }
});

test("the server speaks MCP, and a bad message does not stop it", async () => {
  const data = fresh(), mcp = new Server(data);
  const hello = await mcp.ask("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  same(
    hello.result.serverInfo.version,
    readJson(".claude-plugin/plugin.json").version,
  );
  same(hello.result.capabilities, { tools: { listChanged: true } });
  // A version that this server speaks comes back as it is. For any other one, the server gives its own: a
  // version that never was, a newer one, and what is not a text.
  const mine = "2025-06-18";
  for (
    const [asked, given] of [
      ["2025-03-26", "2025-03-26"],
      ["1999-01-01", mine],
      ["banana", mine],
      ["2099-12-31", mine],
      [["2025-03-26"], mine],
      [{ toString: 1 }, mine],
    ]
  ) {
    same((await mcp.ask("initialize", { protocolVersion: asked })).result.protocolVersion, given);
  }
  // By default Claude Code shows a tool by its name only, until Claude loads it. These two sentences are what
  // Claude reads in each session.
  ok(
    hello.result.instructions.includes('"[sievebox]"') && hello.result.instructions.includes("`run`") &&
      hello.result.instructions.includes('"guide"') && hello.result.instructions.length < 400,
    hello.result.instructions,
  );
  const { tools } = (await mcp.ask("tools/list", {})).result;
  same(tools.map((tool) => tool.name), ["run", "door", "stats"]);
  ok(
    tools.every((tool) =>
      tool.description && tool.inputSchema.type === "object" &&
      typeof tool.annotations.readOnlyHint === "boolean"
    ),
  );
  // a script that waits for a source must know that the desk remembers
  has(tools[0].description, "the same one for ten minutes", "{ fresh: true }");
  // Claude Code loads them when Claude needs them. Other agents read them in each session
  ok(JSON.stringify(tools).length < 4200, `the tools have ${JSON.stringify(tools).length} characters`);
  for (
    const line of [
      "not json",
      "null",
      "[]",
      "5",
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      "",
    ]
  ) await mcp.write(line);
  // in the version of March 2025, an agent can send several messages as one list
  const both = ["b1", "b2"].map((id) => new Promise((done) => mcp.waiting.set(id, done)));
  await mcp.write(JSON.stringify(["b1", "b2"].map((id) => ({ jsonrpc: "2.0", id, method: "ping" }))));
  const late = new Promise((done) => setTimeout(done, 3000, []));
  same((await Promise.race([Promise.all(both), late])).map(({ id, result }) => [id, result]), [["b1", {}], [
    "b2",
    {},
  ]]);
  same((await mcp.ask("resources/list", {})).error.code, -32601);
  ok((await mcp.ask("tools/call", { name: "constructor", arguments: {} })).result.isError);
  ok((await mcp.ask("tools/call", {})).result.isError);
  same((await mcp.ask("ping", {})).result, {});
  ok(Date.now() - Deno.statSync(`${data}/alive`).mtime < 5000, "the server did not say that it runs");
  await mcp.close();
});

test("the manifest, the marketplace and the files agree", () => {
  const plugin = readJson(".claude-plugin/plugin.json"),
    market = readJson(".claude-plugin/marketplace.json");
  same([plugin.name, market.name, market.plugins[0].name, market.plugins[0].source], [
    "sievebox",
    "sievebox",
    "sievebox",
    "./",
  ]);
  ok(
    /^\d+\.\d+\.\d+$/.test(plugin.version) && plugin.license === "MIT" &&
      readFile("LICENSE").startsWith("MIT License"),
  );
  // YAML takes no ": " in a text with no quotes: GitHub then shows an error on the page of the skill
  for (const name of ["add", "stats"]) {
    const [, about] = /^description: (.*)$/m.exec(readFile(`skills/${name}/SKILL.md`));
    ok(/^".*"$/.test(about) || !about.includes(": "), about);
  }
  const skill = readFile("skills/stats/SKILL.md"),
    cardCode = readFile("src/cards/card.mjs");
  ok(
    skill.includes("mcp__plugin_sievebox_box__stats") &&
      cardCode.includes('OUR_TOOLS = "mcp__plugin_sievebox_"') &&
      cardCode.includes("${OUR_TOOLS}box__run"),
    "a tool name does not match the server name in .mcp.json",
  );
  ok(
    skill.includes("load it first") && cardCode.includes("load it first"),
    "Claude is not told to load a tool that Claude Code deferred",
  );
});

/** The milliseconds of one call: the median of 7. */
async function timeOf(run) {
  const times = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    await run(i);
    times.push(Math.round(performance.now() - start));
  }
  return times.sort((a, b) => a - b)[3];
}

test("a script is quick", async () => {
  const data = fresh(), mcp = new Server(data);
  const card = await hook("PostToolUse", {
    tool_name: "mcp__crm__list",
    tool_input: {},
    tool_response: blocks(big),
  }, data);
  const table = tableOf(card.out.hookSpecificOutput.updatedToolOutput[0].text);
  const time = await timeOf(() => mcp.run([table], "result = rows.length"));
  console.log(`one script: ${time} ms (median of 7)`);
  ok(time < 500, `one script took ${time} ms`);
  await mcp.close();
});

test("the server lives when its data folder disappears", async () => {
  const data = fresh(false), home = new URL("../src/lib/home.mjs", import.meta.url).href;
  const code = `import * as home from ${JSON.stringify(home)};
    home.open();
    home.beat();
    Deno.removeSync(${JSON.stringify(data)}, { recursive: true });
    home.beat();
    console.log(home.alive() ? "it beats again" : "no beat");`;
  const { code: status, stdout } = await new Deno.Command(Deno.execPath(), {
    args: ["eval", code],
    clearEnv: true,
    env: { HOME: Deno.env.get("HOME"), SIEVEBOX_DATA: data, NO_COLOR: "1" },
    stderr: "null",
  }).output();
  same([status, new TextDecoder().decode(stdout).trim()], [0, "it beats again"]);
  // Codex and OpenCode start it inside that folder. No program starts from a folder that is gone.
  const store = `${data}/store`;
  const launched = new McpProgram("/bin/sh", [`${ROOT}/sievebox.sh`], {
    clearEnv: true,
    env: { PATH: Deno.env.get("PATH"), HOME: store, SIEVEBOX_DATA: store },
  });
  await launched.ask("initialize", {});
  Deno.removeSync(store, { recursive: true });
  same(await launched.call("run", { code: "result = 6 * 7" }), "42");
  await launched.close();
});

test("the tests of the lab are skipped on a machine that has no Docker", async () => {
  const empty = Deno.makeTempDirSync(); // a PATH with no program in it
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["test", "-A", "test/lab/"],
    cwd: ROOT,
    env: { PATH: empty, NO_COLOR: "1" },
  }).output();
  Deno.removeSync(empty);
  const said = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  ok(code === 0 && /\| 0 failed \| \d+ ignored/.test(said), said);
});

// An agent that read only "the environment" told its user to write in a file of the shell.
test("the pages and the texts for the agent name the same place for a key and a pass", () => {
  const place = (text) => text.replace(/[`"]/g, "").match(/\(in Claude Code: [^)]+\)/)[0];
  for (const page of ["README.md", "docs/doors.md"]) same(place(readFile(page)), place(ENVIRONMENT));
});

test("the README counts the tests and the label words as the code does", () => {
  const files = [...Deno.readDirSync(`${ROOT}/test`)].map((file) => file.name);
  const testsIn = (file) =>
    readFile(`test/${file}`).split("\n").filter((line) => line.startsWith("test(")).length;
  const tests = files.filter((file) => file.endsWith("_test.mjs")).reduce((n, file) => n + testsIn(file), 0);
  ok(
    PAGES.includes(`\n${tests} tests, with fake data only.`),
    `the README does not say "${tests} tests"`,
  );
  const words = LABELS.length;
  ok(
    PAGES.includes(`(${words} words, in \`src/records/fields.mjs\`)`),
    `the README does not say "${words} words"`,
  );
});

test("the hook is quick", async () => {
  const data = fresh(), result = { tool_name: "mcp__crm__list", tool_response: blocks(big) };
  const time = await timeOf((i) => hook("PostToolUse", { ...result, tool_input: { page: i } }, data));
  console.log(`one hook: ${time} ms (median of 7)`);
  ok(time < 400, `one hook took ${time} ms`);
});
