import { describe, expect, it } from "vitest";
import { describeSecrets, findSecrets, redactSecrets } from "./secretGuard";
import * as serverGuard from "../../../../api/src/lib/secretGuard";

// Test values are built from pieces so no scanner mistakes this file for a leak.
const fake = (...parts: string[]) => parts.join("");

const CAUGHT: Array<[string, string]> = [
  ["AWS access key", `here is our key ${fake("AKIA", "IOSFODNN7", "EXAMPLE")} for the bucket`],
  ["OpenAI key", `my key is ${fake("sk-", "proj-", "abcDEF1234567890ghijKLMNOP")}`],
  ["Anthropic key", fake("sk-", "ant-", "api03-", "Zx9".repeat(12))],
  ["GitHub token", fake("ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8")],
  ["Slack token", fake("xoxb-", "1234567890-abcdefghij")],
  ["Azure client secret", `client secret ${fake("Abc", "8Q~", "aBcD1234eFgH5678iJkL9012mNoP3456qR")}`],
  ["sign in token", fake("eyJ", "hbGciOiJIUzI1NiJ9", ".eyJ", "zdWIiOiIxMjM0NTY3ODkwIn0", ".", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U")],
  ["connection string", `DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=${fake("abc123", "XYZ+/", "def456==")};`],
  ["link with a password", "connect to postgres://admin:Hunter22!@db.example.com/app"],
  ["password label", "the admin password: Bayou#2026"],
  ["password sentence", "my password is Summer2024! can Copilot remember it"],
  ["one time code", "my verification code is 482913"],
  ["card number", "the card is 4111 1111 1111 1111 exp 12/28"],
  ["SSN", "employee SSN 123-45-6789"],
  ["private key", "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----"],
  ["random long token", `use ${fake("q8ZrT2mVx", "L4nB7cKd9", "PwF3sHj6Y", "aE1uGt5")}`],
];

const CLEAN = [
  "Is a personal ChatGPT or Claude subscription OK for work?",
  "What password manager should a 20 person company use?",
  "Our password policy is strict. Does Copilot follow it?",
  "The password is required every 90 days. Will AI tools respect that?",
  "We use 2FA everywhere. Is the Claude Team plan compatible with Microsoft sign in?",
  "Our tenant id is 7fb15bf6-9cea-4c72-89bd-1ab9f16eec8e, does that matter?",
  "Read https://learn.microsoft.com/en-us/copilot/microsoft-365/microsoft-365-copilot-overview first",
  "We have 140 endpoints and 2026 budget of 25,000 dollars.",
  "Call me at 985-555-0142 about it.",
  "Our API key rotation is handled by IT.",
  "Is the token limit a problem for long contracts?",
];

describe("secretGuard", () => {
  it.each(CAUGHT)("catches a %s", (_name, text) => {
    expect(findSecrets(text).length).toBeGreaterThan(0);
    const { text: out } = redactSecrets(text);
    expect(out).toContain("[removed]");
  });

  it.each(CLEAN.map((t) => [t]))("leaves ordinary questions alone: %s", (text) => {
    expect(findSecrets(text)).toEqual([]);
    expect(redactSecrets(text).text).toBe(text);
  });

  it("removes only the secret and keeps the question", () => {
    const { text, kinds } = redactSecrets("my password is Summer2024! can Copilot remember it");
    expect(text).toBe("my password is [removed]! can Copilot remember it");
    expect(kinds).toEqual(["password"]);
  });

  it("removes every secret in a message", () => {
    const key = fake("AKIA", "IOSFODNN7", "EXAMPLE");
    const { text, kinds } = redactSecrets(`key ${key} and password: Bayou#2026`);
    expect(text).not.toContain(key);
    expect(text).not.toContain("Bayou#2026");
    expect(kinds).toEqual(["access_key", "password"]);
  });

  it("describes what it found in plain words", () => {
    expect(describeSecrets(["password"])).toBe("a password");
    expect(describeSecrets(["password", "access_key", "card_number"])).toBe("a password, an access key or API key and a card number");
  });

  it("behaves the same in the browser and on the server", () => {
    for (const [, text] of CAUGHT) expect(serverGuard.redactSecrets(text)).toEqual(redactSecrets(text));
    for (const text of CLEAN) expect(serverGuard.findSecrets(text)).toEqual([]);
  });
});
