/**
 * KreweBenchmark (TrueCost calculator) routes.
 *
 *   GET    /api/krewebenchmark/me                                  what the caller may see
 *   GET    /api/krewebenchmark/clients                             NOIT: every client's benchmark status
 *   GET    /api/krewebenchmark/tenants/{tenantId}                  NOIT: one client's benchmark and invites
 *   PUT    /api/krewebenchmark/tenants/{tenantId}/benchmark        NOIT: publish (body = publish_benchmark.py output)
 *   DELETE /api/krewebenchmark/tenants/{tenantId}/benchmark        NOIT: withdraw it
 *   POST   /api/krewebenchmark/tenants/{tenantId}/invites          NOIT: invite { email, name? }
 *   DELETE /api/krewebenchmark/tenants/{tenantId}/invites/{id}     NOIT: revoke an invite
 *
 * Clients reach only /me, which answers for the caller's own tenant (from the
 * verified token) and only when NOIT invited their sign-in address. Everything
 * else is NOIT staff only.
 */

import { app } from "@azure/functions";
import { AuthError } from "../lib/authMiddleware";
import { config } from "../lib/config";
import { BadRequestError, readJsonBody, withAuth, withMspWriteAuth, type Handler } from "../lib/http";
import {
  addInvite,
  inviteFor,
  markOpened,
  readBenchmark,
  readInvites,
  removeBenchmark,
  removeInvite,
  writeBenchmark,
} from "../lib/benchmark";

const noStore = { "Cache-Control": "no-store" };

/** NOIT staff only, one concrete tenant. */
function withMspRead(handler: Handler) {
  return withAuth(async (request, caller, tenantId) => {
    if (!caller.isMspAdmin) throw new AuthError("KreweBenchmark administration is for NOIT staff.", 403);
    if (tenantId === "all") throw new BadRequestError("Pick one client.");
    return handler(request, caller, tenantId);
  });
}

app.http("kreweBenchmarkMe", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/me",
  handler: withAuth(async (_request, caller) => {
    if (caller.isMspAdmin) {
      return { status: 200, headers: noStore, jsonBody: { access: "msp" } };
    }
    const { list } = await readInvites(caller.tenantId);
    const invite = inviteFor(caller, list);
    if (!invite) {
      return { status: 200, headers: noStore, jsonBody: { access: "none" } };
    }
    const benchmark = await readBenchmark(caller.tenantId);
    if (benchmark) await markOpened(caller.tenantId, invite.id);
    return { status: 200, headers: noStore, jsonBody: { access: "invited", benchmark } };
  }),
});

app.http("kreweBenchmarkClients", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/clients",
  handler: withAuth(async (_request, caller) => {
    if (!caller.isMspAdmin) throw new AuthError("KreweBenchmark administration is for NOIT staff.", 403);
    const clients = await Promise.all(
      config.clientTenants.map(async (t) => {
        try {
          const [benchmark, { list }] = await Promise.all([readBenchmark(t.id), readInvites(t.id)]);
          return {
            tenantId: t.id,
            name: t.name,
            measuredOn: benchmark?.measuredOn ?? null,
            publishedAt: benchmark?.publishedAt ?? null,
            people: benchmark?.totals.people ?? null,
            perPersonMonthly: benchmark?.totals.perPersonMonthly ?? null,
            invites: list.invites.length,
          };
        } catch {
          return { tenantId: t.id, name: t.name, measuredOn: null, publishedAt: null, people: null, perPersonMonthly: null, invites: 0, error: true };
        }
      })
    );
    return { status: 200, headers: noStore, jsonBody: { clients } };
  }),
});

app.http("kreweBenchmarkTenant", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/tenants/{tenantId}",
  handler: withMspRead(async (_request, _caller, tenantId) => {
    const [benchmark, { list }] = await Promise.all([readBenchmark(tenantId), readInvites(tenantId)]);
    return { status: 200, headers: noStore, jsonBody: { benchmark, invites: list.invites } };
  }),
});

app.http("kreweBenchmarkPublish", {
  methods: ["PUT", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/tenants/{tenantId}/benchmark",
  handler: withMspWriteAuth(async (request, caller, tenantId) => {
    if (request.method === "DELETE") {
      await removeBenchmark(tenantId);
      return { status: 204 };
    }
    const body = await readJsonBody(request);
    const benchmark = await writeBenchmark(tenantId, body, caller.userPrincipalName || caller.userObjectId);
    return { status: 200, headers: noStore, jsonBody: { benchmark } };
  }),
});

app.http("kreweBenchmarkInvite", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/tenants/{tenantId}/invites",
  handler: withMspWriteAuth(async (request, caller, tenantId) => {
    const body = await readJsonBody(request);
    const invite = await addInvite(tenantId, body.email, body.name, caller.userPrincipalName || caller.userObjectId);
    return { status: 200, headers: noStore, jsonBody: { invite } };
  }),
});

app.http("kreweBenchmarkRevoke", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "krewebenchmark/tenants/{tenantId}/invites/{inviteId}",
  handler: withMspWriteAuth(async (request, _caller, tenantId) => {
    await removeInvite(tenantId, request.params.inviteId ?? "");
    return { status: 204 };
  }),
});
