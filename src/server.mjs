// The MCP server of sievebox. Any agent that speaks MCP can use it. It has three tools:
// "run" runs a script on the sources and on the saved records, "door" adds or shows a source,
// and "stats" says what sievebox did.
import { list } from "./doors/files.mjs";
import { isOpen } from "./doors/pass.mjs";
import { kindOf } from "./doors/schema.mjs";
import { isOldDeno } from "./lib/env.mjs";
import * as home from "./lib/home.mjs";
import { endAll, messages } from "./lib/pipe.mjs";
import * as door from "./tools/door.mjs";
import * as run from "./tools/run.mjs";
import * as stats from "./tools/stats.mjs";

if (isOldDeno) Deno.exit(1); // with no server, the hook lets every result pass
const tools = { run, door, stats };
let sources = ""; // the doors that are open, as a text for the agent

async function findSources() {
  const open = [];
  for (const one of list().slice(0, 30)) {
    if (!await isOpen(one)) continue;
    open.push(`${one.name} (${kindOf(one)}${one.about ? `: ${one.about}` : ""})`);
  }
  sources = open.join("; ").slice(0, 1500);
}

/**
 * An agent reads this text in each session. Some agents show a tool only by its name until they need it: this
 * text is then all they know.
 */
function instructions() {
  const known = sources
    ? `Sources that a script can read with the tool \`run\`: ${sources}. Use them and not a connector of the same system.`
    : 'No source yet: the tool `door` with action "guide" says how to add an API or a database.';
  return "sievebox runs scripts in a closed box, so that data stays out of the context. " + known +
    ' A connector result that starts with "[sievebox]" is a card: the records are in a table, and `run` reads it too.';
}

const send = (message) => console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));

async function callTool(name, input) {
  if (!Object.hasOwn(tools, name)) throw new Error(`No tool "${name}"`);
  const text = await tools[name].call(input);
  if (name === "door") {
    await findSources();
    // the text of "run" names the sources
    if (["add", "remove"].includes(input.action)) send({ method: "notifications/tools/list_changed" });
  }
  return text;
}

/** The result of a tool, or its error as a text that the agent can read. */
async function resultOf(params) {
  const result = (text, isError) => ({ content: [{ type: "text", text }], isError });
  try {
    return result(await callTool(params?.name, params?.arguments ?? {}), false);
  } catch (error) {
    return result(`Error: ${error?.message}`.slice(0, 2500), true);
  }
}

const methods = {
  "initialize": (params) => ({
    protocolVersion: params?.protocolVersion ?? "2025-06-18",
    capabilities: { tools: { listChanged: true } },
    serverInfo: { name: "sievebox", version: "0.5.2" },
    instructions: instructions(),
  }),
  "ping": () => ({}),
  "tools/list": () => ({ tools: Object.values(tools).map((tool) => tool.describe(sources)) }),
  "tools/call": resultOf,
};

async function answer({ id, method, params }) {
  if (id === undefined) return; // a notification needs no answer
  if (Object.hasOwn(methods, method)) send({ id, result: await methods[method](params) });
  else send({ id, error: { code: -32601, message: `No method ${method}` } });
}

async function stop() {
  await endAll();
  Deno.exit(0);
}

home.open();
await findSources();
home.beat();
setInterval(home.beat, 10_000);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"]) {
  try {
    Deno.addSignalListener(signal, stop);
  } catch { /* not on this system */ }
}
for await (const message of messages(Deno.stdin.readable, { most: 2e7 })) answer(message).catch(() => {});
await stop(); // the agent closed the pipe
