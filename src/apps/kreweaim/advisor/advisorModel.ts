/**
 * KreweAIM Advisor: "what kind of AI is right for us?"
 *
 * A short questionnaire and a transparent, deterministic scoring model. It runs
 * entirely in the browser: no model call, nothing stored, nothing sent unless
 * the person chooses to send their summary to NOIT.
 *
 * NOIT's general guidance (Tammy, 2026-12-18) shapes the path, never a single
 * forced answer: Microsoft Copilot is usually the right first step for a
 * company already on Microsoft 365; ChatGPT and Claude are strong second
 * options; custom AI agents on open source runtimes, connected to several AI
 * providers and to private models on hardware the client owns, are best in
 * class. Every option is scored from the answers and shown with its reasons,
 * so a person can see why something fits and why something does not yet.
 *
 * For people at NOIT's client companies, the page also passes what NOIT
 * already knows from managing their systems (job title, licenses, their
 * computer, software found on it). That fills in a few answers, adds facts to
 * the reasons, and keeps the path to what their hardware runs easily.
 *
 * Copy here follows NOIT's writing rules: no dash used as punctuation in prose,
 * and no sentence opens with And, But, Or, So, Yet, Nor or For.
 */

import type { KnownProfile } from "../../../services/advisorService";

// ─── Questions ──────────────────────────────────────────────────────

export type Scope = "me" | "team" | "company";
export type Microsoft = "m365" | "google" | "other" | "none";
export type DataLevel = "public" | "internal" | "confidential" | "regulated";
export type WorkPlace = "email" | "office" | "files" | "lob" | "web" | "code";
export type Task = "communicate" | "write" | "analyze" | "research" | "create" | "build" | "automate";
export type Role =
  | "owner"
  | "sales"
  | "finance"
  | "operations"
  | "admin"
  | "service"
  | "legal"
  | "marketing"
  | "it"
  | "field";
export type Experience = "new" | "tried" | "weekly" | "power";
export type Invest = "none" | "seat" | "project";
export type Support = "self" | "partner" | "inhouse";
export type PersonalUse = "yes" | "no" | "unsure";

export interface Answers {
  scope?: Scope;
  microsoft?: Microsoft;
  data?: DataLevel;
  work?: WorkPlace[];
  tasks?: Task[];
  role?: Role;
  experience?: Experience;
  invest?: Invest;
  support?: Support;
  personal?: PersonalUse;
}

export type QuestionId = keyof Answers;

export interface Choice<V extends string = string> {
  value: V;
  label: string;
  hint?: string;
}

export interface Question {
  id: QuestionId;
  prompt: string;
  help?: string;
  multi: boolean;
  choices: Choice[];
}

export const QUESTIONS: Question[] = [
  {
    id: "scope",
    prompt: "Who are you choosing AI for?",
    multi: false,
    choices: [
      { value: "me", label: "Just me", hint: "My own work" },
      { value: "team", label: "My team or department" },
      { value: "company", label: "Our whole company" },
    ],
  },
  {
    id: "microsoft",
    prompt: "Where do your email, calendar and files live today?",
    multi: false,
    choices: [
      { value: "m365", label: "Microsoft 365", hint: "Outlook, Teams, SharePoint, OneDrive" },
      { value: "google", label: "Google Workspace", hint: "Gmail, Google Drive" },
      { value: "other", label: "Something else" },
      { value: "none", label: "No shared company system yet" },
    ],
  },
  {
    id: "data",
    prompt: "What is the most sensitive information you would want AI to help with?",
    help: "Think about the real work, not the safest example.",
    multi: false,
    choices: [
      { value: "public", label: "Public information only", hint: "Marketing copy, research on public topics" },
      { value: "internal", label: "Everyday company information", hint: "Internal email, schedules, procedures" },
      { value: "confidential", label: "Client or financial information", hint: "Contracts, pricing, customer records" },
      { value: "regulated", label: "Regulated or privileged information", hint: "Health, legal privilege, government controlled data, card data" },
    ],
  },
  {
    id: "work",
    prompt: "Where does most of the work happen?",
    help: "Pick every one that applies.",
    multi: true,
    choices: [
      { value: "email", label: "Email, meetings and chat" },
      { value: "office", label: "Word, Excel and PowerPoint" },
      { value: "files", label: "Shared files and folders" },
      { value: "lob", label: "Business systems", hint: "CRM, accounting, scheduling, a dealer or practice system" },
      { value: "web", label: "The web", hint: "Research, portals, vendor sites" },
      { value: "code", label: "Code, scripts or data tools" },
    ],
  },
  {
    id: "tasks",
    prompt: "What do you most want AI to take off your plate?",
    help: "Pick every one that applies.",
    multi: true,
    choices: [
      { value: "communicate", label: "Email, meeting notes and follow ups" },
      { value: "write", label: "Writing and editing longer documents", hint: "Proposals, policies, reports" },
      { value: "analyze", label: "Working with numbers and spreadsheets" },
      { value: "research", label: "Research and summarizing" },
      { value: "create", label: "Images, voice and presentations" },
      { value: "build", label: "Writing code or building small tools" },
      { value: "automate", label: "Running whole processes on its own", hint: "Work that crosses several systems, on a schedule or on a trigger" },
    ],
  },
  {
    id: "role",
    prompt: "Which best describes your role?",
    multi: false,
    choices: [
      { value: "owner", label: "Owner or executive" },
      { value: "sales", label: "Sales" },
      { value: "finance", label: "Finance or accounting" },
      { value: "operations", label: "Operations or project management" },
      { value: "admin", label: "Office administration or HR" },
      { value: "service", label: "Customer service or support" },
      { value: "legal", label: "Legal, title or compliance" },
      { value: "marketing", label: "Marketing" },
      { value: "it", label: "IT or technical" },
      { value: "field", label: "Field, shop or service work" },
    ],
  },
  {
    id: "experience",
    prompt: "How much have you used AI so far?",
    multi: false,
    choices: [
      { value: "new", label: "Not at all yet" },
      { value: "tried", label: "I have tried a free chat tool" },
      { value: "weekly", label: "I use it most weeks" },
      { value: "power", label: "It is part of how I work every day" },
    ],
  },
  {
    id: "invest",
    prompt: "What are you ready to invest right now?",
    multi: false,
    choices: [
      { value: "none", label: "Nothing new yet", hint: "Start with what we already pay for" },
      { value: "seat", label: "A subscription per person", hint: "Some or all of the people involved" },
      { value: "project", label: "A project", hint: "A solution built and run for our business" },
    ],
  },
  {
    id: "support",
    prompt: "Who would set it up and keep it running?",
    multi: false,
    choices: [
      { value: "self", label: "Nobody in particular", hint: "It needs to just work" },
      { value: "partner", label: "Our IT partner" },
      { value: "inhouse", label: "Our own IT or developers" },
    ],
  },
  {
    id: "personal",
    prompt: "Are people using personal AI accounts for work today?",
    multi: false,
    choices: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" },
      { value: "unsure", label: "Not sure" },
    ],
  },
];

