// The guard of a database: one query, and it only reads.
// This is a seat belt and not a wall: the user of the database must be a user that can only read.

import { count } from "../lib/numbers.mjs";

/** One of these words. The list is a text: a space stands between two of them. */
const oneOf = (...lists) => `(${lists.join(" ").split(" ").join("|")})`;

const READS = new RegExp(
  String.raw`^\s*${
    oneOf(
      "select with show describe desc explain",
      String.raw`pragma\s+table_info`,
    )
  }\b`,
  "i",
);

const WRITES = new RegExp(
  String.raw`\b${
    oneOf(
      "insert update delete drop alter create truncate merge grant revoke detach set",
      "call attach copy load into outfile infile dumpfile refresh",
      "delimiter", // mysql: after it, the next line starts as a new command
    )
  }\b`,
  "i",
);

const SHOW_CREATE = /^\s*show\s+create\b/i; // here "create" is a read

const PG_READS = [
  String.raw`get_\w+|typeof|column_size|(table|indexes|relation|total_relation|database|tablespace)_size`,
  String.raw`size_pretty|size_bytes|\w+_is_visible|is_in_recovery|backend_pid|postmaster_start_time`,
].join("|");

// Functions that read or write a file of the machine, load code, change something, or reach another server. A user
// that can only read does not stop these in every database. The list is not complete. No name has more than 60 letters
// before its main word, and without this limit a very long word takes a second.
const REACHES_OUT = new RegExp(
  String.raw`\b${
    oneOf(
      // sqlite3
      "load_extension readfile writefile edit fts3_tokenizer",
      // mysql
      "load_file sys_exec sys_eval",
      // psql: functions that run the query in their text, that change something, or that touch a file
      String.raw`\w{1,60}_to_xml\w* ts_stat ts_rewrite setval nextval set_config dblink\w*`,
      String.raw`lo_\w+ lowrite loread binary_upgrade_\w+`,
      // these change an index, also in a transaction that only reads
      String.raw`brin_\w+ gin_clean_pending_list`,
      // Most of its functions with an effect that no transaction takes back start with "pg_":
      // pg_switch_wal, pg_stat_reset, pg_create_physical_replication_slot... So only these helpers pass.
      String.raw`pg_(?!(${PG_READS})\b)\w+`,
      // clickhouse
      String.raw`file url remote remotesecure s3 gcs oss cosn \w{0,60}cluster\w* executable hdfs`,
      "mysql postgresql sqlite mongodb redis odbc jdbc azureblobstorage",
      String.raw`iceberg\w* deltalake\w* hudi\w* paimon\w* hive`,
      "arrowflight bigquery elasticsearch filesystem mssql oracle ytsaurus",
      "logtrace", // it writes a line in the log of the server
      // SQL Server and BigQuery: a door cannot start their programs, and their names stay here at no cost
      "xp_cmdshell openrowset openquery opendatasource external_query",
      // trino: a text that goes to another database as a query. Each connector has its own: query, raw_query...
      String.raw`system\s*\.\s*\w+`,
    )
  }\s*\(`,
  "i",
);

