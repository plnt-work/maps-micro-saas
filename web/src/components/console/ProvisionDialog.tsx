/**
 * ProvisionDialog — provisioning sheet for new tenants (Google-light).
 *
 * Two-step:
 *   1. Form (tenant id + display name)
 *   2. API key reveal — shown once, copyable, then dismissed
 *
 * When the backend returns no api_key (existing tenant re-provisioned),
 * skips straight to onCreated. Built on the shared light Dialog/Field
 * primitives so it matches the Vertex-shaped console chrome.
 */
import { useState } from "react";
import { AlertCircle, AlertTriangle, Check, Copy } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Field, FieldHint, FieldInput, FieldLabel } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";

import { createTenant, type TenantSummary } from "../../api/admin";

interface Props {
  onCancel: () => void;
  onCreated: (t: TenantSummary) => void;
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export default function ProvisionDialog({ onCancel, onCreated }: Props) {
  const [tid, setTid] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [issued, setIssued] = useState<{ tenantId: string; key: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!TENANT_RE.test(tid)) {
      setErr("tenant_id must match a–z 0–9 with _ or − (max 64).");
      return;
    }
    setBusy(true);
    try {
      const t = await createTenant(tid, name || tid);
      if (t.api_key) {
        setIssued({ tenantId: t.tenant_id, key: t.api_key });
      } else {
        onCreated(t);
      }
    } catch (e) {
      setErr(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  // ── Step 2: API key reveal ──
  if (issued) {
    return (
      <Dialog open onOpenChange={(o) => !o && onCreated({
        tenant_id: issued.tenantId,
        display_name: name || issued.tenantId,
        created_at: 0,
        home: "",
      })}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>API key for {issued.tenantId}</DialogTitle>
            <DialogDescription>
              Shown once. Stashed in this browser for the debug chat. Rotate via{" "}
              <code className="font-mono text-[12px]">
                POST /v1/admin/tenants/{issued.tenantId}/rotate-key
              </code>{" "}
              later.
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-[color:var(--color-g-line)] bg-[color:var(--color-g-canvas)] px-3 py-2.5 font-mono text-[13px] text-[color:var(--color-g-ink)] break-all">
            {issued.key}
          </div>

          <p className="flex items-center gap-1.5 text-[12px] text-[color:var(--color-g-amber)]">
            <AlertTriangle className="size-3.5 shrink-0" />
            Store securely — this key cannot be retrieved later.
          </p>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigator.clipboard?.writeText(issued.key);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              size="sm"
              className="bg-[color:var(--color-g-blue)] text-white hover:bg-[color:var(--color-g-blue-700)]"
              onClick={() =>
                onCreated({
                  tenant_id: issued.tenantId,
                  display_name: name || issued.tenantId,
                  created_at: 0,
                  home: "",
                })
              }
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  // ── Step 1: provisioning form ──
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Provision tenant</DialogTitle>
            <DialogDescription>
              Create an isolated tenant: its own memory, credentials, audit, and bookings.
            </DialogDescription>
          </DialogHeader>

          <Field>
            <FieldLabel htmlFor="tid">Tenant id</FieldLabel>
            <FieldInput
              id="tid"
              autoFocus
              value={tid}
              onChange={(e) => setTid(e.target.value)}
              placeholder="acme"
            />
            <FieldHint>a–z 0–9 with _ or − (max 64). Becomes the URL slug.</FieldHint>
          </Field>

          <Field>
            <FieldLabel htmlFor="dn">Display name</FieldLabel>
            <FieldInput
              id="dn"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Pizzeria"
            />
          </Field>

          {err && (
            <p className="flex items-start gap-1.5 text-[12.5px] text-[color:var(--color-g-red)]">
              <AlertCircle className="size-4 shrink-0 mt-px" />
              {err}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="bg-[color:var(--color-g-blue)] text-white hover:bg-[color:var(--color-g-blue-700)]"
              disabled={busy}
            >
              {busy ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
