import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  makeStyles,
  tokens,
  Title2,
  Title3,
  Text,
  Card,
  Badge,
  Button,
  Checkbox,
  Radio,
  RadioGroup,
  ProgressBar,
  MessageBar,
  MessageBarBody,
  Accordion,
  AccordionItem,
  AccordionHeader,
  AccordionPanel,
  Link,
} from "@fluentui/react-components";
import {
  ArrowLeft24Regular,
  ArrowRight24Regular,
  ArrowSync24Regular,
  Checkmark24Regular,
  Copy24Regular,
  Send24Regular,
  Open16Regular,
} from "@fluentui/react-icons";
import { isDemoMode } from "../../shared/auth/demoMode";
import { Fleur } from "../../shared/components/AimMark";
import { detectUserTenantContext } from "../../services/tenantService";
import { requestModule } from "../../services/moduleService";
import {
  FIT_LABELS,
  OPTIONS,
  QUESTIONS,
  missingQuestions,
  recommend,
  summaryText,
  type Answers,
  type Fit,
  type OptionKey,
  type Question,
  type Scored,
} from "./advisor/advisorModel";

const STORAGE_KEY = "kc.aimAdvisor";

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "900px" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  row: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" },
  section: { display: "flex", flexDirection: "column", gap: "12px" },
  choice: { display: "flex", flexDirection: "column" },
  stepNo: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "32px",
    height: "32px",
    flexShrink: 0,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorBrandBackground,
    color: tokens.colorNeutralForegroundOnBrand,
    fontWeight: tokens.fontWeightSemibold,
  },
  stepHead: { display: "flex", alignItems: "center", gap: "12px" },
  option: {
    padding: "12px 16px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
  list: { margin: 0, paddingLeft: "20px", display: "flex", flexDirection: "column", gap: "4px" },
  links: { display: "flex", flexWrap: "wrap", gap: "6px 16px" },
  caution: { paddingLeft: "10px", borderLeft: `3px solid ${tokens.colorPaletteMarigoldBorderActive}` },
});

const FIT_COLOR: Record<Fit, "success" | "brand" | "informative" | "subtle"> = {
  strong: "success",
  good: "brand",
  later: "informative",
  not_now: "subtle",
};

function loadAnswers(): Answers {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Answers) : {};
  } catch {
    return {};
  }
}

function QuestionCard({
  q,
  answers,
  onChange,
}: {
  q: Question;
  answers: Answers;
  onChange: (a: Answers) => void;
}) {
  const styles = useStyles();
  const value = answers[q.id];
  const label = (c: Question["choices"][number]) => (
    <span className={styles.choice}>
      <span>{c.label}</span>
      {c.hint && (
        <Text size={200} className={styles.muted}>
          {c.hint}
        </Text>
      )}
    </span>
  );
  return (
    <div className={styles.section}>
      <Title3>{q.prompt}</Title3>
      {q.help && <Text className={styles.muted}>{q.help}</Text>}
      {q.multi ? (
        <div className={styles.section} style={{ gap: "4px" }}>
          {q.choices.map((c) => {
            const picked = Array.isArray(value) && (value as string[]).includes(c.value);
            return (
              <Checkbox
                key={c.value}
                checked={picked}
                label={label(c)}
                onChange={(_, d) => {
                  const current = (Array.isArray(value) ? value : []) as string[];
                  const next = d.checked ? [...current, c.value] : current.filter((v) => v !== c.value);
                  onChange({ ...answers, [q.id]: next });
                }}
              />
            );
          })}
        </div>
      ) : (
        <RadioGroup value={(value as string) ?? ""} onChange={(_, d) => onChange({ ...answers, [q.id]: d.value })}>
          {q.choices.map((c) => (
            <Radio key={c.value} value={c.value} label={label(c)} />
          ))}
        </RadioGroup>
      )}
    </div>
  );
}

