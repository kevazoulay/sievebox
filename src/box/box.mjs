// The closed box: a second Deno process that gets no permission at all: no files, no network, no environment
// variables, no programs. It gets the code and the records, and gives one text back.
// It can ask for data: each question goes to the server, which checks it and passes it to a door.
// A script is stopped after 15 seconds, or after 120 seconds when it reads a source. Its JavaScript heap has a
// limit, but a script can use more memory with binary buffers.
import { nowhere, open } from "../lib/home.mjs";
import { plain } from "../lib/json.mjs";
import { start } from "../lib/pipe.mjs";

const INSIDE = new URL("inside.mjs", import.meta.url).href;
const MOST = 5e6; // characters of one message of the box
/** The box gets an empty environment, and a cache path and a temp path where nothing can be kept. */
function startBox() {
  // Deno keeps the Cache API (caches.open) on the disk: under DENO_DIR in Deno 2.9, under the temp folder in
  // Deno 2.7. TMPDIR is the temp folder on macOS and Linux, TMP and TEMP on Windows.
  const none = nowhere();
  return start(INSIDE, ["--v8-flags=--max-old-space-size=512"], {
    clearEnv: true,
    env: { DENO_DIR: none, TMPDIR: none, TMP: none, TEMP: none },
    cwd: open(),
  });
}

/**
 * Runs the code, and returns its result as a text.
 * `tables`: the saved records. `doors`: what the script can know of each source.
 * `ask`: answers a question of the script. `signal`: it fires when the agent stops the call.
 */
export async function run(code, { tables, doors, ask, signal }) {
  const box = startBox(), started = Date.now();
  let answer = null, why = "", asked = false, clock;
  const stop = (reason) => {
    why ||= reason;
    box.stop();
  };
  signal?.addEventListener("abort", () => stop("The agent stopped this call."));
  const stopAfter = (seconds) => {
    clearTimeout(clock);
    const left = seconds * 1000 - (Date.now() - started);
    clock = setTimeout(() => stop(`Stopped after ${seconds} seconds.`), left);
  };
  const reply = async ({ id, ...question }) => {
    try {
      box.send({ id, ...await ask(question) });
    } catch (error) {
      box.send({ id, error: String(error?.message ?? error) });
    }
  };

  stopAfter(15);
  box.send({ code, tables, doors });
  try {
    const tooLong = () => stop(`The result is over ${MOST / 1e6} MB. Filter, count or group in the code.`);
    for await (const message of box.messages({ most: MOST, tooLong })) {
      if (message?.ask) {
        if (!asked) stopAfter(120); // a script that reads a source gets more time: the source can be slow
        asked = true;
        reply(message.ask);
      } else if (plain(message) && ("text" in message || "error" in message)) {
        answer = message;
        break;
      }
    }
  } catch {
    /* the box was stopped */
  } finally {
    clearTimeout(clock);
    await box.stop();
  }

  if (why) throw new Error(why);
  if (!answer) {
    throw new Error(
      "The box stopped without a result. The code used too much memory, or it ended the program.",
    );
  }
  if ("error" in answer) throw new Error(String(answer.error));
  return String(answer.text);
}
