/**
 * KreweBenchmark API client. Clients only ever ask "/krewebenchmark/me": the
 * backend answers for their own company, and only when NOIT invited them.
 * The rest is NOIT staff administration.
 */
import { apiSend } from "./graphService";

import type { Benchmark, BenchmarkInvite } from "./benchmarkModel";

export * from "./benchmarkModel";

export type BenchmarkMe =
  | { access: "msp" }
  | { access: "none" }
  | { access: "invited"; benchmark: Benchmark | null };

export interface BenchmarkClientStatus {
  tenantId: string;
  name: string;
  measuredOn: string | null;
  publishedAt: string | null;
  people: number | null;
  perPersonMonthly: number | null;
  invites: number;
  error?: boolean;
}

export async function fetchMyBenchmark(): Promise<BenchmarkMe> {
  return (await apiSend("/krewebenchmark/me")).json();
}

export async function fetchBenchmarkClients(): Promise<BenchmarkClientStatus[]> {
  return ((await (await apiSend("/krewebenchmark/clients")).json()) as { clients: BenchmarkClientStatus[] }).clients;
}

export async function fetchTenantBenchmark(tenantId: string): Promise<{ benchmark: Benchmark | null; invites: BenchmarkInvite[] }> {
  return (await apiSend(`/krewebenchmark/tenants/${encodeURIComponent(tenantId)}`)).json();
}

export async function publishBenchmark(tenantId: string, file: unknown): Promise<Benchmark> {
  const r = await apiSend(`/krewebenchmark/tenants/${encodeURIComponent(tenantId)}/benchmark`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(file),
  });
  return ((await r.json()) as { benchmark: Benchmark }).benchmark;
}

export async function withdrawBenchmark(tenantId: string): Promise<void> {
  await apiSend(`/krewebenchmark/tenants/${encodeURIComponent(tenantId)}/benchmark`, { method: "DELETE" });
}

export async function inviteToBenchmark(tenantId: string, email: string, name: string): Promise<BenchmarkInvite> {
  const r = await apiSend(`/krewebenchmark/tenants/${encodeURIComponent(tenantId)}/invites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, name }),
  });
  return ((await r.json()) as { invite: BenchmarkInvite }).invite;
}

export async function revokeBenchmarkInvite(tenantId: string, inviteId: string): Promise<void> {
  await apiSend(`/krewebenchmark/tenants/${encodeURIComponent(tenantId)}/invites/${encodeURIComponent(inviteId)}`, {
    method: "DELETE",
  });
}

