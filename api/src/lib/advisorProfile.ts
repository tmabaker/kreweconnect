/**
 * What NOIT already knows about a person at a client company, so the KreweAIM
 * Advisor can tailor its suggestions and never suggest something their
 * computer will not run easily (Tammy, 2026-12-18).
 *
 * About the signed in person only:
 *   - job title, department and Microsoft licenses
 *   - the Intune devices assigned to them: system, model, memory, storage, processor
 *   - notable software Intune found on those devices
 *   - how much email they send, receive and read (30 day usage report)
 *   - who they email: a 10 day message trace, kept only as counts, the share
 *     that goes outside the company and the outside domains they write to most
 *   - how much they work in SharePoint and OneDrive files (30 day usage reports)
 *
 * Read through CIPP when it is set up (lib/cippClient.ts), which reaches every
 * client tenant, falling back to the KreweConnect app's own consent. The usage
 * reports and the message trace come only through CIPP: the KreweConnect app
 * holds no Reports or Exchange rights. Device detail and found software come
 * from Graph beta, the only place Microsoft serves them (verified 2026-12-18:
 * v1.0 answers 400 for detectedApps). OneDrive shortcuts themselves cannot be
 * listed: CIPP blocks folder listings because they carry download links, so
 * SharePoint file activity stands in for them.
 *
 * Every read is optional: whatever cannot be read is listed in `gaps` and the
 * advisor carries on. Mail bodies, subjects, file names, device names and
 * serial numbers are never read or kept.
 */

import { getAppToken } from "./tokenService";
import { cippExo, cippGraph, cippTenant, type CippTenant } from "./cippClient";

const GRAPH = "https://graph.microsoft.com";
const TIME_LIMIT_MS = 8000;
const MAX_DEVICES = 3;

export interface KnownDevice {
  kind: "computer" | "phone" | "tablet";
  os: string;
  /** "Windows 11", "Windows 10", "macOS 15" and so on, when it can be told. */
  release: string | null;
  manufacturer: string | null;
  model: string | null;
  memoryGb: number | null;
  storageGb: number | null;
  freeGb: number | null;
  arch: string | null;
  lastSeen: string | null;
}

export interface EmailActivity {
  /** Last 30 days. */
  sent: number;
  received: number;
  read: number;
}

export interface Correspondents {
  /** Messages sent in the last 10 days. */
  messages: number;
  /** Of the people written to, the share outside the company (0 to 100). */
  externalShare: number;
  /** Outside domains written to most, with message counts. Never full addresses. */
  topDomains: Array<{ domain: string; messages: number }>;
}

export interface FileActivity {
  /** Last 30 days. */
  sharePointFiles: number;
  oneDriveFiles: number;
  syncedFiles: number;
  sharedExternally: number;
}

export interface KnownProfile {
  readAt: string;
  /** Where it was read: CIPP (every client tenant) or the KreweConnect app. */
  source: "cipp" | "app";
  jobTitle: string | null;
  department: string | null;
  licenses: string[];
  microsoft365: boolean;
  desktopOffice: boolean;
  copilotLicense: boolean;
  devices: KnownDevice[];
  aiApps: string[];
  businessApps: string[];
  email: EmailActivity | null;
  correspondents: Correspondents | null;
  files: FileActivity | null;
  gaps: string[];
}

// ─── Licenses ────────────────────────────────────────────────────