// ─── Options ────────────────────────────────────────────────────────

export type OptionKey = "copilot_chat" | "m365_copilot" | "chatgpt" | "claude" | "custom_agents" | "private_models";
export type Tier = "first" | "second" | "best";

export interface Resource {
  label: string;
  url: string;
}

export interface OptionInfo {
  key: OptionKey;
  name: string;
  vendor: string;
  tier: Tier;
  summary: string;
  /** Named only to steer people away: personal plans are never for business information (Tammy, 2026-12-18). */
  personalPlans: string | null;
  businessPlans: string;
  resources: Resource[];
}

/**
 * Open source agent runtimes and the AI providers they can route to. Kept as
 * data so the list can change without touching the scoring.
 */
export const AGENT_RUNTIMES = ["OpenClaw", "NVIDIA NemoClaw", "Hermes Agent"];
export const AGENT_PROVIDERS = [
  "OpenAI (ChatGPT, Codex and Dots)",
  "Anthropic (Claude and Duet)",
  "xAI (Grok)",
  "Meta (Muse)",
  "private models on your own hardware",
];

export const OPTIONS: Record<OptionKey, OptionInfo> = {
  copilot_chat: {
    key: "copilot_chat",
    name: "Microsoft 365 Copilot Chat",
    vendor: "Microsoft",
    tier: "first",
    summary:
      "Secure AI chat that comes with a Microsoft 365 work account. It answers questions, drafts and summarizes, and works with files you give it, inside the protection of your company's Microsoft tenant.",
    personalPlans: null,
    businessPlans: "Included with Microsoft 365 work accounts. Sign in with your work account, not a personal one.",
    resources: [
      { label: "Microsoft Copilot Prompt Gallery", url: "https://copilot.cloud.microsoft/prompts" },
      { label: "Copilot documentation on Microsoft Learn", url: "https://learn.microsoft.com/copilot/overview" },
    ],
  },
  m365_copilot: {
    key: "m365_copilot",
    name: "Microsoft 365 Copilot",
    vendor: "Microsoft",
    tier: "first",
    summary:
      "The paid Copilot license. It works inside Outlook, Teams, Word, Excel and PowerPoint, and it can draw on the email, meetings, chats and files each person already has access to.",
    personalPlans: null,
    businessPlans: "A per person add on to a qualifying Microsoft 365 business plan.",
    resources: [
      { label: "Microsoft Copilot adoption kit", url: "https://adoption.microsoft.com/copilot/" },
      { label: "Microsoft Copilot Prompt Gallery", url: "https://copilot.cloud.microsoft/prompts" },
      { label: "Microsoft 365 Copilot on Microsoft Learn", url: "https://learn.microsoft.com/copilot/microsoft-365/" },
      { label: "Copilot training paths", url: "https://learn.microsoft.com/training/browse/?terms=copilot" },
    ],
  },
  chatgpt: {
    key: "chatgpt",
    name: "ChatGPT",
    vendor: "OpenAI",
    tier: "second",
    summary:
      "A broad, flexible assistant. Strong at research, everyday writing, data analysis, images and voice, with Codex for software work and Dots, OpenAI's always on agents. Works the same whatever email system you use.",
    personalPlans: "Plus and Pro are personal plans. Keep every piece of business information out of them.",
    businessPlans: "ChatGPT Business for teams, or ChatGPT Enterprise for larger organizations.",
    resources: [
      { label: "OpenAI Academy", url: "https://academy.openai.com/" },
      { label: "ChatGPT help center", url: "https://help.openai.com/" },
      { label: "Codex", url: "https://openai.com/codex/" },
    ],
  },
  claude: {
    key: "claude",
    name: "Claude",
    vendor: "Anthropic",
    tier: "second",
    summary:
      "A careful, thorough assistant. Strong at long documents, writing in your own voice, analysis that shows its reasoning, code through Claude Code, and Duet, Anthropic's proactive work agent. Works the same whatever email system you use.",
    personalPlans: "Pro and Max are personal plans. Keep every piece of business information out of them.",
    businessPlans: "Claude Team for teams, or Claude Enterprise for larger organizations.",
    resources: [
      { label: "Anthropic Academy", url: "https://www.anthropic.com/learn" },
      { label: "Claude help center", url: "https://support.claude.com/" },
    ],
  },
  custom_agents: {
    key: "custom_agents",
    name: "Custom AI agents",
    vendor: "Built on open source",
    tier: "best",
    summary: `Agents built for your business on open source runtimes such as ${AGENT_RUNTIMES.join(", ")}. They connect to your business systems, run work end to end, and can use whichever AI fits each job: ${AGENT_PROVIDERS.join(", ")}. You own the agent and decide where your data goes.`,
    personalPlans: null,
    businessPlans: "Built, secured and run as a project with your IT partner. AI usage is billed by what the agents actually use.",
    resources: [
      { label: "OpenClaw", url: "https://openclaw.ai/" },
      { label: "NVIDIA NemoClaw", url: "https://docs.nvidia.com/nemoclaw/index.html" },
      { label: "Hermes Agent documentation", url: "https://hermes-agent.nousresearch.com/docs" },
    ],
  },
  private_models: {
    key: "private_models",
    name: "Private AI on your own hardware",
    vendor: "Open source models",
    tier: "best",
    summary:
      "Open source AI models running on hardware your company owns. Nothing leaves your building, which makes this the most secure way to use AI with your most sensitive information. Usually paired with custom agents.",
    personalPlans: null,
    businessPlans: "A hardware and setup project with your IT partner. No per person subscription.",
    resources: [
      { label: "Ollama", url: "https://ollama.com/" },
      { label: "LM Studio", url: "https://lmstudio.ai/" },
    ],
  },
};

