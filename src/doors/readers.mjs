// What the program of a database prints, read into records.
// A reader never guesses: an answer that it cannot read with certainty is an error. Wrong records look like an
// answer, and nobody would see them.
import { json, plain } from "../lib/json.mjs";
import { clip } from "../lib/text.mjs";

function cannot(why) {
  throw new Error(why);
}

/** Why no record can hold these names, or null: a record has one value under one name. */
export function whyNotNames(names) {
  const twice = names.find((name, i) => names.indexOf(name) < i);
  if (twice === undefined) return null;
  return `two columns have the name ${JSON.stringify(clip(twice, 40, "..."))}: ` +
    "give each column its own name with AS";
}

function recordsOf(names, rows) {
  const why = whyNotNames(names);
  if (why) cannot(why);
  return rows.map((row) => {
    if (row.length !== names.length) cannot("a row has not as many cells as the header");
    return Object.fromEntries(names.map((name, i) => [name, row[i]]));
  });
}

// ---------------------------------------------------------------- CSV: psql and trino

/** The lines of a text in CSV, each as a list of cells. A text that is not exactly CSV is an error. */
function csvCells(text) {
  const rows = [], row = [];
  let cell = "", inQuotes = false, hasClosed = false; // hasClosed: the quotes of this cell ended
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i]; // two quotes are one quote
      else [inQuotes, hasClosed] = [false, true];
    } else if (c === "," || c === "\n") {
      row.push(cell);
      [cell, hasClosed] = ["", false];
      if (c === "\n") rows.push(row.splice(0));
    } else if (c === "\r" && text[i + 1] === "\n") {
      continue; // the end of the line comes next
    } else if (hasClosed || c === "\r" || (c === '"' && cell)) {
      cannot("a cell is not written as CSV"); // "1"2, x"y: the two programs never print these
    } else if (c === '"') {
      inQuotes = true;
    } else {
      cell += c;
    }
  }
  if (inQuotes) cannot("a cell in quotes does not end");
  // The two programs end each row with a line break: a row with none was cut.
  if (cell || row.length || hasClosed) cannot("the last row does not end");
  return rows;
}

/** The first row holds the names. `noValue`: how the program prints a NULL. */
function fromCsv(text, noValue) {
  const [names = [], ...rows] = csvCells(text);
  return recordsOf(names, rows.map((row) => row.map((cell) => cell === noValue ? null : cell)));
}

// ---------------------------------------------------------------- XML: mysql and mariadb

const notXml = () => cannot("the program did not print the XML that sievebox reads");

const CODES = { amp: "&", lt: "<", gt: ">", quot: '"' };
/** In one pass: the text "&lt;" in a value comes as "&amp;lt;". The programs write no other code. */
const decoded = (text) =>
  text.replace(/&(?:(amp|lt|gt|quot);)?|[<>"]/g, (_, code) => code ? CODES[code] : notXml());

/**
 * These programs write one exact form, in print_table_data_xml() of their source. So this reads that form
 * from left to right, and no other XML. It searches a mark and uses no pattern: a value can have 100 MB.
 */
function fromXml(text) {
  const names = [], rows = [];
  let at = 0;
  const skip = (mark) => {
    const isHere = text.startsWith(mark, at);
    if (isHere) at += mark.length;
    return isHere;
  };
  const need = (mark) => skip(mark) || notXml();
  const upTo = (mark) => {
    const start = at, end = text.indexOf(mark, at);
    if (end < 0) notXml();
    at = end + mark.length;
    return decoded(text.slice(start, end));
  };

  need('<?xml version="1.0"?>\n\n<resultset statement="');
  upTo('"'); // the query
  need(' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">');
  while (skip("\n  <row>\n")) {
    const row = [];
    while (skip('\t<field name="')) {
      const name = upTo('"');
      if (!rows.length) names.push(name);
      else if (row.length < names.length && name !== names[row.length]) notXml();
      if (skip(' xsi:nil="true" />\n')) {
        row.push(null);
      } else {
        need(">");
        row.push(upTo("</field>\n"));
      }
    }
    need("  </row>\n");
    rows.push(row);
  }
  need("</resultset>\n");
  if (at < text.length) notXml();
  return recordsOf(names, rows);
}

// ---------------------------------------------------------------- one JSON record per line: clickhouse

function fromJsonLines(text) {
  if (!text) return [];
  return text.replace(/\n$/, "").split("\n").map((line) => {
    const record = json(line)?.[0];
    return plain(record) ? record : cannot(
      "the program did not print one record per line, and a setting of the account can do that",
    );
  });
}

/** One reader for each format of programs.mjs. */
export const READERS = { csv: fromCsv, xml: fromXml, jsonl: fromJsonLines };
