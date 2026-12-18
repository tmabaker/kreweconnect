import { useEffect, useMemo, useState } from "react";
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
  Dropdown,
  Option,
  Spinner,
  MessageBar,
  MessageBarBody,
  Table,
  TableHeader,
  TableRow,
  TableHeaderCell,
  TableBody,
  TableCell,
} from "@fluentui/react-components";
import { ArrowDownload24Regular, ArrowSync24Regular, Dismiss24Regular } from "@fluentui/react-icons";
import { isDemoMode } from "../../shared/auth/demoMode";
import {
  fetchAdvisorReview,
  fetchAdvisorSession,
  type AdvisorSessionFull,
  type AdvisorSummary,
} from "../../services/advisorService";
import { knownFit, OPTIONS, QUESTIONS, recommend, type Answers, type OptionKey } from "./advisor/advisorModel";

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "1200px" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  row: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" },
  stats: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" },
  stat: { display: "flex", flexDirection: "column", gap: "2px" },
  section: { display: "flex", flexDirection: "column", gap: "10px" },
  clickable: { cursor: "pointer" },
  selected: { backgroundColor: tokens.colorNeutralBackground1Selected },
  grid: { display: "grid", gridTemplateColumns: "minmax(160px, max-content) 1fr", gap: "4px 16px" },
  you: { padding: "8px 12px", borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorBrandBackground2, whiteSpace: "pre-wrap" },
  advisor: { padding: "8px 12px", borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, whiteSpace: "pre-wrap" },
  events: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, whiteSpace: "pre-wrap" },
});

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const optionName = (k: string) => OPTIONS[k as OptionKey]?.name ?? k;

/** An answer's value as the person saw it. */
function answerLabel(id: string, value: string | string[]): string {
  const q = QUESTIONS.find((x) => x.id === id);
  const values = Array.isArray(value) ? value : [value];
  return values.map((v) => q?.choices.find((c) => c.value === v)?.label ?? v).join(", ");
}

function csv(rows: AdvisorSummary[], tenants: Record<string, string>): string {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = ["started", "company", "person", "answered", "finished", "start_here", "questions", "replies_helped", "replies_not_helpful", "overall_helped", "sent_to_noit", "emailed", "prospect_name", "prospect_company", "prospect_email"];
  const lines = rows.map((r) =>
    [
      r.startedAt,
      tenants[r.tenantId] ?? r.tenantId,
      r.upn,
      r.answered,
      r.completed,
      r.startHere.map(optionName).join(" + "),
      r.questions,
      r.helpedReplies,
      r.unhelpfulReplies,
      r.rating === null ? "" : r.rating,
      r.sentToNoit,
      !!r.emailed,
      r.lead?.name,
      r.lead?.company,
      r.lead?.email,
    ]
      .map(cell)
      .join(",")
  );
  return [head.join(","), ...lines].join("\n");
}

