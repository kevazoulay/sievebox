// The tool "stats": what sievebox kept out of the context, and what it did with the last results.
import * as log from "../cards/log.mjs";
import { SMALLEST } from "../cards/result.mjs";
import { count } from "../lib/numbers.mjs";
import { plural } from "../lib/text.mjs";

export const describe = () => ({
  name: "stats",
  description:
    "Says how much sievebox kept out of the context, and what it did with the last connector results.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, openWorldHint: false },
});

/** One connector result, from the log: its tool, its size, and what sievebox did. */
function lineOf({ tool, chars, did, rows, why }) {
  const name = tool.split("__").slice(1).join(" ");
  const done = did === "filtered" ? `filtered, ${count(rows)} records` : `left alone: ${why}`;
  return `- ${name}: ${count(chars)} characters, ${done}`;
}

export function call() {
  const all = log.lines(),
    sum = log.sum(all),
    last = all.filter((note) => note.tool).slice(-8).map(lineOf);
  if (!sum.n) {
    return [
      "sievebox filtered nothing yet. It acts on a connector result that is a list of records of " +
      `${count(SMALLEST)} characters or more.`,
      ...(last.length ? ["Last connector results:", ...last] : []),
    ].join("\n");
  }
  const tokens = Math.round((sum.chars - sum.out) / 3000) * 1000; // a token is about 3 characters
  return [
    `Since ${all[0].at.slice(0, 10)}, sievebox filtered ${count(sum.n)} connector result${plural(sum.n)}: ` +
    `${count(sum.chars)} characters stayed out of the context.`,
    `Claude read ${count(sum.out)} characters in their place: the cards and the answers of the scripts.`,
    `That is about ${count(tokens)} tokens less, if a token is 3 characters. JSON often costs more.`,
    "Last connector results:",
    ...last,
  ].join("\n");
}
