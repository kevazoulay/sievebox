// The memory of the desk: an answer of a source is used again for ten minutes. It never goes to the disk. The desk keeps
// no answer that says "running" or "pending": a script can ask again and again, until the work is done.
import { MOST } from "./limits.mjs"; // here, the characters of all the answers together

const KEEP = 6e5; // an answer stays ten minutes
const MOST_OF_ONE = MOST / 4; // characters. A bigger answer is not kept
const memory = new Map();
let held = 0;
const isYoung = (kept) => Date.now() - kept.at < KEEP;

function forget(key) {
  held -= memory.get(key)?.size ?? 0;
  memory.delete(key);
}

/** `answer`: the body, and what the door says beside it, such as a next page that a header names. */
export function remember(key, answer) {
  const size = JSON.stringify(answer.body).length;
  if (size > MOST_OF_ONE) return;
  forget(key);
  memory.set(key, { at: Date.now(), answer, size });
  held += size;
  for (const [old, kept] of memory) { // the oldest go first
    if (held <= MOST && isYoung(kept)) break;
    forget(old);
  }
}

/** The answer that the memory holds, with the time when it came (`at`), or null. */
export function recall(key) {
  const kept = memory.get(key);
  return kept && isYoung(kept) ? kept : null;
}
