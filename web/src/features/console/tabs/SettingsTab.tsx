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
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { verifyStart, verifyConfirm, OnboardApiError } from "@/lib/api/onboard";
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
import { useBusiness, usePatchBusiness, useSetPublished, useFaqs, usePutFaqs } from "@/lib/queries/admin";
import type { Faq } from "@/lib/api/admin-v2";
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
        {/* Show the customer-facing chat link, not the server home path — the
            filesystem location is infra, not something a merchant should see. */}
        <Row
          label="Chat link"
          value={<span className="font-mono text-[12px] break-all">{tenantId}.chat.plnt.work</span>}
        />
        <Row label="Created" value={tenant ? absoluteFromSeconds(tenant.created_at) : "—"} />
      </Card>

      <VerifyCard tenantId={tenantId} />

      <PublishCard tenantId={tenantId} />

      <ProfileCard tenantId={tenantId} />

      <FaqCard tenantId={tenantId} />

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
 * Publish card — the go-live gate. A claimed business is a draft (not on the
 * public map) until the merchant publishes it; publishing needs a location.
 * The Google-verified owner email is shown as the trust signal.
 */
function PublishCard({ tenantId }: { tenantId: string }) {
  const bizQ = useBusiness(tenantId);
  const publish = useSetPublished(tenantId);
  const published = bizQ.data?.published ?? false;
  const hasLocation = bizQ.data?.lat != null && bizQ.data?.lng != null;
  const verified = bizQ.data?.verification === "verified";

  return (
    <Card
      title="Publish"
      subtitle="Draft businesses aren't shown on the public map. Publish to go live."
    >
      {bizQ.isLoading ? (
        <div className="h-12 w-full rounded-md bg-coal-500 animate-pulse-soft" />
      ) : (
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Badge tone={published ? "ok" : "neutral"}>
                {published ? "Live on map" : "Draft"}
              </Badge>
              {bizQ.data?.owner_email && (
                <span className="text-[11.5px] text-coal-200">
                  signed in as {bizQ.data.owner_email}
                </span>
              )}
            </div>
            {!published && !verified && (
              <span className="text-[11.5px] text-amber">
                Verify ownership above before publishing.
              </span>
            )}
            {!published && verified && !hasLocation && (
              <span className="text-[11.5px] text-amber">
                Set a location below before publishing.
              </span>
            )}
          </div>
          <Button
            size="sm"
            variant={published ? "outline" : "solid"}
            disabled={publish.isPending || (!published && (!hasLocation || !verified))}
            onClick={() => publish.mutate(!published)}
          >
            {publish.isPending ? "Saving…" : published ? "Unpublish" : "Publish"}
          </Button>
        </div>
      )}
      {publish.isError && (
        <span className="text-[12px] text-rust">Couldn't update — try again.</span>
      )}
    </Card>
  );
}

/**
 * Ownership verification — the trust gate. Google sign-in proves the merchant's
 * account, not that they own this business; publishing is blocked until they
 * prove control of the business's contact address via a one-time email code.
 */
