/**
 * Krewe Suite module provisioning: which modules a client user may open, and
 * their requests to purchase and provision the ones they can't.
 *
 * Every module shows in the menu for everyone. Opening one that is not
 * provisioned for the caller shows a "not provisioned" notice with a request
 * button; the request lands here and NOIT staff work it from the app.
 *
 * Storage (private blob container `kreweconnect-requests`):
 *   module-requests/{tenantId}.json   { requests: ModuleRequest[] }
 */

import { BlobServiceClient, type ContainerClient, RestError } from "@azure/storage-blob";
import { randomUUID } from "node:crypto";
import type { CallerContext } from "./authMiddleware";
import { config } from "./config";
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from "./http";
import { getAppToken } from "./tokenService";

export const MODULES = {
  kreweconnect: "KreweConnect",
  kreweaim: "KreweAIM",
  krewereview: "KreweReview",
  krewegovernance: "KreweGovernance",
  kreweworks: "KreweWorks",
  krewebenchmark: "KreweBenchmark",
} as const;
export type ModuleKey = keyof typeof MODULES;

export function isModuleKey(v: unknown): v is ModuleKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(MODULES, v);
}

/** Client users admitted to KreweReview (KREWEREVIEW_CLIENT_ACCESS). NOIT staff always are. */
export function isReviewAdmitted(caller: CallerContext, tenantId: string): boolean {
  if (caller.isMspAdmin) return true;
  const admitted = config.krewereviewClientAccess.get(tenantId.toLowerCase());
  if (!admitted) return false;
  return [caller.userObjectId, caller.userPrincipalName]
    .filter((v): v is string => typeof v === "string" && v !== "")
    .some((v) => admitted.has(v.toLowerCase()));
}

// ─── Requests ───────────────────────────────────────────────────────

export type RequestStatus = "pending" | "provisioned" | "declined";

export interface ModuleRequest {
  id: string;
  tenantId: string;
  module: ModuleKey;
  requestedBy: string;
  requestedByName: string | null;
  note: string | null;
  requestedAt: string;
  status: RequestStatus;
  /** True once NOIT was emailed about it; false when mail is not set up or failed. */
  notified: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

interface RequestList {
  requests: ModuleRequest[];
}

export const MAX_REQUESTS_PER_TENANT = 500;
const CONTAINER = "kreweconnect-requests";
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The few blob operations this module needs; swapped for an in-memory store in tests. */
export interface RequestStorage {
  read(path: string): Promise<{ text: string; etag: string } | null>;
  /** etag null = must not exist yet; undefined = unconditional. Throws ConflictError on a lost race. */
  write(path: string, text: string, etag?: string | null): Promise<void>;
}

let containerPromise: Promise<ContainerClient> | null = null;

function connection(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return (
    env.MODULE_REQUESTS_STORAGE_CONNECTION ||
    env.KREWEBENCHMARK_STORAGE_CONNECTION ||
    env.KREWEAIM_STORAGE_CONNECTION ||
    env.CONTRACTS_STORAGE_CONNECTION
  );
}

async function container(): Promise<ContainerClient> {
  const conn = connection();
  if (!conn) throw new ServiceUnavailableError("Module request storage is not configured.");
  if (!containerPromise) {
    containerPromise = (async () => {
      const c = BlobServiceClient.fromConnectionString(conn).getContainerClient(CONTAINER);
      await c.createIfNotExists(); // private: no public access level
      return c;
    })();
    containerPromise.catch(() => (containerPromise = null));
  }
  return containerPromise;
}

const blobStorage: RequestStorage = {
  async read(path) {
    const blob = (await container()).getBlockBlobClient(path);
    try {
      const response = await blob.download();
      const chunks: Buffer[] = [];
      for await (const chunk of response.readableStreamBody as AsyncIterable<Buffer | string>) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      return { text: Buffer.concat(chunks).toString("utf8"), etag: response.etag ?? "" };
    } catch (err) {
      if (err instanceof RestError && err.statusCode === 404) return null;
      throw err;
    }
  },
  async write(path, text, etag) {
    const blob = (await container()).getBlockBlobClient(path);
    try {
      await blob.upload(text, Buffer.byteLength(text), {
        blobHTTPHeaders: { blobContentType: "application/json" },
        conditions: etag === undefined ? undefined : etag ? { ifMatch: etag } : { ifNoneMatch: "*" },
      });
    } catch (err) {
      if (err instanceof RestError && (err.statusCode === 412 || err.statusCode === 409)) {
        throw new ConflictError("Requests changed in another window. Try again.");
      }
      throw err;
    }
  },
};

let storage: RequestStorage = blobStorage;

/** Tests only: run against an in-memory store. */
export function setRequestStorage(s: RequestStorage | null): void {
  storage = s ?? blobStorage;
}

type Notifier = (r: ModuleRequest) => Promise<boolean>;
let notifier: Notifier | null = null;

/** Tests only: replace the email step. */
export function setRequestNotifier(n: Notifier | null): void {
  notifier = n;
}

function pathFor(tenantId: string): string {
  if (!GUID_RE.test(tenantId)) throw new NotFoundError("Unknown tenant.");
  return `module-requests/${tenantId.toLowerCase()}.json`;
}

async function readList(tenantId: string): Promise<{ list: RequestList; etag: string | null }> {
  const found = await storage.read(pathFor(tenantId));
  if (!found) return { list: { requests: [] }, etag: null };
  const parsed = JSON.parse(found.text) as RequestList;
  return { list: { requests: Array.isArray(parsed?.requests) ? parsed.requests : [] }, etag: found.etag };
}

export async function listRequests(tenantId: string): Promise<ModuleRequest[]> {
  return (await readList(tenantId)).list.requests;
}

/** The caller's own requests, newest first. */
export async function myRequests(caller: CallerContext): Promise<ModuleRequest[]> {
  const me = (caller.userPrincipalName || caller.userObjectId || "").toLowerCase();
  return (await listRequests(caller.tenantId))
    .filter((r) => r.requestedBy === me)
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

/**
 * File a client user's request to purchase and provision a module. A second
 * request for the same module while one is pending returns the pending one.
 */
export async function addRequest(
  caller: CallerContext,
  moduleRaw: unknown,
  noteRaw: unknown,
  nameRaw: unknown
): Promise<{ request: ModuleRequest; created: boolean }> {
  if (caller.isMspAdmin) throw new BadRequestError("NOIT staff already have every module.");
  if (!isModuleKey(moduleRaw)) throw new BadRequestError("Unknown module.");
  const requestedBy = (caller.userPrincipalName || caller.userObjectId || "").toLowerCase();
  if (!requestedBy) throw new BadRequestError("Your sign-in did not say who you are. Sign out and back in.");
  const note = typeof noteRaw === "string" && noteRaw.trim() ? noteRaw.trim().slice(0, 1000) : null;
  const name = typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim().slice(0, 120) : null;

  const { list, etag } = await readList(caller.tenantId);
  const pending = list.requests.find((r) => r.module === moduleRaw && r.requestedBy === requestedBy && r.status === "pending");
  if (pending) return { request: pending, created: false };
  if (list.requests.length >= MAX_REQUESTS_PER_TENANT) {
    // Drop the oldest resolved entries first; never a pending one.
    const resolved = list.requests.filter((r) => r.status !== "pending");
    if (!resolved.length) throw new BadRequestError("Too many open requests for this company. Contact NOIT Group.");
    const oldest = resolved.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))[0];
    list.requests = list.requests.filter((r) => r.id !== oldest.id);
  }
  const request: ModuleRequest = {
    id: randomUUID(),
    tenantId: caller.tenantId.toLowerCase(),
    module: moduleRaw,
    requestedBy,
    requestedByName: name,
    note,
    requestedAt: new Date().toISOString(),
    status: "pending",
    notified: false,
    resolvedAt: null,
    resolvedBy: null,
  };
  list.requests.push(request);
  await storage.write(pathFor(caller.tenantId), JSON.stringify(list), etag);

