// Reads the answer of a connector: from its text blocks to one value, and the text that stands around it.
import { json } from "../lib/json.mjs";

/** The text blocks of an answer, or null for an image, an error object, or a shape that I do not know. */
export function textsOf(response) {
  if (typeof response === "string") return [response];
  const isText = (block) => block?.type === "text" && typeof block.text === "string";
  if (!Array.isArray(response) || !response.length || !response.every(isText)) return null;
  return response.map((block) => block.text);
}

/** The value of the answer and the text around it, or null when it holds no JSON. */
export function read(texts) {
  const each = texts.map(parse);
  if (texts.length === 1) return each[0];
  // Several blocks: one block holds the list and the others are notes, or each block is one record.
  const size = texts.join("").length;
  const main = each.findIndex((parsed, i) => parsed && texts[i].length > 0.8 * size);
  if (main >= 0) {
    const notes = texts.filter((_, i) => i !== main);
    return { value: each[main].value, around: [each[main].around, ...notes].join(" ").trim() };
  }
  if (each.every((parsed) => parsed && !parsed.around)) {
    return { value: each.map((parsed) => parsed.value), around: "" };
  }
  return parse(texts.join("\n"));
}

/** One text to a JSON value. Accepts JSON, one JSON per line, and JSON with a sentence around it. */
function parse(text) {
  const whole = json(text);
  if (whole) return { value: whole[0], around: "" };
  return parseLines(text) ?? parseInside(text);
}

function parseLines(text) {
  const lines = text.split("\n").filter((line) => line.trim()), values = [];
  if (lines.length < 2 || !/^\s*[[{]/.test(lines[0])) return null;
  for (const line of lines) {
    const found = json(line);
    if (!found) return null; // at the first one: a text can have 100,000 lines
    values.push(found[0]);
  }
  return { value: values, around: "" };
}

/** A sentence can hold a bracket too, "Deals [page 1]: [...]": so a few brackets get a try. */
function parseInside(text) {
  const end = Math.max(text.lastIndexOf("]"), text.lastIndexOf("}")) + 1;
  for (let from = 0, tries = 0; tries < 5; tries++) {
    const next = text.slice(from, end).search(/[[{]/);
    if (next < 0) break;
    const start = from + next, inner = json(text.slice(start, end));
    if (inner) return { value: inner[0], around: `${text.slice(0, start)} ${text.slice(end)}`.trim() };
    from = start + 1;
  }
  return null;
}
