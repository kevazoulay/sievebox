// Runs the plugin the way Claude Code runs it: the same commands, read from hooks/hooks.json and .mcp.json.
import { messages } from "../src/lib/pipe.mjs";

export const ROOT = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/\/$/, "");
/**
 * What the repository says of itself: the README and the pages of docs/. A number that a test checks must
 * stand in one of them.
 */
export const PAGES = [
  "README.md",
  ...[...Deno.readDirSync(`${ROOT}/docs`)].map((file) => `docs/${file.name}`).sort(),
].map((file) => Deno.readTextFileSync(`${ROOT}/${file}`)).join("\n");
export const HOOKS = JSON.parse(Deno.readTextFileSync(`${ROOT}/hooks/hooks.json`)).hooks;
export const MCP = JSON.parse(Deno.readTextFileSync(`${ROOT}/.mcp.json`)).mcpServers.box;
const fill = (text, data) =>
  text.replaceAll("${CLAUDE_PLUGIN_ROOT}", ROOT).replaceAll("${CLAUDE_PLUGIN_DATA}", data);
const PATH = Deno.env.get("PATH"),
  bytes = (text) => new TextEncoder().encode(text),
  text = (b) => new TextDecoder().decode(b);
const env = (data, more) => ({
  PATH,
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_PLUGIN_DATA: data,
  SECRET_KEY: "secret-123",
  ...more,
});

export const TOOL = "mcp__crm__list_deals"; // the connector of the tests

