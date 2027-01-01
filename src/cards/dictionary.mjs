// The list of fields that a CRM gives: code, name, type, options. It describes the data, so Claude can read
// it as it is.
import { plain } from "../lib/json.mjs";

const CODE = ["field_code", "key", "QualifiedApiName", "name"];
const LABEL = ["field_name", "label", "Label", "MasterLabel", "name"];
const TYPE = ["field_type", "fieldType", "DataType", "type"];
const ONLY_FIELDS = ["is_custom_field", "field_type", "fieldType", "picklistValues", "DataType"];
// The types where an option is a label, and not a person.
const CHOICE = new RegExp(
  String.raw`\b(enum|enumeration|set|select|multiselect|radio|checkbox|booleancheckbox|picklist|dropdown` +
    String.raw`|status|stage)\b`,
  "i",
);

/** The fields that these records describe, or null when one of them is not a field. */
export function dictionary(rows) {
  const fields = [];
  for (const row of rows) {
    const field = fieldOf(row);
    if (!field) return null;
    fields.push(field);
  }
  return fields;
}

function fieldOf(row) {
  const [code, label, type] = [CODE, LABEL, TYPE].map((names) => firstText(row, names));
  const isField = ONLY_FIELDS.some((name) => name in row) && !("value" in row);
  // two different names: a record with only "name" has no code
  if (!code || !label || !type || code === label || !isField || !/^[\w.]+$/.test(row[code])) return null;
  const options = row.options ?? row.picklistValues;
  const isChoice = CHOICE.test(row[type]) && Array.isArray(options);
  return {
    code: row[code],
    label: row[label].slice(0, 80),
    type: row[type],
    options: isChoice ? options.filter(plain).map((one) => [one.id ?? one.value, one.label]) : [],
  };
}

/** The first of these names that holds a text in the record. */
const firstText = (row, names) => names.find((name) => typeof row[name] === "string" && row[name]);