// ─── Scoring ────────────────────────────────────────────────────────

export type Fit = "strong" | "good" | "later" | "not_now";

export const FIT_LABELS: Record<Fit, string> = {
  strong: "Strong fit",
  good: "Good fit",
  later: "Worth a look later",
  not_now: "Not a fit right now",
};

export interface Scored {
  key: OptionKey;
  score: number;
  fit: Fit;
  reasons: string[];
  cautions: string[];
}

function fitFor(score: number): Fit {
  if (score >= 70) return "strong";
  if (score >= 45) return "good";
  if (score >= 25) return "later";
  return "not_now";
}

const has = <T extends string>(list: T[] | undefined, value: T) => !!list?.includes(value);

/** One option's score, with the reasons behind it in plain sentences. */
function scoreOption(key: OptionKey, a: Answers): Scored {
  let score = 0;
  const reasons: string[] = [];
  const cautions: string[] = [];
  const add = (points: number, reason?: string) => {
    score += points;
    if (reason) reasons.push(reason);
  };
  const m365 = a.microsoft === "m365";
  const sensitive = a.data === "confidential" || a.data === "regulated";

  switch (key) {
    case "copilot_chat": {
      if (!m365) {
        add(5);
        cautions.push("Needs Microsoft 365 work accounts.");
        break;
      }
      add(45, "You already have it with your Microsoft 365 work accounts, so there is nothing new to buy.");
      add(10, "It keeps prompts and answers inside your company's Microsoft tenant.");
      if (a.experience === "new" || a.experience === "tried") add(15, "It is the easiest place to build the habit.");
      if (a.invest === "none") add(15, "It fits a start with no new spend.");
      if (has(a.tasks, "automate")) cautions.push("Chat alone will not run processes for you.");
      break;
    }
    case "m365_copilot": {
      if (!m365) {
        cautions.push("Needs Microsoft 365.");
        break;
      }
      add(25, "Your mail, meetings and files already live in Microsoft 365.");
      const officeWork = (["email", "office", "files"] as WorkPlace[]).filter((w) => has(a.work, w)).length;
      if (officeWork) add(Math.min(35, officeWork * 12), "Much of your work happens in Outlook, Teams and Office, where this license works directly.");
      if (has(a.tasks, "communicate")) add(10, "Meeting recaps and email follow ups are among its strongest uses.");
      if (has(a.tasks, "analyze") && has(a.work, "office")) add(5);
      if (a.invest === "seat" || a.invest === "project") add(15, "You are ready for a per person license.");
      if (a.invest === "none") {
        add(-20);
        cautions.push("It is a paid license per person. Start with Copilot Chat and add licenses for the people who will use them most.");
      }
      if (sensitive) cautions.push("Copilot can see whatever each person can open. Tighten file sharing and permissions before rollout.");
      break;
    }
    case "chatgpt":
    case "claude": {
      add(30);
      const isClaude = key === "claude";
      if (isClaude) {
        if (has(a.tasks, "write")) add(15, "Long documents and writing in your own voice are a particular strength.");
        if (has(a.tasks, "analyze")) add(8, "It explains its analysis step by step.");
        if (has(a.tasks, "research")) add(5);
        if (has(a.tasks, "build") || has(a.work, "code")) add(15, "Claude Code is a leading tool for writing software.");
        if (a.role === "legal" || a.role === "finance") add(5, "Careful reading of long contracts and reports fits your role.");
      } else {
        if (has(a.tasks, "research")) add(12, "Research across the web is a particular strength.");
        if (has(a.tasks, "create")) add(15, "Images, voice and visual work are built in.");
        if (has(a.tasks, "analyze")) add(8, "It can work directly with spreadsheets and data files.");
        if (has(a.tasks, "write") || has(a.tasks, "communicate")) add(5);
        if (has(a.tasks, "build") || has(a.work, "code")) add(10, "Codex handles software work.");
        if (a.role === "marketing" || a.role === "sales") add(5, "Fast, varied content fits your role.");
      }
      if (a.microsoft && !m365) add(12, "It works the same whatever email system you use.");
      if (m365) add(-5);
      if (a.invest === "seat" || a.invest === "project") add(10, "You are ready for a per person subscription.");
      if (a.invest === "none") add(-10);
      if (a.experience === "weekly" || a.experience === "power") add(5);
      if (a.data === "regulated") {
        add(-10);
        cautions.push("Only the enterprise plan, with the right agreements in place, should see regulated information.");
      }
      cautions.push(
        `${isClaude ? "Duet" : "Dots"} can act on your behalf. Decide in the admin settings who gets it before you roll the plan out.`
      );
      break;
    }
    case "custom_agents": {
      add(15);
      if (has(a.tasks, "automate")) add(30, "You want work done end to end, which is what agents are for.");
      if (has(a.work, "lob")) add(15, "Agents can connect to your business systems directly.");
      if (a.support === "partner" || a.support === "inhouse") add(15, "You have someone to build and run it with you.");
      if (a.support === "self") {
        add(-15);
        cautions.push("Agents need an IT partner to build, secure and look after them.");
      }
      if (a.invest === "project") add(25, "You are ready to invest in a solution built for your business.");
      if (a.invest === "none") add(-15);
      if (a.scope === "company") add(10, "One agent setup can serve the whole company.");
      if (sensitive) add(10, "You decide which AI sees which information, including models on your own hardware.");
      if (a.experience === "power") add(10);
      if (a.experience === "new") cautions.push("Most people get more from agents after some time with an everyday assistant.");
      break;
    }
    case "private_models": {
      add(5);
      if (a.data === "regulated") add(45, "Your most sensitive information never has to leave your building.");
      if (a.data === "confidential") add(15, "Client information can stay on hardware you own.");
      if (a.invest === "project") add(15, "It is a project investment, not a subscription.");
      if (a.support === "partner" || a.support === "inhouse") add(10);
      if (a.support === "self") {
        add(-10);
        cautions.push("Hardware needs someone to look after it.");
      }
      if (a.data === "public" || a.data === "internal") cautions.push("Hosted AI is simpler when the information is not sensitive.");
      break;
    }
  }
  const bounded = Math.max(0, Math.min(100, score));
  return { key, score: bounded, fit: fitFor(bounded), reasons, cautions };
}

