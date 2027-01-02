// Did the source answer before its own work was done? A long query first gives its job, and its records later.
import { plain } from "../lib/json.mjs";
import { norm } from "../lib/text.mjs";
import { isThing } from "./around.mjs";

const DEEPEST = 4; // names from the answer down to a state: QueryExecution.Status.State
/**
 * Each value that stands in no list, with the names that lead to it. `isOwn`: it stands in a thing that the answer
 * holds, so its state is the one of that thing: { order: { id: 5, status: "pending" } }.
 */
function leavesOf(x, names = [], isOwn = false) {
  if (!plain(x) || names.length === DEEPEST) return [{ name: names.at(-1), names, v: x, isOwn }];
  const isIn = isOwn || (names.length > 0 && isThing(x));
  return Object.entries(x).flatMap(([name, child]) => leavesOf(child, [...names, norm(name)], isIn));
}

const GOES_ON = new RegExp(
  "(pending|queued|running|inprogress|started|starting|submitted|executing|processing|building|computing" +
    "|scraping|waiting|notready|accepted|scheduled)$",
);
/** Does this fact say that something goes on? It can be a query, and it can be an order that nobody paid yet. */
function goesOn({ name, v }) {
  if (typeof v === "boolean") return (name === "isrunning" && v) || (name === "jobcomplete" && !v);
  return /(state|status)$/.test(name) && typeof v === "string" && GOES_ON.test(norm(v));
}

/** Does the answer hold a list with something in it? */
const isFilled = (leaves) => leaves.some(({ v }) => Array.isArray(v) && v.length > 0);
/**
 * Did the source only take the question? `isLate`: it gave the status 202, "accepted". Metabase gives it to a good answer
 * too, and that one holds its records. A text of two lines can be a table.
 */
const isTaken = ({ body, isLate }) =>
  Boolean(isLate) && !(typeof body === "string" ? body.trim().includes("\n") : isFilled(leavesOf(body)));

/** Can the same question get another answer soon? */
export const canChange = (answer) => isTaken(answer) || leavesOf(answer.body).some(goesOn);

// What a source calls its work: statement_id in Databricks, jobReference in BigQuery, QueryExecution in Athena.
const WORK =
  /^((job|statement|query|execution|search|operation|run|export|snapshot)(id|reference|handle|execution)|querylanguage)$/;
// What a source calls the list of its answer. The "refunds" of an order can be empty while it is pending.
const ANSWER = /^(data|results?|rows|records|items|values|columns|entries|hits|documents|list)$/;
// Words of a machine: no order says them, but a queue of RabbitMQ and a cluster of Databricks do. Those have a name.
// Beside records, no other word counts: a work that waits has none to give, and a bank statement can be "pending".
const RUNS = /^(running|queued|inprogress|executing)$/;
// An invitation can be accepted, and a match can be scheduled: an empty list beside these words proves nothing.
const OF_THINGS = /^(accepted|scheduled)$/;
/**
 * Did the source answer before its work was done? An order can be "pending" and whole, and so can any thing with an id
 * of its own. So the source must name its work, or give an empty list beside a word that the question did not hold.
 * `asked`: the question, as a text. `emptyList`: the name of the list, when it holds no record. `hasRecords`: some came.
 * "jobComplete: false" is sure, and "is_running" is so beside "is_partial", beside such a list, or with an id and no
 * more: a clock can run too.
 */
export function isUndone(answer, asked, emptyList) {
  const { body, isLate, hasRecords } = answer, leaves = leavesOf(body);
  const counts = ({ v }) => !hasRecords || typeof v === "boolean" || RUNS.test(norm(v));
  const signs = leaves.filter((leaf) => goesOn(leaf) && !leaf.isOwn && counts(leaf));
  const isOwn = plain(body) && isThing(body);
  const isWork = leaves.some(({ names }) => names.some((name) => WORK.test(name))) && !isOwn;
  const isPartial = leaves.some(({ name }) => name === "ispartial");
  const isNamed = leaves.some(({ name, v }) => /name$/.test(name) && typeof v === "string");
  const isBare = !isFilled(leaves) && !isNamed;
  const isOfAnswer = ANSWER.test(norm(emptyList ?? ""));
  const isBeside = (v) =>
    !isOwn &&
    (isOfAnswer ? !OF_THINGS.test(norm(v)) : emptyList !== undefined && isBare && RUNS.test(norm(v)));
  const isAlone = isOwn && leaves.length === 2; // so says the guide of Elasticsearch, for a long ES|QL query
  const isSure = ({ name, v }) =>
    name === "jobcomplete" ||
    (name === "isrunning"
      ? isPartial || isAlone || isOfAnswer
      : isBeside(v) && !norm(asked).includes(norm(v)));
  return isTaken(answer) || (isLate && leaves.some(goesOn)) || signs.some(isSure) ||
    (signs.length > 0 && isWork);
}

// The id of the person who asked for an export, or of the account that it is for, is no name of the work.
const OF_OTHERS =
  /(by|user|owner|creator|author|customer|client|account|org|organi[sz]ation|team|workspace|tenant)id$/;
/** The names and the links that an answer gives to its work: a later question holds one of them. */
export const idsOfWork = ({ body }) =>
  leavesOf(body).filter(({ name, names, v }) =>
    v && /(id|handle|ur[il]|link|href)$/.test(name) && !OF_OTHERS.test(names.slice(-2).join(""))
  ).map(({ v }) => String(v));
