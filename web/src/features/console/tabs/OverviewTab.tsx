/**
 * Merchant Home — the task-first landing for a tenant operator.
 *
 * A slim Material stat row (7-day: conversations, bookings, guests, deposits
 * captured) tops flowing, scannable sections, each answering an operator
 * question:
 *
 *   Today          → what's on the books right now (lead line + list)
 *   Your agents    → which micro-agents are working, how busy
 *   Needs attention→ what's broken and wants a human
 *
 * All numbers come from the live GET /overview payload. There is NO mock
 * fallback in live mode — a fresh tenant renders designed empty states
 * ("share your chat link"), never seeded demo businesses.
 */
import { ArrowRight, Bot, CalendarClock, CircleAlert, CircleCheck, MessageSquareText, CalendarCheck, Users, ShieldCheck } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { useOverview, useBusiness } from "@/lib/queries/admin";
import { BookingStatusBadge } from "../badges";
import PageHeader from "../PageHeader";
import { fadeRise, fadeOnly, transitionFor } from "@/components/ui/motion";
import { cn } from "@/lib/cn";

import type {
  OverviewAgent,
  OverviewAttentionItem,
  OverviewResponse,
  OverviewTodayBooking,
} from "@/lib/api/admin-v2";
import type { ConsoleTab } from "../ConsoleShell";

interface Props {
  tenantId: string;
  onNavigate: (t: ConsoleTab) => void;
}

/** The consumer chat link a merchant shares with guests. Tenants live at
 *  <slug>.chat.plnt.work (plnt.chat wasn't purchased — see the domain
 *  commit). We use the tenant id as the slug; when the backend returns an
 *  explicit slug it can flow in here. */
function chatLinkFor(tenantId: string): string {
  return `${tenantId}.chat.plnt.work`;
}

function timeOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// needs_attention.ts is epoch seconds (float), not an ISO string.
function timeOfSeconds(ts: number): string {
  return timeOf(new Date(ts * 1000).toISOString());
}

export default function OverviewTab({ tenantId, onNavigate }: Props) {
  const { data, isLoading, isError } = useOverview(tenantId);
  const bizQ = useBusiness(tenantId);
  const reduced = useReducedMotion();

  return (
    <div className="max-w-[860px]">
      <PageHeader
        title="Home"
        description="Everything happening on your storefront, at a glance."
      />

      <motion.div
        variants={reduced ? fadeOnly : fadeRise}
        initial="hidden"
        animate="show"
        transition={transitionFor(reduced)}
        className="space-y-10"
      >
        {/* Go-live gate — the #1 reason a merchant's business isn't findable.
            Surfaced up top so it's never a silent mystery (the "why isn't my
            business on the map" trap). */}
        <GoLiveBanner biz={bizQ.data} onNavigate={onNavigate} />

        {/* Material stat row — the 7-day pulse of the storefront. */}
        <StatRow data={data} loading={isLoading} />

        <TodaySection
          data={data}
          loading={isLoading}
          error={isError}
          tenantId={tenantId}
          onNavigate={onNavigate}
        />

        <AgentsSection data={data} loading={isLoading} onNavigate={onNavigate} />

        <AttentionSection data={data} loading={isLoading} />
      </motion.div>
    </div>
  );
}

/* ─── go-live banner ─────────────────────────────────────────────── */

function GoLiveBanner({
  biz,
  onNavigate,
}: {
  biz?: import("@/lib/api/admin-v2").Business;
  onNavigate: (t: ConsoleTab) => void;
}) {
  if (!biz) return null;
  const verified = biz.verification === "verified";
  const published = biz.published ?? false;
  if (verified && published) return null; // live on the map — nothing to nag

  const { title, body, cta } = !verified
    ? {
        title: "Your business isn't on the map yet",
        body: "Verify ownership of your business contact to go live. Customers can't find or book you until then.",
        cta: "Verify ownership",
      }
    : {
        title: "You're verified — publish to go live",
        body: "You're a draft. Publish to appear on the customer map and start taking bookings.",
        cta: "Publish",
      };

  return (
    <div className="-mt-4 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-[color:var(--color-g-ink)]">{title}</div>
        <div className="mt-0.5 text-[12.5px] text-[color:var(--color-g-ink-2)]">{body}</div>
      </div>
      <button
        type="button"
        onClick={() => onNavigate("settings")}
        className="shrink-0 rounded-md bg-amber-600 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-amber-700 transition-colors"
      >
        {cta}
      </button>
    </div>
  );
}

/* ─── stat row ───────────────────────────────────────────────────── */

