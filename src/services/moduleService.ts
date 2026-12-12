/**
 * Krewe Suite module provisioning, client side. Every module shows in the
 * menu; whether opening one shows the module or the "not provisioned" notice
 * comes from here. Each module's API still refuses a caller it has not
 * admitted, so this decides what to show, never what is allowed.
 */
import { apiSend } from "./graphService";
import { fetchGovClients } from "./governanceService";
import { isDemoMode } from "../shared/auth/demoMode";

export type ModuleKey = "kreweconnect" | "kreweaim" | "krewereview" | "krewegovernance" | "kreweworks" | "krewebenchmark";

export const MODULE_INFO: Record<ModuleKey, { name: string; blurb: string }> = {
  kreweconnect: { name: "KreweConnect", blurb: "Your company directory and org chart, straight from Microsoft 365." },
  kreweaim: { name: "KreweAIM", blurb: "AI mastery for your people: a personal program built from each person's role and your approved AI tools." },
  krewereview: { name: "KreweReview", blurb: "Every vendor agreement in one place, with renewal dates and notice periods tracked for you." },
  krewegovernance: { name: "KreweGovernance", blurb: "Security and AI policies written for your company, answered once and kept current." },
  kreweworks: { name: "KreweWorks", blurb: "Your employee portal for hiring, onboarding and the first ninety days." },
  krewebenchmark: { name: "KreweBenchmark", blurb: "What every seat really costs: technology by role, department and office, with a calculator for the next hire." },
};

export type RequestStatus = "pending" | "provisioned" | "declined";

export interface ModuleRequest {
  id: string;
  tenantId: string;
  tenantName?: string;
  module: ModuleKey;
  requestedBy: string;
  requestedByName: string | null;
  note: string | null;
  requestedAt: string;
  status: RequestStatus;
  notified: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface ModuleAccess {
  isMspAdmin: boolean;
  /** true = open it; false = show the notice; missing = the module decides for itself. */
  provisioned: Partial<Record<ModuleKey, boolean>>;
  requests: ModuleRequest[];
}

const useBackendApi = import.meta.env.VITE_USE_BACKEND_API === "true";
const EVERYTHING: ModuleAccess = {
  isMspAdmin: true,
  provisioned: { krewereview: true, krewebenchmark: true, krewegovernance: true },
  requests: [],
};

let pending: Promise<ModuleAccess> | null = null;

/** The caller's module access, fetched once per visit (pass force after a change). */
export function fetchModuleAccess(force = false): Promise<ModuleAccess> {
  if (isDemoMode || !useBackendApi) return Promise.resolve(EVERYTHING);
  if (force) pending = null;
  if (!pending) {
    pending = Promise.all([
      apiSend("/modules/me").then((r) => r.json() as Promise<ModuleAccess>),
      governanceProvisioned(),
    ])
      .then(([me, gov]) => (me.isMspAdmin ? EVERYTHING : { ...me, provisioned: { ...me.provisioned, krewegovernance: gov } }))
      .catch((e) => {
        pending = null;
        throw e;
      });
  }
  return pending;
}

/** The governance API answers 403 "not_provisioned" for a client user it has no record of. */
async function governanceProvisioned(): Promise<boolean> {
  try {
    await fetchGovClients();
    return true;
  } catch (e: any) {
    if (e?.statusCode === 403 || e?.statusCode === 401) return false;
    return true; // unreachable or slow: let the governance pages show their own error
  }
}

export async function requestModule(module: ModuleKey, note: string): Promise<{ request: ModuleRequest; created: boolean }> {
  const r = await apiSend("/modules/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ module, note }),
  });
  const out = await r.json();
  pending = null; // pick up the new request on the next read
  return out;
}

export async function fetchModuleRequests(): Promise<ModuleRequest[]> {
  const r = await apiSend("/modules/requests");
  return (await r.json()).requests;
}

export async function resolveModuleRequest(tenantId: string, id: string, status: RequestStatus): Promise<ModuleRequest> {
  const r = await apiSend(`/modules/requests/${encodeURIComponent(tenantId)}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  return (await r.json()).request;
}
