import { useState } from "react";
import { makeStyles, tokens, Text, Title3, Button, Input, Textarea, Checkbox, Dropdown, Option, Field, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { Send24Regular } from "@fluentui/react-icons";
import { COMPANY_SIZES, publicAdvisorClient, type LeadIn } from "../../../services/advisorService";
import type { AdvisorActivity } from "./useAdvisorActivity";
import { findSecrets } from "./secretGuard";

const useStyles = makeStyles({
  box: { display: "flex", flexDirection: "column", gap: "12px" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" },
  // Hidden from people and screen readers; bots fill it in.
  trap: { position: "absolute", left: "-10000px", width: "1px", height: "1px", overflow: "hidden" },
});

const EMPTY: LeadIn = { name: "", company: "", email: "", phone: "", size: "", message: "", consent: false, website: "" };

/**
 * The public advisor's call to action: a prospect leaves their details so
 * NOIT Group can set AI up with them safely. Saved with their session and
 * shown to NOIT in Advisor Activity.
 */
export function LeadForm({ activity }: { activity: AdvisorActivity }) {
  const styles = useStyles();
  const [lead, setLead] = useState<LeadIn>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = !!activity.session?.leadSaved;
  const set = (k: keyof LeadIn) => (v: string | boolean) => setLead((l) => ({ ...l, [k]: v }));
  const ready = lead.name.trim() && lead.company.trim() && /\S+@\S+\.\S+/.test(lead.email) && lead.consent;

  const submit = async () => {
    const id = activity.session?.id;
    if (!id) {
      setError("The form is not available right now. Try reloading the page.");
      return;
    }
    if (findSecrets(lead.message).length) {
      setError("Your note looks like it includes a password, key or card number. Take it out before you send.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      activity.replace(await publicAdvisorClient.contact(id, lead));
    } catch (e) {
      setError((e as { message?: string })?.message || "That did not go through. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.box}>
      <Title3>Have NOIT Group set it up with you</Title3>
      {saved ? (
        <MessageBar intent="success">
          <MessageBarBody>Thank you. NOIT Group has your details and your results, and will be in touch.</MessageBarBody>
        </MessageBar>
      ) : (
        <>
          <Text className={styles.muted}>
            NOIT Group is a Louisiana managed IT and cybersecurity company. We set up business AI accounts with the
            right security settings, connect them to your systems safely, and help your people learn them. Leave your
            details and we will reach out for a free conversation about your results.
          </Text>
          <div className={styles.grid}>
            <Field label="Your name" required>
              <Input value={lead.name} maxLength={80} autoComplete="name" onChange={(_, d) => set("name")(d.value)} />
            </Field>
            <Field label="Company" required>
              <Input value={lead.company} maxLength={120} autoComplete="organization" onChange={(_, d) => set("company")(d.value)} />
            </Field>
            <Field label="Work email" required>
              <Input type="email" value={lead.email} maxLength={160} autoComplete="email" onChange={(_, d) => set("email")(d.value)} />
            </Field>
            <Field label="Phone">
              <Input type="tel" value={lead.phone} maxLength={40} autoComplete="tel" onChange={(_, d) => set("phone")(d.value)} />
            </Field>
            <Field label="Company size">
              <Dropdown
                placeholder="Number of people"
                value={lead.size}
                selectedOptions={lead.size ? [lead.size] : []}
                onOptionSelect={(_, d) => set("size")(d.optionValue ?? "")}
              >
                {COMPANY_SIZES.map((s) => (
                  <Option key={s} value={s}>
                    {s}
                  </Option>
                ))}
              </Dropdown>
            </Field>
          </div>
          <Field label="Anything you would like us to know? (optional)">
            <Textarea value={lead.message} maxLength={1000} resize="vertical" onChange={(_, d) => set("message")(d.value)} />
          </Field>
          <div className={styles.trap} aria-hidden="true">
            <label>
              Website
              <input tabIndex={-1} autoComplete="off" value={lead.website} onChange={(e) => set("website")(e.target.value)} />
            </label>
          </div>
          <Checkbox
            checked={lead.consent}
            onChange={(_, d) => set("consent")(!!d.checked)}
            label="NOIT Group may contact me about my results. My answers and questions here are shared with NOIT Group."
          />
          {error && (
            <MessageBar intent="error">
              <MessageBarBody>{error}</MessageBarBody>
            </MessageBar>
          )}
          <div>
            <Button appearance="primary" icon={<Send24Regular />} disabled={busy || !ready || !activity.canAsk} onClick={() => void submit()}>
              Send to NOIT Group
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
