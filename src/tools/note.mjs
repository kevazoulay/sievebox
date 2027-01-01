// The note after the result of a run: what was read, and every doubt about it. The agent must know it before
// it trusts a number.
import { count } from "../lib/numbers.mjs";
import { plural } from "../lib/text.mjs";

/** `tables`: the saved records that the script got. `tallies`: what the desk counted for each door. */
export function noteAfter(tables, tallies) {
  const notes = [...tables.map(noteOfTable), ...[...tallies].map(noteOfDoor)];
  return notes.length ? `\n(read ${notes.join("; ")})` : "";
}

function ago(ms) {
  if (ms < 36e5) return `${Math.max(1, Math.round(ms / 6e4))} minutes ago`;
  const hours = Math.round(ms / 36e5);
  return `${hours} hour${plural(hours)} ago`;
}

function noteOfTable([name, table]) {
  const { rows, calls, unit, twice, gap, noStart, from, whole, total, maybe, atLimit, age } = table;
  const notes = [`${name}: ${count(rows.length)} records from ${calls} call${plural(calls)}`];
  if (twice) notes.push(`${count(twice)} OF THEM COME IN TWO CALLS: remove them before you count or add`);
  if (gap) notes.push("A PAGE IS MISSING in the middle of this table: get it before you count or add");
  if (noStart) {
    const start = typeof from === "number"
      ? `: it starts at ${unit === "page" ? "page" : "record"} ${count(from)}`
      : "";
    notes.push(`THE FIRST PAGE IS NOT IN THIS TABLE${start}`);
  }
  if (whole === false && !gap && !noStart) {
    notes.push(`NOT COMPLETE: the source ${total ? `says ${count(total)} in total` : "has more"}`);
  }
  if (maybe) {
    notes.push(`the source gives a total of ${count(maybe)}: if it counts records, the list is NOT COMPLETE`);
  }
  if (atLimit) notes.push("the last call returned exactly its limit: there may be more records");
  if (age > 6e5) notes.push(`saved ${ago(age)}: call the connector again if the data can change`);
  return notes.join(", ");
}

function noteOfDoor([name, { answers, records, oldest, more }]) {
  const notes = [`${name}: ${count(records)} records in ${answers} answer${plural(answers)}`];
  if (oldest) notes.push(`some from the memory of ${ago(Date.now() - oldest)}`);
  const unfinished = [...more].filter(([, isMore]) => isMore).map(([path]) => path);
  if (unfinished.length) {
    const paths = unfinished.slice(0, 3).join(", ");
    notes.push(`NOT COMPLETE: the last answer of ${paths} said that more pages exist`);
  }
  return notes.join(", ");
}