function VerifyCard({ tenantId }: { tenantId: string }) {
  const bizQ = useBusiness(tenantId);
  const qc = useQueryClient();
  const status = bizQ.data?.verification ?? "unverified";
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["business", tenantId] });
  const start = useMutation({
    mutationFn: () => verifyStart(tenantId, email.trim()),
    onSuccess: (r) => { setDevCode(r.dev_code ?? null); invalidate(); },
  });
  const confirm = useMutation({
    mutationFn: () => verifyConfirm(tenantId, code.trim()),
    onSuccess: invalidate,
  });

  if (status === "verified") {
    return (
      <Card title="Ownership" subtitle="Required before a business can go live.">
        <div className="flex items-center gap-2">
          <Badge tone="ok">Verified</Badge>
          <span className="text-[12px] text-coal-200">
            Business contact verified — you can publish below.
          </span>
        </div>
      </Card>
    );
  }

  const awaitingCode = start.data?.status === "pending" || status === "pending";

  return (
    <Card
      title="Ownership"
      subtitle="Prove you control this business before it can go live on the map."
    >
      <p className="text-[12.5px] text-coal-200">
        We email a one-time code to the business's contact address. Signing in with Google proves
        your account, not that you own this business — this step is the real gate.
      </p>
      <div className="flex items-end gap-2">
        <TextField
          label="Business contact email"
          value={email}
          onChange={setEmail}
          placeholder="owner@business.com"
        />
        <Button
          size="sm"
          onClick={() => start.mutate()}
          disabled={!email.includes("@") || start.isPending}
        >
          {start.isPending ? "Sending…" : awaitingCode ? "Resend code" : "Send code"}
        </Button>
      </div>
      {start.isError && <span className="text-[12px] text-rust">{errText(start.error)}</span>}
      {devCode && (
        <span className="text-[12px] text-amber">
          Dev mode — code: <span className="font-mono">{devCode}</span>
        </span>
      )}
      {awaitingCode && (
        <div className="flex items-end gap-2">
          <TextField label="Enter code" value={code} onChange={setCode} placeholder="6-digit code" />
          <Button
            size="sm"
            onClick={() => confirm.mutate()}
            disabled={code.trim().length < 4 || confirm.isPending}
          >
            {confirm.isPending ? "Checking…" : "Verify"}
          </Button>
        </div>
      )}
      {confirm.isError && <span className="text-[12px] text-rust">{errText(confirm.error)}</span>}
    </Card>
  );
}

function errText(err: unknown): string {
  if (err instanceof OnboardApiError) return err.detail || `Error ${err.status}`;
  return "Something went wrong — try again.";
}

/**
 * Editable profile card — name, category, contact, and the one-line summary
 * that grounds the agent. Seeded from Google Place Details at claim; edits win
 * over the seed. Ratings/photos are Google-owned (shown live on the storefront,
 * not editable here), so they're intentionally absent.
 */
function ProfileCard({ tenantId }: { tenantId: string }) {
  const bizQ = useBusiness(tenantId);
  return (
    <Card title="Business profile" subtitle="What customers see. Seeded from Google, edit anything.">
      {bizQ.isLoading ? (
        <div className="h-40 w-full rounded-md bg-coal-500 animate-pulse-soft" />
      ) : bizQ.isError || !bizQ.data ? (
        <p className="text-[12.5px] text-coal-200">
          No business record yet — claim one during onboarding.
        </p>
      ) : (
        <ProfileEditor
          key={`${tenantId}:${bizQ.data.name}:${bizQ.data.phone}:${bizQ.data.website}`}
          tenantId={tenantId}
          data={bizQ.data}
        />
      )}
    </Card>
  );
}

function ProfileEditor({ tenantId, data }: { tenantId: string; data: import("@/lib/api/admin-v2").Business }) {
  const patch = usePatchBusiness(tenantId);
  const [name, setName] = useState(data.name ?? "");
  const [category, setCategory] = useState(data.category ?? "");
  const [phone, setPhone] = useState(data.phone ?? "");
  const [website, setWebsite] = useState(data.website ?? "");
  const [summary, setSummary] = useState(data.summary ?? "");

  const dirty =
    name !== (data.name ?? "") ||
    category !== (data.category ?? "") ||
    phone !== (data.phone ?? "") ||
    website !== (data.website ?? "") ||
    summary !== (data.summary ?? "");

  const save = () =>
    patch.mutate({
      name: name.trim() || undefined,
      category: category.trim() || undefined,
      phone: phone.trim() || undefined,
      website: website.trim() || undefined,
      summary: summary.trim() || undefined,
    });

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Name" value={name} onChange={setName} />
        <TextField label="Category" value={category} onChange={setCategory} placeholder="e.g. Restaurant" />
        <TextField label="Phone" value={phone} onChange={setPhone} placeholder="+91 …" />
        <TextField label="Website" value={website} onChange={setWebsite} placeholder="https://…" />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[10.5px] uppercase tracking-wide text-coal-200">
          Summary <span className="normal-case text-coal-300">— one line the agent greets with</span>
        </span>
        <textarea
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          rows={2}
          placeholder="Family-run rolls & shawarma since 1998."
          className="rounded-md border border-coal-500 bg-coal-700/60 px-3 py-2 text-[13px] text-coal-50 placeholder:text-coal-300 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={!dirty || patch.isPending}>
          {patch.isPending ? "Saving…" : "Save profile"}
        </Button>
        {patch.isSuccess && !dirty && <Badge tone="ok">Saved</Badge>}
        {patch.isError && <span className="text-[12px] text-rust">Save failed — try again.</span>}
      </div>
    </>
  );
}

