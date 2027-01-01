// An API to try the doors of sievebox with: the same 1,000 INVENTED deals as the demo connector, on this machine only.
//   deno run --allow-net=127.0.0.1:8787 examples/demo-api/server.mjs
import { DEALS } from "../demo-crm/server.mjs";

Deno.serve({ hostname: "127.0.0.1", port: 8787 }, (request) => {
  const at = new URL(request.url),
    from = Number(at.searchParams.get("cursor") ?? 0),
    status = at.searchParams.get("status");
  const size = Math.min(200, Math.max(1, Number(at.searchParams.get("limit")) || 100));
  if (request.method !== "GET" || at.pathname !== "/deals" || !Number.isInteger(from) || from < 0) {
    return Response.json({ success: false, error: "GET /deals?cursor=&limit=&status=" }, { status: 404 });
  }
  const all = status ? DEALS.filter((deal) => deal.status === status) : DEALS;
  return Response.json({
    success: true,
    data: all.slice(from, from + size),
    additional_data: { next_cursor: from + size < all.length ? String(from + size) : null },
  });
});
