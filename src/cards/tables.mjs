// The tables on the disk. A table is a folder:
//   about.json     its session, its tool, where the list stands in an answer, and its fields
//   call-ID.json   one for each call: what sievebox knows of it, without its records
//   rows-ID.json   the records of that call, and what the answer held around them
//   seen-READER    the fields that this reader already saw: the main session, or one subagent
import { age, inTurn, list, makeFolder, readJson, remove, tryJson, write } from "../lib/disk.mjs";
import { hash } from "../lib/hash.mjs";
import { LOCK, TABLES } from "../lib/home.mjs";
import { clip } from "../lib/text.mjs";
import { DAY } from "../lib/time.mjs";
import { EMPTY } from "../records/fields.mjs";

const isName = (table) => typeof table === "string" && /^[a-z0-9-]{1,80}$/.test(table);
const pathOf = (name) => `${TABLES}/${name}`;

/** The folder of a table. An agent gives the name, so it must not lead to another place on the disk. */
export function folderOf(table) {
  if (!isName(table)) throw new Error(`"${clip(String(table), 80)}" is not a table name`);
  return pathOf(table);
}
const callFile = (dir, id) => `${dir}/call-${id}.json`;
export const rowsFile = (dir, id) => `${dir}/rows-${id}.json`;

/** The files of the calls of a table. */
export function callFiles(dir) {
  const names = list(dir).filter((name) => name.startsWith("call-") && name.endsWith(".json"));
  return names.map((name) => `${dir}/${name}`);
}

/** What sievebox knows about a table, or null if there is no such table. */
export const about = (table) => isName(table) ? tryJson(`${pathOf(table)}/about.json`) : null;

/** The tables of one session and one tool, each with what sievebox knows of its calls, and no record. */
export function tablesOf(session, tool) {
  const tables = [];
  for (const name of list(TABLES)) {
    const known = about(name);
    if (!known || known.session !== session || known.tool !== tool) continue;
    const calls = callFiles(folderOf(name)).map(tryJson).filter(Boolean);
    tables.push({ name, ...known, calls });
  }
  return tables;
}

// ---------------------------------------------------------------- one call

/**
 * Saves one call. `call`: what sievebox knows of it. `body`: its records and what stood around them.
 * The same call again takes the place of the first one, and keeps its place among the pages: `again`.
 * `changed`: the source does not say the same as the first time.
 */
export function addCall(table, call, body) {
  const dir = folderOf(table), file = callFile(dir, call.id), rows = rowsFile(dir, call.id);
  const now = Date.now(), old = tryJson(file);
  makeFolder(dir);
  const changed = old !== null && isChanged(old, tryJson(rows), call, body);
  write(rows, JSON.stringify(body));
  write(file, JSON.stringify({ ...call, at: old?.at ?? now, last: now }));
  return { again: old !== null, changed };
}

/** Other records, or another end, or another total. */
function isChanged(old, oldBody, call, body) {
  if (!oldBody) return false;
  return JSON.stringify(oldBody.rows) !== JSON.stringify(body.rows) ||
    old.more !== call.more || old.total !== call.total;
}

/**
 * Saves one call and the fields of its records. `seen` holds the fields that this reader already saw. It is
 * null when the reader must see every field: a new table, a context that was just compacted, or a reader that
 * did not see this table yet.
 */
export function saveCall(table, info, call, body, fields, reader) {
  const dir = folderOf(table), seenFile = `${dir}/seen-${reader}`;
  const { again, changed } = addCall(table, call, body);
  // Calls can arrive together. The first one shows the fields, and the next ones add to what it saved.
  return inTurn(LOCK, () => {
    const old = about(table), seen = tryJson(seenFile), all = learnFields(table, old, info, fields);
    write(seenFile, JSON.stringify(seen ? { ...seen, ...fields } : all));
    return { isNew: !old, again, changed, seen, all, calls: callFiles(dir).length };
  });
}

/** Adds the new fields to what the table knows, and returns all of them. */
function learnFields(table, old, info, fields) {
  const all = { ...old?.fields };
  let hasNews = !old || (info.unit && !old.unit);
  for (const [path, line] of Object.entries(fields)) {
    // the first description stays, but a field that was empty can get one
    if (Object.hasOwn(all, path) && !(all[path] === EMPTY && line !== EMPTY)) continue;
    all[path] = line;
    hasNews = true;
  }
  if (hasNews) {
    const known = { ...old, ...info, unit: old?.unit ?? info.unit, fields: all };
    write(`${folderOf(table)}/about.json`, JSON.stringify(known));
  }
  return all;
}

/**
 * A page comes again: the pages after it are from an earlier run, and old records must not stay in the sum.
 * Returns how many went. A page that is younger than `since` is a page of this run: Claude can ask for all
 * the pages at once.
 */
export function dropPagesAfter(table, id, since) {
  const dir = folderOf(table), orderOf = (call) => call.order ?? -1;
  // Claude can send the same first page many times at once. One call takes the old pages, the others find none.
  return inTurn(LOCK, () => {
    const kept = readJson(callFile(dir, id));
    const isAfter = (call) =>
      orderOf(call) > orderOf(kept) || (orderOf(call) === orderOf(kept) && call.at > kept.at);
    const old = callFiles(dir).map(readJson)
      .filter((call) => call.id !== id && isAfter(call) && Date.now() - call.last >= since);
    for (const call of old) {
      remove(callFile(dir, call.id));
      remove(rowsFile(dir, call.id));
    }
    return old.length;
  });
}

// ---------------------------------------------------------------- the names of the fields

// A connector can give its list of fields. Its names then stand in a folder of their own, beside the tables.
const namesTable = async (session, connector) => `names-${await hash([session, connector], 12)}`;

export async function learnNames(session, connector, names) {
  const table = await namesTable(session, connector), dir = folderOf(table);
  makeFolder(dir);
  inTurn(LOCK, () => {
    const known = { session, fields: {}, names: { ...about(table)?.names, ...names } };
    write(`${dir}/about.json`, JSON.stringify(known));
  });
}
export const namesOf = async (session, connector) => about(await namesTable(session, connector))?.names ?? {};

// ---------------------------------------------------------------- the end of a table

/**
 * Deletes the tables of this session (null: of no session), and any table older than a day. Returns how many
 * the session had. A table where a late call still writes stays for the next time.
 */
export function clean(session) {
  let mine = 0;
  for (const table of list(TABLES)) {
    const isMine = session !== null && about(table)?.session === session;
    if (isMine) mine++;
    if (isMine || age(pathOf(table)) > DAY) remove(pathOf(table));
  }
  return mine;
}

/** The context was compacted: Claude forgot the fields, so the next card of each table shows them again. */
export function forgetSeen(session) {
  for (const table of list(TABLES)) {
    if (about(table)?.session !== session) continue;
    const dir = folderOf(table);
    for (const name of list(dir)) if (name.startsWith("seen-")) remove(`${dir}/${name}`);
  }
}
