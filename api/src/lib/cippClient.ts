/**
 * Read-only calls to NOIT's CIPP API, which reaches every client tenant
 * through NOIT's GDAP relationships (Tammy, 2026-12-18: "You can use CIPP to
 * get these answers, and that should be allowed in every tenant").
 *
 * Settings (all four needed, or CIPP is skipped; this repository is public,
 * so NOIT's own values live only in the app settings):
 *   CIPP_API_URL         the CIPP-API function app (*.azurewebsites.net), NOT the
 *                        CIPP web front end, which only answers a browser sign in
 *   CIPP_CLIENT_ID       a CIPP API client (CIPP > Integrations > CIPP-API)
 *   CIPP_CLIENT_SECRET   its secret
 *   CIPP_SCOPE           the CIPP-API app's scope, api://<its app id>/.default
 *
 * Only two CIPP routes are used, both reads:
 *   GET  /api/ListGraphRequest   a Graph GET in a client tenant, as CIPP's own app
 *   POST /api/ListExoRequest     an Exchange Get-* cmdlet in a client tenant
 * Verified live 2026-12-18 in three client tenants.
 */

import { config } from "./config";

const TIME_LIMIT_MS = 20_000;

export class CippError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CippError";
  }
}

const setting = (name: string) => (process.env[name] ?? "").trim();

export function cippConfigured(): boolean {
  return !!(setting("CIPP_API_URL") && setting("CIPP_CLIENT_ID") && setting("CIPP_CLIENT_SECRET") && setting("CIPP_SCOPE"));
}

function apiBase(): string {
  const base = setting("CIPP_API_URL").replace(/\/+$/, "");
  return base.endsWith("/api") ? base : `${base}/api`;
}

let token: { value: string; expiresAt: number } | null = null;

async function cippToken(): Promise<string> {
  if (token && Date.now() < token.expiresAt - 120_000) return token.value;
  const body = new URLSearchParams({
    client_id: setting("CIPP_CLIENT_ID"),
    client_secret: setting("CIPP_CLIENT_SECRET"),
    grant_type: "client_credentials",
    scope: setting("CIPP_SCOPE"),
  });
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(config.mspTenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(TIME_LIMIT_MS),
  });
  if (!res.ok) throw new CippError(`CIPP sign in failed with HTTP ${res.status}.`);
  const t = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!t.access_token) throw new CippError("CIPP sign in returned no token.");
  token = { value: t.access_token, expiresAt: Date.now() + Number(t.expires_in || 3600) * 1000 };
  return token.value;
}

/** Test hook. */
export function resetCippCache(): void {
  token = null;
  tenantCache = null;
}

async function call(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${await cippToken()}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIME_LIMIT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new CippError(`CIPP ${path.split("?")[0]} returned HTTP ${res.status}: ${text.slice(0, 160)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new CippError(`CIPP ${path.split("?")[0]} did not return JSON. Check CIPP_API_URL points at the function app.`);
  }
}

/** CIPP wraps rows as { Results: [...] } on some routes and returns a bare list on others; each row also carries Tenant and CippStatus. */
function rowsOf(body: unknown): Array<Record<string, unknown>> {
  const list = body && typeof body === "object" && !Array.isArray(body) && "Results" in body ? (body as { Results: unknown }).Results : body;
  if (Array.isArray(list)) return list.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  return list && typeof list === "object" ? [list as Record<string, unknown>] : [];
}

/** A Graph GET in a client tenant, through CIPP. Query options go in `query` ($select, $format). */
export async function cippGraph(tenantId: string, version: "v1.0" | "beta", endpoint: string, query: Record<string, string> = {}) {
  const params = new URLSearchParams({ TenantFilter: tenantId, Endpoint: endpoint, Version: version, ...query });
  return rowsOf(await call(`/ListGraphRequest?${params}`));
}

/** An Exchange Get-* cmdlet in a client tenant, through CIPP. */
export async function cippExo(tenant: string, cmdlet: string, cmdParams: Record<string, unknown>) {
  if (!/^(Get|Search)-/.test(cmdlet)) throw new CippError("Only Get and Search cmdlets are read through CIPP.");
  return rowsOf(await call("/ListExoRequest", { method: "POST", body: JSON.stringify({ TenantFilter: tenant, Cmdlet: cmdlet, cmdParams }) }));
}

export interface CippTenant {
  id: string;
  name: string;
  domain: string;
}

let tenantCache: { at: number; list: CippTenant[] } | null = null;

/** The client tenants CIPP manages, cached for an hour. NOIT's own tenant is not among them. */
export async function cippTenants(): Promise<CippTenant[]> {
  if (tenantCache && Date.now() - tenantCache.at < 3_600_000) return tenantCache.list;
  const list = rowsOf(await call("/ListTenants"))
    .map((t) => ({ id: String(t.customerId ?? "").toLowerCase(), name: String(t.displayName ?? ""), domain: String(t.defaultDomainName ?? "") }))
    .filter((t) => t.id);
  tenantCache = { at: Date.now(), list };
  return list;
}

export async function cippTenant(tenantId: string): Promise<CippTenant | null> {
  if (!cippConfigured()) return null;
  const id = tenantId.toLowerCase();
  return (await cippTenants()).find((t) => t.id === id) ?? null;
}