export const test = (name, fn) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });
export function ok(condition, message) {
  if (!condition) throw new Error(message ?? "not true");
}
export function same(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${JSON.stringify(a)}\n  is not\n${JSON.stringify(b)}`);
  }
}

/** Each of these parts stands in the text. */
export function has(text, ...parts) {
  for (const part of parts) ok(text.includes(part), `no "${part}" in:\n${text}`);
}
/** None of these parts stands in the text. */
export function lacks(text, ...parts) {
  for (const part of parts) ok(!text.includes(part), `"${part}" is in:\n${text}`);
}

const made = [];
globalThis.addEventListener("unload", () => {
  for (const dir of made) {
    try {
      Deno.removeSync(dir, { recursive: true });
    } catch { /* gone */ }
  }
});
/** A new data folder, with a space in its path. `alive`: the server said that it runs. */
export function fresh(alive = true) {
  const data = Deno.makeTempDirSync({ prefix: "sievebox test " });
  made.push(data);
  if (alive) Deno.writeTextFileSync(`${data}/alive`, "");
  return data;
}

/** Is there a file or a folder at this path? */
export function exists(path) {
  try {
    Deno.statSync(path);
    return true;
  } catch {
    return false;
  }
}
/**
 * The processes that still run this file of the plugin: a text with their numbers, or "". It sees those of
 * every test file of this clone: run the test files one after the other, as `deno test` does.
 */
export async function stillRuns(file) {
  const args = ["-f", new URL(`../src/${file}`, import.meta.url).href];
  const { stdout } = await new Deno.Command("pgrep", { args, stdout: "piped", stderr: "null" }).output();
  return text(stdout).trim();
}

/** Waits until this is true, and says if it came true. */
export async function until(isTrue, most = 5000) {
  for (const end = Date.now() + most; Date.now() < end;) {
    if (await isTrue()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

/**
 * One hook, with the command of hooks.json. `input` is the text that Claude Code sends. Returns all that it
 * printed.
 */
export async function rawHook(event, input, data, more = {}) {
  const child = new Deno.Command("/bin/sh", {
    args: ["-c", fill(HOOKS[event][0].hooks[0].command, data)],
    clearEnv: true,
    env: env(data, more),
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(bytes(input)).then(() => writer.close()).catch(() => {});
  const { code, stdout, stderr } = await child.output();
  return { code, out: text(stdout), err: text(stderr) };
}
/** One hook. Returns what it printed for Claude Code as an object, or null. */
export async function hook(event, input, data, more = {}) {
  const message = JSON.stringify({ hook_event_name: event, session_id: "s1", ...input });
  const { code, out, err } = await rawHook(event, message, data, more);
  return { code, out: out.trim() ? JSON.parse(out) : null, err };
}
export const blocks = (...texts) => texts.map((t) => ({ type: "text", text: t }));
class Raw {
  constructor(value) {
    this.value = value;
  }
}
/** A result that is not text blocks: a plain string, an object. */
export const raw = (value) => new Raw(value);
/**
 * A connector result goes through the hook. Returns the card that Claude reads, or null if sievebox left
 * the result alone.
 */
export async function post(data, tool, args, response, more = {}, input = {}) {
  const sent = response instanceof Raw
    ? response.value
    : typeof response === "string"
    ? blocks(response)
    : response;
  const { out, err, code } = await hook(
    "PostToolUse",
    { tool_name: tool, tool_input: args, tool_response: sent, ...input },
    data,
    more,
  );
  ok(code === 0, `the hook failed: ${err}`);
  const put = out?.hookSpecificOutput?.updatedToolOutput;
  return put === undefined ? null : typeof put === "string" ? put : put[0].text;
}
export const tableOf = (card) => /table "([^"]+)"/.exec(card)[1];
/** Two cards, or more, that name one table. */
export const sameTable = (...cards) => new Set(cards.map(tableOf)).size === 1;

/** The calls of a table become this much older. */
export function makeOlder(data, card, ms) {
  const dir = `${data}/tables/${tableOf(card)}`;
  for (const { name } of Deno.readDirSync(dir)) {
    if (!name.startsWith("call-")) continue;
    const call = JSON.parse(Deno.readTextFileSync(`${dir}/${name}`));
    Deno.writeTextFileSync(`${dir}/${name}`, JSON.stringify({ ...call, last: Date.now() - ms }));
  }
}

/** A program that reads messages, one line of JSON for each, and answers each one with its "id". */
export class Program {
  constructor(command, args, options = {}) {
    this.child = new Deno.Command(command, {
      args,
      ...options,
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
    }).spawn();
    this.writer = this.child.stdin.getWriter();
    this.waiting = new Map();
    this.id = 0;
    this.listen();
  }
  async listen() {
    for await (const message of messages(this.child.stdout)) this.waiting.get(message.id)?.(message);
    for (const done of this.waiting.values()) done({ closed: true });
  }
  write(line) {
    return this.writer.write(bytes(line + "\n")).catch(() => {});
  }
  ask(message) {
    const id = ++this.id;
    this.write(JSON.stringify({ id, ...message }));
    return new Promise((done) => this.waiting.set(id, done));
  }
  async close() {
    await this.writer.close().catch(() => {});
    await this.child.status;
  }
}
/** A program that speaks MCP. */
export class McpProgram extends Program {
  ask(method, params) {
    return super.ask({ jsonrpc: "2.0", method, params });
  }
  async call(name, args) {
    return (await this.ask("tools/call", { name, arguments: args })).result.content[0].text;
  }
}
/** The server of the plugin, with the command of .mcp.json. */
export class Server extends McpProgram {
  constructor(data, more = {}) {
    super(MCP.command, MCP.args.map((arg) => fill(arg, data)), { clearEnv: true, env: env(data, more) });
  }
  run(tables, code) {
    return this.call("run", { tables, code });
  }
}
/**
 * A new data folder with its server.
 *   send   a result of the connector goes through the hook
 *   look   a script runs on the table of a card, and the answer ends with the note on that table
 */
export async function withServer(work) {
  const data = fresh(), server = new Server(data);
  const send = (args, response, tool = TOOL) => post(data, tool, args, response);
  const look = (card, code = "result = rows.length") => server.run([tableOf(card)], code);
  try {
    await work({ data, server, send, look });
  } finally {
    await server.close();
  }
}
/** The first line of a run is the result. The last line says what was read. */
export const value = (answer) => JSON.parse(answer.split("\n")[0]);
