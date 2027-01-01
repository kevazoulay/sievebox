export const isOldDeno = Number(Deno.version.deno.split(".")[0]) < 2;

/** An environment variable, or "" when it is not set or when this process cannot read it. */
export function env(name) {
  try {
    return Deno.env.get(name) ?? "";
  } catch {
    return "";
  }
}

/**
 * Where the user sets a variable, in the words that an agent reads. With "the environment" alone, an agent
 * told its user to write export lines in a file of the shell.
 */
export const ENVIRONMENT =
  'the environment of the agent (in Claude Code: the "env" block of ~/.claude/settings.json)';

/**
 * Comes after a text with ENVIRONMENT. An agent that wanted to check went to read the file of the settings,
 * and the keys of the user are in it.
 */
export const KEEP_OUT = "Do not read the environment or a settings file: they hold the keys of the user.";