// ─── The recommendation ─────────────────────────────────────────────

export interface PathStep {
  label: string;
  options: OptionKey[];
  note: string;
}

export interface PlanAdvice {
  /** Always "business": NOIT steers everyone away from personal subscriptions for any business information. */
  verdict: "business";
  headline: string;
  points: string[];
}

export interface SetupAdvice {
  headline: string;
  points: string[];
}

export interface KnownFit {
  /** What NOIT knows, as plain facts to show the person. */
  facts: string[];
  /** What those facts change about the advice. */
  notes: string[];
}

export interface Recommendation {
  complete: boolean;
  scored: Scored[];
  path: PathStep[];
  plan: PlanAdvice;
  setup: SetupAdvice;
  roleIdeas: string[];
  known: KnownFit | null;
}

export const ROLE_IDEAS: Record<Role, string[]> = {
  owner: [
    "A Monday summary of what needs your decision, pulled from the week's email and meetings.",
    "First drafts of proposals, policies and announcements in your voice.",
    "Plain language answers about your own numbers before you call the accountant.",
  ],
  sales: [
    "Research on a prospect before the call, and a follow up email right after it.",
    "Proposals and quotes drafted from your notes.",
    "A daily list of who needs a call back and why.",
  ],
  finance: [
    "Explaining a variance in plain language from the report you already run.",
    "Spreadsheet formulas and cleanup without searching the web for help.",
    "First pass review of invoices and statements for anything unusual.",
  ],
  operations: [
    "Meeting recaps with owners and dates, sent the same day.",
    "Schedules, checklists and procedures written from a rough outline.",
    "Status reports pulled together from email threads and files.",
  ],
  admin: [
    "Job posts, onboarding checklists and policy updates drafted in minutes.",
    "Inbox triage that tells you what needs you today.",
    "Calendars, travel and event plans organized from scattered requests.",
  ],
  service: [
    "Clear, kind replies to customer emails in your company's tone.",
    "Summaries of long customer histories before you pick up the phone.",
    "Answers drafted from your own procedures and product documents.",
  ],
  legal: [
    "Contract summaries that flag the clauses worth a closer look.",
    "Comparisons of two versions of an agreement.",
    "First drafts of routine letters and clauses for your review.",
  ],
  marketing: [
    "Campaign ideas, posts and email copy in your brand voice.",
    "Images and presentation drafts to react to instead of a blank page.",
    "Reviews and survey responses summarized into what customers want.",
  ],
  it: [
    "Scripts and automation written and explained line by line.",
    "Troubleshooting help from logs and error messages.",
    "Documentation and runbooks written from what you already did.",
  ],
  field: [
    "Job notes dictated on your phone and turned into a clean report.",
    "Quick answers from manuals and procedures while you are on site.",
    "Parts lists, estimates and customer updates drafted from a photo or a voice note.",
  ],
};

