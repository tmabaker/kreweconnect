import { useCallback, useEffect, useState } from "react";
import {
  makeStyles,
  tokens,
  Title2,
  Title3,
  Text,
  Card,
  Badge,
  Button,
  Input,
  Field,
  Textarea,
  Spinner,
  MessageBar,
  MessageBarBody,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
  Radio,
  RadioGroup,
} from "@fluentui/react-components";
import { CalendarAdd24Regular, CheckmarkCircle24Regular, Target24Regular, DocumentText24Regular } from "@fluentui/react-icons";
import {
  checkInGoal,
  completeAssignment,
  downloadFile,
  fetchMyWork,
  fetchMyWorkConfig,
  fetchEvaluation,
  fetchMyEvaluations,
  fetchReview,
  saveEvaluation,
  reviewAction,
  type Answers,
  type Assignment,
  type EvaluationDetail,
  type EvaluationSummary,
  type Goal,
  type MyWork,
  type MyWorkConfig,
  type ReviewDetail,
} from "../../services/myWorkService";

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "960px" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  section: { display: "flex", flexDirection: "column", gap: "10px" },
  card: { display: "flex", flexDirection: "column", gap: "8px", padding: "14px 16px" },
  row: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" },
  grow: { flexGrow: 1, minWidth: "200px" },
  form: { display: "flex", flexDirection: "column", gap: "10px" },
  quote: {
    whiteSpace: "pre-wrap",
    padding: "8px 12px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
});