const SECOND_STATEMENT = /;\s*\S/;
// The command line of a database has commands of its own: .shell and !system run a program, :source reads
// a file.
const OWN_COMMAND = /(^|[\n\r])[^\S\n\r]*[.!:]/;
// A backslash, a text in $$, a name written with U&: with these, a text does not end where it seems to end.
const HIDES = [
  [/\\/, "a backslash"],
  [/\$\w*\$/, "a text in $$"],
  [/\bu&['"]/i, "a text or a name that starts with U&"],
];
// A number that touches a word: "1.0into" is a number, then the word "into". The whole number is read first,
// with its "e" part or as hex: 1e5into is the number 1e5, then the word "into".
const DECIMAL = String.raw`(?:\d+(?:\.\d*)?|\.\d+)`;
const GLUED_NUMBER = new RegExp(
  String.raw`(?<![\w$.])(?:0x[0-9a-f]+(?=[g-z_])` +
    String.raw`|${DECIMAL}(?:e[+-]?\d+(?=[a-z_])|(?!e[+-]?\d|x[0-9a-f])(?=[a-z_])))`,
  "i",
);

/** Where the text that starts here ends: at the same quote. In it, two quotes in a row are one quote. */
function endOfText(query, start) {
  const quote = query[start];
  let end = start + 1;
  while (end < query.length && (query[end] !== quote || query[end + 1] === quote)) {
    end += query[end] === quote ? 2 : 1;
  }
  return end;
}

function startsComment(query, i, row) {
  const two = query.slice(i, i + 2);
  return two === "--" || two === "/*" || two === "//" || (query[i] === "#" && !row.hash);
}

/** Outside a text, only plain ASCII passes: some programs read a curly quote as a quote. */
const isOdd = (c) => c > "~" || (c < " " && !"\t\n\r".includes(c));

/**
 * Can this name end in another place for the database? In mysql with the character set gbk, the last byte of
 * a letter took the closing backtick with it, and a shell command stood in what looked like the next text.
 */
const hidesEnd = (name, row) => row.plainNames && /[^\x20-\x7e]/.test(name);

/**
 * Reads a query once, from left to right, as a database does: a text or a quoted name goes on to the same
 * quote. Returns the query with its texts emptied (`bare`), and the same with the quotes of the names taken
 * off (`named`): "pg_read_file"('x') is a call.
 * When a program could read the query in another way than this, returns only the reason (`why`).
 */
function scan(query, row) {
  const hidden = HIDES.find(([form]) => form.test(query));
  if (hidden) return { why: hidden[1] };
  let bare = "", named = "", bracket = -1; // bracket: where the last name in brackets ends
  for (let i = 0; i < query.length; i++) {
    const c = query[i];
    if (c === "`" && !row.backtick) return { why: "a backtick" };
    if (c === "'" || c === '"' || c === "`") {
      const end = endOfText(query, i);
      if (end >= query.length) return { why: "a text or a name that does not end" };
      if (bracket > i && bracket < end) return { why: "a quote in a name in brackets" };
      if (c === "`" && hidesEnd(query.slice(i, end), row)) {
        return { why: "a name in backticks that is not plain ASCII" };
      }
      bare += "''";
      // with spaces: select"readfile"('x') is a call too
      named += c === "'" ? "''" : ` ${query.slice(i + 1, end)} `;
      i = end;
      continue;
    }
    if (startsComment(query, i, row)) return { why: "a comment" };
    if (isOdd(c)) return { why: "a letter outside plain ASCII outside a text" };
    if (c === "[") bracket = query.indexOf("]", i);
    bare += c;
    named += c;
  }
  if (GLUED_NUMBER.test(bare)) return { why: "a number that touches a word" };
  // a name in brackets is a name too: [readfile]('x') is a call
  return { bare, named: named.replace(/[[\]]/g, " ") };
}

/** A word of the query comes back in the refusal only when it is one plain word. */
const echo = (kind, word) => /^[\w.]{1,40}$/.test(word) ? `the ${kind} "${word}"` : `a ${kind}`;
/** Between quotes, a word can be a part of a text: it never comes back. */
const noEcho = () => "a name in quotes or in brackets";

/** What does more than read in this text, or null. `nameOf`: how the refusal names it. */
function doesMore(text, row, nameOf) {
  const call = REACHES_OUT.exec(text);
  if (call) return `${nameOf("function", call[1])} can do more than read`;
  const word = row.refuses?.map((words) => words.exec(text)).find(Boolean);
  return word ? `${nameOf("word", word[0])} does more than read` : null;
}

// macOS refuses a command over about 1 MB, and Linux one argument over 128 KB. Their error says nothing useful.
// The limit is in bytes: a letter in a text can take four of them.
const MOST_QUERY = 100_000;
const bytesIn = (text) => new TextEncoder().encode(text).length;

/** The one reason to refuse this query, or null when it only reads. */
function whyNot(query, row) {
  if (typeof query !== "string") return "it is not a text";
  if (query.length > MOST_QUERY || bytesIn(query) > MOST_QUERY) {
    return `it has over ${count(MOST_QUERY)} bytes`;
  }
  const { why, bare, named } = scan(query, row);
  if (why) return why;
  if (!READS.test(bare) && !row.reads?.test(bare)) {
    return "it starts with no word that reads (SELECT, WITH, SHOW, DESCRIBE, EXPLAIN)";
  }
  const written = WRITES.exec(bare.replace(SHOW_CREATE, "show"));
  if (written) return `${echo("word", written[1])} writes`;
  const more = doesMore(bare, row, echo) ?? doesMore(named, row, noEcho);
  if (more) return more;
  if (SECOND_STATEMENT.test(bare)) return 'a second statement after ";"';
  const command = OWN_COMMAND.exec(bare);
  return command ? `a line that starts with "${command[0].at(-1)}"` : null;
}

/** Throws when this is not one query that only reads. `row`: how the database of the door reads a query. */
export function guard(query, row) {
  const why = whyNot(query, row);
  if (why) throw new Error(`This door takes one query that only reads. Refused: ${why}. ${row.hint}`);
}