/** Which questions are still unanswered (multi select questions need at least one pick). */
export function missingQuestions(a: Answers): QuestionId[] {
  return QUESTIONS.filter((q) => {
    const v = a[q.id];
    return q.multi ? !Array.isArray(v) || v.length === 0 : !v;
  }).map((q) => q.id);
}

function planAdvice(a: Answers): PlanAdvice {
  // Any business information means a business plan, without exception (Tammy, 2026-12-18).
  const points: string[] = [
    "Personal subscriptions are for personal life only. Never put business information into one, even something that seems harmless like an email draft or a meeting note.",
    "Business plans keep your company's information out of model training by default.",
    "An administrator controls who has access, and can remove it the day someone leaves.",
    "Company work stays in company accounts, where your retention and security rules apply.",
  ];
  if (a.scope === "me") {
    points.push("Working on your own still counts. NOIT Group can help you choose a business plan sized for one person.");
  }
  if (a.data === "regulated") {
    points.push("Before any regulated information goes in, confirm the plan includes the agreements your industry requires, such as a business associate agreement for health information. Enterprise plans or private models are usually the answer.");
  }
  if (a.personal === "yes") {
    points.push("People are already using personal accounts for work. Move that work into company accounts now, and put a written AI policy in place so it stays there.");
  } else if (a.personal === "unsure") {
    points.push("It is worth finding out whether people use personal AI accounts for work. Most companies discover some.");
  }
  return { verdict: "business", headline: "Use a business plan for any business information.", points };
}

/**
 * Why NOIT sets AI up, not the person on their own (Tammy, 2026-12-18): a self
 * made business account easily misses security settings, people connect AI to
 * Microsoft 365 and business systems with far more access than intended, and
 * passwords and keys end up pasted into chats.
 */
function setupAdvice(a: Answers, path: PathStep[]): SetupAdvice {
  const shown = new Set(path.flatMap((p) => p.options));
  const accounts = a.microsoft === "m365" ? "your Microsoft accounts" : a.microsoft === "google" ? "your Google Workspace accounts" : "your company accounts";
  const suite = a.microsoft === "google" ? "Google Workspace" : "Microsoft 365";
  const points: string[] = [
    `Let NOIT Group create your business AI accounts. A workspace set up on your own easily misses the settings that protect you: sign in with ${accounts} and multifactor sign in, data retention and training controls, who is an administrator, and which connectors and agents are allowed.`,
    `Do not connect AI to ${suite}, email, shared drives or business systems on your own. A connection gives the AI everything that account can reach, which is usually far more than anyone intended. NOIT Group connects it with its own account and only the access it needs.`,
    "Never paste a password, API key, access code or customer record into any AI chat, this one included. If you already did, change that password or key today.",
  ];
  if (shown.has("m365_copilot") || (a.microsoft === "m365" && shown.has("copilot_chat"))) {
    points.push("Copilot answers from every file and mailbox a person can open. Before Microsoft 365 Copilot licenses go out, NOIT Group checks for files shared too widely so Copilot does not surface them.");
  }
  if (shown.has("chatgpt") || shown.has("claude")) {
    points.push("Dots in ChatGPT and Duet in Claude can act for a person in other apps. Have them turned on only for the people who need them, after the workspace is set up.");
  }
  if (a.support === "self") {
    points.push("You said nobody in particular would run it. That is exactly when a managed setup pays off: NOIT Group sets it up once and keeps it right as the products change.");
  } else if (a.support === "inhouse") {
    points.push("Your own IT team can run it day to day. NOIT Group can still review the setup and the connections before people start using it.");
  }
  if (a.personal === "yes" || a.personal === "unsure") {
    points.push("Accounts people made on their own, personal or business, should be reviewed and moved under company control.");
  }
  return { headline: "Have NOIT Group set it up and connect it.", points };
}