function StatRow({
  data,
  loading,
}: {
  data?: OverviewResponse;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="-mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[76px] rounded-xl border border-[color:var(--color-g-line)] bg-white animate-pulse-soft"
          />
        ))}
      </div>
    );
  }
  const t = data?.totals;
  if (!t) return null;
  const deposits = t.deposits_7d_cents ?? 0;
  return (
    <div className="-mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatCard icon={MessageSquareText} label="Conversations" value={String(t.conversations_7d)} />
      <StatCard icon={CalendarCheck} label="Bookings" value={String(t.bookings_7d)} />
      <StatCard icon={Users} label="Guests" value={String(t.users_7d)} />
      <StatCard
        icon={ShieldCheck}
        label="Deposits held"
        value={deposits > 0 ? `₹${(deposits / 100).toLocaleString("en-IN")}` : "—"}
      />
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof MessageSquareText;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-[color:var(--color-g-line)] bg-white px-4 py-3">
      <div className="flex items-center gap-1.5 text-[12px] text-[color:var(--color-g-ink-2)]">
        <Icon className="size-3.5" aria-hidden />
        <span>{label}</span>
      </div>
      <div className="mt-1 text-[22px] font-medium leading-none text-[color:var(--color-g-ink)] tabular-nums">
        {value}
      </div>
      <div className="mt-1 text-[11px] text-[color:var(--color-g-ink-2)]">last 7 days</div>
    </div>
  );
}

/* ─── section scaffold ──────────────────────────────────────────── */

function SectionHead({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between mb-3">
      <h2 className="text-[15px] font-medium text-[color:var(--color-g-ink)]">{title}</h2>
      {action}
    </div>
  );
}

function ViewAll({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-[13px] text-[color:var(--color-g-blue)] hover:underline inline-flex items-center gap-0.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40 rounded"
    >
      {label} <ArrowRight className="size-3" />
    </button>
  );
}

/* ─── Today ─────────────────────────────────────────────────────── */

