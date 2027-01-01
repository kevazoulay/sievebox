// The guard of an API: a script asks only the paths that the door lists under "read".

// A path that a server or a proxy could read in another way than this check.
const UNSAFE = [
  /[?#\\\s]|\p{Cc}/u, // an address drops some of these characters, or ends its path there
  /\/\//, // "//" starts the name of a host, and some servers drop an empty part
  /(^|\/)\.\.?(;|%3b|\/|$)/i, // "." and ".." leave the folder. "..;" is ".." for some servers
  // A code that stands for one of the characters above, for "/", or for "%" itself. c0, c1 and e0 80 start a
  // longer code of an ASCII character, which old servers read.
  /%([01][0-9a-f]|7f|2e|2f|5c|25|3f|23|c0|c1|e0%80)/i,
];

/** Does the door ask its own address, then this path? A parser can take something off on the way. */
function staysInDoor(door, path) {
  try {
    return new URL(door.url + path).pathname === new URL(door.url).pathname.replace(/\/+$/, "") + path;
  } catch {
    return false;
  }
}

/** The form of a rule: "*" is any text in one part of a path, and "**" goes over the parts. */
function formOf(shape) {
  const plainText = (text) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const onePart = (text) => text.split("*").map(plainText).join("[^/]*");
  return new RegExp(`^${shape.split("**").map(onePart).join(".*")}$`);
}

/** Can a script ask this? Only what the door lists under "read", and nothing that leaves its address. */
export function allows(door, method, path) {
  if (typeof path !== "string" || !path.startsWith("/") || UNSAFE.some((form) => form.test(path))) {
    return false;
  }
  if (!staysInDoor(door, path)) return false;
  return door.read.some((rule) => {
    const [verb, shape] = rule.split(" ");
    return verb === method && formOf(shape).test(path);
  });
}
