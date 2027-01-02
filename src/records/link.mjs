// The link that a source gives for its next page.

/**
 * Where a link leads: its path in the door, and its parameters. One that is only "?cursor=2" keeps the path of its
 * page. One of FHIR is the address of the door itself, with parameters. It must stay in the door. The parts of the
 * two addresses are compared, and not their texts: https://api.example.com.evil.net starts with
 * https://api.example.com.
 */
export function follow(door, mark, path) {
  const home = new URL(door.url), from = String(mark).startsWith("?") ? door.url + path : door.url + "/";
  const link = new URL(String(mark), from), start = home.pathname.replace(/\/$/, "");
  const place = link.pathname === start ? `${start}/` : link.pathname;
  if (link.origin !== home.origin || !place.startsWith(`${start}/`)) {
    throw new Error(`This link leads out of the door ${door.name}, and a door does not leave its address.`);
  }
  // A request holds one value for each parameter: a second value would be lost, and records with it.
  const names = new Set(), isKnown = (name) => names.has(name) || !names.add(name);
  const twice = [...link.searchParams.keys()].find(isKnown);
  if (twice !== undefined) {
    throw new Error(
      `This link of ${door.name} gives the parameter ${
        JSON.stringify(twice.slice(0, 40))
      } twice, and a request ` +
        "holds it once. Write the loop with get(path, params).",
    );
  }
  return { path: place.slice(start.length), params: Object.fromEntries(link.searchParams) };
}

/** The same for any mark: null when it is not a link of this door. */
export function linkIn(door, mark, path) {
  if (!door.url || !/^(https?:)?\/|^\?/.test(mark)) return null;
  try {
    return follow(door, mark, path);
  } catch {
    return null;
  }
}
