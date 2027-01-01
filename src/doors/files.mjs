// The files of the doors: one small file for each door, in the data folder of the plugin.
import { makeFolder, stat, tryJson, write } from "../lib/disk.mjs";
import { open } from "../lib/home.mjs";
import { check, isName } from "./schema.mjs";

/** The error for a name that no door has. `names`: the doors that exist. */
export const noDoor = (name, names) =>
  `No door "${String(name).slice(0, 40)}". The doors: ${names.join(", ") || "none yet"}.`;

function folder() {
  const dir = `${open()}/doors`;
  makeFolder(dir);
  return dir;
}
const fileOf = (name) => `${folder()}/${name}.json`; // only for the name of a door

/** The door in a file. Its rules can be newer than the file: the error then says what to do. */
function read(file) {
  try {
    return check(tryJson(file));
  } catch (error) {
    throw new Error(`${error.message} Save it again with action "add".`);
  }
}

const byName = (a, b) => a.name < b.name ? -1 : 1;

/** What the folder holds: the doors, and the files that are not a right door, each with the reason. */
function readAll() {
  const doors = [], wrong = [], dir = folder();
  for (const file of Deno.readDirSync(dir)) {
    if (!file.name.endsWith(".json")) continue;
    try {
      doors.push(read(`${dir}/${file.name}`));
    } catch (error) {
      const name = file.name.slice(0, -".json".length);
      // another name is not from sievebox, and the agent would read it
      wrong.push({ name: isName(name) ? name : null, why: error.message });
    }
  }
  return { doors: doors.sort(byName), wrong: wrong.sort(byName) };
}
/** Every door, sorted by name. */
export const list = () => readAll().doors;
export const notRight = () => readAll().wrong;

/** The file of a door that was saved. */
function savedFile(name) {
  if (isName(name) && stat(fileOf(name))) return fileOf(name);
  throw new Error(noDoor(name, list().map((door) => door.name)));
}

export function load(name) {
  const file = savedFile(name);
  try {
    return read(file);
  } catch (error) {
    throw new Error(`The door "${name}" cannot be used. ${error.message}`);
  }
}

export function save(door) {
  const right = check(door);
  write(fileOf(right.name), JSON.stringify(right, null, 2) + "\n");
  return right;
}

export function remove(name) {
  Deno.removeSync(savedFile(name));
}
