/**
 * What NOIT already knows about a person at a client company, so the KreweAIM
 * Advisor can tailor its suggestions and never suggest something their
 * computer will not run easily (Tammy, 2026-12-18).
 *
 * Read with the KreweConnect app's own consent in the person's tenant, about
 * the signed in person only:
 *   - job title and department                       (User.Read.All)
 *   - Microsoft licenses                              (User.Read.All)
 *   - the Intune devices assigned to them: system,
 *     model, memory, storage, processor              (DeviceManagementManagedDevices.ReadWrite.All)
 *   - notable software Intune found on those devices  (same permission)
 *
 * Device detail and found software come from Graph beta, the only place
 * Microsoft serves them (verified 2026-12-18: v1.0 returns 400 for
 * detectedApps). Every read is optional: whatever cannot be read is listed in
 * `gaps` and the advisor carries on without it.
 *
 * It never reads mail, files, chats or calendars, and it never records device
 * names, serial numbers or the full software list: only what bears on the AI
 * decision.
 */

import { getAppToken } from "./tokenService";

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

export interface KnownProfile {
  readAt: string;
  jobTitle: string | null;
  department: string | null;
  licenses: string[];
  microsoft365: boolean;
  desktopOffice: boolean;
  copilotLicense: boolean;
  devices: KnownDevice[];
  aiApps: string[];
  businessApps: string[];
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

// ─── Reading it ──────────────────────────────────────────────────

async function graph<T>(tenantId: string, version: "v1.0" | "beta", path: string): Promise<T> {
  const token = await getAppToken(tenantId);
  const res = await fetch(`${GRAPH}/${version}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIME_LIMIT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

const DEVICE_FIELDS =
  "operatingSystem,osVersion,model,manufacturer,physicalMemoryInBytes,totalStorageSpaceInBytes,freeStorageSpaceInBytes,processorArchitecture,lastSyncDateTime,deviceType";

/**
 * Everything NOIT can tell about this person, or null when nothing could be
 * read at all (for example, the app is not consented in their tenant).
 */
export async function readKnownProfile(tenantId: string, userId: string): Promise<KnownProfile | null> {
  const user = encodeURIComponent(userId);
  const gaps: string[] = [];
  const [person, licenses, devices] = await Promise.all([
    graph<{ jobTitle?: string; department?: string }>(tenantId, "v1.0", `/users/${user}?$select=jobTitle,department`).catch(() => {
      gaps.push("job title");
      return null;
    }),
    graph<{ value: Array<{ skuPartNumber?: string }> }>(tenantId, "v1.0", `/users/${user}/licenseDetails?$select=skuPartNumber`).catch(() => {
      gaps.push("licenses");
      return null;
    }),
    // $select on this list returns 400 (verified 2026-12-18), so the ids come back whole and detail is read per device.
    graph<{ value: RawDevice[] }>(tenantId, "v1.0", `/users/${user}/managedDevices`).catch(() => {
      gaps.push("devices");
      return null;
    }),
  ]);
  if (!person && !licenses && !devices) return null;

  const recent = (devices?.value ?? [])
    .filter((d) => d.id)
    .sort((a, b) => (b.lastSyncDateTime ?? "").localeCompare(a.lastSyncDateTime ?? ""))
    .slice(0, MAX_DEVICES);
  const detail = await Promise.all(
    recent.map(async (d) => {
      const id = encodeURIComponent(d.id!);
      const [full, apps] = await Promise.all([
        graph<RawDevice>(tenantId, "beta", `/deviceManagement/managedDevices/${id}?$select=${DEVICE_FIELDS}`).catch(() => null),
        graph<{ value: Array<{ displayName?: string }> }>(tenantId, "beta", `/deviceManagement/managedDevices/${id}/detectedApps?$select=displayName&$top=500`).catch(
          () => null
        ),
      ]);
      return { device: readDevice(full ?? d), apps: apps ? apps.value.map((a) => a.displayName ?? "") : null };
    })
  );
  if (recent.length && detail.some((d) => d.apps === null)) gaps.push("installed software");
  const lic = readLicenses((licenses?.value ?? []).map((l) => l.skuPartNumber ?? "").filter(Boolean));
  return {
    readAt: new Date().toISOString(),
    jobTitle: text(person?.jobTitle, 80),
    department: text(person?.department, 80),
    ...lic,
    devices: detail.map((d) => d.device),
    ...readApps(detail.flatMap((d) => d.apps ?? [])),
    gaps,
  };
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
  return lines.join("\n");
}
