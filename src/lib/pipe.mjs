// How the processes of sievebox talk: one message is one line of JSON.
// The box and each door are a second Deno process. They get no permission here: a door gets its own in
// doors/desk.mjs, the box gets none.
import { lineOf } from "./json.mjs";

const BASE = "run --quiet --no-prompt --no-remote --no-npm --no-config --no-lock".split(" ");
const PATIENCE = 500; // milliseconds that a process gets to end by itself
// A door with a program stops that program first, and it can be busy when its pipe closes.
const LONG_PATIENCE = 5000;
const encoder = new TextEncoder();
const bytesOf = (message) => encoder.encode(lineOf(message));
const started = new Set(); // how each process that is still there ends with the server
let isStopping = false;

/**
 * The server stops. No new process starts. A door with a program gets the time to stop that program. Each
 * other process is killed at once: a script that loops, or a query in a SQLite file, does not end by itself.
 */
export function endAll() {
  isStopping = true;
  return Promise.all([...started].map((leave) => leave()));
}

/**
 * Starts a second Deno with this file. `flags`: what it can do. `options`: its folder and its environment.
 * `hasPrograms`: it starts programs of its own.
 */
export function start(file, flags, { hasPrograms = false, ...options } = {}) {
  if (isStopping) throw new Error("The server stops.");
  const child = new Deno.Command("deno", {
    args: [...BASE, ...flags, file],
    ...options,
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  const writer = child.stdin.getWriter();
  const kill = () => {
    try {
      child.kill("SIGKILL");
    } catch { /* it ended */ }
  };
  const ended = async () => {
    writer.close().catch(() => {});
    await child.status.catch(() => {});
  };
  const one = {
    send: (message) => writer.write(bytesOf(message)).catch(() => {}),
    messages: (limit) => messages(child.stdout, limit),
    /** Kills it. */
    async stop() {
      kill();
      await ended();
    },
    /** Closes its pipe, so that it can stop its own programs and end. Then kills it, if it is still there. */
    async end() {
      const clock = setTimeout(kill, hasPrograms ? LONG_PATIENCE : PATIENCE);
      await ended();
      clearTimeout(clock);
    },
  };
  const leave = hasPrograms ? one.end : one.stop;
  started.add(leave);
  child.status.catch(() => {}).finally(() => started.delete(leave));
  return one;
}

/** The messages that come in, one by one. A line that is not JSON, or that is over `most` characters, is dropped. */
export async function* messages(stream, { most = Infinity, tooLong = () => {} } = {}) {
  // The line that did not end yet, in parts. They are joined once, at its end: joined at each part, the time
  // of a long line grew with the square of its size.
  let parts = [], held = 0;
  for await (const part of stream.pipeThrough(new TextDecoderStream())) {
    const lines = part.split("\n"), rest = lines.pop();
    if (lines.length) {
      lines[0] = parts.join("") + lines[0];
      [parts, held] = [[], 0];
    }
    parts.push(rest);
    held += rest.length;
    if (held > most) { // a line that never ends
      tooLong();
      [parts, held] = [[], 0];
    }
    for (const line of lines) {
      if (line.length > most) {
        tooLong();
        continue;
      }
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      yield message;
    }
  }
}

/** Sends one message to the process that started this one. One write can take a part of the bytes only. */
export function say(message) {
  const bytes = bytesOf(message);
  for (let sent = 0; sent < bytes.length;) sent += Deno.stdout.writeSync(bytes.subarray(sent));
}
