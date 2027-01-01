// One door, one process. It has only what the door needs: one host on the network and one key, one file, or
// one program. The script in the box never gets the key: it asks through the server, and this process answers.
import { messages, say } from "../lib/pipe.mjs";
import { askApi } from "./api.mjs";
import { askCommand } from "./command.mjs";
import { askSqlite } from "./sqlite.mjs";

let door;
const stopping = new AbortController();

function ask(question) {
  if (door.sqlite) return askSqlite(door, question.query);
  if (door.command) return askCommand(door, question.query, stopping.signal);
  return askApi(door, question);
}

async function answer({ id, ...question }) {
  try {
    say({ id, ...await ask(question) });
  } catch (error) {
    say({ id, error: String(error?.message ?? error) });
  }
}
for await (const message of messages(Deno.stdin.readable)) {
  if (message.door) door = message.door; // the first message: the door of this process
  else answer(message);
}
// The server closed the pipe: the run is over. A program that still works for this door is killed now,
// because this process ends. A busy process reads the end of its pipe late: the server waits for it
// (LONG_PATIENCE in lib/pipe.mjs).
stopping.abort();
Deno.exit(0);