/** Friendly names for the Microsoft SKUs NOIT clients hold. Others are left out, not guessed. */
const SKUS: Record<string, { name: string; m365?: true; desktop?: true; copilot?: true }> = {
  O365_BUSINESS_ESSENTIALS: { name: "Microsoft 365 Business Basic", m365: true },
  O365_BUSINESS_PREMIUM: { name: "Microsoft 365 Business Standard", m365: true, desktop: true },
  SPB: { name: "Microsoft 365 Business Premium", m365: true, desktop: true },
  O365_BUSINESS: { name: "Microsoft 365 Apps for business", m365: true, desktop: true },
  OFFICESUBSCRIPTION: { name: "Microsoft 365 Apps for enterprise", m365: true, desktop: true },
  STANDARDPACK: { name: "Office 365 E1", m365: true },
  ENTERPRISEPACK: { name: "Office 365 E3", m365: true, desktop: true },
  ENTERPRISEPREMIUM: { name: "Office 365 E5", m365: true, desktop: true },
  SPE_E3: { name: "Microsoft 365 E3", m365: true, desktop: true },
  SPE_E5: { name: "Microsoft 365 E5", m365: true, desktop: true },
  SPE_F1: { name: "Microsoft 365 F3", m365: true },
  M365_F1: { name: "Microsoft 365 F1", m365: true },
  DESKLESSPACK: { name: "Office 365 F3", m365: true },
  EXCHANGESTANDARD: { name: "Exchange Online Plan 1", m365: true },
  EXCHANGEENTERPRISE: { name: "Exchange Online Plan 2", m365: true },
  Microsoft_365_Copilot: { name: "Microsoft 365 Copilot", copilot: true },
  Microsoft_Copilot_for_Microsoft_365: { name: "Microsoft 365 Copilot", copilot: true },
  M365_COPILOT: { name: "Microsoft 365 Copilot", copilot: true },
};

export function readLicenses(skus: string[]) {
  const known = skus.map((s) => SKUS[s] ?? SKUS[Object.keys(SKUS).find((k) => k.toLowerCase() === s.toLowerCase()) ?? ""]).filter(Boolean);
  return {
    licenses: [...new Set(known.map((k) => k.name))],
    microsoft365: known.some((k) => k.m365),
    desktopOffice: known.some((k) => k.desktop),
    copilotLicense: known.some((k) => k.copilot) || skus.some((s) => /copilot/i.test(s) && !/studio|github/i.test(s)),
  };
}

// ─── Devices ─────────────────────────────────────────────────────

interface RawDevice {
  id?: string;
  operatingSystem?: string;
  osVersion?: string;
  model?: string;
  manufacturer?: string;
  physicalMemoryInBytes?: number;
  totalStorageSpaceInBytes?: number;
  freeStorageSpaceInBytes?: number;
  processorArchitecture?: string;
  lastSyncDateTime?: string;
  deviceType?: string;
}

const gb = (bytes: number | undefined) => (typeof bytes === "number" && bytes > 0 ? Math.round(bytes / 1024 ** 3) : null);
const text = (v: unknown, n = 60) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

export function readDevice(d: RawDevice): KnownDevice {
  const os = text(d.operatingSystem, 30) ?? "Unknown";
  const version = d.osVersion ?? "";
  let release: string | null = null;
  if (/windows/i.test(os)) {
    const build = Number(version.split(".")[2]);
    release = Number.isFinite(build) && build > 0 ? (build >= 22000 ? "Windows 11" : "Windows 10") : "Windows";
  } else if (/mac/i.test(os)) {
    release = `macOS ${version.split(".")[0] || ""}`.trim();
  } else if (/ios|ipados|android/i.test(os)) {
    release = `${os} ${version.split(".")[0] || ""}`.trim();
  }
  const tablet = /ipad/i.test(`${os} ${d.model ?? ""} ${d.deviceType ?? ""}`) || /tablet/i.test(d.deviceType ?? "");
  const kind: KnownDevice["kind"] = /ios|ipados|android/i.test(os) ? (tablet ? "tablet" : "phone") : "computer";
  const arch = (d.processorArchitecture ?? "").toLowerCase();
  return {
    kind,
    os,
    release,
    manufacturer: text(d.manufacturer, 40),
    model: text(d.model, 60),
    memoryGb: gb(d.physicalMemoryInBytes),
    storageGb: gb(d.totalStorageSpaceInBytes),
    freeGb: gb(d.freeStorageSpaceInBytes),
    arch: arch && arch !== "unknown" ? (arch === "arm64" ? "ARM64" : arch) : null,
    lastSeen: text(d.lastSyncDateTime, 30),
  };
}

// ─── Software ────────────────────────────────────────────────────

/** AI tools already on the machine: these change the advice (sign in with a business account). */
const AI_APPS: Array<[RegExp, string]> = [
  [/chatgpt|openai/i, "ChatGPT"],
  [/^claude\b|anthropic/i, "Claude"],
  [/^microsoft\.copilot$|^copilot$|microsoft 365 copilot|^microsoft copilot/i, "Microsoft Copilot"],
  [/ollama/i, "Ollama"],
  [/lm ?studio/i, "LM Studio"],
  [/perplexity/i, "Perplexity"],
  [/grok/i, "Grok"],
  [/gemini/i, "Google Gemini"],
];

