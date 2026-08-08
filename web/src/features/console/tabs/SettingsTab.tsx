/**
 * Settings — tenant ops & metadata.
 *
 * - Tenant id / display name / home path (read-only)
 * - API key reveal (placeholder — backend doesn't expose post-creation)
 * - Danger zone: Delete tenant (re-uses the AlertDialog from the old Console)
 *
 * Most fields here are placeholders for backend work; the layout is the
 * shape so MA-stream can fill them in without UI churn.
 */
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import { absoluteFromSeconds } from "@/lib/format";
import { useBusiness, usePatchBusiness } from "@/lib/queries/admin";
import { LocationPicker, type LatLng } from "@/features/onboard/LocationPicker";
import PageHeader from "../PageHeader";

import type { TenantSummary } from "@/api/admin";

interface Props {
  tenantId: string;
  tenant: TenantSummary | null;
  onDelete: () => void;
}

export default function SettingsTab({ tenantId, tenant, onDelete }: Props) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader title="Settings" description="Tenant ops and metadata." />

      <Card title="Tenant">
        <Row label="Tenant id" value={<span className="font-mono">{tenantId}</span>} />
        <Row label="Display name" value={tenant?.display_name ?? "—"} />
        <Row label="Home" value={<span className="font-mono text-[12px] break-all">{tenant?.home ?? "—"}</span>} />
        <Row label="Created" value={tenant ? absoluteFromSeconds(tenant.created_at) : "—"} />
      </Card>

      <LocationCard tenantId={tenantId} />

      <Card title="API key">
        <p className="text-[12.5px] text-coal-200">
          The tenant's API key is only returned at provisioning time. Rotate by re-provisioning;
          the secret is not stored client-side.
        </p>
        <div className="flex items-center gap-2">
          <code className="font-mono text-[12px] px-2.5 py-1.5 rounded-md bg-[color:var(--color-g-canvas)] border border-[color:var(--color-g-line)] text-[color:var(--color-g-ink-2)]">
            ••••••••
          </code>
          <Badge tone="info">read-only</Badge>
        </div>
      </Card>

      <Card title="Retention" subtitle="Soon: per-resource TTLs (memori turns, audit jsonl, booking ledger).">
        <Row label="Memori turns" value={<Badge tone="neutral">90 days (default)</Badge>} />
        <Row label="Audit log" value={<Badge tone="neutral">indefinite (default)</Badge>} />
        <Row label="Booking ledger" value={<Badge tone="neutral">indefinite (default)</Badge>} />
      </Card>

      <Card title="Danger zone" tone="danger">
        <p className="text-[12.5px] text-coal-200">
          Permanently wipes all conversations, memory, bookings, and audit data for this tenant.
        </p>
        <div>
          <Button variant="danger" size="sm" onClick={() => setConfirmOpen(true)}>
            Delete tenant
          </Button>
        </div>
      </Card>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete tenant '{tenantId}'?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently wipes all conversations, memory, bookings, and audit
              data for this tenant. The action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); setConfirmOpen(false); onDelete(); }}
            >
              Delete tenant
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Editable location card — map pin + address, saved via
 * PATCH /v1/admin/tenants/{tid}/business {lat,lng,address}.
 *
 * States: loading (skeleton), no-business (404 → empty, drop-a-pin), and
 * error. The Save button is disabled until something actually changed. When
 * the Maps key is missing, LocationPicker degrades to numeric lat/lng
 * inputs — never a fake map.
 */
function LocationCard({ tenantId }: { tenantId: string }) {
  const bizQ = useBusiness(tenantId);

  return (
    <Card title="Location" subtitle="Where you appear on the map. Drag the pin or edit the address.">
      {bizQ.isLoading ? (
        <div className="h-64 w-full rounded-md bg-coal-500 animate-pulse-soft" />
      ) : bizQ.isError || !bizQ.data ? (
        <p className="text-[12.5px] text-coal-200">
          No business record for this tenant yet — set a location during onboarding.
        </p>
      ) : (
        // Keyed by the loaded row so local edit state initializes from fresh
        // data without a setState-in-effect (repo lint bans that).
        <LocationEditor
          key={`${tenantId}:${bizQ.data.lat}:${bizQ.data.lng}:${bizQ.data.address}`}
          tenantId={tenantId}
          initialLat={bizQ.data.lat}
          initialLng={bizQ.data.lng}
          initialAddress={bizQ.data.address}
        />
      )}
    </Card>
  );
}

function LocationEditor({
  tenantId,
  initialLat,
  initialLng,
  initialAddress,
}: {
  tenantId: string;
  initialLat: number | null;
  initialLng: number | null;
  initialAddress: string | null;
}) {
  const patch = usePatchBusiness(tenantId);
  const [pin, setPin] = useState<LatLng | null>(
    initialLat != null && initialLng != null ? { lat: initialLat, lng: initialLng } : null,
  );
  const [address, setAddress] = useState(initialAddress ?? "");

  const dirty =
    pin?.lat !== (initialLat ?? undefined) ||
    pin?.lng !== (initialLng ?? undefined) ||
    address !== (initialAddress ?? "");

  const save = () =>
    patch.mutate({ lat: pin?.lat, lng: pin?.lng, address: address.trim() || undefined });

  return (
    <>
      <LocationPicker value={pin} onChange={setPin} />
      <div className="flex flex-col gap-1.5">
        <span className="text-[10.5px] uppercase tracking-wide text-coal-200">Address</span>
        <input
          type="text"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Street, city"
          className="h-9 rounded-md border border-coal-500 bg-coal-700/60 px-3 text-[13px] text-coal-50 placeholder:text-coal-300 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={!dirty || patch.isPending}>
          {patch.isPending ? "Saving…" : "Save location"}
        </Button>
        {patch.isSuccess && !dirty && <Badge tone="ok">Saved</Badge>}
        {patch.isError && <span className="text-[12px] text-rust">Save failed — try again.</span>}
      </div>
    </>
  );
}

function Card({
  title,
  subtitle,
  tone,
  children,
}: {
  title: string;
  subtitle?: string;
  tone?: "danger";
  children: React.ReactNode;
}) {
  return (
    <section
      className={[
        "rounded-xl border bg-white shadow-[var(--shadow-g-1)] p-5 space-y-3",
        tone === "danger" ? "border-[color:var(--color-g-red)]/40" : "border-[color:var(--color-g-line)]",
      ].join(" ")}
    >
      <div>
        <h2 className="text-[16px] font-medium text-[color:var(--color-g-ink)]">{title}</h2>
        {subtitle && <p className="text-[12px] text-[color:var(--color-g-ink-2)] mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 text-[12.5px] items-center">
      <span className="text-coal-200 uppercase tracking-wide text-[10.5px]">{label}</span>
      <span className="text-coal-50">{value}</span>
    </div>
  );
}