const fmtDate = (ymd: string) =>
  ymd ? new Date(`${ymd.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
const fmtWhen = (iso: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const message = (err: unknown) => (err as { message?: string })?.message || "Something went wrong. Please try again.";

function statusColor(s: string): "danger" | "warning" | "success" | "informative" {
  if (s === "overdue") return "danger";
  if (s === "pending_verification" || s === "shared") return "warning";
  if (s === "completed" || s === "acknowledged" || s === "closed" || s === "waived") return "success";
  return "informative";
}

export function MyWorkPage() {
  const styles = useStyles();
  const [work, setWork] = useState<MyWork | null>(null);
  const [cfg, setCfg] = useState<MyWorkConfig | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [completing, setCompleting] = useState<Assignment | null>(null);
  const [checkin, setCheckin] = useState<Goal | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [evaluations, setEvaluations] = useState<EvaluationSummary[]>([]);
  const [evaluationId, setEvaluationId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const w = await fetchMyWork();
      setWork(w);
      if (w.available && !cfg) setCfg(await fetchMyWorkConfig().catch(() => null));
      // Evaluations this person writes about colleagues. Older portals do not have them; that is fine.
      if (w.available && w.features?.performance) setEvaluations((await fetchMyEvaluations().catch(() => ({ value: [] }))).value);
    } catch (err) {
      setError(message(err));
    }
  }, [cfg]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const download = async (path: string, name: string) => {
    try {
      await downloadFile(path, name);
    } catch (err) {
      setError(message(err));
    }
  };

  if (!work && !error) return <Spinner label="Loading your work" />;

  if (work && !work.available) {
    return (
      <div className={styles.page}>
        <Title2>My Work</Title2>
        <MessageBar intent="info">
          <MessageBarBody>
            {work.reason === "no_record"
              ? work.message || "We could not find a current employee record for your account. Your HR team can help."
              : "Your company does not have training or performance reviews in KreweSuite yet."}
          </MessageBarBody>
        </MessageBar>
      </div>
    );
  }

  const creditLabel = cfg?.training?.creditLabel || "credits";
  const open = (work?.assignments || []).filter((a) => a.status === "assigned");
  const done = (work?.assignments || []).filter((a) => a.status !== "assigned");

  return (
    <div className={styles.page}>
      <div>
        <Title2>My Work</Title2>
        {work?.person && (
          <Text className={styles.muted}>
            {[work.person.name, work.person.title, work.person.managerName && `Manager: ${work.person.managerName}`].filter(Boolean).join(" · ")}
          </Text>
        )}
      </div>

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}
      {notice && (
        <MessageBar intent="success">
          <MessageBarBody>{notice}</MessageBarBody>
        </MessageBar>
      )}

      {evaluations.length > 0 && (
        <section className={styles.section}>
          <Title3>Evaluations to complete</Title3>
          <Text className={styles.muted}>Your answers go to HR only. The people you evaluate do not see them.</Text>
          {evaluations.map((e) => (
            <Card key={e.id} className={styles.card}>
              <div className={styles.row}>
                <div className={styles.grow}>
                  <Text weight="semibold" block>{e.personName}</Text>
                  <Text className={styles.muted}>{[e.personTitle, e.formLabel, e.cycleName, `Due ${fmtDate(e.dueDate)}`].filter(Boolean).join(" · ")}</Text>
                </div>
                <Badge appearance="tint" color={e.overdue ? "danger" : e.status === "draft" ? "warning" : "informative"}>
                  {e.overdue ? "Overdue" : e.statusLabel}
                </Badge>
                <Button onClick={() => setEvaluationId(e.id)}>{e.status === "draft" ? "Continue" : "Start"}</Button>
              </div>
            </Card>
          ))}
        </section>
      )}

      {work?.features?.training && (
        <section className={styles.section}>
          <div className={styles.row}>
            <Title3 className={styles.grow}>Training</Title3>
            {typeof work.creditsThisYear === "number" && (
              <Badge appearance="tint" color="brand">
                {work.creditsThisYear} {creditLabel} this year
              </Badge>
            )}
          </div>
          {open.length === 0 && <Text className={styles.muted}>You have no open training assignments.</Text>}
          {open.map((a) => (
            <Card key={a.id} className={styles.card}>
              <div className={styles.row}>
                <Text weight="semibold" className={styles.grow}>{a.courseTitle}</Text>
                <Badge appearance="tint" color={statusColor(a.displayStatus)}>{a.statusLabel}</Badge>
              </div>
              <Text className={styles.muted}>
                {[a.dueDate && `Due ${fmtDate(a.dueDate)}`, a.credits ? `${a.credits} ${creditLabel}` : "", a.note].filter(Boolean).join(" · ")}
              </Text>
              <div className={styles.row}>
                <Button appearance="primary" icon={<CheckmarkCircle24Regular />} onClick={() => setCompleting(a)}>
                  Mark complete
                </Button>
                {a.sessionId && (
                  <Button icon={<CalendarAdd24Regular />} onClick={() => download(`training/sessions/${a.sessionId}/ics`, "session.ics")}>
                    Add to calendar
                  </Button>
                )}
              </div>
            </Card>
          ))}

          {(work.upcomingSessions || []).length > 0 && (
            <>
              <Text weight="semibold">Upcoming sessions</Text>
              {work.upcomingSessions!.map((s) => (
                <Card key={s.id} className={styles.card}>
                  <div className={styles.row}>
                    <div className={styles.grow}>
                      <Text weight="semibold" block>{s.title}</Text>
                      <Text className={styles.muted}>
                        {[fmtWhen(s.start), s.location, s.instructor].filter(Boolean).join(" · ")}
                      </Text>
                    </div>
                    <Button icon={<CalendarAdd24Regular />} onClick={() => download(`training/sessions/${s.id}/ics`, "session.ics")}>
                      Add to calendar
                    </Button>
                  </div>
                </Card>
              ))}
            </>
          )}

          {done.length > 0 && (
            <>
              <Text weight="semibold">Completed and in review</Text>
              {done.map((a) => (
                <Card key={a.id} className={styles.card}>
                  <div className={styles.row}>
                    <Text className={styles.grow}>
                      {a.courseTitle}
                      {a.completedOn ? ` · ${fmtDate(a.completedOn)}` : ""}
                      {a.credits ? ` · ${a.credits} ${creditLabel}` : ""}
                    </Text>
                    <Badge appearance="tint" color={statusColor(a.status)}>{a.statusLabel}</Badge>
                    {a.evidence && (
                      <Button size="small" icon={<DocumentText24Regular />} onClick={() => download(`training/assignments/${a.id}/evidence`, a.evidence!.name)}>
                        Proof
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </>
          )}
        </section>
      )}

      {work?.features?.performance && (
        <>
          <section className={styles.section}>
            <Title3>Goals</Title3>
            {(work.goals || []).length === 0 && <Text className={styles.muted}>No goals have been set for you yet.</Text>}
            {(work.goals || []).map((g) => {
              const last = g.checkins?.length ? g.checkins[g.checkins.length - 1] : null;
              return (
                <Card key={g.id} className={styles.card}>
                  <div className={styles.row}>
                    <Target24Regular />
                    <Text weight="semibold" className={styles.grow}>{g.name}</Text>
                    {g.status !== "active" && <Badge appearance="tint">{g.status}</Badge>}
                  </div>
                  {g.description && <Text>{g.description}</Text>}
                  <Text className={styles.muted}>
                    {[
                      g.target && `Target: ${g.target}${g.unit && g.unit !== "yes/no" ? ` ${g.unit}` : ""}`,
                      g.periodEnd && `By ${fmtDate(g.periodEnd)}`,
                      last && `Latest: ${last.value || last.note} (${fmtDate(last.at)}, ${last.byName})`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {g.status === "active" && (
                    <div>
                      <Button onClick={() => setCheckin(g)}>Check in</Button>
                    </div>
                  )}
                </Card>
              );
            })}
          </section>

          <section className={styles.section}>
            <Title3>Performance reviews</Title3>
            {(work.reviews || []).length === 0 && <Text className={styles.muted}>You have no reviews scheduled.</Text>}
            {(work.reviews || []).map((r) => (
              <Card key={r.id} className={styles.card}>
                <div className={styles.row}>
                  <div className={styles.grow}>
                    <Text weight="semibold" block>{r.typeLabel}</Text>
                    <Text className={styles.muted}>
                      {[`Due ${fmtDate(r.dueDate)}`, r.reviewerName && `with ${r.reviewerName}`, r.meetingAt && `Meeting ${fmtWhen(r.meetingAt)}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </div>
                  <Badge appearance="tint" color={statusColor(r.status)}>{r.statusLabel}</Badge>
                  <Button onClick={() => setReviewId(r.id)}>{r.status === "shared" ? "Read and acknowledge" : "Open"}</Button>
                  {r.meetingAt && (
                    <Button icon={<CalendarAdd24Regular />} onClick={() => download(`performance/reviews/${r.id}/ics`, "review.ics")}>
                      Add to calendar
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </section>
        </>
      )}

      {completing && (
        <CompleteDialog
          assignment={completing}
          maxBytes={cfg?.training?.maxEvidenceBytes || 10 * 1024 * 1024}
          needsVerification={!!cfg?.training?.requireVerification}
          onClose={() => setCompleting(null)}
          onDone={(text) => {
            setCompleting(null);
            setNotice(text);
            void load();
          }}
        />
      )}
      {checkin && (
        <CheckinDialog
          goal={checkin}
          onClose={() => setCheckin(null)}
          onDone={() => {
            setCheckin(null);
            setNotice("Your check-in was saved.");
            void load();
          }}
        />
      )}
      {evaluationId && (
        <EvaluationDialog
          id={evaluationId}
          onClose={() => setEvaluationId(null)}
          onDone={(text) => {
            setEvaluationId(null);
            setNotice(text);
            void load();
          }}
        />
      )}
      {reviewId && (
        <ReviewDialog
          id={reviewId}
          onClose={() => setReviewId(null)}
          onDone={(text) => {
            setReviewId(null);
            setNotice(text);
            void load();
          }}
        />
      )}
    </div>
  );
}

