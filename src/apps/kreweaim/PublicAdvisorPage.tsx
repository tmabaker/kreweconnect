import { makeStyles, tokens, Text } from "@fluentui/react-components";
import { Fleur } from "../../shared/components/AimMark";
import { AiAdvisorPage } from "./AiAdvisorPage";

const useStyles = makeStyles({
  shell: { minHeight: "100vh", display: "flex", flexDirection: "column", backgroundColor: tokens.colorNeutralBackground2 },
  bar: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "12px 20px",
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  main: { flex: 1, width: "100%", maxWidth: "980px", margin: "0 auto", padding: "16px" },
  foot: { padding: "16px 20px", textAlign: "center", color: tokens.colorNeutralForeground3 },
});

/**
 * "Find the right AI for your business": the KreweAIM Advisor for anyone,
 * no sign in, at /app/ai-advisor. The same generic questions as the signed in
 * advisor, nothing looked up about the visitor, and a contact form so the
 * people who want help can reach NOIT Group (Tammy, 2026-12-18).
 */
export function PublicAdvisorPage() {
  const styles = useStyles();
  return (
    <div className={styles.shell}>
      <header className={styles.bar}>
        <Fleur size={24} />
        <Text weight="semibold" size={400}>
          NOIT Group
        </Text>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          Enterprise Tools. Louisiana Soul.
        </Text>
      </header>
      <main className={styles.main}>
        <AiAdvisorPage audience="public" />
      </main>
      <footer className={styles.foot}>
        <Text size={200}>
          New Orleans &amp; South East IT Group, a Louisiana managed IT and cybersecurity company.{" "}
          <a href="https://noitgroup.com" style={{ color: "inherit" }}>
            noitgroup.com
          </a>
        </Text>
      </footer>
    </div>
  );
}
