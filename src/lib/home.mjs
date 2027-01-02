// The data folder of sievebox: what stands in it, and the sign that the server runs.
// Everything stays on this machine, in a folder that only this user can read.
import { age, makeFolder, stat, write } from "./disk.mjs";
import { env } from "./env.mjs";

// Claude Code gives the folder to its plugin. Another agent starts the server with SIEVEBOX_DATA.
const ROOT = env("CLAUDE_PLUGIN_DATA") || env("SIEVEBOX_DATA");
const ALIVE = `${ROOT}/alive`;
export const TABLES = `${ROOT}/tables`;
export const ENDED = `${ROOT}/ended`;
export const LOG = `${ROOT}/log.jsonl`;
export const LOCK = `${ROOT}/lock`; // for a file that several processes change

/**
 * Call this first. Without a data folder, sievebox does nothing. The process then works in this folder, also when it was
 * made again: no program starts from a folder that is gone.
 */
export function open() {
  if (!ROOT) throw new Error("no data folder");
  for (const dir of [TABLES, ENDED]) makeFolder(dir);
  Deno.chdir(ROOT);
  return ROOT;
}

// The server says that it runs. If it does not run, Claude cannot use a table, so the hook lets every result
// pass. The data folder can disappear while the server runs: it is made again, and the server lives.
export function beat() {
  try {
    Deno.utimeSync(ALIVE, new Date(), new Date());
  } catch {
    try {
      open();
      Deno.writeTextFileSync(ALIVE, "", { mode: 0o600 });
    } catch { /* the next beat tries again */ }
  }
}
export function alive() {
  const silent = age(ALIVE);
  return silent !== null && silent < 30_000;
}

/** Not a folder: a path where Deno can keep nothing. The box gets it as its cache and as its temp folder. */
export function nowhere() {
  const path = `${ROOT}/no-cache`;
  if (!stat(path)) write(path, "");
  return path;
}
