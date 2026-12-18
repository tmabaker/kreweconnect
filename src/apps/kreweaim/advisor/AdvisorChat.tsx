import { Fragment, useState, type ReactNode } from "react";
import { makeStyles, tokens, Text, Title3, Button, Textarea, Input, Spinner, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { Send24Regular, Mail24Regular, ThumbLike20Regular, ThumbLike20Filled, ThumbDislike20Regular, ThumbDislike20Filled } from "@fluentui/react-icons";
import { isDemoMode } from "../../../shared/auth/demoMode";
import type { AdvisorActivity } from "./useAdvisorActivity";
import { describeSecrets, findSecrets, redactSecrets } from "./secretGuard";

const useStyles = makeStyles({
  box: { display: "flex", flexDirection: "column", gap: "10px" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  you: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    padding: "8px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    whiteSpace: "pre-wrap",
  },
  advisor: {
    maxWidth: "95%",
    padding: "8px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    lineHeight: "1.5",
  },
  starters: { display: "flex", flexWrap: "wrap", gap: "8px" },
  row: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" },
});

export const STARTER_QUESTIONS = [
  "Is a personal ChatGPT or Claude subscription OK for work?",
  "What is the real difference between ChatGPT and Claude?",
  "Is paid Copilot worth it if we already have Microsoft 365?",
  "What would a custom AI agent do for a business like mine?",
  "How do I start learning AI for my role?",
];

/** Bold (**text**) inside one line, as React nodes: no HTML is injected. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>
  );
}

/** Paragraphs, "- " bullets and **bold**: the small Markdown subset the advisor writes. */
function ReplyText({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/\n\s*\n/)
        .map((b) => b.trim())
        .filter(Boolean)
        .map((block, i) => {
          const lines = block.split("\n").map((l) => l.trim());
          if (lines.every((l) => /^[-*] /.test(l))) {
            return (
              <ul key={i} style={{ margin: 0, paddingLeft: "20px" }}>
                {lines.map((l, j) => (
                  <li key={j}>{inline(l.slice(2))}</li>
                ))}
              </ul>
            );
          }
          return <Text key={i}>{inline(lines.join(" "))}</Text>;
        })}
    </>
  );
}

/** Typed questions to the advisor, answered from NOIT's guidance and the person's own answers. */
export function AdvisorChat({ activity, title = "Ask the advisor" }: { activity: AdvisorActivity; title?: string }) {
  const styles = useStyles();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thread = activity.session?.thread ?? [];
  const secrets = findSecrets(message);
  const [mailTo, setMailTo] = useState("");
  const [mailing, setMailing] = useState(false);
  const [mailNote, setMailNote] = useState<{ intent: "success" | "error"; text: string } | null>(null);
  const canEmail = !!activity.session?.canEmail && thread.length > 0;

  const emailMe = async () => {
    const to = mailTo.trim();
    if (activity.asksForAddress && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setMailNote({ intent: "error", text: "Add an email address we can send it to." });
      return;
    }
    setMailing(true);
    setMailNote(null);
    try {
      await activity.emailMe(activity.asksForAddress ? to : undefined);
      setMailNote({ intent: "success", text: activity.asksForAddress ? `Sent to ${to}.` : "Sent to your work email." });
    } catch (e) {
      setMailNote({ intent: "error", text: (e as { message?: string })?.message || "The email could not be sent just now. Try again." });
    } finally {
      setMailing(false);
    }
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question) return;
    // The server checks again and never passes a secret on; this stops it leaving the page at all.
    if (findSecrets(question).length) return;
    setBusy(true);
    setError(null);
    try {
      await activity.ask(question);
      setMessage("");
    } catch (e) {
      setError((e as { message?: string })?.message || "The advisor could not answer just now. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const rate = (turn: number, rating: "helped" | "not_helpful") => {
    activity.rateReply(turn, rating).catch(() => setError("Your rating did not save. Try again."));
  };

  return (
    <div className={styles.box}>
      <Title3>{title}</Title3>
      <Text className={styles.muted}>
        Type any question about choosing or using AI for your work. Answers follow NOIT Group's guidance and what you
        told us above. Never type a password, key, code or customer record here.
      </Text>
      {isDemoMode ? (
        <Text className={styles.muted}>Typed questions work when you are signed in.</Text>
      ) : !activity.ready ? (
        <Spinner size="tiny" label="Getting the advisor ready..." />
      ) : !activity.canAsk ? (
        <Text className={styles.muted}>Typed questions are not available right now. Try reloading the page.</Text>
      ) : (
        <>
          {thread.length === 0 && (
            <div className={styles.starters}>
              {STARTER_QUESTIONS.map((s) => (
                <Button key={s} size="small" shape="circular" disabled={busy} onClick={() => void send(s)}>
                  {s}
                </Button>
              ))}
            </div>
          )}
          {thread.map((t, i) =>
            t.from === "you" ? (
              <div key={i} className={styles.you}>
                {t.text}
              </div>
            ) : (
              <div key={i} className={styles.advisor}>
                <ReplyText text={t.text} />
                <div className={styles.row}>
                  <Button
                    size="small"
                    appearance="subtle"
                    aria-label="This helped"
                    icon={t.rating === "helped" ? <ThumbLike20Filled /> : <ThumbLike20Regular />}
                    onClick={() => rate(i, "helped")}
                  />
                  <Button
                    size="small"
                    appearance="subtle"
                    aria-label="This did not help"
                    icon={t.rating === "not_helpful" ? <ThumbDislike20Filled /> : <ThumbDislike20Regular />}
                    onClick={() => rate(i, "not_helpful")}
                  />
                </div>
              </div>
            )
          )}
          {busy && <Spinner size="tiny" label="Thinking it through..." />}
          {error && (
            <MessageBar intent="error">
              <MessageBarBody>{error}</MessageBarBody>
            </MessageBar>
          )}
          {secrets.length > 0 && (
            <MessageBar intent="warning">
              <MessageBarBody>
                This looks like it includes {describeSecrets(secrets)}. Take it out before you ask: never share
                passwords, keys or codes with any AI chat. If it is real, change it today.{" "}
                <Button size="small" appearance="transparent" onClick={() => setMessage(redactSecrets(message).text)}>
                  Remove it for me
                </Button>
              </MessageBarBody>
            </MessageBar>
          )}
          <Textarea
            value={message}
            maxLength={1000}
            resize="vertical"
            placeholder="For example: we are a 20 person title company on Microsoft 365. Where should we start?"
            onChange={(_, d) => setMessage(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(message);
            }}
          />
          <div className={styles.row}>
            <Button appearance="primary" icon={<Send24Regular />} disabled={busy || !message.trim() || secrets.length > 0} onClick={() => void send(message)}>
              Ask
            </Button>
          </div>
          {canEmail && (
            <div className={styles.row}>
              {activity.asksForAddress && (
                <Input
                  type="email"
                  aria-label="Your email address"
                  placeholder="you@company.com"
                  value={mailTo}
                  onChange={(_, d) => setMailTo(d.value)}
                />
              )}
              <Button icon={<Mail24Regular />} disabled={mailing} onClick={() => void emailMe()}>
                {mailing ? "Sending..." : activity.asksForAddress ? "Email me this conversation" : "Email this conversation to me"}
              </Button>
            </div>
          )}
          {mailNote && (
            <MessageBar intent={mailNote.intent}>
              <MessageBarBody>{mailNote.text}</MessageBarBody>
            </MessageBar>
          )}
        </>
      )}
    </div>
  );
}