function CompleteDialog(props: {
  assignment: Assignment;
  maxBytes: number;
  needsVerification: boolean;
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const styles = useStyles();
  const [completedOn, setCompletedOn] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (file && file.size > props.maxBytes) {
      setError(`That file is larger than ${Math.round(props.maxBytes / 1048576)} MB.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await completeAssignment(props.assignment.id, { completedOn, note, file });
      props.onDone(
        res.assignment.status === "pending_verification"
          ? "Thank you. Your completion was sent for verification."
          : "Thank you. Your training is marked complete.",
      );
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{props.assignment.courseTitle}</DialogTitle>
          <DialogContent className={styles.form}>
            {error && (
              <MessageBar intent="error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}
            <Field label="Date completed">
              <Input type="date" value={completedOn} onChange={(_, d) => setCompletedOn(d.value)} />
            </Field>
            <Field label="Note (optional)">
              <Textarea value={note} onChange={(_, d) => setNote(d.value)} />
            </Field>
            <Field label="Proof of completion (optional)" hint="A certificate as a PDF, image or Word file.">
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.doc" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </Field>
            {props.needsVerification && <Text className={styles.muted}>Your manager or HR will verify this before it counts.</Text>}
          </DialogContent>
          <DialogActions>
            <Button onClick={props.onClose} disabled={busy}>Cancel</Button>
            <Button appearance="primary" onClick={submit} disabled={busy || !completedOn}>
              {busy ? "Saving" : "Mark complete"}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function CheckinDialog(props: { goal: Goal; onClose: () => void; onDone: () => void }) {
  const styles = useStyles();
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { goal } = props;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await checkInGoal(goal.id, value, note);
      props.onDone();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Check in: {goal.name}</DialogTitle>
          <DialogContent className={styles.form}>
            {error && (
              <MessageBar intent="error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}
            <Field label={`Where you are now${goal.unit && goal.unit !== "yes/no" ? ` (${goal.unit})` : ""}`} hint={goal.target ? `Target: ${goal.target}` : undefined}>
              <Input value={value} maxLength={60} onChange={(_, d) => setValue(d.value)} />
            </Field>
            <Field label="Note">
              <Textarea value={note} maxLength={1000} onChange={(_, d) => setNote(d.value)} />
            </Field>
          </DialogContent>
          <DialogActions>
            <Button onClick={props.onClose} disabled={busy}>Cancel</Button>
            <Button appearance="primary" onClick={submit} disabled={busy || (!value.trim() && !note.trim())}>
              {busy ? "Saving" : "Save check-in"}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function ReviewDialog(props: { id: string; onClose: () => void; onDone: (notice: string) => void }) {
  const styles = useStyles();
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchReview(props.id).then(setDetail, (err) => setError(message(err)));
  }, [props.id]);

  const act = async (action: "self_assess" | "acknowledge") => {
    setBusy(true);
    setError("");
    try {
      await reviewAction(props.id, action, action === "self_assess" ? { text } : { comment: text });
      props.onDone(action === "self_assess" ? "Your self-assessment was sent to your reviewer." : "Thank you. Your acknowledgment was recorded.");
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  const r = detail?.review;
  const scaleLabel = (v: number | null) => (v == null ? "" : detail?.scale.find((s) => s.value === v)?.label || String(v));
  const canSelf = !!detail?.actions.includes("self_assess");
  const canAck = !!detail?.actions.includes("acknowledge");
  const sharedYet = !!r && !["scheduled", "in_progress"].includes(r.status);

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface style={{ maxWidth: "720px" }}>
        <DialogBody>
          <DialogTitle>{r ? r.typeLabel : "Review"}</DialogTitle>
          <DialogContent className={styles.form}>
            {error && (
              <MessageBar intent="error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}
            {!r && !error && <Spinner />}
            {r && (
              <>
                <Text className={styles.muted}>
                  {[`Due ${fmtDate(r.dueDate)}`, r.reviewerName && `Reviewer: ${r.reviewerName}`, r.statusLabel].filter(Boolean).join(" · ")}
                </Text>
                {!sharedYet && (
                  <Text>Your reviewer is still working on this review. You will see it here once it is shared with you.</Text>
                )}
                {sharedYet && (
                  <>
                    {r.overall != null && (
                      <Text>
                        <strong>Overall:</strong> {scaleLabel(r.overall)}
                      </Text>
                    )}
                    {r.ratings.map((x) => (
                      <div key={x.key}>
                        <Text weight="semibold" block>
                          {x.label}
                          {x.rating != null ? `: ${scaleLabel(x.rating)}` : ""}
                        </Text>
                        {(x.target || x.actual) && (
                          <Text className={styles.muted}>{[x.target && `Target ${x.target}`, x.actual && `Actual ${x.actual}`].filter(Boolean).join(" · ")}</Text>
                        )}
                        {x.comment && <Text block>{x.comment}</Text>}
                      </div>
                    ))}
                    {([
                      ["Strengths", r.strengths],
                      ["Development", r.development],
                      ["Comments", r.comments],
                      ["Next steps", r.nextSteps],
                    ] as const)
                      .filter(([, v]) => v)
                      .map(([label, v]) => (
                        <div key={label}>
                          <Text weight="semibold" block>{label}</Text>
                          <div className={styles.quote}>{v}</div>
                        </div>
                      ))}
                  </>
                )}
                {r.selfAssessment && (
                  <div>
                    <Text weight="semibold" block>Your self-assessment</Text>
                    <div className={styles.quote}>{r.selfAssessment.text}</div>
                  </div>
                )}
                {r.acknowledgment && (
                  <Text className={styles.muted}>You acknowledged this review on {fmtDate(r.acknowledgment.at)}.</Text>
                )}
                {canSelf && (
                  <Field label="Your self-assessment" hint="Your reviewer reads this before your meeting.">
                    <Textarea value={text} rows={8} maxLength={6000} onChange={(_, d) => setText(d.value)} />
                  </Field>
                )}
                {canAck && (
                  <>
                    <Text>{detail?.acknowledgmentText}</Text>
                    <Field label="Comments (optional)">
                      <Textarea value={text} rows={4} maxLength={4000} onChange={(_, d) => setText(d.value)} />
                    </Field>
                  </>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={props.onClose} disabled={busy}>Close</Button>
            {canSelf && (
              <Button appearance="primary" disabled={busy || !text.trim()} onClick={() => act("self_assess")}>
                Submit self-assessment
              </Button>
            )}
            {canAck && (
              <Button appearance="primary" disabled={busy} onClick={() => act("acknowledge")}>
                Acknowledge
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function EvaluationDialog(props: { id: string; onClose: () => void; onDone: (notice: string) => void }) {
  const styles = useStyles();
  const [detail, setDetail] = useState<EvaluationDetail | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchEvaluation(props.id).then(
      (d) => {
        setDetail(d);
        setAnswers(d.evaluation.answers || {});
      },
      (err) => setError(message(err)),
    );
  }, [props.id]);

  const set = (key: string, part: "value" | "comment", v: string) =>
    setAnswers((a) => ({ ...a, [key]: { value: a[key]?.value || "", comment: a[key]?.comment || "", [part]: v } }));

  const save = async (submit: boolean) => {
    setBusy(true);
    setError("");
    try {
      await saveEvaluation(props.id, answers, submit);
      props.onDone(submit ? "Your evaluation was sent to HR." : "Your answers were saved. You can finish later.");
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  const e = detail?.evaluation;
  const questions = e?.form?.questions || [];
  const edit = !!detail?.canAnswer;
  let section = "";

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface style={{ maxWidth: "760px" }}>
        <DialogBody>
          <DialogTitle>{e ? `${e.formLabel}: ${e.personName}` : "Evaluation"}</DialogTitle>
          <DialogContent className={styles.form}>
            {error && (
              <MessageBar intent="error">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}
            {!detail && !error && <Spinner />}
            {e && (
              <>
                <Text className={styles.muted}>{[e.personTitle, e.cycleName, `Due ${fmtDate(e.dueDate)}`].filter(Boolean).join(" · ")}</Text>
                {detail?.cycle?.instructions && <div className={styles.quote}>{detail.cycle.instructions}</div>}
                {e.form?.intro && <Text>{e.form.intro}</Text>}
                {!edit && <Text>{e.status === "submitted" ? "You submitted this evaluation. Ask HR to reopen it if you need to change an answer." : "This evaluation is closed."}</Text>}
                {questions.map((q) => {
                  const heading = q.section && q.section !== section ? q.section : "";
                  if (q.section) section = q.section;
                  const a = answers[q.key] || { value: "", comment: "" };
                  return (
                    <div key={q.key} className={styles.form}>
                      {heading && <Title3>{heading}</Title3>}
                      {q.kind === "choice" ? (
                        <Field label={q.text} hint={q.help || undefined} required={q.required}>
                          <RadioGroup layout="horizontal" value={a.value} disabled={!edit} onChange={(_, d) => set(q.key, "value", d.value)}>
                            {q.options.map((o) => (
                              <Radio key={o} value={o} label={o} />
                            ))}
                          </RadioGroup>
                        </Field>
                      ) : (
                        <Field label={q.text} hint={q.help || undefined} required={q.required}>
                          <Textarea value={a.value} rows={4} maxLength={6000} disabled={!edit} onChange={(_, d) => set(q.key, "value", d.value)} />
                        </Field>
                      )}
                      {q.kind === "choice" && q.comment && (
                        <Field label="Comments">
                          <Textarea value={a.comment || ""} rows={2} maxLength={4000} disabled={!edit} onChange={(_, d) => set(q.key, "comment", d.value)} />
                        </Field>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={props.onClose} disabled={busy}>Close</Button>
            {edit && <Button disabled={busy} onClick={() => save(false)}>Save draft</Button>}
            {edit && (
              <Button appearance="primary" disabled={busy} onClick={() => save(true)}>
                Submit to HR
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
