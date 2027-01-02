// The text of a card: what Claude reads in place of the records.
import { count } from "../lib/numbers.mjs";
import { clip, plural } from "../lib/text.mjs";
import { isPlainText, toldOf } from "../records/around.mjs";
import { EMPTY, emptyOnes, fullAndEmpty } from "../records/fields.mjs";
import { distinct, isCode } from "../records/mask.mjs";

export const OUR_TOOLS = "mcp__plugin_sievebox_"; // how the name of each tool of this plugin starts
const RUN = `${OUR_TOOLS}box__run`;
const howToUse = (table) =>
  `To answer, call the tool ${RUN} with tables ["${table}"] and JavaScript that sets \`result\`.`;

/** The card of a list of fields: Claude reads the names, the types and the options as they are. */
export function cardOfFields(table, fields) {
  const lineOf = ({ code, label, type, options }) => {
    const some = options.slice(0, 30).map(([id, name]) => `${id}=${name}`).join(", ");
    return `${code} = ${label} (${type}${some && `; ${some}`})`;
  };
  // the codes come first: nobody can guess them
  const lines = fields.toSorted((a, b) => isCode(b.code) - isCode(a.code)).map(lineOf);
  return [
    `[sievebox] The list of ${fields.length} fields. Code = name (type; options):`,
    clip(lines.join("\n"), 12000, "\n[cut]"),
    `The whole list is in table "${table}". ${howToUse(table)}`,
  ].join("\n");
}

/**
 * The card of a page of records.
 *   table, call    the table, and what sievebox knows of this call
 *   saved          what the table says after the save
 *   gone           how many old pages left the table. `isStart`: because the search starts again
 *   fields         the fields of this page, as fieldsOf() gives them. `labels`: the names of their codes
 *   found          the records, the small facts around them, and the other lists
 *   around         all that stood around the records, or null
 * The first card of a table says everything. The next ones say only what is new.
 */
export function cardOfRecords(page) {
  const isFirst = !page.saved.seen;
  return [
    ...headLines(page, isFirst),
    ...fieldLines(page, isFirst),
    ...aroundLines(page, isFirst),
    ...moreLines(page, isFirst),
    isFirst && `${howToUse(page.table)} Every page of this search goes into this table.`,
    isFirst && "If that tool is deferred, load it first. " +
      "If this session has no such tool, say so and give the table name.",
  ].filter(Boolean).join("\n");
}

function headLines({ table, call, saved, gone, isStart }, isFirst) {
  const records = `record${plural(call.n)}`, n = count(call.n);
  let head = `${n} more ${records} in table "${table}": ${saved.calls} calls so far.`;
  if (saved.isNew) head = `${n} ${records} saved in the new table "${table}".`;
  else if (saved.again) {
    head = `${n} ${records} in table "${table}": the same call again, ` +
      `so they take the place of its first result. ${saved.calls - gone} calls so far.`;
  }
  const why = isStart
    ? `The search starts again from its first page: ${gone} older page${plural(gone)} left the table.`
    : `This page changed at the source: ${gone} page${plural(gone)} after it left the table.`;
  return [
    `[sievebox] ${head}${isFirst ? " You do not see them: the values below are masked." : ""}`,
    gone > 0 && `${why} Get the next pages again.`,
    saved.isNew && call.late &&
    "This call asks for a later page. The pages before it are not in this table.",
  ];
}

const MOST_LINES = 120;

function fieldLines({ saved, fields, labels }, isFirst) {
  const labelOf = (path) => {
    const code = path.split(".").pop();
    return Object.hasOwn(labels, code) ? labels[code] : null;
  };
  const lineOf = ([path, line]) => `- ${path}${labelOf(path) ? ` = "${labelOf(path)}"` : ""}: ${line}`;
  const news = newFields(saved, fields.lines), { full, empty } = fullAndEmpty(news);
  const rest = full.slice(MOST_LINES), { hidden, masked } = fields;
  return [
    full.length &&
    `${isFirst ? "Fields" : "New fields"}:\n${full.slice(0, MOST_LINES).map(lineOf).join("\n")}`,
    rest.length && `And ${rest.length} more fields: ${rest.map(([path]) => path).join(", ")}`,
    !isFirst && !news.length && "Same fields as before.",
    empty.length && `Empty in these records: ${emptyOnes(empty)}`,
    isFirst && hidden > 0 &&
    `${hidden} more fields are not shown. List them in a script with Object.keys.`,
    isFirst && masked > 0 &&
    `${masked} field name${masked === 1 ? " is" : "s are"} masked: a name that does not look like a name ` +
      "can be a value. List them in a script with Object.keys.",
    full.some(([path]) => isCode(path) && !labelOf(path)) &&
    "Some fields have a code for a name. Ask this connector for its list of fields: " +
      "sievebox will then show their names.",
  ];
}

/** The fields that this reader did not see yet, and those that were empty until now. */
function newFields({ seen, all }, lines) {
  if (!seen) return Object.entries(all);
  return Object.entries(lines).filter(([path, line]) =>
    !Object.hasOwn(seen, path) || (seen[path] === EMPTY && line !== EMPTY)
  );
}

function aroundLines({ found, around }, isFirst) {
  const { rest, names, others } = found, facts = Object.entries(rest), text = around?.text ?? "";
  const told = {};
  for (const [path, v] of facts.slice(0, 20)) told[distinct(told, names[path])] = toldOf(path, v);
  const more = facts.length > 20 ? `, and ${facts.length - 20} more facts` : "";
  const start = text.replace(/\s+/g, " ").slice(0, 300), cut = text.length > 300 ? " [cut]" : "";
  const said = isPlainText(text) ? start + cut : "not shown, it holds data.";
  return [
    facts.length && `Around the records: ${JSON.stringify(told)}${more}`,
    others.length && `Other lists in this result: ${others.slice(0, 5).join(", ")}`,
    text && `Text around the records: ${said}`,
    isFirst && around && "In a script, `around` holds what each call returned around its records.",
  ];
}

/** Is this the whole list? Claude must know it before it counts. */
function moreLines({ call }, isFirst) {
  const { n, more, total, maybe, reached, usual, isPart, isOn } = call;
  return [
    isOn && "NOT COMPLETE: the source did not finish its work. Call it again before you count or add.",
    isPart && "The source gives an error beside these records: some of them can be missing. " +
      "Read it in `around` before you count or add.",
    isFirst && total !== null && total > n &&
    `The source has ${count(total)} records in total: this call gave ${count(n)}.`,
    isFirst && maybe > n &&
    `The source gives a total of ${count(maybe)}. sievebox does not know if it counts records ` +
      "or an amount: check before you count or add.",
    more === true &&
    (isFirst
      ? "NOT COMPLETE: the source has more records. Get the next pages before you count or add."
      : "More pages exist."),
    more === null && !(total > n) && (reached || (isFirst && usual)) &&
    "This call returned a full page: there may be more records. Check before you count or add.",
  ];
}
