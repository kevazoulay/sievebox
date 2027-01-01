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

async function callTool(name, input, signal) {
  if (!Object.hasOwn(tools, name)) throw new Error(`No tool "${name}"`);
  const text = await tools[name].call(input, signal);
  if (name === "door") {
    await findSources();
    // the text of "run" names the sources
    if (["add", "remove"].includes(input.action)) send({ method: "notifications/tools/list_changed" });
  }
  return text;
}

/** The result of a tool, or its error as a text that the agent can read. */
async function resultOf(params, signal) {
  const result = (text, isError) => ({ content: [{ type: "text", text }], isError });
  try {
    return result(await callTool(params?.name, params?.arguments ?? {}, signal), false);
  } catch (error) {
    return result(`Error: ${error?.message}`.slice(0, 2500), true);
  }
}

// The server uses only what every version of the protocol has: tools. So it speaks each version from the
// first one to its own, and it gives back the version of the agent when that is one of them. For any other
// one it gives its own, as the protocol says: for a newer version, and for what is not a text.
const FIRST_VERSION = "2024-11-05", MY_VERSION = "2025-06-18";
const isDate = (asked) => typeof asked === "string" && /^\d{4}-\d\d-\d\d$/.test(asked);
const versionFor = (asked) =>
  isDate(asked) && asked >= FIRST_VERSION && asked <= MY_VERSION ? asked : MY_VERSION;

const methods = {
  "initialize": (params) => ({
    protocolVersion: versionFor(params?.protocolVersion),
    capabilities: { tools: { listChanged: true } },
    serverInfo: { name: "sievebox", version: "0.5.3" },
    instructions: instructions(),
  }),
  "ping": () => ({}),
  "tools/list": () => ({ tools: Object.values(tools).map((tool) => tool.describe(sources)) }),
  "tools/call": resultOf,
};

const calls = new Map(); // the requests that did not end yet: the agent can stop one

async function answer({ id, method, params }) {
  if (method === "notifications/cancelled") return calls.get(params?.requestId)?.abort();
  if (id === undefined) return; // another notification needs no answer
  if (!Object.hasOwn(methods, method)) {
    return send({ id, error: { code: -32601, message: `No method ${method}` } });
  }
  const call = new AbortController();
  calls.set(id, call);
  try {
    const result = await methods[method](params, call.signal);
    if (!call.signal.aborted) send({ id, result }); // the agent waits for no answer to a call that it stopped
  } finally {
    calls.delete(id);
  }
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
for await (const message of messages(Deno.stdin.readable, { most: 2e7 })) {
  // in the version of March 2025, an agent can send several messages as one list
  for (const one of [message].flat()) answer(one).catch(() => {});
}
await stop(); // the agent closed the pipe
