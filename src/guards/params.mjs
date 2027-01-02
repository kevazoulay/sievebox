// The parameters of a request: what a script can give, and the text of each one in the address.
import { literal, plain } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";

const HOLDER = /^(params|parameters|query|qs|querystring|queryparams|searchparams)$/;
/**
 * Throws when the parameters are not an object of names and values. A text has no names, and JSON turns a
 * URLSearchParams or a Map into {}: the filter would be lost, and the list would look right. The same for the form of
 * other libraries: { params: { status: "won" } }, or { query: { status: "won" } }.
 */
export function checkParams(params) {
  const isHolder = ([name, value]) => HOLDER.test(norm(name)) && plain(value);
  if (params != null && (!literal(params) || Object.entries(params).some(isHolder))) {
    throw new Error(
      'params is an object of names and values: { status: "won" }. If a source wants an object in one of them, ' +
        "give its text: JSON.stringify(object).",
    );
  }
}

/** A value as the door sends it: a value with names as JSON, and a list of plain values with commas. */
export function sentAs(value) {
  if (value === null || typeof value !== "object") return String(value);
  const isPlainList = Array.isArray(value) && !value.some((one) => typeof one === "object");
  return isPlainList ? value.join(",") : JSON.stringify(value);
}

/** The name and the text of each parameter that goes in the address. One with no value does not go. */
export function pairsOf(params) {
  const given = Object.entries(params ?? {}).filter(([, value]) => value != null);
  return given.map(([name, value]) => [name, sentAs(value)]);
}
