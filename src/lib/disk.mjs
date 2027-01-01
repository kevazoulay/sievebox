// The files of sievebox: only this user can read them.
import { json } from "./json.mjs";

/** What the system knows of a file, or null if there is no such file. */
export function stat(path) {
  try {
    return Deno.statSync(path);
  } catch {
    return null;
  }
}

/** The milliseconds since the last change of a file, or null if there is no such file. */
export function age(path) {
  const file = stat(path);
  return file ? Date.now() - file.mtime : null;
}

export const list = (dir) => [...Deno.readDirSync(dir)].map((entry) => entry.name);
export const makeFolder = (dir) => Deno.mkdirSync(dir, { recursive: true, mode: 0o700 });

export const readJson = (file) => JSON.parse(Deno.readTextFileSync(file));
/** The same, or null when the file is not there or holds no JSON. */
export function tryJson(file) {
  try {
    return readJson(file);
  } catch {
    return null;
  }
}

/** Each line that is JSON. No file: no line. */
export function readLines(file) {
  let text;
  try {
    text = Deno.readTextFileSync(file);
  } catch {
    return [];
  }
  return text.split("\n").flatMap((line) => json(line) ?? []);
}

/** Writes the whole file or nothing: another process never reads half of it. */
export function write(file, text) {
  const draft = `${file}.${Deno.pid}`;
  Deno.writeTextFileSync(draft, text, { mode: 0o600 });
  Deno.renameSync(draft, file);
}

/** Removes a file or a folder. It can be gone already. A folder where another process still writes can stay. */
export function remove(path) {
  try {
    Deno.removeSync(path, { recursive: true });
  } catch { /* gone, or in use */ }
}

/**
 * Does `work` while no other process does its own: two hooks can run at the same time. Each one waits for
 * its turn. `file` only carries the lock. The system opens the lock again when a process dies.
 * `work` must be quick, and it cannot be async: the lock would open before its end.
 */
export function inTurn(file, work) {
  const lock = Deno.openSync(file, { write: true, create: true, mode: 0o600 });
  try {
    lock.lockSync?.(true); // a Deno with no file lock does the work as before, without a turn
    return work();
  } finally {
    lock.close();
  }
}
