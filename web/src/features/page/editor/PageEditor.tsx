/**
 * PageEditor: where an owner shapes their business page by hand.
 *
 *   ┌ Your page · Leopold Cafe ───────── link · Copy · View live page ┐
 *   │ Your sign                  > │                                  │
 *   │ What people can do         > │      the page, as customers      │
 *   │ ⋮ Photos               (on)  │      see it (BusinessPage)       │
 *   │ ⋮ Common questions     (on)  │                                  │
 *   │ + Add a section              │                                  │
 *   └──────────────────────────────┴──────────────────────────────────┘
 *
 * Picking a row swaps the list for that row's form, with a way back. On a
 * wide screen the page helper (HelperPanel) is a third column on the right;
 * on a narrower one it opens from the bar under the list.
 *
 * Every edit is one operation sent to the server (`usePageOps`), the same
 * operations the chat helper proposes; the page shown is always the saved
 * one. A switch, a drag and a colour save at once. A form saves with its
 * Save button, and while it holds unsaved work the other rows stay shut so
 * nothing typed is lost by a stray tap.
 *
 * On a phone there is no room for the preview beside the list; "View live
 * page" opens the real one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Reorder, useDragControls } from "motion/react";
import { ArrowLeft, ArrowUp, ChevronRight, GripVertical, Plus } from "lucide-react";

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
import { PageApiError, type HelperProposal, type PageOp } from "@/lib/api/page";
import type { StorefrontBusiness } from "@/lib/api/storefront";
import { usePage, usePageOps } from "@/lib/queries/page";
import { useStorefront } from "@/lib/queries/storefront";
import { pageLink, pageLinkWords } from "@/lib/tenant";

import OwnPhotos from "./OwnPhotos";

import BusinessPage from "../BusinessPage";
import { weekRows } from "../hours";
import { lookFromUrl, usesColour } from "../look";
import { actionBlocked, colourName, sectionEmpty } from "../rules";
import type { PageAction, PageDoc, PageSection, SectionType } from "../types";
import { Btn, FOCUS, Switch } from "./controls";
import { ActionsForm, KindPicker, SaveRow, SectionForm, SignForm } from "./forms";
import HelperPanel from "./HelperPanel";

type Draft = Record<string, unknown>;

/** The row whose form is showing, with what has been typed into it. */
type Open =
  | { kind: "sign"; nameLocal: string }
  | { kind: "actions"; draft: PageAction[] }
  | { kind: "section"; id: string; title: string; data: Draft }
  | { kind: "new"; type: SectionType; title: string; data: Draft }
  | { kind: "add" };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const noop = () => {};

/** One line under a section's name in the list: what it holds, or why the
 *  customer does not see it. */
function sectionNote(s: PageSection, b: StorefrontBusiness | null): string {
  if (!s.on) return "Hidden from your page";
  if (b && sectionEmpty(s, b)) {
    return s.type === "photos" ? "No photos yet, so it is not shown. Open it to add yours."
      : s.type === "hours" ? "No hours or address yet, so it is not shown. Set them under Business."
      : "Nothing in it yet, so it is not shown";
  }
  switch (s.type) {
    case "services": {
      const n = s.data.items.length;
      return `${n} ${n === 1 ? "line" : "lines"}${s.data.items.some((i) => i.price) ? " with prices" : ""}`;
    }
    case "questions": {
      const n = s.data.items.length;
      return `${n} ${n === 1 ? "question" : "questions"} with your answers`;
    }
    case "links":
      return s.data.items.map((i) => i.label).join(", ");
    case "text":
      return s.data.body;
    case "photos": {
      const n = b?.photos?.length ?? 0;
      return `${n} ${n === 1 ? "photo" : "photos"}`;
    }
    case "hours": {
      const row = weekRows(b?.hours)[0];
      return row ? [row.days, row.hours].filter(Boolean).join(", ") : "Your address";
    }
  }
}

