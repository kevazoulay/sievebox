// Reads a text as a list: a table (CSV), or lines of JSON. Only to count its records: a script gets the text.
import { json, plain } from "../lib/json.mjs";

const split = (text) => text.split(/\r?\n/).filter((line) => line.trim());
const SIGNS = [/,(?! )/, ";", "\t", "|"]; // what can stand between two cells
/** What stands between the cells of a table: each line has as many of them. Undefined: this is no table. */
const signOf = (lines) =>
  SIGNS.find((sign) => {
    const sizes = new Set(lines.slice(0, 20).map((line) => line.split(sign).length));
    return sizes.size === 1 && !sizes.has(1);
  });
/** A number, but not a year: that one can name a column. */
const isNumber = (cell) => /^\s*-?[\d.]+\s*$/.test(cell) && !/^\s*(19|20)\d\d\s*$/.test(cell);

/** Has this object each name of that line of JSON? A record has them, and an error has not. */
function isLike(row, line) {
  const [one] = json(line) ?? [];
  return plain(one) && Object.keys(one).every((name) => Object.hasOwn(row, name));
}

/**
 * The records of a text, as findRows() gives them. Null: this is no list. `isPaged`: a header of the answer speaks of
 * its pages, so each line is a record. `columns`: the line that names the columns, as the first page gave it, or "".
 * For lines of JSON, it is the first of them: a later page of one line comes as an object.
 * `slack`: 1 when that line is a guess, because it can be a record. A number under it, or the same line on the next
 * page, makes it sure.
 */
export function linesIn(text, isPaged, columns) {
  if (plain(text) && isLike(text, columns)) return { rows: [text], path: [], rest: {} };
  if (typeof text !== "string" || !text.trim() || /^\s*<[?!\w]/.test(text)) return null;
  const lines = split(text), [first] = lines, parts = text.split('"');
  if (lines.length > 1 && lines.slice(0, 2).every((line) => /^\s*[[{]/.test(line) && json(line))) {
    return { rows: lines, path: [], rest: {}, columns: first };
  }
  // A text in quotes can hold the end of a line.
  const bare = parts.length % 2 ? split(parts.filter((_, i) => i % 2 === 0).join('""')) : lines;
  const sign = bare.length > 1 ? signOf(bare) : undefined, isAgain = first === columns;
  if (!sign && !isPaged && !isAgain) return null;
  const cellsOf = (line) => sign === undefined ? [line] : line.split(sign);
  const isName = !/^\s*[[{]|\d/.test(first); // of one column: the ids of a list hold a digit
  const hasNames = isAgain ||
    (columns === undefined && (sign !== undefined || isName) && !cellsOf(bare[0]).some(isNumber));
  const rows = lines.slice(hasNames ? 1 : 0, bare.length).map(cellsOf);
  const slack = isAgain || cellsOf(bare[1]).some(isNumber) ? 0 : 1;
  return { rows, path: [], rest: {}, ...(hasNames ? { columns: first, slack } : { columns: "" }) };
}
