import { useState } from "react";
import {
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  MessageBar,
  MessageBarBody,
  Text,
  Textarea,
  Title2,
  tokens,
} from "@fluentui/react-components";
import { Cart24Regular, LockClosed24Regular } from "@fluentui/react-icons";
import { MODULE_INFO, requestModule, type ModuleKey, type ModuleRequest } from "../../services/moduleService";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { AccessRequestText } from "./NoAccessNotice";

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

/**
 * Shown when a client opens a Krewe Suite module that is not provisioned for
 * them: what the module does, and a button to ask NOIT to purchase and
 * provision it. A request already waiting is shown instead of the button.
 */
export function NotProvisionedNotice({ module, title }: { module: ModuleKey; title?: string }) {
  const info = MODULE_INFO[module];
  const { access, refresh } = useModuleAccess();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<ModuleRequest | null>(null);

  const waiting = sent ?? access?.requests.find((r) => r.module === module && r.status === "pending") ?? null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { request } = await requestModule(module, note);
      setSent(request);
      setOpen(false);
      setNote("");
      refresh();
    } catch (e: any) {
      setError(e?.message ?? "The request did not go through. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "680px" }}>
      {title !== "" && <Title2>{title ?? info.name}</Title2>}
      <Card>
        <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
          <LockClosed24Regular style={{ color: "#D4A843", flexShrink: 0 }} />
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <Text weight="semibold" size={500}>{info.name} isn't provisioned for your account yet</Text>
            <Text size={300}>{info.blurb}</Text>
            {waiting ? (
              <MessageBar intent="success">
                <MessageBarBody>
                  You asked for {info.name} on {longDate(waiting.requestedAt)}. NOIT Group has your request and will reach out to set it up.
                </MessageBarBody>
              </MessageBar>
            ) : (
              <div>
                <Button appearance="primary" icon={<Cart24Regular />} onClick={() => setOpen(true)}>
                  Request to purchase and provision
                </Button>
              </div>
            )}
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              <AccessRequestText fallback="Questions? Contact NOIT Group." />
            </Text>
          </div>
        </div>
      </Card>

      <Dialog open={open} onOpenChange={(_, d) => !busy && setOpen(d.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Request {info.name}</DialogTitle>
            <DialogContent>
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <Text>
                  NOIT Group will reach out about pricing and setup. Nothing is purchased until you approve a quote.
                </Text>
                <Field label="Anything we should know? (optional)">
                  <Textarea value={note} maxLength={1000} onChange={(_, d) => setNote(d.value)} placeholder="Who needs it, and by when" />
                </Field>
                {error && (
                  <MessageBar intent="error">
                    <MessageBarBody>{error}</MessageBarBody>
                  </MessageBar>
                )}
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              <Button appearance="primary" disabled={busy} onClick={submit}>{busy ? "Sending" : "Send request"}</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
