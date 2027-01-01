// The programs that a door can start: the command line of a database. A door cannot start a shell.
// A user gives only how to connect, and sievebox writes the rest of the command. The reason: each program
// has options and commands that nobody listed, and a list of forbidden words did not hold against the real
// programs.
// To add a program, add a row, its attacks to test/guards_test.mjs, and its real client to test/lab/.

import { MOST_TIME } from "./limits.mjs";

/**
 * The kinds of an option: with a value, alone, with a value and only as the first option, or with an address on
 * the web as its value.
 */
const VALUE = "value";
export const ALONE = "alone", LEADS = "leads", ADDRESS = "address";

// The server stops a query a little before the door stops its program: if the program is killed, the query
// goes on in the server (seen in psql and in mysql).
const SECONDS = MOST_TIME / 1000 - 5;

// ---------------------------------------------------------------- psql

// Nobody commits this transaction, so what a query changes is rolled back. The same wish in PGOPTIONS was not
// enough: "explain analyze create table t as select 1" created the table.
// A superuser can call 169 functions with an effect that no transaction takes back.
// The guard reads a query as UTF-8 and a backslash in a text as a letter: the server must do the same.
const PSQL_BEGIN = [
  "begin transaction read only",
  `set local statement_timeout = ${SECONDS * 1000}`,
  "set local standard_conforming_strings = on",
  "set local client_encoding = 'UTF8'",
  "do 'begin if current_setting(''is_superuser'') = ''on'' then raise exception " +
  "''this account is a superuser: give the door a role that can only read''; end if; end'",
].join("; ");

const PSQL = {
  options: {
    "-h --host": VALUE,
    "-p --port": VALUE,
    "-U --username": VALUE,
    "-d --dbname": VALUE,
  },
  tail: [
    "-X", // a ~/.psqlrc ran a program
    "-w", // it never asks for a password
    "-q", // no BEGIN and no SET in the output
    "--csv",
    ...["-P", "null=\\N"], // if not, a NULL and an empty text are the same
    ...["-v", "ON_ERROR_STOP=1"], // if not, the query runs also when the next line fails
    ...["-c", PSQL_BEGIN],
    ...["-c", "{query}"],
  ],
  format: "csv",
  noValue: "\\N",
  hash: true,
  hint:
    "Write [0-9] and not \\d, and a text in '...' and not in $$. Of the functions that start with pg_, only " +
    "those that give a size, a type or a definition pass.",
};

// ---------------------------------------------------------------- mysql and mariadb

// READ ONLY stands first: if a statement after it fails, mariadb goes on and says nothing.
// SET NAMES: a server can read gbk whatever the program says, and the last byte of a letter then takes the
// closing backtick with it.
// Each server reads the comment with its own limit of time, and skips the other one.
const MYSQL_BEGIN = "SET SESSION TRANSACTION READ ONLY; SET NAMES utf8mb4" +
  ` /*!50708 , SESSION max_execution_time=${SECONDS * 1000} */` +
  ` /*M!100101 , SESSION max_statement_time=${SECONDS} */`;

const MYSQL_OPTIONS = {
  // the group of ~/.my.cnf to read: the program knows this option only in the first place
  "--defaults-group-suffix": LEADS,
  "-h --host": VALUE,
  "-P --port": VALUE,
  "-u --user": VALUE,
  "-D --database": VALUE,
  "-S --socket": VALUE,
  "--protocol": VALUE,
  "--ssl-ca": VALUE,
};
const MYSQL_TAIL = [
  // the output that the door reads, whatever a configuration file says
  ..."--batch --column-names --skip-table --skip-html --xml --skip-vertical --skip-raw".split(" "),
  // bytes as hex: as text, two different values print the same (a BIT of 0 and a space)
  ..."--binary-as-hex --skip-show-warnings --skip-column-type-info --skip-safe-updates".split(" "),
  "--skip-force",
  "--binary-mode", // the key: it turns off "system", "source", "tee" and the other commands of the program
  ..."--skip-named-commands --delimiter=;".split(" "), // a configuration file can set both
  "--local-infile=0", // mariadb gave a file of this machine to a hostile server that asked for it
  "--default-character-set=utf8mb4", // with gbk, a name in backticks hid a shell command from the guard
  "--no-auto-rehash",
  `--init-command=${MYSQL_BEGIN}`,
];
const MYSQL = {
  options: { "--login-path": LEADS, ...MYSQL_OPTIONS, "--ssl-mode": VALUE },
  tail: [...MYSQL_TAIL, "-e", "{query}"],
  format: "xml", // --batch alone codes a line break in a cell, but not in the name of a column
  backtick: true,
  plainNames: true,
  hint: "Write [0-9] and not \\d, and write a name in backticks with plain ASCII letters.",
};
const MARIADB = {
  ...MYSQL,
  options: { ...MYSQL_OPTIONS, "--skip-ssl": ALONE, "--skip-ssl-verify-server-cert": ALONE },
  // without the first one, the text of an error starts with the whole query
  tail: [...MYSQL_TAIL, "--skip-print-query-on-error", "-e", "{query}"],
};

// ---------------------------------------------------------------- clickhouse

