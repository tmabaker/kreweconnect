/**
 * KreweBenchmark (the TrueCost calculator) storage and access rules.
 *
 * Two blobs per client tenant in the private "krewebenchmark" container:
 *
 *   benchmarks/{tenantId}.json  the published benchmark: per-role true cost,
 *     department and location rollups, company platforms, hardware kits. Made
 *     by noit-client-tools `tools/truecost/publish_benchmark.py` from the
 *     client's recalculated TrueCost workbook and uploaded by NOIT staff from
 *     the KreweBenchmark page. It names roles, never people.
 *   invites/{tenantId}.json     who at that client may open it.
 *
 * Access is by invitation only. NOIT staff (the MSP tenant) see every client.
 * A client user sees their own company's benchmark only when NOIT invited them
 * by sign-in address. Nothing about a client lives in this public repository.
 */

import { BlobServiceClient, type ContainerClient, RestError } from "@azure/storage-blob";
import { randomUUID } from "node:crypto";
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from "./http";
import type { CallerContext } from "./authMiddleware";

const CONTAINER = "krewebenchmark";
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A benchmark is a few hundred roles at most; anything bigger is not one. */
const MAX_BENCHMARK_BYTES = 2_000_000;
export const MAX_INVITES = 200;

// ─── Types ──────────────────────────────────────────────────────────

/** Where a number came from, shown behind an info button. */
export const INFO_BASES = ["contract", "invoice", "quote", "estimate", "measured", "budget", "list price"] as const;
export type InfoBasis = (typeof INFO_BASES)[number];

export interface BenchmarkInfo {
  basis: InfoBasis;
  /** Plain-language explanation of the figure. */
  detail: string;
  /** The document or system it was read from. */
  source: string | null;
  /** A KreweReview contract in the same tenant that backs the figure. */
  contractId: string | null;
  asOf: string | null;
}

export interface BenchmarkProduct {
  name: string;
  category: string;
  qty: number;
  monthly: number;
  info?: BenchmarkInfo;
}

export interface BenchmarkRole {
  role: string;
  department: string;
  title: string;
  people: number;
  softwareMonthly: number;
  supportHoursPerYear: number;
  supportMonthly: number;
  kit: string | null;
  kitUpfront: number;
  kitPriceComplete: boolean;
  trueCostMonthly: number;
  fullyLoadedMonthly: number;
  products: BenchmarkProduct[];
}

export interface BenchmarkGroup {
  name: string;
  people: number;
  monthly: number;
  perPersonMonthly: number;
  supportHours: number;
}

export interface Benchmark {
  version: 1;
  client: string;
  tenantId: string;
  measuredOn: string;
  currency: "USD";
  assumptions: {
    supportRate: number;
    hardwareLifeMonths: number;
    hardwareSalesTax: number;
    includeSupport: boolean;
    includePlatforms: boolean;
    includeHardware: boolean;
  };
  totals: { people: number; monthly: number; annual: number; perPersonMonthly: number; platformsPerPersonMonthly: number };
  costMix: Array<{ name: string; monthly: number; info?: BenchmarkInfo }>;
  roles: BenchmarkRole[];
  departments: BenchmarkGroup[];
  locations: BenchmarkGroup[];
  platforms: Array<{ name: string; annual: number | null; perPersonMonthly: number; pending: boolean; info?: BenchmarkInfo }>;
  /**
   * Company platform costs that grow with each added person (a per-user fee or
   * seat), already inside the platforms above. The calculator adds these for
   * new people instead of the full average share. It applies to a role whose
   * department or role name is listed; both lists empty = everyone.
   */
  seatCosts?: Array<{ name: string; monthly: number; departments: string[]; roles: string[]; info?: BenchmarkInfo }>;
  kits: Array<{ name: string; upfront: number; complete: boolean }>;
  /** Stamped by the server on upload. */
  publishedAt?: string;
  publishedBy?: string;
}

export interface Invite {
  id: string;
  email: string;
  name: string | null;
  invitedAt: string;
  invitedBy: string;
  /** First time the invited person opened their benchmark. */
  firstOpenedAt: string | null;
}

export interface InviteList {
  invites: Invite[];
}

// ─── Validation (the upload is checked field by field, never trusted) ───────

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function str(v: unknown, field: string, max = 300): string {
  if (!isStr(v)) throw new BadRequestError(`Benchmark field "${field}" must be text.`);
  if (v.length > max) throw new BadRequestError(`Benchmark field "${field}" is too long.`);
  return v;
}