/** Well known business software that tells the advisor where the work happens. */
const BUSINESS_APPS: Array<[RegExp, string]> = [
  [/microsoft 365 apps|microsoft office (professional|standard|home|365)|^microsoft 365 -/i, "Microsoft 365 desktop apps"],
  [/^(ms)?teams$|microsoft teams/i, "Microsoft Teams"],
  [/onedrive/i, "OneDrive"],
  [/adobe acrobat/i, "Adobe Acrobat"],
  [/creative cloud|photoshop|illustrator|indesign/i, "Adobe Creative Cloud"],
  [/quickbooks/i, "QuickBooks"],
  [/\bsage\b/i, "Sage"],
  [/autocad|revit|autodesk/i, "Autodesk"],
  [/power bi/i, "Power BI Desktop"],
  [/tableau/i, "Tableau"],
  [/visual studio code|^code$/i, "Visual Studio Code"],
  [/^python\b/i, "Python"],
  [/google chrome/i, "Google Chrome"],
  [/^zoom\b|zoom workplace/i, "Zoom"],
  [/^slack\b/i, "Slack"],
  [/softpro/i, "SoftPro"],
  [/ramquest/i, "RamQuest"],
  [/dentrix/i, "Dentrix"],
  [/eaglesoft/i, "Eaglesoft"],
  [/\bclio\b/i, "Clio"],
  [/docusign/i, "DocuSign"],
  [/salesforce/i, "Salesforce"],
];

export function readApps(names: string[]): { aiApps: string[]; businessApps: string[] } {
  const pick = (rules: Array<[RegExp, string]>) => [...new Set(names.flatMap((n) => rules.filter(([re]) => re.test(n)).map(([, label]) => label)))];
  return { aiApps: pick(AI_APPS), businessApps: pick(BUSINESS_APPS) };
}

// ─── Activity ────────────────────────────────────────────────────

const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
const domainOf = (address: unknown) => (typeof address === "string" && address.includes("@") ? address.split("@").pop()!.trim().toLowerCase() : "");

/** The person's row in a usage report, or null when reports conceal names (an admin setting) or they are not listed. */
export function reportRow(rows: Array<Record<string, unknown>>, upn: string): Record<string, unknown> | null {
  const want = upn.toLowerCase();
  return rows.find((r) => String(r.userPrincipalName ?? "").toLowerCase() === want) ?? null;
}

export function readEmailActivity(row: Record<string, unknown> | null): EmailActivity | null {
  return row ? { sent: num(row.sendCount), received: num(row.receiveCount), read: num(row.readCount) } : null;
}

export function readFileActivity(sharePoint: Record<string, unknown> | null, oneDrive: Record<string, unknown> | null): FileActivity | null {
  if (!sharePoint && !oneDrive) return null;
  return {
    sharePointFiles: num(sharePoint?.viewedOrEditedFileCount),
    oneDriveFiles: num(oneDrive?.viewedOrEditedFileCount),
    syncedFiles: num(sharePoint?.syncedFileCount) + num(oneDrive?.syncedFileCount),
    sharedExternally: num(sharePoint?.sharedExternallyFileCount) + num(oneDrive?.sharedExternallyFileCount),
  };
}

/**
 * Who they write to, from message trace rows: one row per recipient per
 * message. Only recipient domains are looked at; subjects and addresses are
 * dropped here and never stored.
 */
export function readCorrespondents(rows: Array<Record<string, unknown>>, companyDomains: string[]): Correspondents | null {
  if (!rows.length) return null;
  const own = new Set(companyDomains.map((d) => d.toLowerCase()));
  const messages = new Set<string>();
  const perDomain = new Map<string, Set<string>>();
  let recipients = 0;
  let external = 0;
  for (const r of rows) {
    const id = String(r.MessageId ?? r.MessageTraceId ?? "");
    const domain = domainOf(r.RecipientAddress);
    if (!domain) continue;
    messages.add(id);
    recipients++;
    if (own.has(domain)) continue;
    external++;
    if (!perDomain.has(domain)) perDomain.set(domain, new Set());
    perDomain.get(domain)!.add(id);
  }
  if (!recipients) return null;
  const topDomains = [...perDomain.entries()]
    .map(([domain, ids]) => ({ domain, messages: ids.size }))
    .sort((a, b) => b.messages - a.messages || a.domain.localeCompare(b.domain))
    .slice(0, 5);
  return { messages: messages.size, externalShare: Math.round((external / recipients) * 100), topDomains };
}

