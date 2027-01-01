// A database behind a program: how the door runs it.
import { MOST_TIME, noRecords, quoted, textOf, tooBig } from "./limits.mjs";
import { commandOf, programOf } from "./programs.mjs";
import { READERS } from "./readers.mjs";

// ---------------------------------------------------------------- the turns

// A script can ask 1,000 questions at once: 1,000 programs would stop this machine, or the database.
const MOST_AT_ONCE = 4;
const queue = [];
let running = 0;

async function whenFree(work) {
  if (running === MOST_AT_ONCE) await new Promise((go) => queue.push(go));
  else running++;
  try {
    return await work();
  } finally {
    if (queue.length) queue.shift()(); // the next one takes this place
    else running--;
  }
}

// ---------------------------------------------------------------- a question

/** The records in what the program printed, or why its reader refused it. */
function readPrinted(door, printed, { format, noValue }) {
  try {
    return { body: READERS[format](printed, noValue) };
  } catch (error) {
    return noRecords(door, error.message);
  }
}

const GRACE = 1000; // milliseconds that a program gets to end after it is told to stop

/**
 * Tells the program to stop when `stop` says so. A program can ignore that signal, so a second one follows,
 * which no program can ignore. When the door itself ends (`doorEnds`), its process does not wait that long:
 * the second signal goes at once. Returns what to call when the program ended.
 */
function stopOn(stop, doorEnds, child) {
  let second;
  const send = (signal) => {
    try {
      child.kill(signal);
    } catch { /* it ended */ }
  };
  const tell = () => {
    send("SIGTERM");
    second = setTimeout(send, GRACE, "SIGKILL");
  };
  const kill = () => send("SIGKILL");
  stop.addEventListener("abort", tell, { once: true });
  doorEnds.addEventListener("abort", kill, { once: true });
  return () => {
    clearTimeout(second);
    stop.removeEventListener("abort", tell);
    doorEnds.removeEventListener("abort", kill);
  };
}

const NOT_TEXT = "the program printed bytes that are not text in UTF-8. For a column of bytes, select its " +
  "hex form, such as HEX(column)";

/** Runs the program once. The query is one argument: no shell reads it. */
async function runProgram(door, query, doorEnds, mostTime) {
  const [program, ...args] = commandOf(door.command, query), row = programOf(program);
  const clock = AbortSignal.timeout(mostTime), flood = new AbortController();
  const stop = AbortSignal.any([clock, flood.signal]);
  const child = new Deno.Command(program, {
    args,
    env: row.env,
    cwd: "/", // clickhouse reads ./clickhouse-client.xml, and a pager in it runs a program
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const ended = stopOn(stop, doorEnds, child);
  // Why nobody can use what the program printed: it is over the limit, or it is no text. The rest is then
  // not read, and the program would wait with a full pipe.
  let unusable = null;
  const refuse = (answer) => {
    unusable ??= answer;
    flood.abort();
    return null;
  };
  // `stop` ends the read too: a program that the program started can hold the pipe open after it.
  const read = (stream, isStrict) =>
    textOf(stream, isStrict, stop).then(
      (text) => text ?? refuse(tooBig(door, "fewer rows, or fewer columns")),
      () => stop.aborted ? null : refuse(noRecords(door, NOT_TEXT)), // only a strict read fails by itself
    );
  const [printed, said, { success }] = await Promise.all([
    read(child.stdout, true), // a column of bytes would come back damaged, and look like a text
    read(child.stderr),
    child.status,
  ]).finally(ended);
  if (unusable) return unusable;
  // Before `success`: a program that is stopped can end with no error, and its answer then looks empty.
  if (clock.aborted) {
    return { error: `The program of the door "${door.name}" was stopped after ${mostTime / 1000} seconds.` };
  }
  if (success) return readPrinted(door, printed, row);
  return { error: `The program of the door "${door.name}" failed. ${quoted(said)}` };
}

/** A query to a database, through the program of the door. `doorEnds`: the signal that the door ends. */
export async function askCommand(door, query, doorEnds, mostTime = MOST_TIME) {
  try {
    return await whenFree(() => runProgram(door, query, doorEnds, mostTime));
  } catch (error) {
    return {
      error: `The door "${door.name}" could not run its program "${door.command[0]}": ${error?.message}`,
    };
  }
}