function num(v: unknown, field: string): number {
  if (!isNum(v) || v < 0) throw new BadRequestError(`Benchmark field "${field}" must be a number of zero or more.`);
  return v;
}

function arr(v: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(v)) throw new BadRequestError(`Benchmark field "${field}" must be a list.`);
  if (v.length > max) throw new BadRequestError(`Benchmark field "${field}" has too many entries.`);
  return v;
}

const CONTRACT_ID_RE = /^[0-9a-f-]{36}$/i;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** An optional info note: only these fields survive, and the contract must be a KreweReview id. */
function info(v: any, field: string): { info?: BenchmarkInfo } {
  if (v == null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new BadRequestError(`Benchmark field "${field}" must be an object.`);
  if (!(INFO_BASES as readonly string[]).includes(v.basis)) {
    throw new BadRequestError(`Benchmark field "${field}.basis" must be one of: ${INFO_BASES.join(", ")}.`);
  }
  const contractId = v.contractId == null || v.contractId === "" ? null : str(v.contractId, `${field}.contractId`, 36);
  if (contractId && !CONTRACT_ID_RE.test(contractId)) throw new BadRequestError(`Benchmark field "${field}.contractId" is not a KreweReview id.`);
  const asOf = v.asOf == null || v.asOf === "" ? null : str(v.asOf, `${field}.asOf`, 10);
  if (asOf && !DATE_ONLY_RE.test(asOf)) throw new BadRequestError(`Benchmark field "${field}.asOf" must be a date (YYYY-MM-DD).`);
  return {
    info: {
      basis: v.basis,
      detail: str(v.detail, `${field}.detail`, 1200),
      source: v.source == null || v.source === "" ? null : str(v.source, `${field}.source`, 300),
      contractId: contractId ? contractId.toLowerCase() : null,
      asOf,
    },
  };
}

function group(g: any, field: string): BenchmarkGroup {
  return {
    name: str(g?.name, `${field}.name`),
    people: num(g?.people, `${field}.people`),
    monthly: num(g?.monthly, `${field}.monthly`),
    perPersonMonthly: num(g?.perPersonMonthly, `${field}.perPersonMonthly`),
    supportHours: num(g?.supportHours ?? 0, `${field}.supportHours`),
  };
}

/**
 * Check an uploaded benchmark and copy only the known fields, so nothing
 * unexpected (a people list, a cost or margin column) can ride along into
 * what clients see. The tenant in the file must be the tenant it is filed under.
 */
export function validateBenchmark(input: unknown, tenantId: string): Benchmark {
  const b = input as any;
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new BadRequestError("The benchmark file is not a JSON object.");
  if (b.version !== 1) throw new BadRequestError("Unsupported benchmark version. Re-run publish_benchmark.py.");
  if (!isStr(b.tenantId) || b.tenantId.toLowerCase() !== tenantId.toLowerCase()) {
    throw new BadRequestError("This benchmark was made for a different client tenant.");
  }
  if (!isStr(b.measuredOn) || !/^\d{4}-\d{2}-\d{2}$/.test(b.measuredOn)) {
    throw new BadRequestError('Benchmark field "measuredOn" must be a date (YYYY-MM-DD).');
  }
  const a = b.assumptions ?? {};
  const t = b.totals ?? {};
  const roles = arr(b.roles, "roles", 1000).map((r: any, i) => ({
    role: str(r?.role, `roles[${i}].role`),
    department: str(r?.department ?? "", `roles[${i}].department`),
    title: str(r?.title ?? "", `roles[${i}].title`),
    people: num(r?.people, `roles[${i}].people`),
    softwareMonthly: num(r?.softwareMonthly, `roles[${i}].softwareMonthly`),
    supportHoursPerYear: num(r?.supportHoursPerYear, `roles[${i}].supportHoursPerYear`),
    supportMonthly: num(r?.supportMonthly, `roles[${i}].supportMonthly`),
    kit: r?.kit == null ? null : str(r.kit, `roles[${i}].kit`),
    kitUpfront: num(r?.kitUpfront ?? 0, `roles[${i}].kitUpfront`),
    kitPriceComplete: r?.kitPriceComplete === true,
    trueCostMonthly: num(r?.trueCostMonthly, `roles[${i}].trueCostMonthly`),
    fullyLoadedMonthly: num(r?.fullyLoadedMonthly, `roles[${i}].fullyLoadedMonthly`),
    products: arr(r?.products ?? [], `roles[${i}].products`, 200).map((p: any, j) => ({
      name: str(p?.name, `roles[${i}].products[${j}].name`),
      category: str(p?.category ?? "Other", `roles[${i}].products[${j}].category`),
      qty: num(p?.qty, `roles[${i}].products[${j}].qty`),
      monthly: num(p?.monthly, `roles[${i}].products[${j}].monthly`),
      ...info(p?.info, `roles[${i}].products[${j}].info`),
    })),
  }));
  if (!roles.length) throw new BadRequestError("The benchmark has no roles.");
  return {
    version: 1,
    client: str(b.client ?? "", "client", 120),
    tenantId: tenantId.toLowerCase(),
    measuredOn: b.measuredOn,
    currency: "USD",
    assumptions: {
      supportRate: num(a.supportRate, "assumptions.supportRate"),
      hardwareLifeMonths: num(a.hardwareLifeMonths, "assumptions.hardwareLifeMonths") || 36,
      hardwareSalesTax: num(a.hardwareSalesTax ?? 0, "assumptions.hardwareSalesTax"),
      includeSupport: a.includeSupport !== false,
      includePlatforms: a.includePlatforms !== false,
      includeHardware: a.includeHardware === true,
    },
    totals: {
      people: num(t.people, "totals.people"),
      monthly: num(t.monthly, "totals.monthly"),
      annual: num(t.annual, "totals.annual"),
      perPersonMonthly: num(t.perPersonMonthly, "totals.perPersonMonthly"),
      platformsPerPersonMonthly: num(t.platformsPerPersonMonthly ?? 0, "totals.platformsPerPersonMonthly"),
    },
    costMix: arr(b.costMix ?? [], "costMix", 50).map((c: any, i) => ({
      name: str(c?.name, `costMix[${i}].name`),
      monthly: num(c?.monthly, `costMix[${i}].monthly`),
      ...info(c?.info, `costMix[${i}].info`),
    })),
    roles,
    departments: arr(b.departments ?? [], "departments", 500).map((g, i) => group(g, `departments[${i}]`)),
    locations: arr(b.locations ?? [], "locations", 500).map((g, i) => group(g, `locations[${i}]`)),
    platforms: arr(b.platforms ?? [], "platforms", 200).map((p: any, i) => ({
      name: str(p?.name, `platforms[${i}].name`),
      annual: p?.annual == null ? null : num(p.annual, `platforms[${i}].annual`),
      perPersonMonthly: num(p?.perPersonMonthly ?? 0, `platforms[${i}].perPersonMonthly`),
      pending: p?.pending === true,
      ...info(p?.info, `platforms[${i}].info`),
    })),
    seatCosts: arr(b.seatCosts ?? [], "seatCosts", 100).map((c: any, i) => ({
      name: str(c?.name, `seatCosts[${i}].name`),
      monthly: num(c?.monthly, `seatCosts[${i}].monthly`),
      departments: arr(c?.departments ?? [], `seatCosts[${i}].departments`, 50).map((d, j) => str(d, `seatCosts[${i}].departments[${j}]`, 120)),
      roles: arr(c?.roles ?? [], `seatCosts[${i}].roles`, 200).map((r, j) => str(r, `seatCosts[${i}].roles[${j}]`, 300)),
      ...info(c?.info, `seatCosts[${i}].info`),
    })),
    kits: arr(b.kits ?? [], "kits", 50).map((k: any, i) => ({
      name: str(k?.name, `kits[${i}].name`),
      upfront: num(k?.upfront ?? 0, `kits[${i}].upfront`),
      complete: k?.complete === true,
    })),
  };
}

export function normalizeEmail(raw: unknown): string {
  const email = isStr(raw) ? raw.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) throw new BadRequestError("Enter the person's work sign-in address.");
  return email;
}

