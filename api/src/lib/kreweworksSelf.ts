/**
 * "My Work": an employee's own training, goals and reviews from their
 * company's KreweWorks portal, shown in KreweConnect.
 *
 * Employees never sign in to KreweWorks (it is for admins, HR and hiring
 * managers). Here they sign in with their own Microsoft account; the token has
 * already been verified by authenticate(). This relay sends ONLY that verified
 * identity (UPN and tenant from the token, never from the request) to the
 * portal of the caller's own tenant, with the shared service key. The portal
 * then matches the UPN to a current employee and runs its employee routes as
 * that person, so the same rules decide what they may see and do.
 */

import type { CallerContext } from "./authMiddleware";
import { config } from "./config";
import { BadRequestError, NotFoundError, ServiceUnavailableError } from "./http";

/** The employee routes the relay forwards. KreweWorks checks again on its side. */
const ALLOWED_PATH =
  /^(my|calendar|config|performance\/(goals|reviews)(\/[A-Za-z0-9_-]+){0,3}|evaluations\/(mine|item\/[A-Za-z0-9_-]+(\/answers)?)|training\/(courses|sessions|assignments)(\/[A-Za-z0-9_-]+){0,2})$/;
const MAX_BODY = 16 * 1024 * 1024; // proof of completion: up to about 8 MB once base64 encoded, plus room

export interface SelfRequest {
  method: string;
  path: string;
  search: string;
  body?: string;
}

export interface SelfResponse {
  status: number;
  jsonBody?: unknown;
  body?: Buffer;
  headers?: Record<string, string>;
}

/** The portal for the caller's own tenant, or null. Staff get no special reach here: this is "my" work. */
export function portalFor(caller: CallerContext): { tenantId: string; url: string } | null {
  return config.kreweworksPortals.find((p) => p.tenantId === caller.tenantId.toLowerCase()) || null;
}

export function normalizePath(path: string): string {
  const p = String(path || "").replace(/^\/+|\/+$/g, "");
  if (!ALLOWED_PATH.test(p)) throw new NotFoundError("Not found.");
  return p;
}

export async function relaySelf(caller: CallerContext, req: SelfRequest, fetchImpl: typeof fetch = fetch): Promise<SelfResponse> {
  // An app-only token carries no person, so it has no "own" records.
  if (!caller.userPrincipalName) throw new BadRequestError("Sign in with your own work account to see your work.");
  const path = normalizePath(req.path);
  const portal = portalFor(caller);
  if (!portal) {
    if (path === "my") return { status: 200, jsonBody: { available: false, reason: "no_portal" } };
    throw new NotFoundError("Your company does not have KreweWorks.");
  }
  if (!config.kreweworksServiceKey) throw new ServiceUnavailableError("My Work is not connected yet (KREWEWORKS_SERVICE_KEY is not set).");
  if (req.body && req.body.length > MAX_BODY) throw new BadRequestError("That file is too large.");
  const search = /^\?[A-Za-z0-9_.~%&=+-]*$/.test(req.search || "") ? req.search : "";

  let response: Response;
  try {
    response = await fetchImpl(`${portal.url}/api/service/self/${path}${search}`, {
      method: req.method,
      headers: {
        "Content-Type": "application/json",
        "X-KreweWorks-Service-Key": config.kreweworksServiceKey,
        "X-KreweWorks-Self-Upn": caller.userPrincipalName.toLowerCase(),
        "X-KreweWorks-Self-Tid": caller.tenantId.toLowerCase(),
      },
      body: req.method === "GET" ? undefined : req.body || "{}",
      // A sign-in redirect is never an answer.
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new ServiceUnavailableError("Your company's KreweWorks portal did not answer. Try again in a minute.");
  }
  if (response.status >= 300 && response.status < 400) {
    throw new ServiceUnavailableError("Your company's KreweWorks portal is not set up for My Work yet.");
  }
  const type = response.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const message = typeof json.error === "string" ? json.error : `KreweWorks answered HTTP ${response.status}.`;
      // A person KreweWorks does not know is a normal state for My Work, not an error page.
      if (response.status === 404 && path === "my") return { status: 200, jsonBody: { available: false, reason: "no_record", message } };
      return { status: response.status === 403 ? 403 : response.status, jsonBody: { code: "kreweworks", message } };
    }
    if (path === "my") return { status: 200, jsonBody: { available: true, ...json } };
    return { status: response.status, jsonBody: json };
  }
  // Files: calendar entries and the employee's own proof of completion. Always a download.
  const body = Buffer.from(await response.arrayBuffer());
  const disposition = response.headers.get("content-disposition") || "";
  const name = (/filename="([^"]+)"/.exec(disposition) || [])[1] || "download";
  return {
    status: response.status,
    body,
    headers: {
      "Content-Type": type || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name.replace(/[^A-Za-z0-9._ ()-]/g, "_")}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  };
}
