// Small things that several texts and names need.
import { count } from "./numbers.mjs";

export const MOST_BACK = 8000; // characters that one call of a tool gives back: more would fill the context

/** The "s" of a plural: 1 page, 2 pages. */
export const plural = (n) => n === 1 ? "" : "s";

/** The start of a text. `mark` says that the text was longer. */
export const clip = (text, most, mark = "") => text.length > most ? text.slice(0, most) + mark : text;

/** A text that one call can give back: whole lines only, and the last one says how many are not shown. */
export function wholeLines(text) {
  if (text.length <= MOST_BACK) return text;
  const lines = text.split("\n"), kept = [];
  let size = 100; // the last line needs some place too
  for (const line of lines) {
    size += line.length + 1;
    if (size > MOST_BACK) break;
    kept.push(line);
  }
  if (!kept.length) kept.push(clip(lines[0], MOST_BACK - 200, " [this line goes on]"));
  const more = lines.length - kept.length;
  if (more) kept.push(`[${count(more)} more line${plural(more)} ${more === 1 ? "is" : "are"} not shown]`);
  return kept.join("\n");
}

/** A name as the rules compare it: "nextCursor", "next_cursor" and "Next-Cursor" are one name. */
export const norm = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