// ─── Reading it ──────────────────────────────────────────────────

type Rows = Array<Record<string, unknown>>;

/** Where Graph reads go: through CIPP, or straight to Graph as the KreweConnect app. */
interface Source {
  kind: "cipp" | "app";
  list(version: "v1.0" | "beta", path: string, query?: Record<string, string>): Promise<Rows>;
}

function appSource(tenantId: string): Source {
  return {
    kind: "app",
    async list(version, path, query = {}) {
      const token = await getAppToken(tenantId);
      const qs = new URLSearchParams(query).toString();
      const res = await fetch(`${GRAPH}/${version}${path}${qs ? `?${qs}` : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIME_LIMIT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { value?: Rows } & Record<string, unknown>;
      return Array.isArray(body.value) ? body.value : [body];
    },
  };
}

function cippSource(tenant: CippTenant): Source {
  return { kind: "cipp", list: (version, path, query) => cippGraph(tenant.id, version, path.replace(/^\//, ""), query) };
}

/** Usage reports list every person in the tenant, so they are read once per tenant every half hour. */
const reportCache = new Map<string, { at: number; rows: Promise<Rows> }>();
function report(source: Source, tenantId: string, name: string): Promise<Rows> {
  const key = `${tenantId}|${name}`;
  const hit = reportCache.get(key);
  if (hit && Date.now() - hit.at < 1_800_000) return hit.rows;
  const rows = source.list("beta", `/reports/${name}(period='D30')`, { $format: "application/json" });
  reportCache.set(key, { at: Date.now(), rows });
  rows.catch(() => reportCache.delete(key));
  return rows;
}

/** Test hook. */
export function resetProfileCache(): void {
  reportCache.clear();
}

const DEVICE_FIELDS =
  "operatingSystem,osVersion,model,manufacturer,physicalMemoryInBytes,totalStorageSpaceInBytes,freeStorageSpaceInBytes,processorArchitecture,lastSyncDateTime,deviceType";

async function readWith(source: Source, tenantId: string, userId: string, tenant: CippTenant | null): Promise<KnownProfile | null> {
  const user = encodeURIComponent(userId);
  const gaps: string[] = [];
  const miss = (what: string) => () => {
    gaps.push(what);
    return null;
  };
  const [person, licenses, devices] = await Promise.all([
    source.list("v1.0", `/users/${user}`, { $select: "jobTitle,department,userPrincipalName" }).then((r) => r[0] ?? null).catch(miss("job title")),
    source.list("v1.0", `/users/${user}/licenseDetails`).catch(miss("licenses")),
    // $select on this list returns 400 (verified 2026-12-18), so the ids come back whole and detail is read per device.
    source.list("v1.0", `/users/${user}/managedDevices`).catch(miss("devices")),
  ]);
  if (!person && !licenses && !devices) return null;

  const recent = ((devices ?? []) as RawDevice[])
    .filter((d) => d.id)
    .sort((a, b) => (b.lastSyncDateTime ?? "").localeCompare(a.lastSyncDateTime ?? ""))
    .slice(0, MAX_DEVICES);
  const upn = String(person?.userPrincipalName ?? "");
  const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
  const [detail, email, sharePoint, oneDrive, correspondents] = await Promise.all([
    Promise.all(
      recent.map(async (d) => {
        const id = encodeURIComponent(d.id!);
        const [full, apps] = await Promise.all([
          source.list("beta", `/deviceManagement/managedDevices/${id}`, { $select: DEVICE_FIELDS }).then((r) => (r[0] as RawDevice) ?? null).catch(() => null),
          source.list("beta", `/deviceManagement/managedDevices/${id}/detectedApps`, { $select: "displayName", $top: "500" }).catch(() => null),
        ]);
        return { device: readDevice(full ?? d), apps: apps ? apps.map((a) => String(a.displayName ?? "")) : null };
      })
    ),
    // Usage reports and the message trace need rights only CIPP holds.
    source.kind === "cipp" && upn ? report(source, tenantId, "getEmailActivityUserDetail").then((r) => readEmailActivity(reportRow(r, upn))).catch(() => null) : null,
    source.kind === "cipp" && upn ? report(source, tenantId, "getSharePointActivityUserDetail").then((r) => reportRow(r, upn)).catch(() => null) : null,
    source.kind === "cipp" && upn ? report(source, tenantId, "getOneDriveActivityUserDetail").then((r) => reportRow(r, upn)).catch(() => null) : null,
    source.kind === "cipp" && upn && tenant
      ? Promise.all([
          cippExo(tenant.domain || tenant.id, "Get-MessageTraceV2", {
            SenderAddress: upn,
            StartDate: tenDaysAgo.toISOString(),
            EndDate: new Date().toISOString(),
            ResultSize: 5000,
          }),
          source.list("v1.0", "/domains", { $select: "id" }),
        ])
          .then(([trace, domains]) => readCorrespondents(trace, [...domains.map((d) => String(d.id ?? "")), upn.split("@")[1] ?? ""]))
          .catch(() => null)
      : null,
  ]);
  if (recent.length && detail.some((d) => d.apps === null)) gaps.push("installed software");
  if (!email) gaps.push("email activity");
  if (!correspondents) gaps.push("who they email");
  if (!sharePoint && !oneDrive) gaps.push("file activity");
  const lic = readLicenses((licenses ?? []).map((l) => String(l.skuPartNumber ?? "")).filter(Boolean));
  return {
    readAt: new Date().toISOString(),
    source: source.kind,
    jobTitle: text(person?.jobTitle, 80),
    department: text(person?.department, 80),
    ...lic,
    devices: detail.map((d) => d.device),
    ...readApps(detail.flatMap((d) => d.apps ?? [])),
    email,
    correspondents,
    files: readFileActivity(sharePoint, oneDrive),
    gaps,
  };
}

/**
 * Everything NOIT can tell about this person, or null when nothing could be
 * read at all. CIPP first for any tenant it manages; the KreweConnect app for
 * NOIT's own tenant, or when CIPP is not set up or cannot answer.
 */
export async function readKnownProfile(tenantId: string, userId: string): Promise<KnownProfile | null> {
  const tenant = await cippTenant(tenantId).catch(() => null);
  if (tenant) {
    const viaCipp = await readWith(cippSource(tenant), tenantId, userId, tenant).catch(() => null);
    if (viaCipp) return viaCipp;
  }
  return readWith(appSource(tenantId), tenantId, userId, null).catch(() => null);
}

/** The profile in plain lines for the advisor model: no names, no device names, no ids. */
export function describeProfile(p: KnownProfile): string {
  const lines: string[] = [];
  if (p.jobTitle) lines.push(`Job title: ${p.jobTitle}${p.department ? `, ${p.department}` : ""}`);
  if (p.licenses.length) lines.push(`Microsoft licenses: ${p.licenses.join(", ")}${p.microsoft365 && !p.desktopOffice ? " (web and mobile Office only, no desktop apps)" : ""}`);
  for (const d of p.devices) {
    const parts = [d.release ?? d.os, [d.manufacturer, d.model].filter(Boolean).join(" "), d.memoryGb ? `${d.memoryGb} GB memory` : "", d.freeGb !== null && d.storageGb ? `${d.freeGb} of ${d.storageGb} GB storage free` : "", d.arch ? `${d.arch} processor` : ""];
    lines.push(`Their ${d.kind}: ${parts.filter(Boolean).join(", ")}`);
  }
  if (p.aiApps.length) lines.push(`AI apps already installed: ${p.aiApps.join(", ")}`);
  if (p.businessApps.length) lines.push(`Notable software installed: ${p.businessApps.join(", ")}`);
  if (p.email) lines.push(`Email, last 30 days: ${p.email.sent} sent, ${p.email.received} received, ${p.email.read} read`);
  if (p.correspondents) lines.push(`Of the people they emailed in the last 10 days, ${p.correspondents.externalShare}% were outside the company`);
  if (p.files) lines.push(`Files, last 30 days: ${p.files.sharePointFiles} SharePoint files and ${p.files.oneDriveFiles} OneDrive files viewed or edited, ${p.files.syncedFiles} synced to their computer`);
  return lines.join("\n");
}
