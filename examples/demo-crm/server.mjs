// A connector to try sievebox with. Every deal is INVENTED: no real person, no real company.
// It needs no permission:   deno run examples/demo-crm/server.mjs
function random(seed) { // the same deals on every run
  let a = seed >>> 0;
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const next = random(2026), pick = (list) => list[Math.floor(next() * list.length)];
const word = () => {
  const w = Array.from(
    { length: 2 + Math.floor(next() * 2) },
    () => pick("ba ri no ve lu ta mi ko sen dal fo ra".split(" ")),
  ).join("");
  return w[0].toUpperCase() + w.slice(1);
};
const day = () =>
  `2026-${String(1 + Math.floor(next() * 12)).padStart(2, "0")}-${
    String(1 + Math.floor(next() * 28)).padStart(2, "0")
  }`;
const companies = Array.from(
  { length: 120 },
  () => `${word()} ${pick(["Labs", "Group", "Works", "Studio"])}`,
);
const owners = Array.from({ length: 6 }, () => `${word()} ${word()}`);
export const DEALS = Array.from({ length: 1000 }, (_, i) => {
  const first = word(),
    last = word(),
    company = pick(companies),
    status = pick(["open", "open", "won", "lost"]);
  return {
    id: 5000 + i,
    title: `${company} - ${pick(["new plan", "renewal", "more seats"])}`,
    value: pick([4000, 9500, 18000, 32000, 52000, 75000, 120000]),
    currency: "EUR",
    status,
    stage: status === "open"
      ? pick(["Qualified", "Demo", "Proposal", "Negotiation"])
      : status === "won"
      ? "Closed won"
      : "Closed lost",
    owner_name: pick(owners),
    org_name: company,
    person_name: `${first} ${last}`,
    person_email: `${first}.${last}@${company.split(" ")[0]}.example`.toLowerCase(),
    add_time: `${day()}T09:00:00Z`,
    close_time: status === "open" ? null : `${day()}T17:00:00Z`,
    lost_reason: status === "lost" ? pick(["price", "timing", "no answer"]) : null,
    next_step: `Call ${first} about the ${pick(["contract", "price", "demo"])}`,
  };
});

const TOOL = {
  name: "list_deals",
  description:
    "Lists the deals of the demo CRM, 100 at a time. To get the next page, send the next_cursor of the last answer.",
  inputSchema: {
    type: "object",
    properties: {
      cursor: { type: "string", description: "next_cursor of the last answer" },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 200,
        description: "Deals in one page. 100 if you do not say",
      },
      status: { type: "string", enum: ["open", "won", "lost"] },
    },
  },
  annotations: { readOnlyHint: true },
};
function listDeals({ cursor, limit = 100, status } = {}) {
  const from = Number(cursor ?? 0), size = Math.min(200, Math.max(1, Number(limit) || 100));
  if (!Number.isInteger(from) || from < 0) {
    throw new Error("cursor must be the next_cursor of the last answer");
  }
  const all = status ? DEALS.filter((deal) => deal.status === status) : DEALS;
  return JSON.stringify({
    success: true,
    data: all.slice(from, from + size),
    additional_data: { next_cursor: from + size < all.length ? String(from + size) : null },
  });
}

if (import.meta.main) {
  let rest = "";
  for await (const text of Deno.stdin.readable.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split("\n");
    rest = lines.pop();
    for (const line of lines.filter((l) => l.trim())) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const { id, method, params } = message ?? {};
      if (id === undefined) continue; // a notification needs no answer
      let result, error;
      if (method === "initialize") {
        result = {
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "demo-crm", version: "1" },
        };
      } else if (method === "ping") result = {};
      else if (method === "tools/list") result = { tools: [TOOL] };
      else if (method === "tools/call") {
        try {
          result = { content: [{ type: "text", text: listDeals(params?.arguments) }], isError: false };
        } catch (e) {
          result = { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true };
        }
      } else error = { code: -32601, message: `No method ${method}` };
      console.log(JSON.stringify({ jsonrpc: "2.0", id, result, error }));
    }
  }
}
