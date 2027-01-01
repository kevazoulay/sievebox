// The note after the result of a run: what was read, and every doubt about it. The agent must know it before
// it trusts a number.
import { count } from "../lib/numbers.mjs";
import { clip, plural } from "../lib/text.mjs";

/**
 * `tables`: the saved records that the script got. `tallies`: what the desk counted for each door. `code`:
 * the script.
 */
export function noteAfter(tables, tallies, code) {
  const notes = [...tables.map(noteOfTable), ...[...tallies].map((tally) => noteOfDoor(tally, code))];
  return notes.length ? `\n(read ${notes.join("; ")})` : "";
}

function ago(ms) {
  const minutes = Math.max(1, Math.round(ms / 6e4)), hours = Math.round(ms / 36e5);
  return ms < 36e5 ? `${minutes} minute${plural(minutes)} ago` : `${hours} hour${plural(hours)} ago`;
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

// a number, "true" or a short word can stand anywhere in a code
const COMMON = /^(\d+|true|false|\w{0,3})$/;

/**
 * The name of a list: its path and its filters. A script can build them from a record. So a part shows only
 * when it stands in the code of the script: the agent wrote it. A common one must stand there in its place:
 * after a "/", or after the name of its filter. Each other part shows as "...".
 */
function nameOf({ path, filters }, code) {
  const bare = code.replace(/[\s"'`]/g, "").replaceAll("=", ":"); // { status: "won" } is {status:won}
  const isWritten = (part, before) => COMMON.test(part) ? bare.includes(before + part) : code.includes(part);
  const told = (text, sign, before) =>
    text.split(sign).map((part) => isWritten(part, before) ? part : "...").join(sign);
  const pairOf = ([name, value]) =>
    `${told(name, ".", "")}=${told(value, "\n", `${name.split(".").at(-1)}:`)}`;
  const place = told(String(path), "/", "/"), said = filters.map(pairOf).join("&");
  return clip(said ? `${place}?${said}` : place, 120, "...");
}

function noteOfDoor([door, { answers, failed, records, oldest, lists }], code) {
  const notes = [`${door}: ${count(records)} records in ${answers} answer${plural(answers)}`];
  if (failed) notes.push(`${count(failed)} question${plural(failed)} got an error`);
  if (oldest) notes.push(`some from the memory of ${ago(Date.now() - oldest)}`);
  const all = [...lists.values()].map((list) => ({ ...list, name: nameOf(list, code) }));
  const unfinished = [...new Set(all.filter(({ goesOn }) => goesOn).map(({ name }) => name))];
  if (unfinished.length) {
    const names = unfinished.slice(0, 3).join(", ");
    notes.push(`NOT COMPLETE: the last answer of ${names} said that more pages exist`);
  }
  // The last answer of a list can say nothing, while the source counts more records than it gave, or fewer.
  const wrong = all.filter(({ goesOn, read, total, isTwice }) => !goesOn && (total > read || isTwice));
  for (const { name, read, total, isTwice } of wrong.slice(0, 3)) {
    const said = `${name} gave ${count(read)} records, and the source says ${count(total)} in total`;
    notes.push(isTwice ? `SOME RECORDS CAN COME TWICE: ${said}` : `NOT COMPLETE: ${said}`);
  }
  return notes.join(", ");
}
