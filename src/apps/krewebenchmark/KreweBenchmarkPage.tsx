import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  Switch,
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
  Tab,
  TabList,
  Popover,
  PopoverTrigger,
  PopoverSurface,
  RadioGroup,
  Radio,
} from "@fluentui/react-components";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpload24Regular,
  Delete24Regular,
  PersonAdd24Regular,
  LockClosed24Regular,
  Copy24Regular,
  Checkmark24Regular,
  Info16Regular,
  Add16Regular,
  Dismiss16Regular,
  DocumentText16Regular,
} from "@fluentui/react-icons";
import { isDemoMode } from "../../shared/auth/demoMode";
import { NotProvisionedNotice } from "../../shared/components/NotProvisionedNotice";
import { BenchmarkMark } from "../../shared/components/BenchmarkMark";
import { useTenantContext } from "../../shared/hooks/useTenantContext";
import {
  calculate,
  calculatePlan,
  defaultPlatformMode,
  seatCostsFor,
  DEMO_BENCHMARK,
  fetchBenchmarkClients,
  fetchMyBenchmark,
  fetchTenantBenchmark,
  inviteToBenchmark,
  publishBenchmark,
  revokeBenchmarkInvite,
  withdrawBenchmark,
  withHardware,
  type Benchmark,
  type BenchmarkClientStatus,
  type BenchmarkGroup,
  type BenchmarkInfo,
  type BenchmarkInvite,
  type BenchmarkMe,
  type BenchmarkRole,
  type PlatformMode,
} from "../../services/benchmarkService";

// Krewe Suite palette (BRAND.md): purple, gold, green.
const MIX_COLORS = ["#7B4DB0", "#D4A843", "#2A8F4F", "#A0AEC0", "#5B2D8E", "#E8C76A", "#1B6B3A"];

