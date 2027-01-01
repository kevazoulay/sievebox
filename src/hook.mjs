// Runs after each connector call, and when a session starts or ends.
// In any doubt it does nothing: Claude then gets the normal result.
import { afterCall } from "./cards/result.mjs";
import { end, start } from "./cards/session.mjs";
import { isOldDeno } from "./lib/env.mjs";
import { open } from "./lib/home.mjs";

const handlers = { PostToolUse: afterCall, SessionStart: start, SessionEnd: end };

async function answer(input) {
  const event = input.hook_event_name;
  if (isOldDeno) {
    if (event !== "SessionStart") return;
    const why = `it needs Deno 2 or later, and this is Deno ${Deno.version.deno}`;
    return { systemMessage: `sievebox is off: ${why}.` };
  }
  open();
  if (Object.hasOwn(handlers, event)) return await handlers[event](input);
}

try {
  const output = await answer(await new Response(Deno.stdin.readable).json());
  if (output) console.log(JSON.stringify(output));
} catch (error) {
  console.error(`sievebox: ${error?.message}`); // Claude gets the normal result
}
