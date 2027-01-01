// The life of a session: its tables go when it ends, and a mark stays.
import { age, list, remove, stat } from "../lib/disk.mjs";
import { hash } from "../lib/hash.mjs";
import { ENDED } from "../lib/home.mjs";
import { DAY } from "../lib/time.mjs";
import { shorten } from "./log.mjs";
import { clean, forgetSeen } from "./tables.mjs";

const LOST = "sievebox: the tables of this session were deleted when it stopped. A table that an earlier " +
  "message names does not exist now. A new call of the connector makes a new table.";

const markOf = async (session) => `${ENDED}/${await hash(session, 16)}`;
export const hasEnded = async (session) => stat(await markOf(session)) !== null;

/** The event SessionStart. Returns what Claude must know: a resumed session lost its tables. */
export async function start({ session_id: session, source }) {
  const lost = await resume(session); // the session lives: the hook can save again
  if (source === "compact") return forgetSeen(session);
  clean(null);
  dropOldMarks();
  shorten();
  if (source !== "resume" || !lost) return;
  return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: LOST } };
}

/**
 * The event SessionEnd: the records of the session go. The mark comes first, so that a hook that still runs
 * saves nothing after this. It holds how many tables went: a later resume can then say that they are gone.
 */
export async function end({ session_id: session }) {
  const mark = await markOf(session);
  Deno.writeTextFileSync(mark, "0", { mode: 0o600 });
  Deno.writeTextFileSync(mark, String(clean(session)), { mode: 0o600 });
}

/** The session lives again: its mark goes. Returns true if its tables were deleted. */
async function resume(session) {
  const mark = await markOf(session);
  try {
    const deleted = Number(Deno.readTextFileSync(mark));
    Deno.removeSync(mark);
    return deleted > 0;
  } catch {
    return false; // no mark
  }
}

function dropOldMarks() {
  for (const name of list(ENDED)) {
    if (age(`${ENDED}/${name}`) > 30 * DAY) remove(`${ENDED}/${name}`);
  }
}
