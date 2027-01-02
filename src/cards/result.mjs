// The event PostToolUse: a connector gave a result. A big list of records goes to the disk, and Claude gets a
// card in its place. In any doubt the result stays as it is.
import { env } from "../lib/env.mjs";
import { hash } from "../lib/hash.mjs";
import { alive } from "../lib/home.mjs";
import { plain, sorted } from "../lib/json.mjs";
import { count } from "../lib/numbers.mjs";
import { clip, plural } from "../lib/text.mjs";
import { sleep } from "../lib/time.mjs";
import { edgesOf, hasMore, isPart, isTroubled, marksOf, onlyTalks, total } from "../records/around.mjs";
import { fieldsOf } from "../records/fields.mjs";
import { isCode } from "../records/mask.mjs";
import { findRows, outside, reading } from "../records/records.mjs";
import { asksFor, flat, hasOwnLimit, isScroll, isUsual } from "../records/args.mjs";
import { isUndone } from "../records/work.mjs";
import { cardOfFields, cardOfRecords, OUR_TOOLS } from "./card.mjs";
import { dictionary } from "./dictionary.mjs";
import { note } from "./log.mjs";
import { isFirstPage, marksInLink, placeOf, startOf } from "../records/paging.mjs";
import { read, textsOf } from "./response.mjs";
import { hasEnded } from "./session.mjs";
import { addCall, dropPagesAfter, learnNames, namesOf, saveCall, tablesOf } from "./tables.mjs";

export const SMALLEST = 8000; // characters. Under this, to read the result costs less than one more step.
// What can stand beside the list: the bigger of these two.
const MOST_BESIDE = 2000, MOST_BESIDE_SHARE = 1 / 5;
// Text to read: the part of the list that is sentences, in all, and in the fields with the name of a text.
const MOST_PROSE_SHARE = 1 / 2, MOST_TEXT_SHARE = 0.15;
// An older page is from an earlier run: after a change at the source, and when the search starts again.
const OLD_AFTER_CHANGE = 5000, OLD_AFTER_RESTART = 60_000; // milliseconds
const WAIT = 400; // milliseconds, for the page before this one
const isOn = (name) => /^(1|true|yes|on)$/i.test(env(name));

/** Returns what Claude Code must put in place of the result, or nothing to leave it alone. */
export async function afterCall(input) {
  const tool = String(input.tool_name ?? "");
  if (!tool.startsWith("mcp__") || tool.startsWith(OUR_TOOLS)) return;
  const off = whyOff(tool);
  const { card, n, why, size = 0 } = off ? { why: off } : await cardFor(input);
  if (!card) return note({ did: "left", why, tool, chars: size });
  note({ did: "filtered", tool, chars: size, out: card.length, rows: n });
  const isText = typeof input.tool_response === "string"; // the result keeps its kind
  const systemMessage = `sievebox: ${count(n)} record${plural(n)}, ${count(size)} characters, ` +
    `stayed out of the context. Claude read a card of ${count(card.length)} characters.`;
  return {
    ...(isOn("SIEVEBOX_QUIET") ? {} : { systemMessage }),
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: isText ? card : [{ type: "text", text: card }],
    },
  };
}

function whyOff(tool) {
  // there, a script reads the result
  if (isOn("CLAUDE_CODE_EXPERIMENTAL_CODE_MODE")) return "Code Mode is on";
  const skip = env("SIEVEBOX_SKIP").toLowerCase().split(",").map((name) => name.trim()).filter(Boolean);
  if (skip.some((name) => tool.toLowerCase().includes(name))) return "in SIEVEBOX_SKIP";
  return alive() ? null : "the sievebox server does not run";
}

/** Saves the records and returns their card, or says why the result stays as it is. */
async function cardFor({ tool_name: tool, tool_input, tool_response, session_id: session, agent_id: agent }) {
  const args = plain(tool_input) ? tool_input : {}, texts = textsOf(tool_response);
  if (!texts) return { why: "not text" };
  const size = texts.join("").length, leave = (why) => ({ why, size });

  const place = await findPlace(session, tool, args), old = place?.table;
  if (!old && size < SMALLEST) return leave("small");
  const answer = read(texts), found = answer && findRows(answer.value, old?.path);
  if (!found) return leave(old ? "not a page of its table" : "not a list of records");
  const { rows } = found, n = rows.length;
  const list = n ? dictionary(rows) : null, fields = fieldsOf(rows);
  const doubt = old ? null : whyNot(answer, found, list, fields.lines, size);
  if (doubt) return leave(doubt);
  if (old && !n && (isTroubled(found.rest) || onlyTalks(answer.value, found.rest))) {
    return leave("an empty page with an error");
  }

  const where = place ?? startOf(args), unit = old?.unit ?? where.unit;
  const table = old?.name ?? await nameOf(session, tool, args);
  const beside = outside(answer.value, found.path); // null: the answer is the list, and no more
  const call = {
    ...await callOf(args, where, found),
    isPart: isPart(answer.value, found.path),
    isOn: isUndone({ body: beside, hasRecords: true }, JSON.stringify(args)),
  };
  // its tables are gone, and no new one must stay
  if (await hasEnded(session)) return leave("the session ended");
  const hasAround = answer.around || found.path.length;
  const around = hasAround ? { text: answer.around, value: beside } : null;
  if (old && !n) { // the table learns that the list ends here, and Claude reads the empty page as it is
    addCall(table, call, { rows, around });
    return leave("an empty page");
  }
  // A subagent has its own context: it did not see the fields that the main session saw.
  const reader = agent ? await hash(agent, 8) : "main";
  const info = { session, tool, path: found.path, unit };
  const card = await savePage(info, reader, { table, call, fields, found, around }, list);
  return { size, n, card };
}

