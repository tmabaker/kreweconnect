/**
 * HTTP routes:
 *
 *   GET|POST|PATCH /api/me/work/{*path} — the signed-in employee's own
 *   training, goals and reviews from their company's KreweWorks portal.
 *
 * See lib/kreweworksSelf.ts: only the caller's verified identity is sent, and
 * only to their own tenant's portal.
 */

import { app } from "@azure/functions";
import { withAuth } from "../lib/http";
import { relaySelf } from "../lib/kreweworksSelf";

app.http("myWork", {
  methods: ["GET", "POST", "PATCH", "OPTIONS"],
  authLevel: "anonymous",
  route: "me/work/{*path}",
  handler: withAuth(async (request, caller) => {
    const url = new URL(request.url);
    const body = request.method === "GET" ? undefined : await request.text();
    return relaySelf(caller, { method: request.method, path: request.params.path || "", search: url.search, body });
  }),
});