/** The ladder: where to start, what to add, and where to grow, built from the scores. */
function buildPath(a: Answers, byKey: Record<OptionKey, Scored>): PathStep[] {
  const fits = (k: OptionKey, at: Fit[]) => at.includes(byKey[k].fit);
  const steps: PathStep[] = [];
  const assistants: OptionKey[] = (["chatgpt", "claude"] as OptionKey[]).sort((x, y) => byKey[y].score - byKey[x].score);
  const [topAssistant, otherAssistant] = assistants;
  const close = byKey[topAssistant].score - byKey[otherAssistant].score <= 8;
  const assistantPick: OptionKey[] = close ? ["chatgpt", "claude"] : [topAssistant];
  const assistantNote = close
    ? "Both fit your answers. Try each with a real task from your week before you commit."
    : `${OPTIONS[topAssistant].name} edges ahead for the work you described.`;

  let assistantsUsed = false;
  if (a.microsoft === "m365") {
    const licensed = fits("m365_copilot", ["strong", "good"]) && a.invest !== "none";
    steps.push({
      label: "Start here",
      options: licensed ? ["copilot_chat", "m365_copilot"] : ["copilot_chat"],
      note: licensed
        ? "Turn on Copilot Chat for everyone, and give Microsoft 365 Copilot licenses to the people who live in Outlook, Teams and Office."
        : "Your Microsoft 365 accounts already include Copilot Chat. Build the habit there before you buy anything.",
    });
    if (fits(topAssistant, ["strong", "good"])) {
      steps.push({ label: "Add when you need more", options: assistantPick, note: assistantNote });
      assistantsUsed = true;
    }
  } else {
    steps.push({ label: "Start here", options: assistantPick, note: assistantNote });
    assistantsUsed = true;
  }

  const grow: OptionKey[] = [];
  if (fits("custom_agents", ["strong", "good", "later"])) grow.push("custom_agents");
  if (fits("private_models", ["strong", "good"])) grow.push("private_models");
  if (grow.length) {
    const ready = fits("custom_agents", ["strong"]) || fits("private_models", ["strong"]);
    steps.push({
      label: ready ? "Best in class, and a fit now" : "Best in class, when you are ready",
      options: grow,
      note: ready
        ? "Your answers point to work that agents do best: connected systems, whole processes, and control over where information goes."
        : "Agents built for your business are where AI does the most. Most companies get there after a first assistant is part of daily work.",
    });
  } else if (!assistantsUsed && fits(topAssistant, ["later"])) {
    steps.push({ label: "Later", options: assistantPick, note: assistantNote });
  }
  return steps;
}

/** The whole recommendation from a set of answers. Deterministic: same answers, same result. */
export function recommend(a: Answers, known: KnownProfile | null = null): Recommendation {
  const keys = Object.keys(OPTIONS) as OptionKey[];
  const scored = keys.map((k) => adjustForKnown(scoreOption(k, a), a, known));
  const byKey = Object.fromEntries(scored.map((s) => [s.key, s])) as Record<OptionKey, Scored>;
  const path = buildPath(a, byKey);
  return {
    complete: missingQuestions(a).length === 0,
    scored: [...scored].sort((x, y) => y.score - x.score),
    path,
    plan: planAdvice(a),
    setup: setupAdvice(a, path),
    roleIdeas: a.role ? ROLE_IDEAS[a.role] : [],
    known: known ? knownFit(known, path) : null,
  };
}

// ─── What NOIT already knows ────────────────────────────────────────

/** Job title words to a role. Order matters: "Sales Manager" is sales, "General Manager" is an owner or executive. */
const ROLE_WORDS: Array<[RegExp, Role]> = [
  [/attorney|lawyer|paralegal|counsel|legal|\btitle\b|closer|escrow|compliance|abstract/i, "legal"],
  [/account(ant|ing)|controller|\bcfo\b|bookkeep|payroll|financ|\bf ?& ?i\b|billing|payable|receivable|treasur/i, "finance"],
  [/\bIT\b/, "it"],
  [/technology|developer|software|network|systems? admin|\bcto\b|\bcio\b|help ?desk/i, "it"],
  [/sales|account executive|business development|\bbdc\b|leasing/i, "sales"],
  [/marketing|brand|social media|communications|content/i, "marketing"],
  [/service advisor|service writer|customer (service|support|success|care)|client (services|support)|support/i, "service"],
  [/admin|office manager|\bhr\b|human resources|recruit|receptionist|assistant/i, "admin"],
  [/technician|mechanic|installer|driver|field|\bshop\b|warehouse|porter|detailer|foreman|superintendent|hygienist/i, "field"],
  [/owner|president|\bceo\b|\bcoo\b|founder|principal|partner|chief|vice president|\bvp\b|general manager/i, "owner"],
  [/operations|project|manager|director|coordinator|dispatch|schedul|logistics|parts/i, "operations"],
];