/** Saves a page in its table, and returns its card. `list`: what the records say, if they describe fields. */
async function savePage(info, reader, page, list) {
  const { table, call, fields, found, around } = page, { session, tool } = info;
  const connector = tool.split("__").slice(0, 2).join("__");
  if (list) {
    const codes = list.filter((field) => isCode(field.code)).map(({ code, label }) => [code, label]);
    await learnNames(session, connector, Object.fromEntries(codes));
  }
  const body = { rows: found.rows, around };
  const saved = saveCall(table, info, call, body, fields.lines, reader);
  const isStart = isFirstPage(call), gone = dropOldPages(table, call, saved, isStart);
  if (list) return cardOfFields(table, list);
  const labels = await namesOf(session, connector);
  return cardOfRecords({ ...page, saved, gone, isStart, labels });
}

/**
 * The table that this call goes on with, or null. When Claude asks for all the pages at once, a later page
 * can come before the first one: it waits a little.
 */
async function findPlace(session, tool, args) {
  const find = () => placeOf(tablesOf(session, tool), args), { late } = startOf(args);
  const end = Date.now() + WAIT;
  let place = find();
  while (!place && late && Date.now() < end) {
    await sleep(50);
    place = find();
  }
  return place;
}

/** Why a card cannot stand for this result. To leave it alone is always safe. To take half of it is not. */
function whyNot(answer, found, list, lines, size) {
  const whole = JSON.stringify(answer.value).length, text = reading(found.rows);
  const beside = whole - found.size + answer.around.length;
  if (beside > Math.max(MOST_BESIDE, whole * MOST_BESIDE_SHARE)) return "more than one list";
  const isText = text.all > found.size * MOST_PROSE_SHARE || text.inText > found.size * MOST_TEXT_SHARE;
  if (isText) return "text to read";
  const lengths = Object.entries(lines).map(([path, line]) => path.length + line.length + 4);
  // about how long the card is
  const card = list ? list.length * 60 : lengths.reduce((sum, length) => sum + length, 700);
  return card > size / 2 ? "too many fields for its size" : null;
}

/** The name of a new table: the name of the tool, and a part that is different for each search. */
async function nameOf(session, tool, args) {
  const name = tool.split("__").pop().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${clip(name, 32) || "table"}-${await hash([session, tool, sorted(args)], 8)}`;
}

/** What sievebox keeps of a call, beside its records. */
async function callOf(args, { order, first, late, turn, isGuess }, { rows, rest }) {
  const n = rows.length, reached = n > 0 && asksFor(args, n);
  // A query that sets its own LIMIT: "done" then only says that this slice is whole, so sievebox does not
  // know if there is more.
  const isSlice = reached && hasOwnLimit(args);
  const { more, sure } = isSlice ? { more: null } : hasMore(rest);
  const { count: said, maybe, isLeast } = isSlice ? { count: null } : total(rest, rows);
  // in a scroll, the same call gets the next page: its records tell it
  const id = await hash(isScroll(args) ? [sorted(args), rows] : sorted(args), 12), edges = edgesOf(rows);
  // what the call itself sent is no mark: the link of the next page can hold its filters again
  const sent = new Set([...flat(args).values()].map(({ v }) => String(v)));
  const marks = marksOf(rest).flatMap((mark) => [mark, ...marksInLink(mark).filter((v) => !sent.has(v))]);
  const place = { order, first, late, turn, isGuess };
  return {
    id,
    args,
    n,
    marks,
    edges,
    ...place,
    more,
    sure,
    total: said,
    maybe,
    isLeast,
    reached,
    usual: isUsual(rows, args, said),
  };
}

/**
 * A page comes again. If it changed, the source changed: the pages after it are old. If it is the first page,
 * the search starts again: after a minute, the other pages are from an earlier run. Old pages must go, or
 * old records stay in the sum.
 */
function dropOldPages(table, call, saved, isStart) {
  if (!saved.again) return 0;
  if (saved.changed) return dropPagesAfter(table, call.id, OLD_AFTER_CHANGE);
  return isStart ? dropPagesAfter(table, call.id, OLD_AFTER_RESTART) : 0;
}