/** NOIT only: every advisor session across every company, to review and improve the service. */
export function AdvisorReviewPage() {
  const styles = useStyles();
  const [data, setData] = useState<{ sessions: AdvisorSummary[]; tenants: Record<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState("all");
  const [onlyQuestions, setOnlyQuestions] = useState(false);
  const [onlyFinished, setOnlyFinished] = useState(false);
  const [onlyLeads, setOnlyLeads] = useState(false);
  const [open, setOpen] = useState<{ key: string; session: AdvisorSessionFull | null; tenantName: string | null } | null>(null);

  const load = () => {
    setError(null);
    setData(null);
    if (isDemoMode) {
      setData({ sessions: [], tenants: {} });
      return;
    }
    fetchAdvisorReview()
      .then(setData)
      .catch((e) => setError(e?.message || "Could not load advisor activity."));
  };
  useEffect(load, []);

  const rows = useMemo(
    () =>
      (data?.sessions ?? []).filter(
        (s) => (company === "all" || s.tenantId === company) && (!onlyQuestions || s.questions > 0) && (!onlyFinished || s.completed) && (!onlyLeads || !!s.lead)
      ),
    [data, company, onlyQuestions, onlyFinished, onlyLeads]
  );

  const stats = useMemo(() => {
    const rated = rows.filter((r) => r.rating !== null);
    const firstSteps: Record<string, number> = {};
    for (const r of rows) for (const k of r.startHere) firstSteps[k] = (firstSteps[k] ?? 0) + 1;
    return {
      sessions: rows.length,
      finished: rows.filter((r) => r.completed).length,
      questions: rows.reduce((n, r) => n + r.questions, 0),
      sent: rows.filter((r) => r.sentToNoit).length,
      leads: rows.filter((r) => r.lead).length,
      helped: rated.filter((r) => r.rating).length,
      rated: rated.length,
      repliesHelped: rows.reduce((n, r) => n + r.helpedReplies, 0),
      repliesNot: rows.reduce((n, r) => n + r.unhelpfulReplies, 0),
      firstSteps: Object.entries(firstSteps).sort((a, b) => b[1] - a[1]),
    };
  }, [rows]);

  const openSession = (r: AdvisorSummary) => {
    const key = `${r.tenantId}/${r.id}`;
    setOpen({ key, session: null, tenantName: null });
    fetchAdvisorSession(r.tenantId, r.id)
      .then(({ session, tenantName }) => setOpen((o) => (o?.key === key ? { key, session, tenantName } : o)))
      .catch((e) => {
        setOpen(null);
        setError(e?.message || "Could not open that session.");
      });
  };

  const download = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([csv(rows, data.tenants)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `kreweaim-advisor-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const companyName = (id: string) => data?.tenants[id] ?? id;
  const companies = Array.from(new Set((data?.sessions ?? []).map((s) => s.tenantId)));

  return (
    <div className={styles.page}>
      <div>
        <Title2>Advisor activity</Title2>
        <Text size={300} className={styles.muted}>
          Every "Find the right AI" session across every company and the public page: answers, the path shown, typed questions with the
          advisor's replies, ratings and each step taken. NOIT staff only. The most recent 300 sessions are shown.
        </Text>
      </div>

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}

      {!data && !error && <Spinner label="Loading advisor activity..." />}

      {data && (
        <>
          <div className={styles.row}>
            <Dropdown
              value={company === "all" ? "All companies" : companyName(company)}
              selectedOptions={[company]}
              onOptionSelect={(_, d) => setCompany(d.optionValue ?? "all")}
            >
              <Option value="all">All companies</Option>
              {companies.map((id) => (
                <Option key={id} value={id}>
                  {companyName(id)}
                </Option>
              ))}
            </Dropdown>
            <Checkbox label="Asked questions" checked={onlyQuestions} onChange={(_, d) => setOnlyQuestions(!!d.checked)} />
            <Checkbox label="Finished" checked={onlyFinished} onChange={(_, d) => setOnlyFinished(!!d.checked)} />
            <Checkbox label="Prospects who left details" checked={onlyLeads} onChange={(_, d) => setOnlyLeads(!!d.checked)} />
            <Button icon={<ArrowSync24Regular />} onClick={load}>
              Refresh
            </Button>
            <Button icon={<ArrowDownload24Regular />} disabled={!rows.length} onClick={download}>
              Export CSV
            </Button>
          </div>

          <div className={styles.stats}>
            {[
              ["Sessions", stats.sessions],
              ["Finished", stats.finished],
              ["Questions typed", stats.questions],
              ["Sent to NOIT", stats.sent],
              ["Prospects", stats.leads],
              ["Said it helped", stats.rated ? `${stats.helped} of ${stats.rated}` : "No ratings"],
              ["Reply ratings", `${stats.repliesHelped} up, ${stats.repliesNot} down`],
            ].map(([label, value]) => (
              <Card key={label as string}>
                <div className={styles.stat}>
                  <Text size={200} className={styles.muted}>
                    {label}
                  </Text>
                  <Text size={600} weight="semibold">
                    {value}
                  </Text>
                </div>
              </Card>
            ))}
          </div>
          {stats.firstSteps.length > 0 && (
            <Text className={styles.muted}>
              First steps shown: {stats.firstSteps.map(([k, n]) => `${optionName(k)} ${n}`).join(", ")}
            </Text>
          )}

          {rows.length === 0 ? (
            <Card>
              <Text>No sessions match yet.</Text>
            </Card>
          ) : (
            <Card>
              <Table size="small" aria-label="Advisor sessions">
                <TableHeader>
                  <TableRow>
                    <TableHeaderCell>Started</TableHeaderCell>
                    <TableHeaderCell>Company</TableHeaderCell>
                    <TableHeaderCell>Person</TableHeaderCell>
                    <TableHeaderCell>Progress</TableHeaderCell>
                    <TableHeaderCell>Start here</TableHeaderCell>
                    <TableHeaderCell>Questions</TableHeaderCell>
                    <TableHeaderCell>Feedback</TableHeaderCell>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const key = `${r.tenantId}/${r.id}`;
                    return (
                      <TableRow
                        key={key}
                        className={`${styles.clickable} ${open?.key === key ? styles.selected : ""}`}
                        onClick={() => openSession(r)}
                      >
                        <TableCell>{when(r.startedAt)}</TableCell>
                        <TableCell>{companyName(r.tenantId)}</TableCell>
                        <TableCell>{r.lead ? `${r.lead.name}, ${r.lead.company}` : r.upn || "Visitor"}</TableCell>
                        <TableCell>
                          {r.completed ? (
                            <Badge appearance="tint" color="success">
                              Finished
                            </Badge>
                          ) : (
                            `${r.answered} of ${QUESTIONS.length}`
                          )}
                          {r.sentToNoit && (
                            <Badge appearance="tint" color="brand" style={{ marginLeft: 6 }}>
                              Sent to NOIT
                            </Badge>
                          )}
                          {r.emailed && (
                            <Badge appearance="tint" color="informative" style={{ marginLeft: 6 }}>
                              Emailed
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>{r.startHere.map(optionName).join(" + ")}</TableCell>
                        <TableCell>{r.questions || ""}</TableCell>
                        <TableCell>
                          {r.rating === null ? "" : r.rating ? "Helped" : "Did not help"}
                          {r.unhelpfulReplies > 0 && ` · ${r.unhelpfulReplies} reply down`}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          )}

          {open && (
            <Card>
              {!open.session ? (
                <Spinner size="small" label="Opening session..." />
              ) : (
                <div className={styles.section}>
                  <div className={styles.row} style={{ justifyContent: "space-between" }}>
                    <Title3>
                      {open.session.lead?.name || open.session.upn || "Visitor"} · {open.tenantName ?? open.session.tenantId}
                    </Title3>
                    <Button appearance="subtle" icon={<Dismiss24Regular />} aria-label="Close" onClick={() => setOpen(null)} />
                  </div>
                  <Text className={styles.muted}>
                    Started {when(open.session.startedAt)}, last activity {when(open.session.updatedAt)}
                    {open.session.completedAt ? `, finished ${when(open.session.completedAt)}` : ", not finished"}
                    {open.session.sentToNoitAt ? `, sent to NOIT ${when(open.session.sentToNoitAt)}` : ""}
                    {open.session.emails?.length
                      ? `, emailed to ${open.session.emails.map((m) => `${m.to} ${when(m.at)}`).join(" and ")}`
                      : ""}
                    .
                  </Text>

                  {open.session.lead && (
                    <>
                      <Text weight="semibold">Prospect</Text>
                      <div className={styles.grid}>
                        {(
                          [
                            ["Name", open.session.lead.name],
                            ["Company", open.session.lead.company],
                            ["Email", open.session.lead.email],
                            ["Phone", open.session.lead.phone],
                            ["Company size", open.session.lead.size],
                            ["Note", open.session.lead.message],
                            ["Sent", when(open.session.lead.at)],
                          ] as Array<[string, string | null]>
                        )
                          .filter(([, v]) => v)
                          .map(([label, v]) => (
                            <div key={label} style={{ display: "contents" }}>
                              <Text className={styles.muted}>{label}</Text>
                              {label === "Email" ? <a href={`mailto:${v}`}>{v}</a> : <Text style={{ whiteSpace: "pre-wrap" }}>{v}</Text>}
                            </div>
                          ))}
                      </div>
                    </>
                  )}

                  <Text weight="semibold">Answers</Text>
                  {Object.keys(open.session.answers).length ? (
                    <div className={styles.grid}>
                      {QUESTIONS.filter((q) => open.session!.answers[q.id] !== undefined).map((q) => (
                        <div key={q.id} style={{ display: "contents" }}>
                          <Text className={styles.muted}>{q.prompt}</Text>
                          <Text>{answerLabel(q.id, open.session!.answers[q.id])}</Text>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Text className={styles.muted}>No answers yet.</Text>
                  )}

                  {open.session.known && (
                    <>
                      <Text weight="semibold">
                        What NOIT knew{open.session.known.source === "cipp" ? " (read through CIPP)" : ""}
                      </Text>
                      {(() => {
                        const fit = knownFit(open.session.known, recommend(open.session.answers as Answers, open.session.known).path);
                        return (
                          <ul style={{ margin: 0, paddingLeft: "20px" }}>
                            {[...fit.facts, ...fit.notes].map((line) => (
                              <li key={line}>
                                <Text>{line}</Text>
                              </li>
                            ))}
                            {open.session.known.gaps.length > 0 && (
                              <li>
                                <Text className={styles.muted}>Could not read: {open.session.known.gaps.join(", ")}</Text>
                              </li>
                            )}
                          </ul>
                        );
                      })()}
                    </>
                  )}

                  {open.session.result && (
                    <>
                      <Text weight="semibold">Path shown</Text>
                      <ol style={{ margin: 0, paddingLeft: 20 }}>
                        {open.session.result.path.map((p) => (
                          <li key={p.label}>
                            {p.label}: {p.options.map(optionName).join(" or ")}
                          </li>
                        ))}
                      </ol>
                      <Text size={200} className={styles.muted}>
                        Scores:{" "}
                        {Object.entries(open.session.result.scores)
                          .sort((a, b) => b[1] - a[1])
                          .map(([k, v]) => `${optionName(k)} ${v}`)
                          .join(", ")}
                      </Text>
                    </>
                  )}

                  <Text weight="semibold">Questions and replies</Text>
                  {open.session.thread.length ? (
                    open.session.thread.map((t, i) => (
                      <div key={i} className={t.from === "you" ? styles.you : styles.advisor}>
                        <Text size={200} className={styles.muted}>
                          {t.from === "you" ? "Asked" : `Advisor${t.model ? ` (${t.model})` : ""}`} · {when(t.at)}
                          {t.rating ? ` · rated ${t.rating === "helped" ? "helpful" : "not helpful"}` : ""}
                        </Text>
                        {t.text}
                      </div>
                    ))
                  ) : (
                    <Text className={styles.muted}>No typed questions.</Text>
                  )}

                  {open.session.rating && (
                    <Text>
                      <strong>Overall:</strong> {open.session.rating.helped ? "Helped" : "Did not help"}
                      {open.session.rating.note ? `. "${open.session.rating.note}"` : ""}
                    </Text>
                  )}

                  <Text weight="semibold">Every step</Text>
                  <div className={styles.events}>
                    {open.session.events.map((e) => `${when(e.at)}  ${e.type}${e.detail ? `  ${e.detail}` : ""}`).join("\n")}
                  </div>
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
