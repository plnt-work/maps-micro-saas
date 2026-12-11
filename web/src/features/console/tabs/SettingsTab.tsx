/**
 * Business: the owner's details, where the business is, and whether
 * customers can find it.
 *
 *   On the map       live or not, and the steps left before going live
 *   Your details     name, kind of business, phone, website, one line
 *   Opening hours    the week, shown on the page and followed by bookings
 *   Days off         days it is closed and takes no bookings
 *   Where you are    the pin on the map and the address
 *   Your link        the address customers open, to copy
 *   People           who else can sign in to run it
 *
 * It is built from the page editor's form parts, and each form saves with
 * the editor's own Save and Discard. Common questions are not edited here:
 * they live on the page, and one place to change them is enough.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check } from "lucide-react";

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
import { cn } from "@/lib/cn";
import { RefusedError, type Business } from "@/lib/api/admin-v2";
import { OnboardApiError, verifyConfirm, verifyStart } from "@/lib/api/onboard";
import { useBusiness, usePatchBusiness, usePeople, useSetPeople, useSetPublished } from "@/lib/queries/admin";
import { pageLink, pageLinkWords } from "@/lib/tenant";
import { Week, type WeekHours } from "@/features/agents/AgentConfigForm";
import { LocationPicker, type LatLng } from "@/features/onboard/LocationPicker";
import { Btn, FieldInput, FOCUS, INPUT, Labelled } from "@/features/page/editor/controls";
import { SaveRow } from "@/features/page/editor/forms";

import PageHeader from "../PageHeader";
import { Loading, Problem, Section } from "../parts";
import { dayName } from "../words";

interface Props {
  tenantId: string;
  /** Where the page editor is, for the things that are changed there. */
  pageHref: string;
  onDelete: () => void;
}

const BODY = "flex flex-col gap-4 px-5 py-4";
const SAID = "m-0 text-[14px] leading-5";

