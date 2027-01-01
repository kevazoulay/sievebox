// A SQLite file, read by the engine that Deno holds. No program runs: with the program sqlite3, a plain
// select from fsdir() gave any file of the user, and no option stops that. This engine has no such function,
// and Deno lets this process read one path.
import { whole } from "../lib/json.mjs";
import { MOST, noRecords, quoted, tooBig } from "./limits.mjs";
import { whyNotNames } from "./readers.mjs";

const TOO_OLD = "This Deno is too old to read a SQLite file. Tell the user to update it: deno upgrade. " +
  "A SQLite door needs Deno 2.5.6 or later.";

/** An engine that attaches a database reaches a second file: the engine of an old Deno could. */
function canAttach(database) {
  try {
    database.exec("attach ':memory:' as second");
    return true;
  } catch {
    return false;
  }
}

/** The engine is loaded here and not at the top of the file: a door to an API does not need it. */
async function loadEngine() {
  const { DatabaseSync, StatementSync } = await import("node:sqlite").catch(() => ({}));
  if (!StatementSync?.prototype.columns) throw new Error(TOO_OLD);
  return DatabaseSync;
}

function openFile(DatabaseSync, path) {
  const database = new DatabaseSync(path, { readOnly: true });
  if (canAttach(database)) throw new Error(TOO_OLD);
  return database;
}

/** A value as JSON can hold it: Infinity would become null. A blob has no text: its size takes its place. */
function valueOf(value) {
  if (typeof value === "bigint") return whole(value);
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  return value instanceof Uint8Array ? `[blob of ${value.length} bytes]` : value;
}

const recordOf = (row) =>
  Object.fromEntries(Object.entries(row).map(([name, value]) => [name, valueOf(value)]));

/** Reads the rows one by one, and stops at the limit: a query can give rows with no end. */
function isTooBig(statement) {
  let size = 0;
  for (const row of statement.iterate()) {
    for (const [name, value] of Object.entries(row)) size += name.length + (value?.length ?? 8);
    if (size > MOST) return true;
  }
  return false;
}

/** The user read one path before the pass. A link in it leads to another file: that one needs its own pass. */
function whyNotPath(door) {
  const real = Deno.realPathSync(door.sqlite);
  if (real === door.sqlite) return null;
  return `The file of the door "${door.name}" is really ${JSON.stringify(real)}: the path of the door goes ` +
    "through a link, or it is not in its exact form. Save the door again with this real path.";
}

let database;
/**
 * A query to the file of the door. It runs twice: iterate() can stop at the limit, and all() gives the
 * errors. In Deno 2.9.4, iterate() hides them: a query that failed on its second row gave a list of one row.
 */
export async function askSqlite(door, query) {
  try {
    const engine = await loadEngine(); // no wait after this one: many questions at once open the file once
    const wrong = database ? null : whyNotPath(door); // before the engine opens it
    if (wrong) return { error: wrong };
    database ??= openFile(engine, door.sqlite);
    const statement = database.prepare(query);
    const why = whyNotNames(statement.columns().map(({ name }) => name));
    if (why) return noRecords(door, why);
    statement.setReadBigInts(true); // if not, a whole number that JavaScript cannot hold is an error
    if (isTooBig(statement)) return tooBig(door, "fewer rows, or fewer columns");
    return { body: statement.all().map(recordOf) };
  } catch (error) {
    if (error.message === TOO_OLD) return { error: TOO_OLD };
    return {
      error: `The door "${door.name}" could not run this query on its file. ${quoted(error.message)}`,
    };
  }
}