/**
 * FAQ / Q&A bank editor. These questions become the customer's suggestion
 * chips AND the answers the enquiry agent gives — so a demo never offers a
 * question the agent can't answer. Merchant-controlled.
 */
function FaqCard({ tenantId }: { tenantId: string }) {
  const faqsQ = useFaqs(tenantId);
  return (
    <Card
      title="Questions & answers"
      subtitle="Shown as suggestion chips and used to answer customers. Only these questions are suggested."
    >
      {faqsQ.isLoading ? (
        <div className="h-24 w-full rounded-md bg-coal-500 animate-pulse-soft" />
      ) : faqsQ.isError ? (
        <p className="text-[12.5px] text-coal-200">No business record yet — claim one first.</p>
      ) : (
        <FaqEditor key={tenantId} tenantId={tenantId} initial={faqsQ.data ?? []} />
      )}
    </Card>
  );
}

function FaqEditor({ tenantId, initial }: { tenantId: string; initial: Faq[] }) {
  const put = usePutFaqs(tenantId);
  const [rows, setRows] = useState<Faq[]>(initial.length ? initial : [{ q: "", a: "" }]);

  const set = (i: number, key: "q" | "a", v: string) =>
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, [key]: v } : row)));
  const add = () => setRows((r) => [...r, { q: "", a: "" }]);
  const remove = (i: number) => setRows((r) => r.filter((_, idx) => idx !== i));
  const save = () => put.mutate(rows.filter((r) => r.q.trim() && r.a.trim()));

  return (
    <>
      <div className="flex flex-col gap-3">
        {rows.map((row, i) => (
          <div key={i} className="flex gap-2 items-start">
            <div className="flex flex-1 flex-col gap-1.5">
              <input
                type="text"
                value={row.q}
                onChange={(e) => set(i, "q", e.target.value)}
                placeholder="Question — e.g. Do you take walk-ins?"
                className="h-9 rounded-md border border-coal-500 bg-coal-700/60 px-3 text-[13px] text-coal-50 placeholder:text-coal-300 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
              />
              <input
                type="text"
                value={row.a}
                onChange={(e) => set(i, "a", e.target.value)}
                placeholder="Answer — e.g. Yes, subject to availability."
                className="h-9 rounded-md border border-coal-500 bg-coal-700/60 px-3 text-[13px] text-coal-50 placeholder:text-coal-300 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
              />
            </div>
            <button
              type="button"
              onClick={() => remove(i)}
              className="mt-1 text-[12px] text-coal-200 hover:text-rust"
              title="Remove"
            >
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={add}>Add question</Button>
        <Button size="sm" onClick={save} disabled={put.isPending}>
          {put.isPending ? "Saving…" : "Save Q&A"}
        </Button>
        {put.isSuccess && <Badge tone="ok">Saved</Badge>}
        {put.isError && <span className="text-[12px] text-rust">Save failed — try again.</span>}
      </div>
    </>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10.5px] uppercase tracking-wide text-coal-200">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 rounded-md border border-coal-500 bg-coal-700/60 px-3 text-[13px] text-coal-50 placeholder:text-coal-300 outline-none focus-visible:ring-2 focus-visible:ring-iri-blue/40"
      />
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
