/**
 * "Email me this conversation": the person's typed questions and the
 * advisor's answers, with the path they were shown, sent to them (Tammy,
 * 2026-12-18).
 *
 * KREWEAIM_ADVISOR_MAIL_FROM names the NOIT mailbox it is sent from. Mail goes
 * out as the KreweConnect app in the NOIT tenant, so the app needs the Graph
 * Mail.Send application permission there, ideally limited to that one mailbox
 * with Exchange RBAC for Applications. Without both, the page hides the button.
 */

import { config } from "./config";
import { getAppToken } from "./tokenService";
import { ServiceUnavailableError } from "./http";
import type { AdvisorSession } from "./kreweaimAdvisor";

export const mailFrom = () => (process.env.KREWEAIM_ADVISOR_MAIL_FROM ?? "").trim();
export const mailConfigured = () => !!mailFrom();

const OPTION_NAMES: Record<string, string> = {
  copilot_chat: "Microsoft 365 Copilot Chat",
  m365_copilot: "Microsoft 365 Copilot",
  chatgpt: "ChatGPT",
  claude: "Claude",
  custom_agents: "Custom AI agents",
  private_models: "Private AI models",
};

/** Bold markers and bullets in the advisor's replies, as plain text. */
const plain = (t: string) => t.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^[-*] /gm, "  • ");

export function transcriptText(s: AdvisorSession, publicPage: boolean): { subject: string; body: string } {
  const lines: string[] = ["Here are your questions and answers from the KreweAIM Advisor.", ""];
  if (s.result?.path.length) {
    lines.push("Your AI path");
    for (const step of s.result.path) lines.push(`  ${step.label}: ${step.options.map((o) => OPTION_NAMES[o] ?? o).join(" or ")}`);
    lines.push("");
  }
  const turns = s.thread;
  if (turns.length) {
    lines.push("Your questions");
    for (const t of turns) {
      lines.push("");
      lines.push(t.from === "you" ? `You asked: ${t.text}` : plain(t.text));
    }
    lines.push("");
  } else {
    lines.push("You have not typed any questions yet.", "");
  }
  lines.push(
    "Plans, features and prices change often, so confirm current details with NOIT Group before you buy.",
    "",
    publicPage
      ? "NOIT Group sets AI up safely for businesses like yours. Reply to this email to start a conversation, or visit https://noitgroup.com."
      : "NOIT Group can walk you through any of this. Reply to this email, or open the advisor again: https://krewesuite.noitgroup.com/app/kreweaim/advisor",
    "",
    "NOIT Group, New Orleans & South East IT Group"
  );
  return { subject: "Your KreweAIM Advisor questions and answers", body: lines.join("\n") };
}

export async function sendTranscript(s: AdvisorSession, to: string, publicPage: boolean): Promise<void> {
  const from = mailFrom();
  if (!from) throw new ServiceUnavailableError("Emailing the conversation is not set up yet.");
  const { subject, body } = transcriptText(s, publicPage);
  const token = await getAppToken(config.mspTenantId);
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: { subject, body: { contentType: "Text", content: body }, toRecipients: [{ emailAddress: { address: to } }] },
      saveToSentItems: true,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new ServiceUnavailableError(`The email could not be sent just now (HTTP ${res.status}). Try again shortly.`);
}
