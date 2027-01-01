// The log: one line for each connector result. Tool name, size, what sievebox did. No value of a record.
import { inTurn, readLines, write } from "../lib/disk.mjs";
import { LOCK, LOG } from "../lib/home.mjs";
import { lineOf } from "../lib/json.mjs";

export function note(what) {
  const line = lineOf({ at: new Date().toISOString(), ...what });
  inTurn(LOCK, () => Deno.writeTextFileSync(LOG, line, { append: true, mode: 0o600 }));
}
export const lines = () => readLines(LOG);

/** What the log adds up to. An old part of the log is one line of totals: "before". */
export function sum(some) {
  const all = { n: 0, chars: 0, out: 0 };
  for (const { did, n, chars, out = 0 } of some) {
    if (did === "before") all.n += n;
    if (did === "filtered") all.n++;
    if (did === "before" || did === "filtered") all.chars += chars;
    all.out += out;
  }
  return all;
}

/** Once in a while, the old lines of the log become one line of totals. No hook adds a line meanwhile. */
export const shorten = () => inTurn(LOCK, shortenNow);

function shortenNow() {
  const all = lines();
  if (all.length < 2000) return;
  const old = all.slice(0, -500), totals = { at: old[0].at, did: "before", ...sum(old) };
  write(LOG, [totals, ...all.slice(-500)].map(lineOf).join(""));
}
