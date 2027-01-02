// The desk stands between the box and the doors. A script asks the desk.
// The desk checks that the door allows the question, and answers from its memory when it can.
// If not, it starts the process of the door and passes the question on.
import { checkParams } from "../guards/params.mjs";
import { allows } from "../guards/path.mjs";
import { guard } from "../guards/query.mjs";
import { asksToWrite, writes } from "../guards/write.mjs";
import { ENVIRONMENT, KEEP_OUT } from "../lib/env.mjs";
import { plain } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { start } from "../lib/pipe.mjs";
import { isScroll } from "../records/args.mjs";
import { canChange } from "../records/work.mjs";
import { list, noDoor } from "./files.mjs";
import { MOST_TIME } from "./limits.mjs";
import { recall, remember } from "./memory.mjs";
import { isOpen, mustRead, pass } from "./pass.mjs";
import { rowOf } from "./programs.mjs";
import { kindOf } from "./schema.mjs";
import { addTo, newTally } from "./tally.mjs";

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
  checkParams(params);
  if (writes(body) || asksToWrite(params)) {
    throw new Error(
      `The door "${door.name}" only reads: a mutation writes, and a parameter that changes the method too.`,
    );
  }
  if (!allows(door, verb, path)) {
    const isOdd = /[^!-~]/.test(path) && allows(door, verb, encodeURI(path));
    throw new Error(
      `The door "${door.name}" does not let a script ${verb} ${String(path).slice(0, 80)}. ` +
        `It lets: ${door.read.join(", ")}. ` +
        (isOdd ? "Write a space or an accent in a path with encodeURIComponent()." : "A door only reads."),
    );
  }
  return {
    method: verb,
    path,
    ...(params ? { params } : {}),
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

/** Does the source refuse this question? Not when the key is wrong, when it is busy, or when it fails. */
const isRefusal = ({ status }) => status >= 400 && status < 500 && ![401, 403, 429].includes(status);

const MOST_QUESTIONS = 1000;

/** The desk of one run: its doors, and what was read from each one (`tallies`). */
export function newDesk() {
  const doors = new Map(list().map((door) => [door.name, door])), running = new Map(), tallies = new Map();
  let asked = 0, isClosed = false;

  async function ask(request) {
    const door = doors.get(request?.door);
    if (!door) return { error: noDoor(request?.door, [...doors.keys()]) };
    if (!tallies.has(door.name)) tallies.set(door.name, newTally());
    const tally = tallies.get(door.name), answer = await answerOf(door, request, tally);
    if (!("error" in answer)) return answer;
    // all() asks for one page too many, and some sources refuse a page after the last one
    if (request.isPastEnd && isRefusal(answer)) return {};
    tally.failed++; // a script can catch it, and go on with less
    return answer;
  }

  async function answerOf(door, request, tally) {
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
    let answer = kept?.answer;
    if (!answer) {
      // A desk that is closed starts no door: its call ended while this question waited.
      if (isClosed) return { error: `The door "${door.name}" stopped.` };
      if (!running.has(door.name)) running.set(door.name, startDoor(door));
      answer = await running.get(door.name).ask(question);
      if (!("body" in answer)) return answer;
      if (![question, answer.body].some(isScroll) && !canChange(answer)) remember(key, answer);
    }
    // all() names its list: the link of a next page holds parameters of its own.
    const named = plain(request.list) ? { ...request.list, isAll: true } : question;
    // in a scroll, the same question gets the next page
    addTo(tally, door, named, isScroll(question) ? `${key}${tally.answers}` : key, answer, kept?.at);
    return answer;
  }

  return {
    ask,
    tallies,
    doors: [...doors.values()].map(publicOf),
    close() {
      isClosed = true;
      for (const door of running.values()) door.end();
    },
  };
}
