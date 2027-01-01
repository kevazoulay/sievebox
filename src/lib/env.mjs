export const isOldDeno = Number(Deno.version.deno.split(".")[0]) < 2;

/** An environment variable, or "" when it is not set or when this process cannot read it. */
export function env(name) {
  try {
    return Deno.env.get(name) ?? "";
  } catch {
    return "";
  }
}