const useStyles = makeStyles({
  page: { display: "flex", flexDirection: "column", gap: "20px", maxWidth: "1100px" },
  header: { display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" },
  muted: { display: "block", color: tokens.colorNeutralForeground3 },
  row: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" },
  tiles: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" },
  tile: { display: "flex", flexDirection: "column", gap: "4px" },
  tileValue: { fontSize: "28px", lineHeight: "36px", fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: "tabular-nums" },
  gold: { color: "#E8C76A" },
  mixBar: { display: "flex", height: "14px", borderRadius: tokens.borderRadiusCircular, overflow: "hidden", gap: "2px" },
  legend: { display: "flex", gap: "16px", flexWrap: "wrap", marginTop: "8px" },
  swatch: { display: "inline-block", width: "10px", height: "10px", borderRadius: "2px", marginRight: "6px" },
  calc: { display: "grid", gridTemplateColumns: "minmax(260px, 1fr) minmax(260px, 1fr)", gap: "24px", "@media (max-width: 768px)": { gridTemplateColumns: "1fr" } },
  calcInputs: { display: "flex", flexDirection: "column", gap: "12px" },
  calcOut: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "16px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground3,
    borderTop: "3px solid #D4A843",
  },
  line: { display: "flex", justifyContent: "space-between", gap: "12px", fontVariantNumeric: "tabular-nums" },
  big: { fontSize: "24px", fontWeight: tokens.fontWeightSemibold },
  num: { textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", paddingLeft: "20px" },
  // Fluent wraps a header label in a flex box, so text-align alone leaves it at the left edge.
  numHead: { textAlign: "right", whiteSpace: "normal", paddingLeft: "20px", "& .fui-TableHeaderCell__button": { justifyContent: "flex-end", textAlign: "right" } },
  colWide: { width: "52%" },
  colName: { width: "26%" },
  tableWrap: { overflowX: "auto" },
  section: { display: "flex", flexDirection: "column", gap: "12px" },
  admin: { borderLeft: "3px solid #7B4DB0" },
  clickRow: { cursor: "pointer" },
  infoBtn: { minWidth: "auto", height: "20px", padding: "0 2px", verticalAlign: "middle", color: tokens.colorNeutralForeground3 },
  infoSurface: { maxWidth: "360px", display: "flex", flexDirection: "column", gap: "8px" },
  nameCell: { display: "inline-flex", alignItems: "center", gap: "2px" },
  planRow: { display: "flex", alignItems: "center", gap: "8px", padding: "4px", borderRadius: tokens.borderRadiusMedium, borderLeft: "3px solid transparent" },
  planRowOn: { borderLeft: "3px solid #D4A843", backgroundColor: tokens.colorNeutralBackground3 },
  planRole: { flexGrow: 1, minWidth: 0 },
  planCount: { width: "88px" },
});

const usd = (n: number, cents = true) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

const longDate = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

// ─── The benchmark itself (what an invited client sees) ─────────────

const BASIS: Record<BenchmarkInfo["basis"], { label: string; color: "success" | "warning" | "brand" | "informative" }> = {
  contract: { label: "From the contract", color: "success" },
  invoice: { label: "From invoices", color: "success" },
  quote: { label: "From a quote", color: "brand" },
  estimate: { label: "Estimate", color: "warning" },
  measured: { label: "Measured", color: "brand" },
  budget: { label: "From the budget", color: "informative" },
  "list price": { label: "List price", color: "informative" },
};

/**
 * The information behind a number. When a KreweReview contract backs it, the
 * note opens that agreement; a client without KreweReview lands on its
 * request-access notice there, and the contract API still checks the caller.
 */
function InfoButton({ info, label, tenantId }: { info?: BenchmarkInfo; label: string; tenantId: string }) {
  const s = useStyles();
  const navigate = useNavigate();
  if (!info) return null;
  const basis = BASIS[info.basis] ?? BASIS.estimate;
  return (
    <Popover withArrow positioning="above-start">
      <PopoverTrigger disableButtonEnhancement>
        <Button className={s.infoBtn} appearance="transparent" size="small" icon={<Info16Regular />} aria-label={`Where ${label} comes from`} />
      </PopoverTrigger>
      <PopoverSurface className={s.infoSurface}>
        <div className={s.row}>
          <Text weight="semibold">{label}</Text>
          <Badge appearance="tint" color={basis.color}>{basis.label}</Badge>
        </div>
        <Text size={300}>{info.detail}</Text>
        {(info.source || info.asOf) && (
          <Text size={200} className={s.muted}>
            {info.source ? `Source: ${info.source}` : ""}
            {info.source && info.asOf ? ", " : ""}
            {info.asOf ? `as of ${longDate(info.asOf)}` : ""}
          </Text>
        )}
        {info.contractId && (
          <Button
            appearance="secondary"
            size="small"
            icon={<DocumentText16Regular />}
            onClick={() => navigate(`/krewereview/${tenantId}/${info.contractId}`)}
          >
            Open the contract in KreweReview
          </Button>
        )}
      </PopoverSurface>
    </Popover>
  );
}

function Tile({ label, value, note, accent }: { label: string; value: string; note?: string; accent?: boolean }) {
  const s = useStyles();
  return (
    <Card className={s.tile}>
      <Text size={200} className={s.muted}>{label}</Text>
      <span className={`${s.tileValue} ${accent ? s.gold : ""}`}>{value}</span>
      {note && <Text size={200} className={s.muted}>{note}</Text>}
    </Card>
  );
}

function CostMix({ b }: { b: Benchmark }) {
  const s = useStyles();
  const total = b.costMix.reduce((a, c) => a + c.monthly, 0);
  if (!total) return null;
  return (
    <Card>
      <Title3>Where the money goes</Title3>
      <Text className={s.muted}>
        Monthly technology spend across every role, by kind of cost. Where you see the info icon beside a figure, select it to see where the number came from.
      </Text>
      <div className={s.mixBar} role="img" aria-label="Cost mix">
        {b.costMix.map((c, i) => (
          <div key={c.name} style={{ width: `${(c.monthly / total) * 100}%`, backgroundColor: MIX_COLORS[i % MIX_COLORS.length] }} />
        ))}
      </div>
      <div className={s.legend}>
        {b.costMix.map((c, i) => (
          <Text key={c.name} size={300}>
            <span className={s.swatch} style={{ backgroundColor: MIX_COLORS[i % MIX_COLORS.length] }} />
            {c.name}: {usd(c.monthly, false)} ({Math.round((c.monthly / total) * 100)}%)
            <InfoButton info={c.info} label={c.name} tenantId={b.tenantId} />
          </Text>
        ))}
      </div>
    </Card>
  );
}

interface DraftRow {
  id: number;
  role: string;
  headcount: string;
}

let nextRowId = 1;
const countOf = (v: string) => Math.max(0, Math.min(10000, parseInt(v, 10) || 0));
const shortTitle = (r: BenchmarkRole) => r.title || r.role;

function Calculator({ b, equipment }: { b: Benchmark; equipment: boolean }) {
  const s = useStyles();
  const biggest = useMemo(() => [...b.roles].sort((x, y) => y.people - x.people)[0], [b]);
  const [rows, setRows] = useState<DraftRow[]>([{ id: nextRowId++, role: biggest.role, headcount: "1" }]);
  const [selected, setSelected] = useState(0);
  const [hardware, setHardware] = useState(equipment);
  const [platformMode, setPlatformMode] = useState<PlatformMode>(defaultPlatformMode(b));
  useEffect(() => setPlatformMode(defaultPlatformMode(b)), [b]);
  useEffect(() => {
    setRows([{ id: nextRowId++, role: biggest.role, headcount: "1" }]);
    setSelected(0);
  }, [biggest]);
  useEffect(() => setHardware(equipment), [equipment]);
  const hasSeatCosts = (b.seatCosts ?? []).length > 0;
  const sorted = useMemo(() => [...b.roles].sort((x, y) => x.role.localeCompare(y.role)), [b]);

  const opts = { includeHardware: hardware, platformMode };
  const plan = calculatePlan(b, rows.map((r) => ({ role: r.role, headcount: countOf(r.headcount) })), opts);
  const current = rows[Math.min(selected, rows.length - 1)];
  const role = b.roles.find((r) => r.role === current.role) ?? biggest;
  const one = calculate(b, role, { ...opts, headcount: 1 });
  const seats = seatCostsFor(b, role);

  const update = (i: number, patch: Partial<DraftRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => {
    setRows((rs) => rs.filter((_, j) => j !== i));
    setSelected((k) => Math.max(0, k >= i ? k - 1 : k));
  };
  const add = () => {
    const used = new Set(rows.map((r) => r.role));
    const next = sorted.find((r) => !used.has(r.role)) ?? sorted[0];
    setRows((rs) => [...rs, { id: nextRowId++, role: next.role, headcount: "1" }]);
    setSelected(rows.length);
  };

  return (
    <Card>
      <Title3>Plan the next hire</Title3>
      <Text className={s.muted}>
        Add one or more job titles and how many people in each. Every title is priced from its own licenses, support and seats.
      </Text>
      <div className={s.calc}>
        <div className={s.calcInputs}>
          <Text weight="semibold">Job titles</Text>
          {rows.map((r, i) => (
            <div key={r.id} className={`${s.planRow} ${i === selected ? s.planRowOn : ""}`} onFocusCapture={() => setSelected(i)} onClick={() => setSelected(i)}>
              <Dropdown
                className={s.planRole}
                aria-label={`Job title ${i + 1}`}
                value={r.role}
                selectedOptions={[r.role]}
                onOptionSelect={(_, d) => d.optionValue && update(i, { role: d.optionValue })}
              >
                {sorted.map((x) => (
                  <Option key={x.role} value={x.role} text={x.role}>
                    {x.role}
                  </Option>
                ))}
              </Dropdown>
              <Input
                className={s.planCount}
                aria-label={`How many people as ${r.role}`}
                type="number"
                min={0}
                max={10000}
                value={r.headcount}
                onChange={(_, d) => update(i, { headcount: d.value })}
              />
              {rows.length > 1 && (
                <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label={`Remove ${r.role}`} onClick={(e) => (e.stopPropagation(), remove(i))} />
              )}
            </div>
          ))}
          <div>
            <Button appearance="secondary" size="small" icon={<Add16Regular />} onClick={add}>
              Add a job title
            </Button>
          </div>
          <Switch
            checked={hardware}
            onChange={(_, d) => setHardware(d.checked)}
            label="New equipment for each person, priced by job title"
          />
          <Field
            label="Company platforms"
            hint={
              platformMode === "seat"
                ? "Counts only what grows with each person, such as per-user fees and seats. The network, servers and firm-wide systems stay the same."
                : platformMode === "average"
                  ? "Adds the firm-wide average, fixed costs included. Useful for comparing roles, but it overstates what one more person adds."
                  : undefined
            }
          >
            <RadioGroup value={platformMode} onChange={(_, d) => setPlatformMode(d.value as PlatformMode)}>
              {hasSeatCosts && <Radio value="seat" label="Only what grows with each person" />}
              <Radio value="average" label={`Full average share (${usd(b.totals.platformsPerPersonMonthly)} per person a month)`} />
              <Radio value="none" label="Leave out" />
            </RadioGroup>
          </Field>
          <div>
            <Text weight="semibold" size={300}>What one {shortTitle(role)} carries</Text>
            {role.products.map((p) => (
              <div key={p.name} className={s.line}>
                <span className={s.nameCell}>
                  <Text size={300}>{p.name}{p.qty !== 1 ? ` × ${p.qty}` : ""}</Text>
                  <InfoButton info={p.info} label={p.name} tenantId={b.tenantId} />
                </span>
                <Text size={300}>{usd(p.monthly)}</Text>
              </div>
            ))}
            <div className={s.line}>
              <Text size={300}>Support, {role.supportHoursPerYear.toFixed(1)} hours a year at {usd(b.assumptions.supportRate, false)}</Text>
              <Text size={300}>{usd(role.supportMonthly)}</Text>
            </div>
            {platformMode === "seat" &&
              seats.map((c) => (
                <div key={c.name} className={s.line}>
                  <span className={s.nameCell}>
                    <Text size={300}>{c.name}</Text>
                    <InfoButton info={c.info} label={c.name} tenantId={b.tenantId} />
                  </span>
                  <Text size={300}>{usd(c.monthly)}</Text>
                </div>
              ))}
            {hardware && (
              <div className={s.line}>
                <Text size={300}>Equipment: {role.kit ?? "no kit"}{role.kitPriceComplete ? "" : ", price still pending"}</Text>
                <Text size={300}>{usd(role.kitUpfront, false)} up front</Text>
              </div>
            )}
          </div>
        </div>
        <div className={s.calcOut} aria-live="polite">
          <Text className={s.muted}>One {shortTitle(role)}, per month</Text>
          {one.lines.map((l) => (
            <div key={l.label} className={s.line}>
              <Text>{l.label}</Text>
              <Text>{usd(l.perPersonMonthly)}</Text>
            </div>
          ))}
          <div className={s.line}>
            <Text weight="semibold">True cost per person</Text>
            <Text weight="semibold">{usd(one.perPersonMonthly)}</Text>
          </div>
          <div style={{ height: 12 }} />
          <Text className={s.muted}>Your plan, per month</Text>
          {plan.rows.map((r, i) => (
            <div key={rows[i]?.id ?? i} className={s.line}>
              <Text>
                {r.headcount} × {shortTitle(r.role)}
              </Text>
              <Text>{usd(r.result.monthly)}</Text>
            </div>
          ))}
          <div style={{ height: 8 }} />
          <Text className={s.muted}>For {plan.people} {plan.people === 1 ? "person" : "people"}</Text>
          <div className={s.line}>
            <Text>Monthly</Text>
            <span className={`${s.big} ${s.gold}`}>{usd(plan.monthly)}</span>
          </div>
          <div className={s.line}>
            <Text>First year</Text>
            <span className={s.big}>{usd(plan.firstYear, false)}</span>
          </div>
          {hardware && plan.hardwareUpfront > 0 && (
            <Text size={200} className={s.muted}>
              First year includes {usd(plan.hardwareUpfront, false)} of equipment paid up front.
            </Text>
          )}
        </div>
      </div>
    </Card>
  );
}

function GroupTable({ rows, label }: { rows: BenchmarkGroup[]; label: string }) {
  const s = useStyles();
  return (
    <div className={s.tableWrap}>
      <Table size="small" aria-label={`True cost by ${label.toLowerCase()}`}>
        <TableHeader>
          <TableRow>
            <TableHeaderCell className={s.colName}>{label}</TableHeaderCell>
            <TableHeaderCell className={s.numHead}>People</TableHeaderCell>
            <TableHeaderCell className={s.numHead}>Per person / mo</TableHeaderCell>
            <TableHeaderCell className={s.numHead}>Monthly</TableHeaderCell>
            <TableHeaderCell className={s.numHead}>Annual</TableHeaderCell>
            <TableHeaderCell className={s.numHead}>Support hours / yr</TableHeaderCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((g) => (
            <TableRow key={g.name}>
              <TableCell>{g.name}</TableCell>
              <TableCell className={s.num}>{g.people}</TableCell>
              <TableCell className={s.num}>{usd(g.perPersonMonthly)}</TableCell>
              <TableCell className={s.num}>{usd(g.monthly, false)}</TableCell>
              <TableCell className={s.num}>{usd(g.monthly * 12, false)}</TableCell>
              <TableCell className={s.num}>{g.supportHours.toFixed(1)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Breakdown({ b, equipment }: { b: Benchmark; equipment: boolean }) {
  const s = useStyles();
  const [tab, setTab] = useState<"roles" | "departments" | "locations" | "platforms">("roles");
  const roles = useMemo(() => [...b.roles].sort((x, y) => y.fullyLoadedMonthly * y.people - x.fullyLoadedMonthly * x.people), [b]);
  return (
    <Card>
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as typeof tab)}>
        <Tab value="roles">By role</Tab>
        <Tab value="departments">By department</Tab>
        {b.locations.length > 0 && <Tab value="locations">By location</Tab>}
        <Tab value="platforms">Company platforms</Tab>
      </TabList>
      {tab === "roles" && (
        <div className={s.tableWrap}>
          <Table size="small" aria-label="True cost by role">
            <TableHeader>
              <TableRow>
                <TableHeaderCell className={s.colName}>Role</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>People</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Software + services</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Support</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>True cost / mo</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Fully loaded / mo</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Role total / mo</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.map((r) => (
                <TableRow key={r.role}>
                  <TableCell>
                    {r.title || r.role}
                    <Text size={200} className={s.muted}>{r.department}</Text>
                  </TableCell>
                  <TableCell className={s.num}>{r.people}</TableCell>
                  <TableCell className={s.num}>{usd(r.softwareMonthly)}</TableCell>
                  <TableCell className={s.num}>{usd(r.supportMonthly)}</TableCell>
                  <TableCell className={s.num}>{usd(r.trueCostMonthly)}</TableCell>
                  <TableCell className={s.num}>{usd(r.fullyLoadedMonthly)}</TableCell>
                  <TableCell className={s.num}>{usd(r.fullyLoadedMonthly * r.people, false)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {tab === "departments" && <GroupTable rows={b.departments} label="Department" />}
      {tab === "locations" && (
        <>
          {equipment && (
            <Text size={200} className={s.muted}>
              Location figures are shown as measured, without equipment. Roles, departments and the totals above include it.
            </Text>
          )}
          <GroupTable rows={b.locations} label="Location" />
        </>
      )}
      {tab === "platforms" && (
        <div className={s.tableWrap}>
          <Text className={s.muted}>Company-wide costs that are not tied to one seat, spread evenly per person in the fully loaded figures.</Text>
          <Table size="small" aria-label="Company platforms">
            <TableHeader>
              <TableRow>
                <TableHeaderCell className={s.colWide}>Platform</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Annual</TableHeaderCell>
                <TableHeaderCell className={s.numHead}>Per person / mo</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {b.platforms.map((p) => (
                <TableRow key={p.name}>
                  <TableCell>
                    <span className={s.nameCell}>
                      {p.name}
                      <InfoButton info={p.info} label={p.name} tenantId={b.tenantId} />
                    </span>
                  </TableCell>
                  <TableCell className={s.num}>{p.annual == null ? <Badge appearance="tint" color="warning">Pending</Badge> : usd(p.annual, false)}</TableCell>
                  <TableCell className={s.num}>{usd(p.perPersonMonthly)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

export function BenchmarkView({ b: published }: { b: Benchmark }) {
  const s = useStyles();
  // Equipment is a switch by design: NOIT sets each client's default when it
  // publishes, and anyone viewing can turn it on or off for the whole page.
  const [equipment, setEquipment] = useState(published.assumptions.includeHardware === true);
  useEffect(() => setEquipment(published.assumptions.includeHardware === true), [published]);
  const b = useMemo(() => withHardware(published, equipment), [published, equipment]);
  const pending = b.platforms.some((p) => p.pending);
  const kitsPending = b.roles.some((r) => r.kitUpfront > 0 && !r.kitPriceComplete);
  return (
    <>
      <div className={s.row}>
        <Switch
          checked={equipment}
          onChange={(_, d) => setEquipment(d.checked)}
          label={equipment ? "Equipment included, spread over its life" : "Equipment not included"}
        />
        {equipment && kitsPending && (
          <Badge appearance="tint" color="warning">Some kit prices are still pending</Badge>
        )}
      </div>
      <div className={s.tiles}>
        <Tile label="True cost per person" value={usd(b.totals.perPersonMonthly)} note="per month, fully loaded" accent />
        <Tile label="Monthly technology spend" value={usd(b.totals.monthly, false)} note={`${b.totals.people} people`} />
        <Tile label="Annual" value={usd(b.totals.annual, false)} />
        <Tile label="Roles measured" value={String(b.roles.length)} note={`${b.departments.length} departments`} />
      </div>
      <Calculator b={published} equipment={equipment} />
      <CostMix b={b} />
      <Breakdown b={b} equipment={equipment} />
      <Text size={200} className={s.muted}>
        Measured {longDate(b.measuredOn)} from licenses, devices, support tickets and invoices. Support is priced at{" "}
        {usd(b.assumptions.supportRate, false)} an hour; equipment, when included, is spread over {b.assumptions.hardwareLifeMonths} months.
        {pending ? " Some company platforms are still waiting on documents, so the fully loaded figures will rise when they arrive." : ""}
      </Text>
    </>
  );
}

// ─── NOIT administration ────────────────────────────────────────────

function ClientsOverview({ onPick }: { onPick: (c: BenchmarkClientStatus) => void }) {
  const s = useStyles();
  const [clients, setClients] = useState<BenchmarkClientStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchBenchmarkClients().then(setClients, (e) => setError(e?.message ?? "Could not load clients."));
  }, []);
  if (error) return <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>;
  if (!clients) return <Spinner label="Loading clients" />;
  return (
    <Card>
      <Title3>Clients</Title3>
      <Text className={s.muted}>Pick a client to publish its benchmark or manage who is invited.</Text>
      <div className={s.tableWrap}>
        <Table size="small" aria-label="Client benchmarks">
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Client</TableHeaderCell>
              <TableHeaderCell>Measured</TableHeaderCell>
              <TableHeaderCell className={s.numHead}>People</TableHeaderCell>
              <TableHeaderCell className={s.numHead}>Per person / mo</TableHeaderCell>
              <TableHeaderCell className={s.numHead}>Invited</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.map((c) => (
              <TableRow key={c.tenantId} className={s.clickRow} onClick={() => onPick(c)}>
                <TableCell>{c.name}</TableCell>
                <TableCell>{c.measuredOn ? longDate(c.measuredOn) : <Badge appearance="tint" color="informative">Not published</Badge>}</TableCell>
                <TableCell className={s.num}>{c.people ?? ""}</TableCell>
                <TableCell className={s.num}>{c.perPersonMonthly == null ? "" : usd(c.perPersonMonthly)}</TableCell>
                <TableCell className={s.num}>{c.invites}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}

function InviteMessage({ invite, client }: { invite: BenchmarkInvite; client: string }) {
  const [copied, setCopied] = useState(false);
  const text =
    `You're invited to KreweBenchmark, the true cost of technology for every role at ${client || "your company"}. ` +
    `Sign in with ${invite.email} at https://krewesuite.noitgroup.com/app/krewebenchmark to see it.`;
  return (
    <Button
      size="small"
      appearance="subtle"
      icon={copied ? <Checkmark24Regular /> : <Copy24Regular />}
      onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}
    >
      {copied ? "Copied" : "Copy invite message"}
    </Button>
  );
}

function AdminPanel({ tenantId, tenantName }: { tenantId: string; tenantName: string }) {
  const s = useStyles();
  const [data, setData] = useState<{ benchmark: Benchmark | null; invites: BenchmarkInvite[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    setError(null);
    fetchTenantBenchmark(tenantId).then(setData, (e) => setError(e?.message ?? "Could not load this client."));
  };
  useEffect(load, [tenantId]);

  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await what();
      setNotice(done);
      load();
    } catch (e: any) {
      setError(e?.message ?? "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await f.text());
    } catch {
      setError("That file is not JSON. Upload the benchmark_<client>.json that publish_benchmark.py wrote.");
      return;
    }
    await run(() => publishBenchmark(tenantId, parsed), "Benchmark published. Invited people see it now.");
    if (fileRef.current) fileRef.current.value = "";
  };

  if (!data && !error) return <Spinner label="Loading" />;
  const b = data?.benchmark ?? null;
  return (
    <>
      <Card className={s.admin}>
        <Title3>Publish for {tenantName}</Title3>
        {b ? (
          <Text className={s.muted}>
            Live: measured {longDate(b.measuredOn)}, published {b.publishedAt ? longDate(b.publishedAt) : ""}
            {b.publishedBy ? ` by ${b.publishedBy}` : ""}.
          </Text>
        ) : (
          <Text className={s.muted}>Nothing published yet. Invited people see a "being prepared" note until you publish.</Text>
        )}
        {b && (
          <Switch
            checked={b.assumptions.includeHardware === true}
            disabled={busy}
            onChange={(_, d) =>
              run(
                () => publishBenchmark(tenantId, { ...b, assumptions: { ...b.assumptions, includeHardware: d.checked } }),
                d.checked ? "Equipment now counts by default for this client." : "Equipment is now left out by default for this client."
              )
            }
            label="Count equipment by default for this client (viewers can still switch it)"
          />
        )}
        <Text size={200} className={s.muted}>
          Build the file with noit-client-tools <code>tools/truecost/publish_benchmark.py</code> from the recalculated TrueCost workbook.
        </Text>
        <div className={s.row}>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <Button appearance="primary" icon={<ArrowUpload24Regular />} disabled={busy} onClick={() => fileRef.current?.click()}>
            {b ? "Replace benchmark" : "Publish benchmark"}
          </Button>
          {b && (
            <Button
              icon={<Delete24Regular />}
              disabled={busy}
              onClick={() => window.confirm(`Withdraw the ${tenantName} benchmark? Invited people will no longer see it.`) && run(() => withdrawBenchmark(tenantId), "Benchmark withdrawn.")}
            >
              Withdraw
            </Button>
          )}
        </div>
      </Card>

      <Card className={s.admin}>
        <Title3>Invitations</Title3>
        <Text className={s.muted}>Only these people at {tenantName} can open the benchmark. Use the address they sign in to Microsoft 365 with.</Text>
        <div className={s.row}>
          <Input placeholder="name@company.com" value={email} onChange={(_, d) => setEmail(d.value)} aria-label="Sign-in address" style={{ minWidth: 260 }} />
          <Input placeholder="Name (optional)" value={name} onChange={(_, d) => setName(d.value)} aria-label="Name" />
          <Button
            icon={<PersonAdd24Regular />}
            disabled={busy || !email.trim()}
            onClick={() =>
              run(async () => {
                await inviteToBenchmark(tenantId, email.trim(), name.trim());
                setEmail("");
                setName("");
              }, "Invited. Send them the invite message so they know where to look.")
            }
          >
            Invite
          </Button>
        </div>
        {data && data.invites.length > 0 ? (
          <div className={s.tableWrap}>
            <Table size="small" aria-label="Invited people">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>Person</TableHeaderCell>
                  <TableHeaderCell>Invited</TableHeaderCell>
                  <TableHeaderCell>First opened</TableHeaderCell>
                  <TableHeaderCell />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.invites.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      {i.name ?? i.email}
                      {i.name && <Text size={200} className={s.muted}>{i.email}</Text>}
                    </TableCell>
                    <TableCell>{longDate(i.invitedAt)}</TableCell>
                    <TableCell>{i.firstOpenedAt ? longDate(i.firstOpenedAt) : "Not yet"}</TableCell>
                    <TableCell>
                      <div className={s.row}>
                        <InviteMessage invite={i} client={b?.client || tenantName} />
                        <Button
                          size="small"
                          appearance="subtle"
                          icon={<Delete24Regular />}
                          disabled={busy}
                          onClick={() => run(() => revokeBenchmarkInvite(tenantId, i.id), `${i.email} can no longer open the benchmark.`)}
                        >
                          Revoke
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <Text>No one is invited yet.</Text>
        )}
      </Card>

      {notice && <MessageBar intent="success"><MessageBarBody>{notice}</MessageBarBody></MessageBar>}
      {error && <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
      {b && (
        <>
          <Title3>What invited people see</Title3>
          <BenchmarkView b={b} />
        </>
      )}
    </>
  );
}

// ─── Page ───────────────────────────────────────────────────────────

function Header({ client, children }: { client?: string; children?: ReactNode }) {
  const s = useStyles();
  return (
    <div className={s.header}>
      <BenchmarkMark size={44} />
      <div>
        <Title2>KreweBenchmark{client ? `: ${client}` : ""}</Title2>
        <Text className={s.muted}>Know what every seat really costs.</Text>
      </div>
      {children}
    </div>
  );
}

export function KreweBenchmarkPage() {
  const s = useStyles();
  const { selectedTenant, setSelectedTenant } = useTenantContext();
  const [me, setMe] = useState<BenchmarkMe | null>(isDemoMode ? { access: "invited", benchmark: DEMO_BENCHMARK } : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemoMode) return;
    fetchMyBenchmark().then(setMe, (e) => setError(e?.message ?? "KreweBenchmark could not load."));
  }, []);

  if (error) {
    return (
      <div className={s.page}>
        <Header />
        <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>
      </div>
    );
  }
  if (!me) return <Spinner label="Loading KreweBenchmark" />;

  if (me.access === "msp") {
    const all = selectedTenant.tenantId === "all";
    return (
      <div className={s.page}>
        <Header client={all ? undefined : selectedTenant.displayName}>
          <Badge appearance="tint" color="brand">NOIT staff</Badge>
        </Header>
        {all ? (
          <ClientsOverview onPick={(c) => setSelectedTenant({ tenantId: c.tenantId, displayName: c.name })} />
        ) : (
          <AdminPanel key={selectedTenant.tenantId} tenantId={selectedTenant.tenantId} tenantName={selectedTenant.displayName} />
        )}
      </div>
    );
  }

  if (me.access === "none") {
    return (
      <div className={s.page}>
        <Header />
        <NotProvisionedNotice module="krewebenchmark" title="" />
      </div>
    );
  }

  const b = me.benchmark;
  return (
    <div className={s.page}>
      <Header client={b?.client}>
        <Badge appearance="tint" color="brand" icon={<LockClosed24Regular />}>Invitation only</Badge>
      </Header>
      {b ? (
        <BenchmarkView b={b} />
      ) : (
        <Card>
          <Text weight="semibold">Your benchmark is being prepared.</Text>
          <Text className={s.muted}>NOIT is measuring your licenses, devices and support history. It appears here as soon as it is published.</Text>
        </Card>
      )}
    </div>
  );
}
