import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * The site has no sign-in (the owner's choice), so anyone with the link can read it. Requests
 * that change data or start work must come from the site's own pages: that stops other sites
 * and simple bots, not a determined person. Daily limits in lib/redis.ts cap what it can cost.
 */
export function proxy(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD" || req.headers.get("sec-fetch-site") === "same-origin") return NextResponse.next();
  return NextResponse.json({ ok: false, error: "open the site to do this" }, { status: 403 });
}

export const config = {
  matcher: ["/api/scan", "/api/review", "/api/mark-sold", "/api/comps", "/api/alerts"],
};