/** The invite that admits this caller, if any. Matched on the sign-in name in their token. */
export function inviteFor(caller: CallerContext, list: InviteList): Invite | null {
  const upn = (caller.userPrincipalName || "").trim().toLowerCase();
  if (!upn) return null;
  return list.invites.find((i) => i.email === upn) ?? null;
}

// ─── Storage ────────────────────────────────────────────────────────

/** The few blob operations this module needs; swapped for an in-memory store in tests. */
export interface BenchmarkStorage {
  read(path: string): Promise<{ text: string; etag: string } | null>;
  /** etag null = must not exist yet; undefined = unconditional. Throws ConflictError on a lost race. */
  write(path: string, text: string, etag?: string | null): Promise<void>;
  remove(path: string): Promise<boolean>;
}

let containerPromise: Promise<ContainerClient> | null = null;

function connection(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.KREWEBENCHMARK_STORAGE_CONNECTION || env.KREWEAIM_STORAGE_CONNECTION || env.CONTRACTS_STORAGE_CONNECTION;
}

async function container(): Promise<ContainerClient> {
  const conn = connection();
  if (!conn) throw new ServiceUnavailableError("KreweBenchmark storage is not configured.");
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

const blobStorage: BenchmarkStorage = {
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
        throw new ConflictError("The invite list changed in another window. Reload and try again.");
      }
      throw err;
    }
  },
  async remove(path) {
    const res = await (await container()).getBlockBlobClient(path).deleteIfExists();
    return res.succeeded;
  },
};

