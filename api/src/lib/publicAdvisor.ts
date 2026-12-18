/**
 * The public KreweAIM Advisor: "Find the right AI" for people who are not NOIT
 * clients yet, as a way to introduce NOIT Group to businesses that want AI
 * (Tammy, 2026-12-18). They answer the same generic questions; NOIT knows
 * nothing about their systems, so nothing is looked up.
 *
 * No sign in, so:
 *   - a session belongs to whoever holds its random key (returned once, kept
 *     in the browser tab); only a hash of the key is stored;
 *   - every visitor and the whole site have daily limits, counted in small
 *     blobs under advisor-limits/{day}/ (only hashes, never an address);
 *   - KREWEAIM_PUBLIC_ADVISOR=off turns the API off; the page then still
 *     runs the questionnaire, which needs no server.
 */

import { createHash, randomBytes } from "node:crypto";
import type { HttpRequest } from "@azure/functions";
import { RestError } from "@azure/storage-blob";
import { BadRequestError, NotFoundError, ServiceUnavailableError, TooManyRequestsError } from "./http";
import { container, read } from "./kreweaimLearner";
import { PUBLIC_TENANT, type AdvisorLead, type SessionOwner } from "./kreweaimAdvisor";
import { redactSecrets } from "./secretGuard";

export const PUBLIC_LIMITS = {
  /** Sessions one visitor can start in a day. */
  start: 20,
  /** Typed questions one visitor can ask in a day, across sessions. */
  ask: 25,
  /** Contact forms one visitor can send in a day. */
  lead: 5,
};

/** Typed questions answered for the whole public site in a day, so cost has a ceiling. */
export function dailyQuestionCap(): number {
  const n = Number(process.env.KREWEAIM_PUBLIC_DAILY_QUESTIONS);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 150;
}

export function publicAdvisorOn(): boolean {
  return (process.env.KREWEAIM_PUBLIC_ADVISOR ?? "on").trim().toLowerCase() !== "off";
}

export function requirePublicAdvisor(): void {
  if (!publicAdvisorOn()) throw new ServiceUnavailableError("The advisor's typed questions are switched off right now. The questions above still work.");
}

// ─── Who is asking ───────────────────────────────────────────────

const KEY_RE = /^[0-9a-f]{48}$/;
export const KEY_HEADER = "x-advisor-key";

export const newVisitorKey = () => randomBytes(24).toString("hex");
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

/** The owner of a public session: whoever holds its key. Only the hash is ever stored. */
export function publicOwner(key: string): SessionOwner {
  if (!KEY_RE.test(key)) throw new NotFoundError("Unknown session.");
  return { tenantId: PUBLIC_TENANT, userId: sha(`kreweaim-advisor|${key}`), upn: "" };
}

export function ownerFromRequest(request: HttpRequest): SessionOwner {
  return publicOwner((request.headers.get(KEY_HEADER) ?? "").trim().toLowerCase());
}

/** The caller's address as Static Web Apps passes it on. Used only to count, as a daily hash. */
export function clientAddress(request: HttpRequest): string {
  const raw =
    request.headers.get("x-azure-clientip") ||
    (request.headers.get("x-forwarded-for") ?? "").split(",")[0] ||
    request.headers.get("x-client-ip") ||
    "unknown";
  const ip = raw.trim();
  // "1.2.3.4:5678" carries a port; IPv6 addresses carry colons of their own.
  return /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip) ? ip.split(":")[0] : ip.toLowerCase();
}

// ─── Daily limits ────────────────────────────────────────────────

const today = (now = new Date()) => now.toISOString().slice(0, 10).replace(/-/g, "");

async function bump(path: string, limit: number): Promise<boolean> {
  const blob = (await container()).getBlockBlobClient(path);
  for (let attempt = 0; attempt < 5; attempt++) {
    const found = await read<{ n: number }>(path);
    const n = found?.value.n ?? 0;
    if (n >= limit) return false;
    const body = JSON.stringify({ n: n + 1 });
    try {
      await blob.upload(body, Buffer.byteLength(body), {
        blobHTTPHeaders: { blobContentType: "application/json" },
        conditions: found ? { ifMatch: found.etag } : { ifNoneMatch: "*" },
      });
      return true;
    } catch (err) {
      if (err instanceof RestError && (err.statusCode === 412 || err.statusCode === 409)) continue;
      throw err;
    }
  }
  return false;
}

/**
 * Count one use against the visitor's limit, and for questions also against
 * the site's daily ceiling. Throws a friendly 429 once either is reached.
 */
export async function spend(kind: keyof typeof PUBLIC_LIMITS, request: HttpRequest, now = new Date()): Promise<void> {
  const day = today(now);
  const visitor = sha(`${day}|${clientAddress(request)}|kreweaim-advisor`).slice(0, 32);
  if (!(await bump(`advisor-limits/${day}/${kind}-${visitor}.json`, PUBLIC_LIMITS[kind]))) {
    throw new TooManyRequestsError(
      kind === "lead"
        ? "We already have your details. NOIT Group will be in touch."
        : "You have reached today's limit for the advisor. Come back tomorrow, or leave your details and NOIT Group will reach out."
    );
  }
  if (kind === "ask" && !(await bump(`advisor-limits/${day}/ask-all.json`, dailyQuestionCap()))) {
    throw new TooManyRequestsError("The advisor has answered all the questions it can today. Leave your details and NOIT Group will answer yours personally.");
  }
}

// ─── Contact details ─────────────────────────────────────────────

const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
export const COMPANY_SIZES = ["1 to 10", "11 to 50", "51 to 200", "More than 200"];

const field = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** A prospect's contact form: checked, trimmed, and cleaned of anything that looks like a password or key. */
export function cleanLead(raw: Record<string, unknown>, now = new Date()): AdvisorLead {
  if (raw.consent !== true) throw new BadRequestError("Tick the box so NOIT Group may contact you.");
  const name = field(raw.name, 80);
  const company = field(raw.company, 120);
  const email = field(raw.email, 160).toLowerCase();
  if (!name) throw new BadRequestError("Add your name.");
  if (!company) throw new BadRequestError("Add your company.");
  if (!EMAIL_RE.test(email)) throw new BadRequestError("Add an email address NOIT Group can reach you at.");
  const phone = field(raw.phone, 40);
  if (phone && !/^[+()\d .-]{7,40}$/.test(phone)) throw new BadRequestError("Check the phone number.");
  const size = field(raw.size, 20);
  const message = typeof raw.message === "string" ? redactSecrets(raw.message.trim().slice(0, 1000)).text : "";
  return {
    name,
    company,
    email,
    phone: phone || null,
    size: COMPANY_SIZES.includes(size) ? size : null,
    message: message || null,
    at: now.toISOString(),
  };
}

/** The hidden form field people never see. Anything typed into it came from a bot. */
export const isBot = (body: Record<string, unknown>) => typeof body.website === "string" && body.website.trim() !== "";
