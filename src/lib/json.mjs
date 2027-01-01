// JSON, and the values that it gives.

/** An object with names: not a list, and not null. */
export const plain = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/**
 * An object as a script writes it with { }: not a Map, a URLSearchParams or a promise. JSON turns each of
 * those into {}.
 */
export const literal = (x) => plain(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));

/**
 * A whole number, from its digits or from a BigInt. One that is too big for JavaScript, such as an id of 19
 * digits, stays as text. If not, two ids become the same number.
 */
export const whole = (digits) => Number.isSafeInteger(Number(digits)) ? Number(digits) : String(digits);

/** The digits that count: with no sign, no point, no exponent, and no zero at the two ends. */
const digitsOf = (number) => number.replace(/e.*$/i, "").replace(/[-+.]/g, "").replace(/^0+|0+$/g, "");

/**
 * Can JavaScript hold this decimal? It holds each one of 15 digits, and none of more than 17. With 16 or 17
 * digits, it does when it prints the same digits. JavaScript prints the shortest form, and a C program can
 * print all 17: 0.10000000000000001 is 0.1. That long form counts only when the shortest one is shorter. If
 * not, two decimals would become the same number.
 */
function holds(source) {
  const digits = digitsOf(source);
  if (digits.length <= 15) return true;
  if (digits.length > 17) return false;
  const number = Number(source), shortest = digitsOf(String(number));
  return shortest === digits ||
    (shortest.length < digits.length && digitsOf(number.toPrecision(digits.length)) === digits);
}
const decimal = (source) => holds(source) ? Number(source) : source;

// Under this size, JavaScript keeps fewer digits of a number, and then none.
const SMALLEST = 2.2250738585072014e-308;
/** The number zero, in each of its forms: 0, -0, 0.00, 0e5. */
const isZero = (source) => /^-?[0.]+(e|$)/i.test(source);

/** Each number of a JSON text: one that JavaScript cannot hold stays as text. An old Deno gives no source. */
function exact(_, value, context) {
  const source = context?.source;
  if (typeof value !== "number" || !source) return value;
  if (!Number.isFinite(value)) return source; // 1e999 would become null
  if (Math.abs(value) < SMALLEST && !isZero(source)) return source; // and 1e-400 would become 0
  if (source.length < 16) return value; // nearly every number: it is short, so it is exact
  return /^-?\d+$/.test(source) ? whole(source) : decimal(source);
}
/** Only a text with a long number, a very big one or a very small one needs this check, and it takes time. */
const LONG_NUMBER = /\d{16}|[\d.]{17}|\de[+-]?\d{3}/i;

/** A value as one line of a file or of a pipe. */
export const lineOf = (value) => JSON.stringify(value) + "\n";

/** The value of a text in a list of one, because the value itself can be null. Returns null for no JSON. */
export function json(text) {
  try {
    return [LONG_NUMBER.test(text) ? JSON.parse(text, exact) : JSON.parse(text)];
  } catch {
    return null;
  }
}

/** The value in a text field that holds JSON, and any other value as it is. Undefined: a text with no JSON. */
export const unpacked = (value) => typeof value === "string" ? json(value)?.[0] : value;

/** The same value with its keys in order, so that two calls with the same arguments look the same. */
export function sorted(x) {
  if (Array.isArray(x)) return x.map(sorted);
  if (!plain(x)) return x;
  const entries = Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1);
  return Object.fromEntries(entries.map(([key, v]) => [key, sorted(v)]));
}
