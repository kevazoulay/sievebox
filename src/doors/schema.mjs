// What a door can hold, and its limits.
// A door is one source that a script can read: an API on the web, a SQLite file, or a database behind a
// program. It is a small file in the data folder of the plugin. It holds no key: only the NAME of the
// environment variable that holds the key.
import { plain } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { ADDRESS, ALONE, LEADS, programNames, programOf, whyNoRow } from "./programs.mjs";

const NAME = /^[a-z][a-z0-9_]{0,30}$/; // a script writes sources.<name>
const ENV = /^[A-Z][A-Z0-9_]{2,60}$/;
const RULE = /^(GET|POST) \/[\w\-./*:@~]*$/;
const KEY_PLACES = ["header", "query", "bearer", "basic"];
/** The characters of the notes of a door. */
export const MOST_NOTES = 3000;
const PAGES = ["list", "next", "send", "link", "offset", "page", "first"];

// The headers that a door cannot fix: they carry a key, change where or how a request goes, can turn a read
// into a write, or can make a server answer for another path than the one that the door checked.
const NOT_FIXED = [
  ..."authorization proxy-authorization cookie".split(" "),
  ..."host content-length content-type connection transfer-encoding".split(" "),
];
// A proxy or a framework can trust these to change the method, the path or the host of a request:
// x-http-method-override, x-original-url, x-forwarded-host, forwarded... With one of them, a read could
// become a write, or reach a path that the door does not allow.
const REROUTE =
  /^forwarded$|^destination$|^x-forwarded|^x-(original|rewrite)-|^x-.*(url|uri|path|host)$|method|override/;
// A name that holds one of these words is the name of a key, and a key goes in "key": x-api-key, x-auth-token...
const KEY_WORD = /key|token|secret|auth|passw|cookie|session|credential|signature/;

export const isName = (name) => typeof name === "string" && NAME.test(name);
export const kindOf = (door) => door.url ? "api" : "database";

const isText = (x, most) => typeof x === "string" && x.length <= most;
function no(why) {
  throw new Error(`This door is not right: ${why}.`);
}

/** The three kinds of door: the name that says which one it is, and its check. */
const CHECKS = { url: checkApi, sqlite: checkSqlite, command: checkCommand };

/** Returns the door with only what sievebox knows, or says in plain words what is wrong with it. */
export function check(door) {
  if (!plain(door)) no("it must be an object");
  const { name, about = "", notes = "" } = door;
  if (!isName(name)) no('"name" must be a short name in small letters, such as "pipedrive"');
  // An agent reads "about" at the start of each session: one line, so that it cannot look like another
  // instruction.
  if (!isText(about, 200) || !isText(notes, MOST_NOTES) || /[\p{C}\p{Zl}\p{Zp}]/u.test(about)) {
    no('"about" is one line of 200 characters at most, and "notes" is a text of ' + count(MOST_NOTES));
  }
  const kinds = Object.keys(CHECKS).filter((kind) => door[kind] !== undefined);
  if (kinds.length !== 1) {
    no('give one of these: "url" for an API, "sqlite" for a SQLite file, "command" for another database');
  }
  return { name, about, notes, ...CHECKS[kinds[0]](door) };
}

// ---------------------------------------------------------------- a database

/** A database has no headers, and sievebox knows what its program prints. */
function onlyForApi({ headers, format }) {
  if (headers !== undefined) no('"headers" is only for an API, a door with "url"');
  if (format !== undefined) {
    no('a door has no "format": sievebox asks the program for the format that it reads');
  }
}

const WHOLE = 'Write the whole path: it starts with "/"';
/**
 * A whole path in a command: a program, a socket or a certificate. No shell reads "~", and the program runs in
 * the folder "/". A comma would end the path in a permission of Deno. It holds no "=": psql reads a value with
 * "=" as "host=... options=...", and that host wins over -h.
 */
const PATH = /^\/[\w@%+:.\/~ -]+$/;
/** The path of a SQLite file. No program reads it, so "=" passes there. */
const FILE_PATH = /^\/[\w@%+=:.\/~ -]+$/;

/** A path with no ".." part. */
function checkSqlite(door) {
  onlyForApi(door);
  const { sqlite } = door;
  if (!isText(sqlite, 300) || !FILE_PATH.test(sqlite) || sqlite.split("/").includes("..")) {
    no(
      `"sqlite" is the path of one file. ${WHOLE}, it has 300 characters at most, with letters, digits, ` +
        'spaces and @ % + = : . / ~ - only, and it has no ".." part',
    );
  }
  return { sqlite };
}

/** A plain name, which the PATH finds, or a whole path. Another path depends on the folder of the program. */
const isProgram = (text) =>
  !text.includes("/") || (PATH.test(text) && !text.split("/").some((part) => [".", ".."].includes(part)));

function checkCommand(door) {
  onlyForApi(door);
  const { command } = door;
  const isList = Array.isArray(command) && command.length >= 1 && command.length <= 30;
  if (!isList || !command.every((part) => isText(part, 500))) {
    no('"command" is a list of texts: the program, then how it connects');
  }
  const [program, ...given] = command;
  const why = whyNoRow(program);
  if (why) no(`a door cannot use this program: ${why}`);
  const row = programOf(program);
  if (!row) {
    no(`the program must be the command line of a database: ${programNames}. A SQLite file goes in "sqlite"`);
  }
  if (!isProgram(program)) {
    no(
      'the program is a plain name, such as "psql", or a whole path: it starts with "/", it has letters, ' +
        'digits, spaces and @ % + : . / ~ - only, and no part is "." or ".."',
    );
  }
  if (JSON.stringify(command).length > 800) {
    no('"command" has 800 characters at most in all: the user must be able to read all of it');
  }
  if (given.includes("{query}")) {
    no('"command" holds no "{query}": sievebox adds the query, the format and the options that protect');
  }
  checkOptions(given, row.options);
  return { command };
}

/** One form for each: a long option takes its value after "=", a short one as the next argument. */
const withValue = (name) => name.startsWith("--") ? `${name}=value` : `${name} value`;
/** The options of a row, as a text for a person or an agent. */
function optionList(options) {
  const text = ([names, kind]) =>
    names.split(" ").map((it) => kind === ALONE ? it : withValue(it)).join(" or ");
  return Object.entries(options).map(text).join(", ");
}

const NO_PASSWORD = "The program reads a password from its own place, such as PGPASSWORD or ~/.pgpass";

/**
 * Each argument is an option of the row, in its one form. In mysql and in psql, an option with no value took
 * the next argument as its value, and that one was an option that protects.
 */
function checkOptions(given, options) {
  const seen = new Set();
  for (let i = 0; i < given.length; i++) {
    const [, name, joined] = /^(--[\w-]+)=(.*)$/s.exec(given[i]) ?? [null, given[i]];
    const [names, kind] = Object.entries(options).find(([names]) => names.split(" ").includes(name)) ?? [];
    if (!names) {
      const place = i + 1; // and not the argument: it can be a password
      no(
        `argument ${place} after the program is not one of its options. "command" holds only how to connect: ` +
          `${optionList(options)}. sievebox writes the rest. ${NO_PASSWORD}`,
      );
    }
    if (seen.has(names)) no(`the option "${names}" stands twice`);
    seen.add(names);
    if (kind === LEADS && i > 0) no(`${names} must be the first option: the program reads it only there`);
    if (kind !== ALONE) checkValue(name, kind, name.startsWith("--") ? joined : given[++i]);
    else if (joined !== undefined) no(`${name} takes no value. ${NO_PASSWORD}`);
  }
}

/** A host, a port, a user, a database, a mode. With "@" first, trino reads its arguments in a file. */
const WORD = /^[\w:][\w.:@-]*$/;
/** http or https, a host, a port, and plain words: trino reads /catalog/schema there. */
const WEB_ADDRESS = /^https?:\/\/\w[\w.-]*(:\d+)?(\/\w[\w.-]*)*\/?$/;

/**
 * A value is a word or a whole path, so that the user reads where the program goes. psql reads an address or
 * "host=... options=..." in the name of the database: that host wins over -h, and "%" hides its name. A comma
 * makes a list of hosts.
 */
function checkValue(name, kind, value = "") {
  // user:password@. A door holds no key: its file is not secret, and the agent reads it.
  if (/:[^\/@]+@/.test(value)) no(`"command" holds no password. ${NO_PASSWORD}`);
  if (kind === ADDRESS) {
    if (WEB_ADDRESS.test(value)) return;
    no(
      `${name} takes one address: http:// or https://, a host, and if needed a port and a path of plain words, ` +
        `such as "${name}=https://db.example.com:8443"`,
    );
  }
  if (/^[.~]/.test(value)) no(`the value of ${name} cannot start with "${value[0]}". ${WHOLE}`);
  if (!WORD.test(value) && !PATH.test(value)) {
    no(
      `${name} takes one plain word, written "${
        withValue(name)
      }", with letters, digits and _ . : @ - only, ` +
        'or a whole path that starts with "/"',
    );
  }
}

// ---------------------------------------------------------------- an API

function checkApi({ url, key, headers, read = ["GET /**"], pages }) {
  const address = checkAddress(url);
  if (key !== undefined) checkKey(key);
  const fixed = headers === undefined ? undefined : checkHeaders(headers, key);
  checkRules(read);
  if (pages !== undefined) checkPages(pages);
  return {
    url: address,
    ...(key ? { key: { env: key.env, in: key.in, ...(key.name ? { name: key.name } : {}) } } : {}),
    ...(fixed ? { headers: fixed } : {}),
    read,
    ...(pages ? { pages } : {}),
  };
}

function checkAddress(url) {
  let at;
  try {
    at = new URL(url);
  } catch {
    no('"url" is not an address');
  }
  const isLocal = ["localhost", "127.0.0.1"].includes(at.hostname);
  if (at.protocol !== "https:" && !(at.protocol === "http:" && isLocal)) {
    no('"url" must start with https:// (http:// only for localhost)');
  }
  if (at.username || at.password || at.search || at.hash) no('"url" holds no key, no "?" and no "#"');
  if (at.href.length > 200) no('"url" has 200 characters at most');
  return `${at.origin}${at.pathname.replace(/\/+$/, "")}`;
}

function checkKey(key) {
  if (!plain(key) || !ENV.test(key.env ?? "") || !KEY_PLACES.includes(key.in)) {
    no('"key" is { "env": "NAME_OF_A_VARIABLE", "in": "header" | "query" | "bearer" | "basic" }');
  }
  if (["header", "query"].includes(key.in) && !/^[\w-]{1,60}$/.test(key.name ?? "")) {
    no('with "in": "header" or "query", "key" needs "name": the name of the header or of the parameter');
  }
}

/** Some servers read "_" as "-": to compare two names of headers, both are one. */
const flat = (name) => name.toLowerCase().replaceAll("_", "-");

/** Returns the headers in their one form: small letters, sorted by name. */
function checkHeaders(headers, key) {
  const all = plain(headers) ? Object.entries(headers) : [];
  const isHeader = ([name, value]) =>
    /^[A-Za-z][\w-]{0,59}$/.test(name) && typeof value === "string" && /^[\x20-\x7e]{1,200}$/.test(value);
  if (!all.length || all.length > 5 || !all.every(isHeader)) {
    no(
      '"headers" is 1 to 5 headers, such as { "x-app": "my-project" }: a name of letters, digits, "-" or "_" ' +
        "that starts with a letter, and a value of 1 to 200 plain ASCII characters, with no line break",
    );
  }
  const names = all.map(([name]) => flat(name));
  const ofKey = key?.in === "header" ? flat(key.name) : null;
  const bad = names.find((name) =>
    name === ofKey || NOT_FIXED.includes(name) || KEY_WORD.test(name) || REROUTE.test(name)
  );
  if (bad) {
    no(
      `"headers" cannot set "${bad}". A key goes in "key". A door cannot fix a header whose name holds a word ` +
        `such as key, token, secret or auth, nor these: ${
          NOT_FIXED.join(", ")
        }, nor a header that can change ` +
        "the method, the path or the host of a request (forwarded, x-forwarded-..., x-original-..., " +
        'x-rewrite-..., a name with "method" or "override"), nor the header of its key',
    );
  }
  if (new Set(names).size < names.length) {
    no('"headers" names each header once: capital letters, "-" and "_" do not make another name');
  }
  const small = all.map(([name, value]) => [name.toLowerCase(), value]);
  const fixed = Object.fromEntries(small.sort(([a], [b]) => a < b ? -1 : 1));
  if (JSON.stringify(fixed).length > 300) {
    no('"headers" have 300 characters at most in all: the user must be able to read all of them');
  }
  return fixed;
}

/** What a script can ask. A POST can write: so its rule names one path, and never a whole folder. */
function checkRules(read) {
  const isRule = (rule) => typeof rule === "string" && RULE.test(rule);
  if (!Array.isArray(read) || !read.length || read.length > 40 || !read.every(isRule)) {
    no('"read" is a list such as ["GET /api/v2/**"]: what a script can ask');
  }
  if (read.join(", ").length > 400) {
    no('"read" has 400 characters at most in all: the user must be able to read all of it');
  }
  const isOpenPost = (rule) =>
    rule.startsWith("POST ") && (rule.includes("**") || rule.split("/").pop().includes("*"));
  if (read.some(isOpenPost)) {
    no(
      'a POST rule ends with a fixed word and holds no "**", such as "POST /crm/v3/objects/*/search": ' +
        "a POST can write, so list only a path that reads",
    );
  }
}

function checkPages(pages) {
  const isRight = ([name, value]) => {
    if (!PAGES.includes(name)) return false;
    if (name === "link") return typeof value === "boolean";
    return name === "first" ? Number.isInteger(value) : isText(value, 100);
  };
  if (!plain(pages) || !Object.entries(pages).every(isRight)) no(`"pages" can hold: ${PAGES.join(", ")}`);
  const ways = [pages.next && (pages.send || pages.link), pages.offset, pages.page].filter(Boolean);
  if (ways.length !== 1) {
    no(
      '"pages" says one way to turn a page: "next" with "send" (or "link": true), or "offset", or "page"',
    );
  }
}
