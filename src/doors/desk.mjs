// The desk stands between the box and the doors. A script asks the desk.
// The desk checks that the door allows the question, and answers from its memory when it can.
// If not, it starts the process of the door and passes the question on.
import { allows } from "../guards/path.mjs";
import { guard } from "../guards/query.mjs";
import { asksToWrite, writes } from "../guards/write.mjs";
import { ENVIRONMENT, KEEP_OUT } from "../lib/env.mjs";
import { plain } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { start } from "../lib/pipe.mjs";
import { hasMore } from "../records/around.mjs";
import { recordsIn } from "../records/records.mjs";
import { list, noDoor } from "./files.mjs";
import { MOST_TIME } from "./limits.mjs";
import { recall, remember } from "./memory.mjs";
import { isOpen, mustRead, pass } from "./pass.mjs";
import { rowOf } from "./programs.mjs";
import { kindOf } from "./schema.mjs";

const PROCESS = new URL("process.mjs", import.meta.url).href;

// ---------------------------------------------------------------- the process of a door

/** What the process of this door can reach: one host and one key, one file, or one program. Nothing more. */
function permissions(door) {
  if (door.sqlite) return [`--allow-read=${door.sqlite}`];
  if (door.command) return [`--allow-run=${door.command[0]}`];
  return [`--allow-net=${new URL(door.url).host}`, ...(door.key ? [`--allow-env=${door.key.env}`] : [])];
}

/**
 * Starts the process of one door. It lives as long as the run of the script. It does not check what it is
 * asked: questionOf() does. The tests use it to see what stops an attack when that check does not.
 * `mostTime`: how long a SQLite file can take for one answer. Its engine works in the process of the door, and
 * nothing there can stop it: so this side holds the clock, and stops the whole process.
 */
export function startDoor(door, mostTime = MOST_TIME) {
  const child = start(PROCESS, permissions(door), { hasPrograms: Boolean(door.command) }),
    waiting = new Map();
  let stopped = { error: `The door "${door.name}" stopped.` };
  let asked = 0, hasEnded = false, clock = null;
  const tooLate = () => {
    stopped = { error: `The door "${door.name}" was stopped: a query took over ${mostTime / 1000} seconds.` };
    child.stop();
  };
  /** Starts the clock again: at a question when none waited, and after each answer. */
  const wind = () => {
    clearTimeout(clock);
    clock = door.sqlite && waiting.size ? setTimeout(tooLate, mostTime) : null;
  };
  child.send({ door });
  (async () => {
    try {
      for await (const { id, ...answer } of child.messages()) {
        waiting.get(id)?.(answer);
        waiting.delete(id);
        wind();
      }
    } catch { /* it ended */ }
    hasEnded = true;
    clearTimeout(clock);
    for (const done of waiting.values()) done(stopped);
    waiting.clear();
  })();
  return {
    ask(question) {
      if (hasEnded) return Promise.resolve(stopped);
      const id = ++asked;
      return new Promise((done) => {
        waiting.set(id, done);
        child.send({ id, ...question });
        if (!clock) wind();
      });
    },
    end: child.end,
  };
}

// ---------------------------------------------------------------- the questions

/** The question that goes to the door, with only what a door knows. Throws when the door refuses it. */
function questionOf(door, { method, path, params, body, query }) {
  if (!door.url) {
    guard(query, rowOf(door));
    return { query };
  }
  const verb = method === "POST" ? "POST" : "GET";
  if (writes(body) || asksToWrite(params)) {
    throw new Error(
      `The door "${door.name}" only reads: a mutation writes, and a parameter that changes the method too.`,
    );
  }
  if (!allows(door, verb, path)) {
    throw new Error(
      `The door "${door.name}" does not let a script ${verb} ${String(path).slice(0, 80)}. ` +
        `It lets: ${door.read.join(", ")}. A door only reads.`,
    );
  }
  return {
    method: verb,
    path,
    ...(plain(params) ? { params } : {}),
    ...(body === undefined ? {} : { body }),
  };
}

async function closedText(door) {
  return `The door "${door.name}" is closed. Only the user can open it: the user adds ${await pass(door)} ` +
    `to SIEVEBOX_ALLOW (a list with commas) in ${ENVIRONMENT}, and starts the agent again. ` +
    `Tell the user. Do not try another way. ${KEEP_OUT} ${mustRead(door)}`;
}

/** What a script can know of a door. */
function publicOf(door) {
  const { name, about, notes, pages, url, headers } = door;
  return {
    name,
    kind: kindOf(door),
    about,
    notes,
    ...(pages ? { pages } : {}),
    ...(url ? { url } : {}),
    ...(headers ? { headers } : {}),
  };
}

// ---------------------------------------------------------------- one run

/** How much was read from one door, how old it is, and if the last answer of a list said "more". */
const newTally = () => ({ answers: 0, records: 0, oldest: null, more: new Map() });
function addTo(tally, question, answer, savedAt) {
  tally.answers++;
  if (savedAt) tally.oldest = Math.min(tally.oldest ?? savedAt, savedAt);
  const found = "body" in answer ? recordsIn(answer.body) : null;
  if (!found) return;
  tally.records += found.rows.length;
  tally.more.set(question.path ?? "query", hasMore(found.rest).more === true);
}

const MOST_QUESTIONS = 1000;

/** The desk of one run: its doors, and what was read from each one (`tallies`). */
export function newDesk() {
  const doors = new Map(list().map((door) => [door.name, door])), running = new Map(), tallies = new Map();
  let asked = 0;

  async function ask(request) {
    const door = doors.get(request?.door);
    if (!door) {
      return { error: noDoor(request?.door, [...doors.keys()]) };
    }
    if (++asked > MOST_QUESTIONS) {
      return { error: `A script can ask ${count(MOST_QUESTIONS)} questions at most.` };
    }
    if (!await isOpen(door)) return { error: await closedText(door) };
    let question;
    try {
      question = questionOf(door, request);
    } catch (error) {
      return { error: error.message };
    }
    // The pass is in the key of the memory: a door that changed does not answer with what the old door read.
    const key = JSON.stringify([await pass(door), question]), kept = request.fresh ? null : recall(key);
    let answer = kept && { body: kept.body };
    if (!answer) {
      if (!running.has(door.name)) running.set(door.name, startDoor(door));
      answer = await running.get(door.name).ask(question);
      if ("body" in answer) remember(key, answer.body);
    }
    if (!tallies.has(door.name)) tallies.set(door.name, newTally());
    addTo(tallies.get(door.name), question, answer, kept?.at);
    return answer;
  }

  return {
    ask,
    tallies,
    doors: [...doors.values()].map(publicOf),
    close() {
      for (const door of running.values()) door.end();
    },
  };
}
