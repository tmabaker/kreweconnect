/**
 * Spots passwords, keys, sign-in tokens, one-time codes and a few personal
 * identifiers in typed text, so the advisor can stop them before they are
 * sent, stored or shown to an AI model (Tammy, 2026-12-18).
 *
 * The same rules run in the API (api/src/lib/secretGuard.ts). The browser
 * check warns the person before anything leaves the page; the server check is
 * the one that counts, because a browser check can be skipped.
 *
 * Keep this file and the API copy identical apart from this header.
 */

export type SecretKind =
  | "private_key"
  | "access_key"
  | "token"
  | "connection_string"
  | "password"
  | "one_time_code"
  | "card_number"
  | "ssn";

export const SECRET_LABELS: Record<SecretKind, string> = {
  private_key: "a private key",
  access_key: "an access key or API key",
  token: "a sign in token",
  connection_string: "a connection string or a link with a password in it",
  password: "a password",
  one_time_code: "a one time code",
  card_number: "a card number",
  ssn: "a Social Security number",
};

export const REMOVED = "[removed]";

interface Rule {
  kind: SecretKind;
  re: RegExp;
  /** Which capture group holds the secret itself; the whole match when absent. */
  group?: number;
  check?: (value: string) => boolean;
}

const LABEL_WORDS =
  "password|passwd|pwd|passcode|passphrase|api[ _-]?key|secret[ _-]?key|client[ _-]?secret|secret|access[ _-]?key|access[ _-]?token|auth[ _-]?token|bearer|token";

const RULES: Rule[] = [
  { kind: "private_key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g },
  // AWS, OpenAI, Anthropic, GitHub, Slack, Google, Stripe and Azure key shapes.
  { kind: "access_key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "access_key", re: /\bsk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  { kind: "access_key", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { kind: "access_key", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: "access_key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "access_key", re: /\b[rs]k_(?:live|test)_[0-9A-Za-z]{16,}/g },
  { kind: "access_key", re: /[A-Za-z0-9_.-]{3}[0-9]Q~[A-Za-z0-9_.~-]{30,}/g },
  { kind: "token", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: "connection_string", re: /\b(?:AccountKey|SharedAccessKey|SharedAccessSignature|Password|Pwd)\s*=\s*([^;\s"']+)/gi, group: 1 },
  { kind: "connection_string", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:([^\s@/]+)@/gi, group: 1 },
  // "password: x", "api key = x", "my password is Summer2024!".
  { kind: "password", re: new RegExp(`\\b(?:${LABEL_WORDS})\\s*(?:[:=]|\\bis\\b|\\bwas\\b)\\s*["'\`]?([^\\s"'\`]{4,})`, "gi"), group: 1, check: looksLikeSecret },
  {
    kind: "one_time_code",
    re: /\b(?:one[ -]?time|verification|mfa|2fa|two[ -]factor|authenticator|auth|security|sign[ -]?in|login)\s+(?:code|pin)\b\D{0,12}?(\d{6,8})\b/gi,
    group: 1,
  },
  { kind: "one_time_code", re: /\b(?:otp|pin)\b\s*(?:[:=]|\bis\b)?\s*(\d{4,8})\b/gi, group: 1 },
  { kind: "card_number", re: /\b(?:\d[ -]?){12,18}\d\b/g, check: (v) => luhn(v.replace(/\D/g, "")) },
  { kind: "ssn", re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
];

/** A value after "password is" counts only when it looks like one: not an ordinary word. */
function looksLikeSecret(v: string): boolean {
  const value = v.replace(/[.,;!?)]+$/, "");
  if (value.length < 4) return false;
  if (/^(?:a|an|the|my|our|your|their|same|different|strong|weak|good|bad|long|short|safe|secure|required|needed|correct|wrong|right|expired|reset|changed|not|never|still|only|just|too|very|it|this|that|here|there|blank|empty|missing|stored|saved|shared|in|on|for|of|to|and|or|but)$/i.test(value)) return false;
  if (/^[a-z]+$/i.test(value) && value.length < 12) return false;
  return /\d/.test(value) || /[^A-Za-z0-9]/.test(value) || /[a-z]/.test(value) && /[A-Z]/.test(value) || value.length >= 12;
}

function luhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Random looking strings of 32 or more characters that no named rule caught. */
const LONG_TOKEN = /[A-Za-z0-9+/_=~.-]{32,}/g;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / s.length) * Math.log2(n / s.length);
  return bits;
}

function looksRandom(s: string): boolean {
  if (GUID.test(s) || /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(s) || /^[\w.-]+$/.test(s) && /[._-]{2}|^[a-z]+(?:[._-][a-z]+)+$/i.test(s)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((r) => r.test(s)).length;
  return classes >= 3 && entropy(s) >= 4;
}

interface Hit {
  kind: SecretKind;
  start: number;
  end: number;
}

function hits(text: string): Hit[] {
  const found: Hit[] = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const value = rule.group ? m[rule.group] : m[0];
      if (!value || (rule.check && !rule.check(value))) continue;
      const offset = rule.group ? m[0].indexOf(value) : 0;
      const start = (m.index ?? 0) + offset;
      const trimmed = rule.kind === "password" ? value.replace(/[.,;!?)]+$/, "") : value;
      found.push({ kind: rule.kind, start, end: start + trimmed.length });
    }
  }
  for (const m of text.matchAll(LONG_TOKEN)) {
    if (looksRandom(m[0])) found.push({ kind: "access_key", start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  // Keep the earliest, longest hit where two overlap.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Hit[] = [];
  for (const h of found) {
    const last = merged[merged.length - 1];
    if (last && h.start < last.end) {
      last.end = Math.max(last.end, h.end);
      continue;
    }
    merged.push({ ...h });
  }
  return merged;
}

/** What kinds of secret the text holds, in order of first appearance, without repeats. */
export function findSecrets(text: string): SecretKind[] {
  return [...new Set(hits(text).map((h) => h.kind))];
}

/** The text with every secret replaced by [removed], and the kinds that were removed. */
export function redactSecrets(text: string): { text: string; kinds: SecretKind[] } {
  const found = hits(text);
  if (!found.length) return { text, kinds: [] };
  let out = "";
  let at = 0;
  for (const h of found) {
    out += text.slice(at, h.start) + REMOVED;
    at = h.end;
  }
  out += text.slice(at);
  return { text: out, kinds: [...new Set(found.map((h) => h.kind))] };
}

/** "a password and an access key or API key" */
export function describeSecrets(kinds: SecretKind[]): string {
  const labels = kinds.map((k) => SECRET_LABELS[k]);
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}