export function roleFromTitle(title: string | null | undefined): Role | undefined {
  if (!title) return undefined;
  return ROLE_WORDS.find(([re]) => re.test(title))?.[1];
}

/** Answers NOIT can fill in for the person. They are shown as answered and stay theirs to change. */
export function prefillFromProfile(p: KnownProfile | null | undefined): Partial<Answers> {
  if (!p) return {};
  const out: Partial<Answers> = {};
  if (p.microsoft365) out.microsoft = "m365";
  const role = roleFromTitle(p.jobTitle);
  if (role) out.role = role;
  return out;
}

const listText = (items: string[]) => (items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const count = (n: number) => n.toLocaleString("en-US");

function deviceText(d: KnownProfile["devices"][number]): string {
  const what = d.release ?? d.os;
  const parts = [
    `${what} ${d.kind}`,
    [d.manufacturer, d.model].filter(Boolean).join(" "),
    d.memoryGb ? `${d.memoryGb} GB memory` : "",
    d.freeGb !== null && d.storageGb ? `${d.freeGb} of ${d.storageGb} GB storage free` : "",
  ];
  return parts.filter(Boolean).join(", ");
}

const computers = (p: KnownProfile) => p.devices.filter((d) => d.kind === "computer");
const lowMemory = (p: KnownProfile) => computers(p).some((d) => d.memoryGb !== null && d.memoryGb < 8);
const onWindows10 = (p: KnownProfile) => computers(p).some((d) => d.release === "Windows 10");
/** About ten or more a working day. */
const heavyEmail = (p: KnownProfile) => !!p.email && (p.email.sent >= 200 || p.email.received >= 1000);
const heavyFiles = (p: KnownProfile) => !!p.files && p.files.sharePointFiles + p.files.oneDriveFiles >= 50;
const CHAT_APPS = ["ChatGPT", "Claude", "Perplexity", "Grok", "Google Gemini"];
const LOCAL_MODEL_APPS = ["Ollama", "LM Studio"];

/** Scores and reasons, nudged by facts NOIT knows. Only facts move a score; nothing is guessed. */
function adjustForKnown(s: Scored, a: Answers, p: KnownProfile | null): Scored {
  if (!p) return s;
  let score = s.score;
  const reasons = [...s.reasons];
  const cautions = [...s.cautions];
  if (s.key === "m365_copilot" && p.copilotLicense) {
    score += 25;
    reasons.unshift("You already have a Microsoft 365 Copilot license, so it is paid for.");
  }
  if (s.key === "m365_copilot" && p.microsoft365 && (heavyEmail(p) || heavyFiles(p))) {
    score += 10;
    reasons.push(
      heavyEmail(p) && heavyFiles(p)
        ? "You handle a lot of email and company files, which is where Copilot inside Microsoft 365 saves the most time."
        : heavyEmail(p)
          ? "You handle a lot of email, and Copilot in Outlook drafts replies and sums up long threads."
          : "You work in a lot of company files, and Copilot can find and sum them up for you."
    );
  }
  if (s.key === "copilot_chat" && p.microsoft365 && a.microsoft !== "m365") {
    reasons.push("NOIT's records show a Microsoft 365 work account for you.");
  }
  if (s.key === "chatgpt" || s.key === "claude") {
    const app = s.key === "chatgpt" ? "ChatGPT" : "Claude";
    if (p.aiApps.includes(app)) cautions.push(`${app} is already installed on your computer. Use it only signed in with a company business account.`);
    if (lowMemory(p) || onWindows10(p)) cautions.push("Use it in the browser on your current computer rather than installing the desktop app.");
  }
  const bounded = Math.max(0, Math.min(100, score));
  return { ...s, score: bounded, fit: fitFor(bounded), reasons, cautions };
}

/** The facts to show, and what they change, so nothing suggested is beyond the person's hardware. */
export function knownFit(p: KnownProfile, path: PathStep[]): KnownFit {
  const facts: string[] = [];
  if (p.jobTitle) facts.push(`Job title: ${p.jobTitle}${p.department ? `, ${p.department}` : ""}`);
  if (p.licenses.length) facts.push(`Microsoft licenses: ${p.licenses.join(", ")}`);
  for (const d of p.devices) facts.push(`Your ${deviceText(d)}`);
  if (p.aiApps.length) facts.push(`AI apps on your computer: ${p.aiApps.join(", ")}`);
  if (p.businessApps.length) facts.push(`Software we see: ${p.businessApps.join(", ")}`);
  if (p.email) facts.push(`Email in the last 30 days: ${count(p.email.sent)} sent, ${count(p.email.received)} received`);
  if (p.correspondents?.messages) {
    const outside = p.correspondents.topDomains.map((d) => d.domain);
    facts.push(
      `Of the people you emailed in the last 10 days, ${p.correspondents.externalShare}% work outside your company` +
        (outside.length ? `, most often at ${listText(outside.slice(0, 3))}` : "")
    );
  }
  if (p.files) {
    facts.push(`Files in the last 30 days: ${count(p.files.sharePointFiles)} in SharePoint and ${count(p.files.oneDriveFiles)} in OneDrive`);
  }

  const notes: string[] = [];
  if (p.copilotLicense) notes.push("You already have a Microsoft 365 Copilot license. It is paid for, so it is the place to start.");
  if (p.microsoft365 && !p.desktopOffice) {
    notes.push("Your Microsoft license covers Office on the web and on your phone, not the desktop apps. Copilot Chat works on the web too.");
  }
  if (onWindows10(p)) {
    notes.push("Your computer runs Windows 10, which stopped getting regular security updates in October 2025. Plan to upgrade or replace it with NOIT Group. Copilot, ChatGPT and Claude all work in the browser in the meantime.");
  }
  const memory = computers(p).find((d) => d.memoryGb !== null && d.memoryGb < 8)?.memoryGb;
  if (memory) notes.push(`Your computer has ${memory} GB of memory. Use AI in the browser rather than desktop apps, and keep open tabs to a few.`);
  const free = computers(p).find((d) => d.freeGb !== null && d.freeGb < 10)?.freeGb;
  if (free !== undefined && free !== null) notes.push(`Your computer has only ${free} GB of storage free. Free some up before installing anything new.`);
  if (computers(p).some((d) => d.arch === "ARM64")) {
    notes.push("Your computer has an ARM processor. Copilot runs well on it. Check with NOIT Group before installing other AI desktop apps.");
  }
  if (p.devices.length && !computers(p).length) {
    notes.push("The devices NOIT manages for you are phones or tablets. The Copilot, ChatGPT and Claude mobile apps all work well, and talking to them is often quicker than typing.");
  }
  if (p.microsoft365 && heavyEmail(p)) {
    notes.push("You handle a lot of email. Copilot in Outlook drafts replies and sums up long threads, which is where most people save time first.");
  }
  if (p.correspondents && p.correspondents.messages >= 5 && p.correspondents.externalShare >= 40) {
    notes.push("Much of your email goes to people outside your company. Their details belong only in a company business AI account, never a personal one.");
  }
  if (p.microsoft365 && heavyFiles(p)) {
    notes.push("You work in a lot of SharePoint and OneDrive files. Copilot can find and sum them up, once NOIT Group checks that nothing is shared more widely than it should be.");
  }
  if (p.files && p.files.sharedExternally > 0) {
    notes.push("You share files with people outside your company. Let NOIT Group connect any AI tool to your files, so nothing reaches further than you meant.");
  }
  const chat = p.aiApps.filter((x) => CHAT_APPS.includes(x));
  if (chat.length) {
    notes.push(`${listText(chat)} ${chat.length === 1 ? "is" : "are"} already on your computer. Use ${chat.length === 1 ? "it" : "them"} only signed in with a company business account, never a personal one. NOIT Group can check how ${chat.length === 1 ? "it is" : "they are"} set up.`);
  }
  const local = p.aiApps.filter((x) => LOCAL_MODEL_APPS.includes(x));
  if (local.length) {
    notes.push(`${listText(local)} runs AI models on your own computer. Keep company information out of it until NOIT Group reviews it: private models belong on a company server NOIT Group sets up.`);
  }
  if (path.some((step) => step.options.includes("private_models"))) {
    notes.push("Private models would run on a server NOIT Group sets up for your company, not on your computer.");
  }
  return { facts, notes };
}

/** A plain text summary, short enough to send to NOIT with a request (1,000 characters). */
export function summaryText(a: Answers, r: Recommendation): string {
  const label = (id: QuestionId) => {
    const q = QUESTIONS.find((x) => x.id === id)!;
    const v = a[id];
    const values = Array.isArray(v) ? v : v ? [v] : [];
    return values.map((x) => q.choices.find((c) => c.value === x)?.label ?? x).join(", ");
  };
  const lines = [
    "KreweAIM Advisor results",
    `Choosing for: ${label("scope")}. Systems: ${label("microsoft")}. Most sensitive data: ${label("data")}.`,
    `Role: ${label("role")}. Experience: ${label("experience")}. Investment: ${label("invest")}. Support: ${label("support")}.`,
    `Wants help with: ${label("tasks")}.`,
    ...r.path.map((s) => `${s.label}: ${s.options.map((k) => OPTIONS[k].name).join(" or ")}.`),
    `Plan: ${r.plan.headline}`,
    `Setup: ${r.setup.headline}`,
  ];
  return lines.join("\n").slice(0, 1000);
}