  // Email NOIT. Best effort: the request is saved and visible in the app either way.
  let notified = false;
  try {
    notified = await (notifier ?? emailNoit)(request);
  } catch {
    notified = false;
  }
  if (notified) {
    try {
      const again = await readList(caller.tenantId);
      const saved = again.list.requests.find((r) => r.id === request.id);
      if (saved) {
        saved.notified = true;
        await storage.write(pathFor(caller.tenantId), JSON.stringify(again.list), again.etag);
      }
    } catch {
      // bookkeeping only
    }
    request.notified = true;
  }
  return { request, created: true };
}

export async function resolveRequest(
  tenantId: string,
  id: string,
  statusRaw: unknown,
  resolvedBy: string
): Promise<ModuleRequest> {
  if (statusRaw !== "provisioned" && statusRaw !== "declined" && statusRaw !== "pending") {
    throw new BadRequestError("Status must be provisioned, declined or pending.");
  }
  const { list, etag } = await readList(tenantId);
  const r = list.requests.find((x) => x.id === id);
  if (!r) throw new NotFoundError("That request no longer exists.");
  r.status = statusRaw;
  r.resolvedAt = statusRaw === "pending" ? null : new Date().toISOString();
  r.resolvedBy = statusRaw === "pending" ? null : resolvedBy;
  await storage.write(pathFor(tenantId), JSON.stringify(list), etag);
  return r;
}

/**
 * MODULE_REQUEST_NOTIFY app setting: {"from": "<NOIT mailbox>", "to": "<address>"}.
 * Sent as the KreweConnect app in the NOIT tenant, so the app needs Mail.Send
 * there. Unset, or any failure: returns false and the request still stands.
 */
async function emailNoit(r: ModuleRequest): Promise<boolean> {
  const raw = process.env.MODULE_REQUEST_NOTIFY;
  if (!raw) return false;
  let from = "";
  let to = "";
  try {
    const parsed = JSON.parse(raw);
    from = typeof parsed?.from === "string" ? parsed.from.trim() : "";
    to = typeof parsed?.to === "string" ? parsed.to.trim() : "";
  } catch {
    return false;
  }
  if (!from || !to) return false;
  const company = config.clientTenants.find((t) => t.id.toLowerCase() === r.tenantId)?.name ?? r.tenantId;
  const who = r.requestedByName ? `${r.requestedByName} (${r.requestedBy})` : r.requestedBy;
  const token = await getAppToken(config.mspTenantId);
  const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: `Module request: ${MODULES[r.module]} for ${company}`,
        body: {
          contentType: "Text",
          content: [
            `${who} at ${company} asked to purchase and provision ${MODULES[r.module]}.`,
            r.note ? `Their note: ${r.note}` : "They left no note.",
            "",
            "Work it in KreweSuite: https://krewesuite.noitgroup.com/app/settings",
          ].join("\n"),
        },
        toRecipients: [{ emailAddress: { address: to } }],
      },
      saveToSentItems: true,
    }),
  });
  return response.ok;
}
