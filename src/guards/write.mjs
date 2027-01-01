// The guard of an API: a question that writes through a path that reads.
import { plain } from "../lib/json.mjs";

// Some APIs and frameworks take the method from a parameter or from the body: { "_method": "PUT" }.
const changesMethod = (name, value) =>
  /method|override/i.test(name) && /^\s*(post|put|patch|delete)\s*$/i.test(value);

/**
 * A saved GraphQL question has no text to read here: only its id, or its variables. `asked`: a body, or the
 * parameters. Extensions can come as an object or as its JSON text.
 */
function isSavedQuestion(asked) {
  return ["documentId", "doc_id", "queryId", "queryHash"].some((id) => id in asked) ||
    /persistedQuery/i.test(JSON.stringify(asked.extensions) ?? "") ||
    (!asked.query && "variables" in asked);
}

/**
 * The word "mutation" anywhere in the question is enough, also in a text or in a comment: a false alarm is
 * better than a way around. A search can send an object under "query": it is read as its JSON text. There, a
 * line break is written "\n" and touches the next word.
 */
const isMutation = (query) =>
  typeof query === "string" ? /\bmutation\b/i.test(query) : /mutation\b/i.test(JSON.stringify(query) ?? "");

/** Does this body write? A GraphQL mutation, alone or in a list, or a body that changes the method. */
export function writes(body) {
  if (Array.isArray(body)) return body.some(writes);
  if (!plain(body)) return false;
  return isSavedQuestion(body) ||
    Object.entries(body).some(([name, value]) => typeof value === "string" && changesMethod(name, value)) ||
    ("query" in body && isMutation(body.query));
}

/**
 * Do these parameters write? A GraphQL question can go in the parameters too: there, "query" is often a plain
 * search text, so only a text with "{" is read as GraphQL.
 */
export function asksToWrite(params) {
  if (!plain(params)) return false;
  // A value as the door sends it.
  const said = (value) => Array.isArray(value) ? value.join(",") : String(value ?? "");
  if (isSavedQuestion(params)) return true;
  if (Object.entries(params).some(([name, value]) => changesMethod(name, said(value)))) return true;
  const query = said(params.query);
  return query.includes("{") && isMutation(query);
}