function OptionDetail({ s, showWhy = true }: { s: Scored; showWhy?: boolean }) {
  const styles = useStyles();
  const o = OPTIONS[s.key];
  return (
    <div className={styles.option}>
      <div className={styles.row}>
        <Text weight="semibold" size={400}>
          {o.name}
        </Text>
        <Text size={200} className={styles.muted} style={{ display: "inline" }}>
          {o.vendor}
        </Text>
        <Badge appearance="tint" color={FIT_COLOR[s.fit]}>
          {FIT_LABELS[s.fit]}
        </Badge>
      </div>
      <Text>{o.summary}</Text>
      {showWhy && s.reasons.length > 0 && (
        <div>
          <Text weight="semibold">Why it fits</Text>
          <ul className={styles.list}>
            {s.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      {s.cautions.map((c) => (
        <Text key={c} className={styles.caution}>
          {c}
        </Text>
      ))}
      <Text size={200}>
        <strong>Business plans:</strong> {o.businessPlans}
      </Text>
      {o.personalPlans && (
        <Text size={200} className={styles.caution}>
          <strong>Not for business:</strong> {o.personalPlans}
        </Text>
      )}
      <div className={styles.links}>
        {o.resources.map((r) => (
          <Link key={r.url} href={r.url} target="_blank" rel="noopener noreferrer">
            {r.label} <Open16Regular style={{ verticalAlign: "middle" }} />
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * KreweAIM Advisor: a short questionnaire that leads a person or a company to
 * the AI platforms that fit them, with the reasons shown. Open to everyone
 * signed in; answers stay in this browser tab unless they choose to send the
 * summary to NOIT.
 */
export function AiAdvisorPage() {
  const styles = useStyles();
  const navigate = useNavigate();
  const [answers, setAnswers] = useState<Answers>(loadAnswers);
  const [step, setStep] = useState(() => (missingQuestions(loadAnswers()).length === 0 ? QUESTIONS.length : 0));
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<"sent" | "waiting" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isMsp = !isDemoMode && detectUserTenantContext().isMspAdmin;

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(answers));
    } catch {
      // Storage blocked: the advisor still works for this visit.
    }
  }, [answers]);

  const result = useMemo(() => recommend(answers), [answers]);
  const showResults = step >= QUESTIONS.length;
  const q = QUESTIONS[Math.min(step, QUESTIONS.length - 1)];
  const answered = !missingQuestions(answers).includes(q.id);

  const header = (
    <div className={styles.stepHead}>
      <span className={styles.stepNo} style={{ width: 44, height: 44 }}>
        <Fleur size={26} />
      </span>
      <div>
        <Title2>Find the right AI</Title2>
        <Text size={300} className={styles.muted}>
          A KreweAIM Advisor. Ten quick questions about your work, then a path to the AI that fits it, with the reasons
          shown. Nothing you answer is saved or shared unless you choose to send it.
        </Text>
      </div>
    </div>
  );

  if (!showResults) {
    return (
      <div className={styles.page}>
        {header}
        <Card>
          <div className={styles.section}>
            <ProgressBar value={step / QUESTIONS.length} thickness="large" />
            <Text size={200} className={styles.muted}>
              Question {step + 1} of {QUESTIONS.length}
            </Text>
            <QuestionCard q={q} answers={answers} onChange={setAnswers} />
            <div className={styles.row}>
              <Button icon={<ArrowLeft24Regular />} disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
                Back
              </Button>
              <Button
                appearance="primary"
                icon={<ArrowRight24Regular />}
                iconPosition="after"
                disabled={!answered}
                onClick={() => setStep((s) => s + 1)}
              >
                {step === QUESTIONS.length - 1 ? "See my path" : "Next"}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const byKey = Object.fromEntries(result.scored.map((s) => [s.key, s])) as Record<OptionKey, Scored>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(answers, result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Your browser did not allow copying. Select the text on this page instead.");
    }
  };

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const { created } = await requestModule("kreweaim", summaryText(answers, result));
      setSent(created ? "sent" : "waiting");
    } catch (e) {
      setError((e as { message?: string })?.message || "The request did not go through. Try again in a moment.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={styles.page}>
      {header}

      <Card>
        <div className={styles.section}>
          <Title3>Your AI path</Title3>
          <Text className={styles.muted}>
            NOIT's general guidance is to start with what you already own, add a second assistant where it earns its
            place, and grow into AI agents built for your business. Your answers decide which steps apply and in what
            order.
          </Text>
        </div>
      </Card>

      {result.path.map((p, i) => (
        <Card key={p.label}>
          <div className={styles.section}>
            <div className={styles.stepHead}>
              <span className={styles.stepNo}>{i + 1}</span>
              <div>
                <Text weight="semibold" size={500} style={{ display: "block" }}>
                  {p.label}
                </Text>
                <Text className={styles.muted}>{p.note}</Text>
              </div>
            </div>
            {p.options.map((k) => (
              <OptionDetail key={k} s={byKey[k]} />
            ))}
          </div>
        </Card>
      ))}

      <Card>
        <div className={styles.section}>
          <Title3>Business plans only</Title3>
          <Text weight="semibold">{result.plan.headline}</Text>
          <ul className={styles.list}>
            {result.plan.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      </Card>

      {result.roleIdeas.length > 0 && (
        <Card>
          <div className={styles.section}>
            <Title3>What AI can do in your role</Title3>
            <Text className={styles.muted}>Any of the assistants above can help with these. Try one this week.</Text>
            <ul className={styles.list}>
              {result.roleIdeas.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <Text size={200} className={styles.muted}>
              Once your company chooses,{" "}
              <Link inline onClick={() => navigate("/kreweaim")}>
                KreweAIM
              </Link>{" "}
              coaches each person on the
              tools they have, for the work they do.
            </Text>
          </div>
        </Card>
      )}

      <Accordion collapsible>
        <AccordionItem value="all">
          <AccordionHeader>Every option we considered, and how it scored for you</AccordionHeader>
          <AccordionPanel>
            <div className={styles.section}>
              {result.scored.map((s) => (
                <OptionDetail key={s.key} s={s} />
              ))}
            </div>
          </AccordionPanel>
        </AccordionItem>
      </Accordion>

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}
      {sent && (
        <MessageBar intent="success">
          <MessageBarBody>
            {sent === "sent"
              ? "Sent. NOIT Group will reach out to walk through your path with you."
              : "NOIT Group already has a KreweAIM request from you and will be in touch."}
          </MessageBarBody>
        </MessageBar>
      )}

      <div className={styles.row}>
        <Button icon={<ArrowLeft24Regular />} onClick={() => setStep(QUESTIONS.length - 1)}>
          Change answers
        </Button>
        <Button
          icon={<ArrowSync24Regular />}
          onClick={() => {
            setAnswers({});
            setSent(null);
            setStep(0);
          }}
        >
          Start over
        </Button>
        <Button icon={copied ? <Checkmark24Regular /> : <Copy24Regular />} onClick={copy}>
          {copied ? "Copied" : "Copy summary"}
        </Button>
        {!isDemoMode && !isMsp && (
          <Button appearance="primary" icon={<Send24Regular />} disabled={sending || !!sent} onClick={send}>
            Talk it through with NOIT
          </Button>
        )}
      </div>

      <Text size={200} className={styles.muted}>
        This is guidance, not a sales pitch: every option is scored the same way from your answers. Plans, features and
        prices change often, so confirm current details with the vendor or with NOIT Group before you buy.
      </Text>
    </div>
  );
}
