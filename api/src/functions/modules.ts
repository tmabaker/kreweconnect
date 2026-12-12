/**
 * Krewe Suite module provisioning routes.
 *
 *   GET   /api/modules/me                                  which modules the caller may open, and their own requests
 *   POST  /api/modules/requests                            client: ask to purchase and provision a module { module, note?, name? }
 *   GET   /api/modules/requests                            NOIT: every client's requests
 *   PATCH /api/modules/requests/{tenantId}/{requestId}     NOIT: { status: "provisioned" | "declined" | "pending" }
 *
 * Every module shows in the menu for everyone; this is what decides whether
 * opening one shows the module or the "not provisioned" notice. The notice is
 * not the security boundary: each module's own API still refuses a caller it
 * has not admitted.
 */

import { app } from "@azure/functions";
import { AuthError } from "../lib/authMiddleware";
import { config } from "../lib/config";
import { BadRequestError, readJsonBody, withAuth, withMspWriteAuth } from "../lib/http";
import { inviteFor, readInvites } from "../lib/benchmark";
import { addRequest, isReviewAdmitted, listRequests, myRequests, resolveRequest, type ModuleRequest } from "../lib/moduleAccess";

const noStore = { "Cache-Control": "no-store" };

app.http("modulesMe", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "modules/me",
  handler: withAuth(async (_request, caller) => {
    if (caller.isMspAdmin) {
      return { status: 200, headers: noStore, jsonBody: { isMspAdmin: true, provisioned: { krewereview: true, krewebenchmark: true }, requests: [] } };
    }
    let benchmark = false;
    try {
      benchmark = inviteFor(caller, (await readInvites(caller.tenantId)).list) !== null;
    } catch {
      benchmark = false; // storage unreachable: show the notice rather than fail the menu
    }
    let requests: ModuleRequest[] = [];
    try {
      requests = await myRequests(caller);
    } catch {
      requests = [];
    }
    return {
      status: 200,
      headers: noStore,
      jsonBody: {
        isMspAdmin: false,
        provisioned: { krewereview: isReviewAdmitted(caller, caller.tenantId), krewebenchmark: benchmark },
        requests,
      },
    };
  }),
});

app.http("modulesRequests", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "modules/requests",
  handler: withAuth(async (request, caller) => {
    if (request.method === "POST") {
      const body = await readJsonBody(request);
      const { request: saved, created } = await addRequest(caller, body.module, body.note, body.name);
      return { status: created ? 201 : 200, headers: noStore, jsonBody: { request: saved, created } };
    }
    if (!caller.isMspAdmin) throw new AuthError("Module requests are worked by NOIT staff.", 403);
    const tenants = config.clientTenants;
    const all: Array<ModuleRequest & { tenantName: string }> = [];
    for (const t of tenants) {
      const list = await listRequests(t.id);
      for (const r of list) all.push({ ...r, tenantName: t.name });
    }
    all.sort((a, b) => (a.status === b.status ? b.requestedAt.localeCompare(a.requestedAt) : a.status === "pending" ? -1 : b.status === "pending" ? 1 : 0));
    return { status: 200, headers: noStore, jsonBody: { requests: all } };
  }),
});

app.http("modulesRequestResolve", {
  methods: ["PATCH", "OPTIONS"],
  authLevel: "anonymous",
  route: "modules/requests/{tenantId}/{requestId}",
  handler: withMspWriteAuth(async (request, caller, tenantId) => {
    const body = await readJsonBody(request);
    const id = request.params.requestId;
    if (!id) throw new BadRequestError("Which request?");
    const saved = await resolveRequest(tenantId, id, body.status, caller.userPrincipalName || caller.userObjectId || "noit");
    return { status: 200, headers: noStore, jsonBody: { request: saved } };
  }),
});