export default function SettingsTab({ tenantId, pageHref, onDelete }: Props) {
  const bizQ = useBusiness(tenantId);
  const peopleQ = usePeople(tenantId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const biz = bizQ.data;

  return (
    <div className="flex flex-col gap-4 [&>section]:max-w-[760px]">
      <PageHeader title="Business" description="Your details, where you are, and whether customers can find you." />

      {bizQ.isLoading ? (
        <Section><Loading rows={4} /></Section>
      ) : !biz ? (
        <Section><Problem onRetry={() => void bizQ.refetch()}>Your business did not load.</Problem></Section>
      ) : (
        <>
          <OnTheMap tenantId={tenantId} biz={biz} />
          {/* Keyed by what is saved, so a form starts again from the saved
              record after a save instead of holding the old draft. */}
          <Details key={`d:${biz.name}:${biz.category}:${biz.phone}:${biz.website}:${biz.summary}`} tenantId={tenantId} biz={biz} />
          <OpeningHours key={`h:${JSON.stringify(biz.open_hours ?? {})}`} tenantId={tenantId} biz={biz} />
          <DaysOff tenantId={tenantId} biz={biz} />
          <Place key={`p:${biz.lat}:${biz.lng}:${biz.address}`} tenantId={tenantId} biz={biz} />
          <YourLink tenantId={tenantId} pageHref={pageHref} />
          <PeopleSection tenantId={tenantId} />
        </>
      )}

      {/* Deleting is the owner's to do, not for someone they added. */}
      {peopleQ.data?.can_change && (
        <Btn kind="danger" className="self-start px-2" onClick={() => setConfirmDelete(true)}>
          Delete this business
        </Btn>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {biz?.name ?? "this business"}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its page, bookings, chats and customers are all deleted, and it comes off the map.
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDelete(false);
                onDelete();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ───────────────────────────── on the map ─────────────────────────── */

/**
 * Whether customers can find the business, and what is left to do before
 * they can: show that the business is yours, and set where it is. Signing in
 * proves an account, not that the business belongs to it. The owner confirms
 * an address they can be reached at, and then a person at the service checks
 * the claim against the Google listing. Until that is done the page opens
 * for the owner only.
 */
function OnTheMap({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const publish = useSetPublished(tenantId);
  const live = !!biz.published;
  const claim = biz.verification ?? "unverified";
  const verified = claim === "verified";
  const placed = biz.lat != null && biz.lng != null;

  return (
    <Section
      title="On the map"
      note={live
        ? "Customers can find your page on the map and book."
        : verified
          ? "Your page opens from its link. It is not on the map yet."
          : "Your page is ready, but only you can open it for now."}
      action={
        <span className="inline-flex flex-none items-center gap-1.5 pt-0.5">
          <span aria-hidden className={cn("size-2 rounded-full", live ? "bg-g-green" : "bg-[#9AA0A8]")} />
          <span className="text-[13px] leading-[18px] font-medium">{live ? "Live" : "Not live"}</span>
        </span>
      }
    >
      <div className={BODY}>
        {!live && (
          <ol className="m-0 flex list-none flex-col gap-4 p-0">
            <Step n={1} done={verified} title="Show that the business is yours">
              {claim === "review" ? (
                <p className={cn(SAID, "text-bp-ink-2")}>
                  We are checking your claim. It usually takes a day, and we email you when it is done.
                </p>
              ) : claim === "declined" ? (
                <p role="status" className={SAID}>We could not confirm that this business is yours.</p>
              ) : (
                !verified && <Verify tenantId={tenantId} pending={claim === "pending"} />
              )}
            </Step>
            <Step n={2} done={placed} title="Set where you are">
              {!placed && <p className={cn(SAID, "text-bp-ink-2")}>Drop your pin under Where you are, below.</p>}
            </Step>
          </ol>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Btn
            kind={live ? "line" : "solid"}
            disabled={publish.isPending || (!live && !(verified && placed))}
            onClick={() => publish.mutate(!live)}
          >
            {publish.isPending ? "Saving" : live ? "Take it off the map" : "Go live on the map"}
          </Btn>
          {biz.owner_email && <span className="text-[13px] leading-[18px] text-bp-ink-2">Signed in as {biz.owner_email}</span>}
        </div>
        {publish.isError && <p role="alert" className={SAID}>That did not save. Check your connection and try again.</p>}
      </div>
    </Section>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "grid size-6 flex-none place-items-center rounded-full",
          done ? "bg-bp-ink" : "border border-bp-edge bg-white",
        )}
      >
        {done ? <Check className="size-3.5 text-white" aria-hidden /> : <span className="text-[12px] leading-4 font-semibold">{n}</span>}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className={cn("text-[15px] leading-6", done ? "text-bp-ink-2" : "font-medium")}>
          {title}{done && <span className="sr-only">, done</span>}
        </span>
        {children}
      </div>
    </li>
  );
}

function errText(err: unknown): string {
  if (err instanceof OnboardApiError && err.detail) return err.detail;
  return "That did not work. Check your connection and try again.";
}

function Verify({ tenantId, pending }: { tenantId: string; pending: boolean }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["business", tenantId] });
  const start = useMutation({ mutationFn: () => verifyStart(tenantId, email.trim()), onSuccess: refresh });
  const confirm = useMutation({ mutationFn: () => verifyConfirm(tenantId, code.trim()), onSuccess: refresh });
  const sent = pending || start.data?.status === "pending";

  return (
    <>
      <p className={cn(SAID, "text-bp-ink-2")}>
        First, an email address we can reach you at: we send it a code. Then we check your claim,
        which usually takes a day.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[220px] flex-1">
          <Labelled label="Your email for this business">
            <FieldInput
              spec={{ type: "text", label: "Your email for this business", max: 120 }}
              value={email}
              onChange={(v) => setEmail(String(v))}
              placeholder="you@yourbusiness.com"
            />
          </Labelled>
        </div>
        <Btn disabled={!email.includes("@") || start.isPending} onClick={() => start.mutate()}>
          {start.isPending ? "Sending" : sent ? "Send it again" : "Send the code"}
        </Btn>
      </div>
      {start.isError && <p role="alert" className={SAID}>{errText(start.error)}</p>}
      {start.data?.dev_code ? (
        <p className={SAID}>This test server sends no email. Your code is {start.data.dev_code}.</p>
      ) : start.data?.status === "pending" && !start.data.sent && (
        <p role="alert" className={SAID}>The email could not be sent. Try again in a little while.</p>
      )}
      {sent && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40">
            <Labelled label="The code">
              <FieldInput spec={{ type: "text", label: "The code", max: 12 }} value={code} onChange={(v) => setCode(String(v))} />
            </Labelled>
          </div>
          <Btn kind="solid" disabled={code.trim().length < 4 || confirm.isPending} onClick={() => confirm.mutate()}>
            {confirm.isPending ? "Checking" : "Confirm"}
          </Btn>
        </div>
      )}
      {confirm.isError && <p role="alert" className={SAID}>{errText(confirm.error)}</p>}
    </>
  );
}

/* ───────────────────────────── your details ───────────────────────── */

const DETAILS = [
  { key: "name", label: "Business name", type: "text", max: 80, hint: "" },
  { key: "category", label: "Kind of business", type: "text", max: 60, hint: "For example: Restaurant, Dental clinic, Salon." },
  { key: "phone", label: "Phone", type: "phone", max: 24, hint: "The Call button on your page rings this number." },
  { key: "website", label: "Website", type: "url", max: 200, hint: "" },
  { key: "summary", label: "One line about you", type: "longtext", max: 200, hint: "Your agent greets customers with it." },
] as const;

type DetailKey = (typeof DETAILS)[number]["key"];

function Details({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const saved = Object.fromEntries(DETAILS.map((d) => [d.key, biz[d.key] ?? ""])) as Record<DetailKey, string>;
  const [draft, setDraft] = useState(saved);
  // Only what was changed is sent, so a save never rewrites a field the
  // owner did not touch.
  const changed = DETAILS.filter((d) => draft[d.key].trim() !== saved[d.key]);
  const dirty = changed.length > 0;

  return (
    <Section title="Your details" note="What customers read at the top of your page.">
      <div className={BODY}>
        {DETAILS.map((d) => (
          <Labelled key={d.key} label={d.label} hint={d.hint || undefined}>
            <FieldInput
              spec={{ type: d.type, label: d.label, max: d.max }}
              value={draft[d.key]}
              onChange={(v) => setDraft({ ...draft, [d.key]: String(v) })}
            />
          </Labelled>
        ))}
        {/* An emptied field is saved as empty. A business with no name is not
            saved at all. */}
        <SaveRow
          dirty={dirty && !!draft.name.trim()}
          saving={patch.isPending}
          onSave={() => patch.mutate(Object.fromEntries(changed.map((d) => [d.key, draft[d.key].trim()])))}
          onDiscard={() => setDraft(saved)}
        />
        {patch.isError && <p role="alert" className={SAID}>That did not save. Check your connection and try again.</p>}
      </div>
    </Section>
  );
}

/* ───────────────────────────── where you are ──────────────────────── */

function Place({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const savedPin: LatLng | null = biz.lat != null && biz.lng != null ? { lat: biz.lat, lng: biz.lng } : null;
  const [pin, setPin] = useState<LatLng | null>(savedPin);
  const [address, setAddress] = useState(biz.address ?? "");
  const dirty = pin?.lat !== savedPin?.lat || pin?.lng !== savedPin?.lng || address.trim() !== (biz.address ?? "");

  return (
    <Section title="Where you are" note="Your pin on the map and the address under your opening hours.">
      <div className={BODY}>
        <LocationPicker value={pin} onChange={setPin} />
        <Labelled label="Address">
          <FieldInput
            spec={{ type: "text", label: "Address", max: 200 }}
            value={address}
            onChange={(v) => setAddress(String(v))}
            placeholder="Street, area, city"
          />
        </Labelled>
        <SaveRow
          dirty={dirty}
          saving={patch.isPending}
          onSave={() => patch.mutate({ lat: pin?.lat, lng: pin?.lng, address: address.trim() })}
          onDiscard={() => {
            setPin(savedPin);
            setAddress(biz.address ?? "");
          }}
        />
        {patch.isError && <p role="alert" className={SAID}>That did not save. Check your connection and try again.</p>}
      </div>
    </Section>
  );
}

/* ───────────────────────────── opening hours ──────────────────────── */

/**
 * The week the business keeps. It is the table customers read on the page,
 * and an agent that takes bookings and has no hours of its own offers times
 * inside it. A business claimed from Google Maps starts with the hours on its
 * listing.
 */
function OpeningHours({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const saved = (biz.open_hours ?? {}) as WeekHours;
  const [week, setWeek] = useState<WeekHours>(saved);
  // A closed day may be an empty list in the draft and missing once saved.
  const days = (w: WeekHours) => JSON.stringify(Object.entries(w).filter(([, spans]) => spans.length > 0).sort());
  const dirty = days(week) !== days(saved);
  // The server's own sentence when it refuses the week (a day that closes
  // before it opens, two opening times that overlap).
  const why = patch.error instanceof RefusedError && patch.error.detail;

  return (
    <Section title="Opening hours" note="Shown on your page. Customers can book only inside them.">
      <div className={BODY}>
        <Week value={week} onChange={setWeek} />
        <SaveRow dirty={dirty} saving={patch.isPending} onSave={() => patch.mutate({ open_hours: week })} onDiscard={() => setWeek(saved)} />
        {patch.isError && (
          <p role="alert" className={SAID}>
            {why || "That did not save. Check each day closes after it opens, and try again."}
          </p>
        )}
      </div>
    </Section>
  );
}

/* ───────────────────────────── days off ───────────────────────────── */

/**
 * Days the business is closed: a holiday, a day away. No times are offered on
 * them and none can be booked, on the page or in the chat. A day is saved as
 * soon as it is added or taken away; days that have passed are not listed.
 */
function DaysOff({ tenantId, biz }: { tenantId: string; biz: Business }) {
  const patch = usePatchBusiness(tenantId);
  const [day, setDay] = useState("");
  const todayIso = format(new Date(), "yyyy-MM-dd");
  const all = biz.closed_dates ?? [];
  const ahead = all.filter((d) => d >= todayIso);
  const save = (days: string[]) => patch.mutate({ closed_dates: days });

  return (
    <Section title="Days off" note="A holiday or a day away. Nobody can book you on these days.">
      <div className={BODY}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-[200px]">
            <Labelled label="A day you are closed">
              <input
                type="date"
                min={todayIso}
                value={day}
                onChange={(e) => setDay(e.target.value)}
                className={cn(INPUT, "h-11")}
              />
            </Labelled>
          </div>
          <Btn
            disabled={!day || all.includes(day) || patch.isPending}
            onClick={() => {
              save([...all, day]);
              setDay("");
            }}
          >
            Add this day
          </Btn>
        </div>
        {ahead.length === 0 ? (
          <p className={cn(SAID, "text-bp-ink-2")}>No days off ahead. You take bookings on every day you are open.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-bp-line rounded-[10px] border border-bp-line p-0">
            {ahead.map((d) => (
              <li key={d} className="flex min-h-12 items-center justify-between gap-3 py-1 pr-1.5 pl-3.5">
                <span className="text-[15px] leading-5">{dayName(new Date(`${d}T00:00:00`))}</span>
                <Btn
                  kind="quiet"
                  className="h-10 px-2.5"
                  disabled={patch.isPending}
                  aria-label={`Open again on ${dayName(new Date(`${d}T00:00:00`))}`}
                  onClick={() => save(all.filter((x) => x !== d))}
                >
                  Remove
                </Btn>
              </li>
            ))}
          </ul>
        )}
        {patch.isError && <p role="alert" className={SAID}>That did not save. Check your connection and try again.</p>}
      </div>
    </Section>
  );
}

/* ───────────────────────────── your link ──────────────────────────── */

function YourLink({ tenantId, pageHref }: { tenantId: string; pageHref: string }) {
  const [copied, setCopied] = useState(false);
  const host = pageLinkWords(tenantId);
  return (
    <Section title="Your link" note="Share it where your customers already are. It opens your page.">
      <div className={BODY}>
        <div className="flex h-11 min-w-0 items-center justify-between gap-1.5 rounded-[12px] bg-bp-ground pr-1 pl-3.5">
          <span className="truncate text-[15px] leading-5">{host}</span>
          <button
            type="button"
            className={cn("flex h-10 flex-none items-center rounded-[10px] px-2.5", FOCUS)}
            onClick={() => {
              void navigator.clipboard?.writeText(pageLink(tenantId));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <span className="text-[14px] leading-5 font-semibold" aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
          </button>
        </div>
        <p className={cn(SAID, "text-bp-ink-2")}>
          Your buttons, sections and common questions are changed on{" "}
          <Link to={pageHref} className={cn("rounded-[4px]", FOCUS)}>
            <span className="font-medium text-bp-ink underline underline-offset-2">your page</span>
          </Link>
          .
        </p>
      </div>
    </Section>
  );
}

/* ───────────────────────────── people ─────────────────────────────── */

/**
 * Who can sign in to run the business: its owner, and the people the owner
 * adds by email address. Each signs in with the Google account of that
 * address and sees the same dashboard. Only the owner changes the list.
 */
function PeopleSection({ tenantId }: { tenantId: string }) {
  const peopleQ = usePeople(tenantId);
  const set = useSetPeople(tenantId);
  const [email, setEmail] = useState("");
  const data = peopleQ.data;
  if (!data) return null;
  const typed = email.trim().toLowerCase();
  const known = typed === data.owner || data.people.includes(typed);
  const why = set.error instanceof RefusedError && set.error.detail;

  return (
    <Section title="People" note="Who can sign in and run this business with you.">
      <div className={BODY}>
        <ul className="m-0 flex list-none flex-col divide-y divide-bp-line rounded-[10px] border border-bp-line p-0">
          <li className="flex min-h-12 items-center justify-between gap-3 px-3.5 py-1">
            <span className="min-w-0 truncate text-[15px] leading-5">{data.owner || "No owner on file"}</span>
            <span className="flex-none text-[13px] leading-[18px] text-bp-ink-2">Owner</span>
          </li>
          {data.people.map((p) => (
            <li key={p} className="flex min-h-12 items-center justify-between gap-3 py-1 pr-1.5 pl-3.5">
              <span className="min-w-0 truncate text-[15px] leading-5">{p}</span>
              {data.can_change && (
                <Btn
                  kind="quiet"
                  className="h-10 px-2.5"
                  disabled={set.isPending}
                  aria-label={`Remove ${p}`}
                  onClick={() => set.mutate(data.people.filter((x) => x !== p))}
                >
                  Remove
                </Btn>
              )}
            </li>
          ))}
        </ul>
        {data.can_change ? (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[220px] flex-1">
                <Labelled label="Add someone by their Google email">
                  <FieldInput
                    spec={{ type: "text", label: "Add someone by their Google email", max: 120 }}
                    value={email}
                    onChange={(v) => setEmail(String(v))}
                    placeholder="name@gmail.com"
                  />
                </Labelled>
              </div>
              <Btn
                disabled={!typed.includes("@") || known || set.isPending}
                onClick={() => set.mutate([...data.people, typed], { onSuccess: () => setEmail("") })}
              >
                {set.isPending ? "Saving" : "Add"}
              </Btn>
            </div>
            <p className={cn(SAID, "text-bp-ink-2")}>
              They sign in with that Google account and see this dashboard. They cannot add others or
              delete the business.
            </p>
          </>
        ) : (
          <p className={cn(SAID, "text-bp-ink-2")}>Only the owner can change who is on this list.</p>
        )}
        {set.isError && <p role="alert" className={SAID}>{why || "That did not save. Check your connection and try again."}</p>}
      </div>
    </Section>
  );
}