let storage: BenchmarkStorage = blobStorage;

/** Tests only: run against an in-memory store. */
export function setBenchmarkStorage(s: BenchmarkStorage | null): void {
  storage = s ?? blobStorage;
}

function tenantKey(tenantId: string): string {
  if (!GUID_RE.test(tenantId)) throw new NotFoundError("Unknown tenant.");
  return tenantId.toLowerCase();
}

const benchmarkPath = (tenantId: string) => `benchmarks/${tenantKey(tenantId)}.json`;
const invitesPath = (tenantId: string) => `invites/${tenantKey(tenantId)}.json`;

export async function readBenchmark(tenantId: string): Promise<Benchmark | null> {
  const found = await storage.read(benchmarkPath(tenantId));
  return found ? (JSON.parse(found.text) as Benchmark) : null;
}

export async function writeBenchmark(tenantId: string, input: unknown, publishedBy: string): Promise<Benchmark> {
  const text = JSON.stringify(input ?? null);
  if (text.length > MAX_BENCHMARK_BYTES) throw new BadRequestError("The benchmark file is too large.");
  const benchmark: Benchmark = {
    ...validateBenchmark(input, tenantId),
    publishedAt: new Date().toISOString(),
    publishedBy,
  };
  await storage.write(benchmarkPath(tenantId), JSON.stringify(benchmark));
  return benchmark;
}

export async function removeBenchmark(tenantId: string): Promise<boolean> {
  return storage.remove(benchmarkPath(tenantId));
}

export async function readInvites(tenantId: string): Promise<{ list: InviteList; etag: string | null }> {
  const found = await storage.read(invitesPath(tenantId));
  if (!found) return { list: { invites: [] }, etag: null };
  const parsed = JSON.parse(found.text) as InviteList;
  return { list: { invites: Array.isArray(parsed?.invites) ? parsed.invites : [] }, etag: found.etag };
}

async function writeInvites(tenantId: string, list: InviteList, etag: string | null): Promise<void> {
  await storage.write(invitesPath(tenantId), JSON.stringify(list), etag);
}

export async function addInvite(tenantId: string, emailRaw: unknown, nameRaw: unknown, invitedBy: string): Promise<Invite> {
  const email = normalizeEmail(emailRaw);
  const name = isStr(nameRaw) && nameRaw.trim() ? nameRaw.trim().slice(0, 120) : null;
  const { list, etag } = await readInvites(tenantId);
  const existing = list.invites.find((i) => i.email === email);
  if (existing) return existing;
  if (list.invites.length >= MAX_INVITES) throw new BadRequestError(`A client can have at most ${MAX_INVITES} invites.`);
  const invite: Invite = { id: randomUUID(), email, name, invitedAt: new Date().toISOString(), invitedBy, firstOpenedAt: null };
  list.invites.push(invite);
  await writeInvites(tenantId, list, etag);
  return invite;
}

export async function removeInvite(tenantId: string, inviteId: string): Promise<void> {
  const { list, etag } = await readInvites(tenantId);
  const next = list.invites.filter((i) => i.id !== inviteId);
  if (next.length === list.invites.length) throw new NotFoundError("That invite no longer exists.");
  await writeInvites(tenantId, { invites: next }, etag);
}

/** Note the first time an invited person opens their benchmark. Best effort: a lost race is fine. */
export async function markOpened(tenantId: string, inviteId: string): Promise<void> {
  try {
    const { list, etag } = await readInvites(tenantId);
    const invite = list.invites.find((i) => i.id === inviteId);
    if (!invite || invite.firstOpenedAt) return;
    invite.firstOpenedAt = new Date().toISOString();
    await writeInvites(tenantId, list, etag);
  } catch {
    // never block a read on bookkeeping
  }
}