function TodaySection({
  data,
  loading,
  error,
  tenantId,
  onNavigate,
}: {
  data?: OverviewResponse;
  loading: boolean;
  error: boolean;
  tenantId: string;
  onNavigate: (t: ConsoleTab) => void;
}) {
  const today = data?.today;
  const hasBookings = !!today && today.bookings.length > 0;

  return (
    <section>
      <SectionHead
        title="Today"
        action={
          hasBookings ? (
            <ViewAll label="All reservations" onClick={() => onNavigate("reservations")} />
          ) : undefined
        }
      />

      {loading ? (
        <div className="space-y-2">
          <div className="h-4 w-64 rounded bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
          <div className="h-9 rounded-lg bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
          <div className="h-9 rounded-lg bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
        </div>
      ) : error || !today || !hasBookings ? (
        // A missing /overview endpoint (404) reads as "nothing yet", never
        // a crash and never seeded demo bookings.
        <ShareLinkEmpty tenantId={tenantId} />
      ) : (
        <>
          <p className="text-[14px] text-[color:var(--color-g-ink)] mb-3">
            <span className="font-medium">{today.bookings_count}</span>{" "}
            {today.bookings_count === 1 ? "booking" : "bookings"}
            {today.next_booking && (
              <span className="text-[color:var(--color-g-ink-2)]">
                {" "}
                · next: {timeOf(today.next_booking.time)}
                {today.next_booking.party ? `, party of ${today.next_booking.party}` : ""}
              </span>
            )}
          </p>
          <ul className="divide-y divide-[color:var(--color-g-line-2)] rounded-xl border border-[color:var(--color-g-line)] bg-white overflow-hidden shadow-[var(--shadow-g-1)]">
            {today.bookings.map((b, i) => (
              <BookingRow key={`${b.time}-${b.user}-${i}`} b={b} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function BookingRow({ b }: { b: OverviewTodayBooking }) {
  return (
    <li className="flex items-center gap-4 px-4 h-12 text-[13.5px]">
      <span className="w-16 tabular-nums font-medium text-[color:var(--color-g-ink)]">
        {timeOf(b.time)}
      </span>
      <span className="flex-1 min-w-0 truncate text-[color:var(--color-g-ink)]">{b.user}</span>
      {b.party ? (
        <span className="text-[color:var(--color-g-ink-2)] tabular-nums">·{b.party}</span>
      ) : null}
      <BookingStatusBadge status={b.status} />
    </li>
  );
}

function ShareLinkEmpty({ tenantId }: { tenantId: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[color:var(--color-g-line)] bg-white px-5 py-8 flex flex-col items-center text-center gap-2">
      <span className="size-10 rounded-full bg-[color:var(--color-g-blue-tint)] text-[color:var(--color-g-blue)] grid place-items-center">
        <CalendarClock className="size-5" />
      </span>
      <p className="text-[14px] font-medium text-[color:var(--color-g-ink)]">No bookings today</p>
      <p className="text-[13px] text-[color:var(--color-g-ink-2)]">
        Share your chat link so guests can book:
      </p>
      <code className="mt-1 text-[13px] font-mono px-2.5 py-1 rounded-md bg-[color:var(--color-g-canvas-2)] text-[color:var(--color-g-ink)] border border-[color:var(--color-g-line)]">
        {chatLinkFor(tenantId)}
      </code>
    </div>
  );
}

/* ─── Your agents ───────────────────────────────────────────────── */

function AgentsSection({
  data,
  loading,
  onNavigate,
}: {
  data?: OverviewResponse;
  loading: boolean;
  onNavigate: (t: ConsoleTab) => void;
}) {
  const agents = data?.agents ?? [];
  const hasAgents = agents.length > 0;

  return (
    <section>
      <SectionHead
        title="Your agents"
        action={hasAgents ? <ViewAll label="Manage" onClick={() => onNavigate("agents")} /> : undefined}
      />

      {loading ? (
        <div className="space-y-2">
          <div className="h-9 rounded-lg bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
          <div className="h-9 rounded-lg bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
        </div>
      ) : !hasAgents ? (
        <div className="rounded-xl border border-dashed border-[color:var(--color-g-line)] bg-white px-5 py-8 flex flex-col items-center text-center gap-2">
          <span className="size-10 rounded-full bg-[color:var(--color-g-blue-tint)] text-[color:var(--color-g-blue)] grid place-items-center">
            <Bot className="size-5" />
          </span>
          <p className="text-[14px] font-medium text-[color:var(--color-g-ink)]">No agents installed</p>
          <p className="text-[13px] text-[color:var(--color-g-ink-2)] max-w-[340px]">
            Install a micro-agent — Table Booking, Enquiries — and it starts answering guests on your chat link.
          </p>
          <button
            type="button"
            onClick={() => onNavigate("agents")}
            className="mt-1 h-9 px-4 rounded-lg bg-[color:var(--color-g-blue)] text-white text-[13px] font-medium shadow-[var(--shadow-g-1)] hover:bg-[color:var(--color-g-blue-700)] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--color-g-blue)]/40"
          >
            Browse marketplace
          </button>
        </div>
      ) : (
        <ul className="rounded-xl border border-[color:var(--color-g-line)] bg-white overflow-hidden divide-y divide-[color:var(--color-g-line-2)] shadow-[var(--shadow-g-1)]">
          {agents.map((a) => (
            <AgentRow key={a.slug} a={a} onOpen={() => onNavigate("agents")} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AgentRow({ a, onOpen }: { a: OverviewAgent; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex items-center gap-3 px-4 h-12 text-left text-[13.5px] hover:bg-[color:var(--color-g-canvas)] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--color-g-blue)]/40"
      >
        <span
          className={cn(
            "size-2 rounded-full shrink-0",
            a.enabled ? "bg-[color:var(--color-g-green)]" : "bg-[color:var(--color-g-ink-3)]",
          )}
          title={a.enabled ? "Enabled" : "Disabled"}
        />
        <span className="flex-1 min-w-0 truncate font-medium text-[color:var(--color-g-ink)]">
          {a.display_name}
        </span>
        {!a.enabled && (
          <span className="text-[12px] text-[color:var(--color-g-ink-2)]">disabled</span>
        )}
        <span className="text-[13px] text-[color:var(--color-g-ink-2)] tabular-nums">
          {a.chats_7d} {a.chats_7d === 1 ? "chat" : "chats"} this week
        </span>
      </button>
    </li>
  );
}

/* ─── Needs attention ───────────────────────────────────────────── */

function AttentionSection({
  data,
  loading,
}: {
  data?: OverviewResponse;
  loading: boolean;
}) {
  const items = data?.needs_attention ?? [];

  return (
    <section>
      <SectionHead title="Needs attention" />

      {loading ? (
        <div className="h-12 rounded-lg bg-[color:var(--color-g-canvas-2)] animate-pulse-soft" />
      ) : items.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-[color:var(--color-g-line)] bg-white px-4 h-12 text-[13.5px] text-[color:var(--color-g-ink-2)]">
          <CircleCheck className="size-4 text-[color:var(--color-g-green)]" />
          All clear — nothing needs you right now.
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((it, i) => (
            <AttentionRow key={`${it.kind}-${it.ts}-${i}`} it={it} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AttentionRow({ it }: { it: OverviewAttentionItem }) {
  return (
    <li className="flex items-start gap-2.5 rounded-xl border border-[color:var(--color-g-red)]/25 bg-[color:var(--color-g-red-bg)] px-4 py-3 text-[13.5px]">
      <CircleAlert className="size-4 mt-0.5 shrink-0 text-[color:var(--color-g-red)]" />
      <div className="min-w-0">
        <div className="text-[color:var(--color-g-ink)]">{it.detail}</div>
        <div className="text-[12px] text-[color:var(--color-g-ink-2)] mt-0.5">
          {timeOfSeconds(it.ts)} · {it.kind.replace(/_/g, " ")}
        </div>
      </div>
    </li>
  );
}