const CLICKHOUSE = {
  first: ["client"], // alone or with "local", clickhouse reads the files of this machine
  options: {
    "-h --host": VALUE,
    "--port": VALUE,
    "-u --user": VALUE,
    "-d --database": VALUE,
    "-s --secure": ALONE,
  },
  tail: [
    "--pager=", // a pager in a configuration file ran a program
    "--readonly=1", // the server refuses a write and a change of a setting. 2 still reads a local file
    "--format=JSONEachRow",
    "--query={query}", // in one argument: "--query -h" is the option -h
  ],
  format: "jsonl",
  backtick: true,
  refuses: [
    // "format Template settings format_template_row='/path'" read a file of this machine
    // Right after a dot, the word is the name of a table or of a column: system.settings.
    /(?<!\.)\b(format|settings)\b/i,
    // Functions that read a file of the server, run a text, move a counter or call a service. They need no
    // "(" after the name: arrayMap(file, ['x']) read a file.
    /\b(file|eval|generateSerialID)\b/i,
    /\b(ai|AI)[A-Z]\w*/, // aiGenerate, AIFilter... and not the name "airport"
  ],
  hint:
    "Write no FORMAT and no SETTINGS: the door has its own. A name can be format or settings only right after " +
    "a dot, as in system.settings, and no name can be file or eval.",
};

// ---------------------------------------------------------------- trino

// The server holds the lock: it refuses a write in this transaction. Without it, "explain execute immediate
// 'create table ...'" created the table. The program splits this text at each ";", and the line breaks keep
// the query apart from the two other statements.
const TRINO_QUERY = "START TRANSACTION READ ONLY;\n{query}\n;COMMIT";

const TRINO = {
  options: {
    "--server": ADDRESS,
    "--user": VALUE,
    "--catalog": VALUE,
    "--schema": VALUE,
    "--client-request-timeout": VALUE,
    "--password": ALONE, // the program then reads TRINO_PASSWORD
  },
  tail: [
    "--path=", // with the path pg.system, "query(query => '...')" read a file of the server behind trino
    "--output-format=CSV_HEADER",
    `--execute=${TRINO_QUERY}`, // in one argument: "--execute @file" reads its arguments in that file
  ],
  env: { TRINO_PREPROCESSOR: "" }, // trino starts the program that this variable names
  format: "csv",
  reads: /^\s*(values|table)\b/i,
  refuses: [
    /\bexecute\b/i, // "execute immediate" runs the statement that is in its text
    /\bwith\s+session\b/i, // it changes the limits of the query, also after EXPLAIN ANALYZE
  ],
  hint: "VALUES and TABLE pass too. EXECUTE and WITH SESSION do not, and no name can be execute.",
};

// ---------------------------------------------------------------- the table

/**
 * One row for each program, and nothing outside its row.
 * Its command is: the program, first, the options of the door, tail.
 *   options       the only options that a door can hold: how to connect. Two spellings are one option.
 *   env           the variables that sievebox sets for the program.
 *   format        what it prints: csv, xml or jsonl. readers.mjs has a reader for each one.
 *   noValue       csv only: how it prints a NULL. With none, a NULL looks like an empty text.
 * How it reads a query, for the guard:
 *   backtick      a backtick is a quote around a name. In the other programs it is refused.
 *   plainNames    a name in backticks holds plain ASCII only.
 *   hash          "#" is an operator, and not a comment.
 *   reads         more first words that only read.
 *   refuses       words that do more than read in this program, as a list of patterns.
 *   hint          how to write a query that passes.
 */
const PROGRAMS = { psql: PSQL, mysql: MYSQL, mariadb: MARIADB, clickhouse: CLICKHOUSE, trino: TRINO };

const NOT_TESTED = "it was never tested here with a real account";
/** Why a program that people ask for has no row. */
const NO_ROW = {
  sqlite3: 'a query can read any file with it. Give the path of your file in "sqlite": no program is needed',
  "clickhouse-client": 'it can start an engine that reads the files of this machine. Write "clickhouse"',
  "cypher-shell": "what it prints cannot be read without errors",
  sqlcmd: 'its language needs no ";" between two statements, so no check can tell that a query is only one',
  bq: NOT_TESTED,
  snowsql: NOT_TESTED,
  snow: NOT_TESTED,
};

/** A SQLite file has no program: the guard reads its queries with this row. */
const SQLITE = { backtick: true, hint: "A PRAGMA is refused, but for table_info." };

/** The names of the programs, as a text for a person or an agent. */
export const programNames = Object.keys(PROGRAMS).join(", ");

/** What a table says of a program, from its name or its path: "/opt/homebrew/bin/psql" is psql. */
function find(table, path) {
  const name = path.split("/").pop();
  return Object.hasOwn(table, name) ? table[name] : undefined;
}
/** The row of a program, or undefined. */
export const programOf = (path) => find(PROGRAMS, path);
/** Why this program has no row, or undefined when nobody asked for it yet. */
export const whyNoRow = (path) => find(NO_ROW, path);

/** The row that says how the database of this door reads a query. */
export const rowOf = (door) => door.sqlite ? SQLITE : programOf(door.command[0]);

/** The whole command that the door runs for this query. */
export function commandOf([program, ...options], query) {
  const { first = [], tail } = programOf(program);
  const one = query.replace(/;\s*$/, ""); // trino adds its own end
  // a function, because a text here would give "$&" in the query a meaning
  return [program, ...first, ...options, ...tail.map((part) => part.replace("{query}", () => one))];
}