export default function PageEditor({ tenantId, backHref }: { tenantId: string; backHref: string }) {
  const pageQ = usePage(tenantId);
  const storeQ = useStorefront(tenantId);
  const ops = usePageOps(tenantId);

  const page = pageQ.data?.page ?? null;
  const registry = pageQ.data?.registry ?? null;
  const business = storeQ.data?.business ?? null;
  const agents = useMemo(() => storeQ.data?.agents ?? [], [storeQ.data]);

  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [copied, setCopied] = useState(false);
  const [look] = useState(() => lookFromUrl());
  // Below the width where the helper has a column of its own, it takes the
  // list's place when opened.
  const [helperOpen, setHelperOpen] = useState(false);
  // The order on screen while a row is being dragged; null when at rest.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);

  const openSection = open?.kind === "section" ? page?.sections.find((s) => s.id === open.id) ?? null : null;
  const dirty = useMemo(() => {
    if (!open || !page) return false;
    switch (open.kind) {
      case "sign": return open.nameLocal !== page.sign.name_local;
      case "actions": return !same(open.draft, page.actions);
      case "section": return !!openSection && (open.title !== openSection.title || !same(open.data, openSection.data));
      case "new": return true;
      case "add": return false;
    }
  }, [open, page, openSection]);

  // Bring the picked section into view in the preview.
  const previewRef = useRef<HTMLDivElement>(null);
  const openId = open?.kind === "section" ? open.id : null;
  useEffect(() => {
    if (!openId) return;
    previewRef.current
      ?.querySelector(`[data-section="${CSS.escape(openId)}"]`)
      ?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [openId]);

  if (pageQ.isLoading || storeQ.isLoading) return <Shell backHref={backHref}><Message>Loading your page.</Message></Shell>;
  if (!page || !registry || !business) {
    const denied = pageQ.error instanceof PageApiError && pageQ.error.status === 401;
    return (
      <Shell backHref={backHref}>
        <Message>
          {denied ? "Sign in as this business's owner to edit its page."
            : !business && page ? "This business has no profile yet. Claim it first, then come back to shape its page."
            : "Your page did not load."}
          {denied
            ? <Link to="/onboard" className="underline underline-offset-2">Sign in</Link>
            : <button type="button" className="underline underline-offset-2" onClick={() => { void pageQ.refetch(); void storeQ.refetch(); }}>Try again</button>}
        </Message>
      </Shell>
    );
  }

  /** Send changes; on a refusal say why, in the server's own words. */
  const send = (list: PageOp[], then?: (saved: PageDoc) => void) => {
    setNotice(null);
    ops.mutate(list, {
      onSuccess: (saved) => then?.(saved),
      onError: (e) => {
        setNotice(
          e instanceof PageApiError && e.status === 409
            ? "Your page was changed somewhere else. The latest one is showing now; make your change again."
            : e instanceof PageApiError && e.status === 422
              ? e.message.replace(/^change \d+: /, "")
              : "That did not save. Check your connection and try again.",
        );
        if (e instanceof PageApiError && e.status === 409) setOpen(null);
      },
    });
  };

  /** Apply what the helper proposed: the same save as a hand edit. A form
   *  with unsaved work is kept, and the proposal waits, so neither overwrites
   *  the other. */
  const applyProposal = (proposal: HelperProposal) =>
    new Promise<void>((resolve, reject) => {
      if (dirty) {
        reject(new Error("Save or discard the changes you are making by hand first."));
        return;
      }
      setNotice(null);
      setOpen(null);
      ops.mutate(proposal.ops, {
        onSuccess: () => resolve(),
        onError: (e) =>
          reject(new Error(
            e instanceof PageApiError && e.status === 409
              ? "Your page has changed since I suggested this. Ask me again and I will work from the page as it is now."
              : e instanceof PageApiError && e.status === 422
                ? e.message
                : "That did not save. Check your connection and try again.",
          )),
      });
    });

  /** Open a row, unless the form now showing holds unsaved work. */
  const pick = (next: Open | null) => {
    if (dirty) {
      setNotice("Save or discard your changes first.");
      return;
    }
    setNotice(null);
    setOpen(next);
  };

  const fromSection = (s: PageSection): Open => ({ kind: "section", id: s.id, title: s.title, data: structuredClone(s.data) });
  const blankData = (type: SectionType): Draft =>
    Object.fromEntries(Object.entries(registry.sections[type].fields).map(([k, f]) => [k, f.type === "list" ? [] : ""]));

  const addKind = (type: SectionType) => {
    const kind = registry.sections[type];
    // Nothing to fill in (photos, hours) or kept elsewhere (the question
    // bank): it goes straight onto the page.
    if (Object.keys(kind.fields).length === 0 || type === "questions") {
      const before = new Set(page.sections.map((s) => s.id));
      send([{ op: "add_section", type }], (saved) => {
        const added = saved.sections.find((s) => !before.has(s.id));
        setOpen(added ? fromSection(added) : null);
      });
      return;
    }
    setOpen({ kind: "new", type, title: kind.title, data: blankData(type) });
  };

  const save = () => {
    if (!open) return;
    if (open.kind === "sign") {
      send([{ op: "set_sign", name_local: open.nameLocal }], (saved) => setOpen({ kind: "sign", nameLocal: saved.sign.name_local }));
    } else if (open.kind === "actions") {
      send([{ op: "set_actions", actions: open.draft }], (saved) => setOpen({ kind: "actions", draft: structuredClone(saved.actions) }));
    } else if (open.kind === "section" && openSection) {
      const hasFields = Object.keys(registry.sections[openSection.type].fields).length > 0;
      send(
        [{ op: "update_section", id: open.id, title: open.title, ...(hasFields ? { data: open.data } : {}) }],
        (saved) => {
          const s = saved.sections.find((x) => x.id === open.id);
          setOpen(s ? fromSection(s) : null);
        },
      );
    } else if (open.kind === "new") {
      const before = new Set(page.sections.map((s) => s.id));
      send([{ op: "add_section", type: open.type, title: open.title, data: open.data }], (saved) => {
        const added = saved.sections.find((s) => !before.has(s.id));
        setOpen(added ? fromSection(added) : null);
      });
    }
  };

  const discard = () => {
    setNotice(null);
    if (!open) return;
    if (open.kind === "sign") setOpen({ kind: "sign", nameLocal: page.sign.name_local });
    else if (open.kind === "actions") setOpen({ kind: "actions", draft: structuredClone(page.actions) });
    else if (open.kind === "section" && openSection) setOpen(fromSection(openSection));
    else setOpen(null);
  };

  const order = dragOrder ?? page.sections.map((s) => s.id);
  const byId = new Map(page.sections.map((s) => [s.id, s]));
  const move = (id: string, to: number) => {
    if (to < 0 || to >= page.sections.length || page.sections[to]?.id === id) return;
    send([{ op: "move_section", id, to }]);
  };
  // The drop: save where the row landed, and keep showing that order until
  // the saved page says the same.
  const drop = (id: string) => {
    if (!dragOrder) return;
    const to = dragOrder.indexOf(id);
    if (page.sections[to]?.id === id) {
      setDragOrder(null);
      return;
    }
    setNotice(null);
    ops.mutate([{ op: "move_section", id, to }], {
      onSettled: () => setDragOrder(null),
      onError: () => setNotice("That move did not save. Try again."),
    });
  };

  const shown = page.actions.filter((a) => actionBlocked(a, business, agents) === null);
  const actionsNote = shown.length === 0
    ? "None of your buttons can show yet"
    : shown.length === 1 ? shown[0].label
    : `${shown[0].label} first, then ${shown.slice(1).map((a) => a.label).join(", ")}`;
  const taken = new Set(
    page.sections.filter((s) => registry.sections[s.type].once).map((s) => s.type),
  );
  const host = pageLinkWords(tenantId);
  const liveHref = `/${encodeURIComponent(tenantId)}`;
  const busy = ops.isPending;

  return (
    <Shell
      backHref={backHref}
      name={business.name}
      right={
        <>
          <div className="flex h-11 min-w-0 items-center justify-between gap-1.5 rounded-[12px] bg-bp-ground pr-1 pl-3.5 max-md:flex-1">
            <span className="truncate text-[14px] leading-5 text-bp-ink-2">{host}</span>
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
          <a href={liveHref} target="_blank" rel="noopener noreferrer" className={cn("flex h-11 flex-none items-center rounded-[12px] bg-bp-ink px-[18px] hover:bg-black", FOCUS)}>
            <span className="text-[15px] leading-5 font-semibold text-white">View live page</span>
          </a>
        </>
      }
    >
      <div className="flex min-h-0 flex-1">
        {/* ─── the list, and the picked row's form ─── */}
        <div className={cn(
          "flex w-full min-w-0 flex-col overflow-y-auto md:w-[400px] md:flex-none md:border-r md:border-bp-line",
          helperOpen && "max-xl:hidden",
        )}>
          {notice && (
            <p role="alert" className="m-0 border-b border-bp-line bg-[#FDF3E7] px-5 py-3 text-[14px] leading-5">
              {notice}
            </p>
          )}

          <div className={cn("flex flex-col pt-4 pb-4", open && "hidden")}>
            <div className="flex flex-col px-5 pb-2">
              <h2 className="m-0 text-[15px] leading-5 font-semibold tracking-normal">Sections</h2>
              <span className="text-[13px] leading-[18px] text-bp-ink-2">
                Drag to reorder. Switch one off to hide it from your page.
              </span>
            </div>
            <FixedRow
              title="Your name"
              note={[
                page.sign.name_local || "Add it in your own script too",
                usesColour(look) ? colourName(page.sign.colour) : "",
              ].filter(Boolean).join(", ")}
              active={open?.kind === "sign"}
              onOpen={() => pick({ kind: "sign", nameLocal: page.sign.name_local })}
            />
            <FixedRow
              title="What people can do"
              note={actionsNote}
              active={open?.kind === "actions"}
              onOpen={() => pick({ kind: "actions", draft: structuredClone(page.actions) })}
            />
            <Reorder.Group as="ul" axis="y" values={order} onReorder={setDragOrder} className="m-0 list-none border-b border-bp-line p-0">
              {order.map((id, i) => {
                const s = byId.get(id);
                if (!s) return null;
                return (
                  <SectionRow
                    key={id}
                    section={s}
                    note={sectionNote(s, business)}
                    active={open?.kind === "section" && open.id === id}
                    busy={busy}
                    onOpen={() => pick(fromSection(s))}
                    onSwitch={(on) => send([{ op: "switch_section", id, on }])}
                    onNudge={(by) => move(id, i + by)}
                    onDrop={() => drop(id)}
                  />
                );
              })}
            </Reorder.Group>
            <div className="flex px-5 pt-3">
              <Btn className="h-12 flex-1 rounded-[12px]" onClick={() => pick({ kind: "add" })}>
                <Plus className="size-[18px]" aria-hidden />
                Add a section
              </Btn>
            </div>
          </div>

          {open && (
            <div className="flex flex-col gap-3 px-5 pt-2 pb-6">
              <button
                type="button"
                onClick={() => pick(null)}
                className={cn("-ml-2 flex h-11 items-center gap-1 self-start rounded-[10px] px-2 hover:bg-bp-ground", FOCUS)}
              >
                <ArrowLeft className="size-[18px]" aria-hidden />
                <span className="text-[15px] leading-5 font-medium">All sections</span>
              </button>

              {open.kind === "sign" && (
                <>
                  <SignForm
                    sign={page.sign}
                    nameLocal={open.nameLocal}
                    colours={usesColour(look) ? registry.colours : {}}
                    maxName={registry.limits.name_local}
                    businessName={business.name}
                    busy={busy}
                    onColour={(colour) => send([{ op: "set_sign", colour }])}
                    onNameLocal={(nameLocal) => setOpen({ kind: "sign", nameLocal })}
                  />
                  <SaveRow dirty={dirty} saving={busy} onSave={save} onDiscard={discard} />
                </>
              )}

              {open.kind === "actions" && (
                <>
                  <ActionsForm
                    kinds={registry.actions}
                    value={open.draft}
                    maxLabel={registry.limits.action_label}
                    maxActions={registry.limits.actions}
                    blocked={(a) => actionBlocked(a, business, agents)}
                    onChange={(draft) => setOpen({ kind: "actions", draft })}
                  />
                  <SaveRow dirty={dirty} saving={busy} onSave={save} onDiscard={discard} />
                </>
              )}

              {open.kind === "section" && openSection && (
                <>
                  <SectionForm
                    kind={registry.sections[openSection.type]}
                    isNew={false}
                    title={open.title}
                    data={open.data}
                    maxTitle={registry.limits.title}
                    onTitle={(title) => setOpen({ ...open, title })}
                    onData={(data) => setOpen({ ...open, data })}
                  >
                    {openSection.type === "photos" ? (
                      <OwnPhotos tenantId={tenantId} />
                    ) : (
                      <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
                        Your opening hours, your address and your pin on the map are changed under{" "}
                        <Link to={`${backHref}&tab=settings`} className="text-bp-ink underline underline-offset-2">Business</Link>.
                      </p>
                    )}
                  </SectionForm>
                  <SaveRow dirty={dirty} saving={busy} onSave={save} onDiscard={discard} />
                  <Btn kind="danger" className="self-start px-2" disabled={busy} onClick={() => setConfirmRemove(true)}>
                    Remove this section
                  </Btn>
                </>
              )}

              {open.kind === "new" && (
                <>
                  <SectionForm
                    kind={registry.sections[open.type]}
                    isNew
                    title={open.title}
                    data={open.data}
                    maxTitle={registry.limits.title}
                    onTitle={(title) => setOpen({ ...open, title })}
                    onData={(data) => setOpen({ ...open, data })}
                  />
                  <SaveRow dirty saving={busy} onSave={save} onDiscard={discard} saveLabel="Add to your page" />
                </>
              )}

              {open.kind === "add" && (
                <KindPicker
                  kinds={registry.sections}
                  taken={taken}
                  full={page.sections.length >= registry.limits.sections}
                  onPick={addKind}
                />
              )}
            </div>
          )}

          {/* The way to the helper where it has no column of its own. */}
          <div className="sticky bottom-0 mt-auto flex border-t border-bp-line bg-white px-4 pt-3 pb-4 xl:hidden">
            <button
              type="button"
              onClick={() => setHelperOpen(true)}
              className={cn("flex h-12 flex-1 items-center justify-between gap-2 rounded-full bg-bp-ground pr-1.5 pl-[18px]", FOCUS)}
            >
              <span className="text-[15px] leading-5 text-bp-ink-2">Tell the helper what to change</span>
              <span aria-hidden className="grid size-9 flex-none place-items-center rounded-full bg-bp-ink">
                <ArrowUp className="size-[18px] text-white" />
              </span>
            </button>
          </div>
        </div>

        {/* ─── the page as customers see it ─── */}
        <div className="hidden min-w-0 flex-1 flex-col items-center gap-3 overflow-y-auto bg-bp-ground p-6 lg:flex">
          <span className="text-[13px] leading-[18px] font-medium text-bp-ink-2">Your page as customers see it</span>
          {/* The frame scrolls; the page inside is a picture of the real one,
              so nothing on it can be pressed from here. */}
          <div
            ref={previewRef}
            className="h-[760px] max-h-full w-[390px] max-w-full flex-none overflow-x-hidden overflow-y-auto rounded-3xl border border-bp-edge bg-white shadow-[0_12px_32px_rgba(23,25,28,0.12)]"
          >
            <div inert>
              <BusinessPage business={business} page={page} agents={agents} onBook={noop} onAsk={noop} look={look} />
            </div>
          </div>
        </div>

        {/* ─── the helper ─── */}
        <HelperPanel
          tenantId={tenantId}
          pageVersion={page.version}
          onApply={applyProposal}
          onBack={() => setHelperOpen(false)}
          className={cn(
            "min-w-0 flex-col xl:flex xl:w-[360px] xl:flex-none xl:border-l xl:border-bp-line",
            helperOpen ? "flex w-full md:w-[400px] md:flex-none md:border-l md:border-bp-line" : "hidden",
          )}
        />
      </div>

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {openSection?.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              {openSection?.type === "questions"
                ? "It comes off your page. Your questions and answers are kept, and your chat agent still uses them."
                : openSection && Object.keys(registry.sections[openSection.type].fields).length > 0
                  ? "It comes off your page and what you wrote in it is deleted."
                  : "It comes off your page. You can add it back at any time."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!openSection) return;
                setOpen(null);
                send([{ op: "remove_section", id: openSection.id }]);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Shell>
  );
}

/* ───────────────────────────── pieces ─────────────────────────────── */

function Shell({
  backHref, name, right, children,
}: { backHref: string; name?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col bg-white font-page text-[15px] leading-5 text-bp-ink">
      <header className="flex min-h-[60px] flex-none flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-bp-line py-2 pr-4 pl-2 md:pr-6">
        <div className="flex min-w-0 items-center gap-1">
          <Link
            to={backHref}
            aria-label="Back to your dashboard"
            className={cn("grid size-11 flex-none place-items-center rounded-full hover:bg-bp-ground", FOCUS)}
          >
            <ArrowLeft className="size-5 text-bp-ink" aria-hidden />
          </Link>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <h1 className="m-0 text-[22px] leading-7 font-bold tracking-normal [font-stretch:90%]">Your page</h1>
            {name && <span className="truncate text-[14px] leading-5 text-bp-ink-2">{name}</span>}
          </div>
        </div>
        {right && <div className="flex min-w-0 items-center gap-2 max-md:w-full max-md:pl-2">{right}</div>}
      </header>
      {children}
    </div>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="flex max-w-[360px] flex-col items-center gap-2 text-center text-[15px] leading-[22px] text-bp-ink-2">
        {children}
      </div>
    </div>
  );
}

const ROW = "flex min-h-14 items-center gap-0.5 border-t border-bp-line pr-3 pl-2";

/** A row that is always on the page and always in its place. */
function FixedRow({
  title, note, active, onOpen,
}: { title: string; note: string; active: boolean; onOpen: () => void }) {
  return (
    <div className={cn(ROW, active && "bg-bp-ground")}>
      <span aria-hidden className="size-11 flex-none" />
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        className={cn("flex min-h-14 min-w-0 flex-1 items-center justify-between gap-2 bg-transparent p-0 text-left", FOCUS)}
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[15px] leading-5 font-medium">{title}</span>
          <span className="truncate text-[13px] leading-[18px] text-bp-ink-2">{note}</span>
        </span>
        <span className="grid h-11 w-[52px] flex-none place-items-center">
          <ChevronRight className="size-[18px] text-bp-ink-2" aria-hidden />
        </span>
      </button>
    </div>
  );
}

function SectionRow({
  section, note, active, busy, onOpen, onSwitch, onNudge, onDrop,
}: {
  section: PageSection;
  note: string;
  active: boolean;
  busy: boolean;
  onOpen: () => void;
  onSwitch: (on: boolean) => void;
  /** Move one place up (-1) or down (1), from the keyboard. */
  onNudge: (by: -1 | 1) => void;
  onDrop: () => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      as="li"
      value={section.id}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDrop}
      className={cn(ROW, "relative", active ? "bg-bp-ground" : "bg-white")}
    >
      <button
        type="button"
        aria-label={`Move ${section.title}`}
        title="Drag to move, or press the up and down arrow keys"
        onPointerDown={(e) => controls.start(e)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          onNudge(e.key === "ArrowUp" ? -1 : 1);
        }}
        className={cn("grid size-11 flex-none cursor-grab touch-none place-items-center rounded-[10px] text-[#6B7078] active:cursor-grabbing", FOCUS)}
      >
        <GripVertical className="size-5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        className={cn("flex min-h-14 min-w-0 flex-1 flex-col justify-center bg-transparent p-0 text-left", FOCUS)}
      >
        <span className={cn("truncate text-[15px] leading-5 font-medium", !section.on && "text-bp-ink-2")}>{section.title}</span>
        <span className="truncate text-[13px] leading-[18px] text-bp-ink-2">{note}</span>
      </button>
      <Switch
        on={section.on}
        label={`Show ${section.title} on your page`}
        onChange={onSwitch}
        disabled={busy}
      />
    </Reorder.Item>
  );
}
