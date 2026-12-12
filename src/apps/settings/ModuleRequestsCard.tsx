import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  MessageBar,
  MessageBarBody,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  tokens,
} from "@fluentui/react-components";
import { Cart24Regular } from "@fluentui/react-icons";
import {
  fetchModuleRequests,
  MODULE_INFO,
  resolveModuleRequest,
  type ModuleRequest,
  type RequestStatus,
} from "../../services/moduleService";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const STATUS_COLOR: Record<RequestStatus, "warning" | "success" | "informative"> = {
  pending: "warning",
  provisioned: "success",
  declined: "informative",
};

/** NOIT staff: client requests to purchase and provision a Krewe Suite module. */
export function ModuleRequestsCard() {
  const [rows, setRows] = useState<ModuleRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => fetchModuleRequests().then(setRows, (e) => setError(e?.message ?? "Could not load requests."));
  useEffect(() => {
    load();
  }, []);

  const mark = async (r: ModuleRequest, status: RequestStatus) => {
    setBusy(r.id);
    setError(null);
    try {
      await resolveModuleRequest(r.tenantId, r.id, status);
      await load();
    } catch (e: any) {
      setError(e?.message ?? "That did not save.");
    } finally {
      setBusy(null);
    }
  };

  const pending = rows?.filter((r) => r.status === "pending").length ?? 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <Cart24Regular />
        <Text weight="semibold" size={400}>Module requests</Text>
        {pending > 0 && <Badge color="warning">{pending} waiting</Badge>}
      </div>
      <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
        Clients ask here to purchase and provision a module they can see but not open. Marking a request
        provisioned records it; grant the access itself in the module: a KreweBenchmark invitation, the
        KREWEREVIEW_CLIENT_ACCESS app setting, a KreweGovernance user, or the KreweAIM Members group.
      </Text>
      {error && <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
      {!rows && !error && <Spinner size="small" label="Loading requests" />}
      {rows && rows.length === 0 && <Text>No requests yet.</Text>}
      {rows && rows.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <Table size="small" aria-label="Module requests">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Company</TableHeaderCell>
                <TableHeaderCell>Person</TableHeaderCell>
                <TableHeaderCell>Module</TableHeaderCell>
                <TableHeaderCell>Note</TableHeaderCell>
                <TableHeaderCell>Asked</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.tenantName ?? r.tenantId}</TableCell>
                  <TableCell>{r.requestedByName ?? r.requestedBy}</TableCell>
                  <TableCell>{MODULE_INFO[r.module]?.name ?? r.module}</TableCell>
                  <TableCell>{r.note ?? ""}</TableCell>
                  <TableCell>{shortDate(r.requestedAt)}</TableCell>
                  <TableCell>
                    <Badge appearance="tint" color={STATUS_COLOR[r.status]}>{r.status}</Badge>
                  </TableCell>
                  <TableCell>
                    {r.status === "pending" ? (
                      <div style={{ display: "flex", gap: "6px" }}>
                        <Button size="small" appearance="primary" disabled={busy === r.id} onClick={() => mark(r, "provisioned")}>Provisioned</Button>
                        <Button size="small" disabled={busy === r.id} onClick={() => mark(r, "declined")}>Decline</Button>
                      </div>
                    ) : (
                      <Button size="small" appearance="subtle" disabled={busy === r.id} onClick={() => mark(r, "pending")}>Reopen</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
