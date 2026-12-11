/**
 * The parts every dashboard page is made of. They are the page editor's own:
 * a white section under a heading, rows 56px tall with a line of name and a
 * line of note, and a panel for one row's detail. The type is the editor's
 * too: 15/20 for what is read, 13/18 for the note beside it.
 *
 * As in the editor, type size, weight and colour sit on spans, never on a
 * button or link itself (styles.css resets those outside any layer).
 */
import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ChevronRight, User } from "lucide-react";

import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/cn";
import { FOCUS } from "@/features/page/editor/controls";

import { standing, statusWord } from "./words";

/** A row is pressed edge to edge inside a card that clips, so its focus ring
 *  is drawn inside it. */
const ROW_FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-bp-ink";

export function Section({
  title, note, action, children, className,
}: { title?: string; note?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("overflow-hidden rounded-[12px] border border-bp-line bg-white", className)}>
      {title && (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-bp-line px-5 pt-4 pb-3">
          <div className="flex min-w-0 flex-col">
            <h2 className="m-0 text-[16px] leading-[22px] font-semibold tracking-normal">{title}</h2>
            {note && <span className="text-[13px] leading-[18px] text-bp-ink-2">{note}</span>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** The rows of a section, ruled off from each other. */
export function Rows({ children }: { children: ReactNode }) {
  return <ul className="m-0 flex list-none flex-col divide-y divide-bp-line p-0">{children}</ul>;
}

/**
 * One row: a name, a note under it, and at most two short lines on the right.
 * With `onOpen` the row is pressed to see more, and says so with an arrow.
 * `trailing` is a control of the row's own (a switch, a button): it sits
 * outside what is pressed and takes the arrow's place, as in the page editor.
 */
export function Row({
  lead, title, note, meta, metaNote, onOpen, active, muted, wrap, trailing,
}: {
  lead?: ReactNode;
  title: ReactNode;
  note?: ReactNode;
  meta?: ReactNode;
  metaNote?: ReactNode;
  onOpen?: () => void;
  active?: boolean;
  /** Said more quietly: a cancelled booking, an agent switched off. */
  muted?: boolean;
  /** Let the note run to a second line, for a sentence that must be read. */
  wrap?: boolean;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      {lead}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-[15px] leading-5 font-medium", muted && "text-bp-ink-2")}>{title}</span>
        {note && <span className={cn("text-[13px] leading-[18px] text-bp-ink-2", wrap ? "line-clamp-2" : "truncate")}>{note}</span>}
      </span>
      {(meta || metaNote) && (
        <span className="flex max-w-[46%] flex-none flex-col items-end text-right">
          {meta && <span className="max-w-full truncate text-[13px] leading-5 font-medium">{meta}</span>}
          {metaNote && <span className="max-w-full truncate text-[13px] leading-[18px] text-bp-ink-2">{metaNote}</span>}
        </span>
      )}
    </>
  );
  return (
    <li className={cn("flex items-center", active && "bg-bp-ground")}>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-current={active ? "true" : undefined}
          className={cn(
            "flex min-h-14 min-w-0 flex-1 items-center gap-3 bg-transparent py-2 pl-5 text-left hover:bg-bp-ground/70",
            trailing ? "pr-3" : "pr-2",
            ROW_FOCUS,
          )}
        >
          {body}
          {!trailing && (
            <span className="grid h-9 w-7 flex-none place-items-center">
              <ChevronRight className="size-[18px] text-bp-ink-2" aria-hidden />
            </span>
          )}
        </button>
      ) : (
        <div className={cn("flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pl-5", trailing ? "pr-1" : "pr-5")}>{body}</div>
      )}
      {trailing && <span className="flex flex-none items-center pr-3">{trailing}</span>}
    </li>
  );
}

/** A person's tile: their initial, or a plain figure for a visitor who left
 *  no name. */
export function Avatar({ name, email }: { name?: string | null; email?: string | null }) {
  const from = name?.trim() || email?.trim() || "";
  return (
    <span aria-hidden className="grid size-9 flex-none place-items-center rounded-[10px] bg-bp-fill">
      {from ? (
        <span className="text-[15px] leading-5 font-semibold">{from.charAt(0).toUpperCase()}</span>
      ) : (
        <User className="size-[18px] text-bp-ink-2" />
      )}
    </span>
  );
}

/** A link that looks like a button: to ring, message or open something. */
export function LinkBtn({
  href, external, kind = "line", className, children,
}: { href: string; external?: boolean; kind?: "solid" | "line"; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className={cn(
        "flex h-11 items-center justify-center rounded-[10px] px-4",
        FOCUS,
        kind === "solid" ? "bg-bp-ink hover:bg-black" : "border border-bp-edge bg-white hover:bg-bp-ground",
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center gap-1.5 text-[15px] leading-5 whitespace-nowrap",
          kind === "solid" ? "font-semibold text-white" : "font-medium text-bp-ink",
        )}
      >
        {children}
      </span>
    </a>
  );
}

/** A booking's state: a dot that is green only when it stands confirmed. */
export function Status({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className={cn(
          "size-2 flex-none rounded-full",
          status === "confirmed" ? "bg-g-green" : standing(status) ? "bg-[#B45F06]" : "bg-[#9AA0A8]",
        )}
      />
      <span className="text-[13px] leading-[18px] font-medium">{statusWord(status)}</span>
    </span>
  );
}

/** A choice between a few views of the same page. */
export function Segmented<T extends string>({
  label, options, value, onChange,
}: { label: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-none rounded-[10px] bg-bp-fill p-0.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn("h-9 rounded-[8px] px-3.5", FOCUS, value === o.id && "bg-white shadow-[0_1px_2px_rgba(23,25,28,0.08)]")}
        >
          <span className={cn("text-[14px] leading-5 whitespace-nowrap", value === o.id ? "font-medium text-bp-ink" : "text-bp-ink-2")}>
            {o.label}
          </span>
        </button>
      ))}
    </div>
  );
}

/** A label with what it holds under it, as a form's field reads. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[13px] leading-[18px] text-bp-ink-2">{label}</span>
      <span className="text-[15px] leading-[22px] break-words whitespace-pre-line">{children}</span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="m-0 px-5 py-5 text-[15px] leading-[22px] text-bp-ink-2">{children}</p>;
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

/** Something did not load: say what, and offer the one way out. */
export function Problem({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <p role="alert" className="m-0 px-5 py-5 text-[15px] leading-[22px]">
      {children}{" "}
      {onRetry && (
        <button type="button" onClick={onRetry} className={cn("rounded-[4px]", FOCUS)}>
          <span className="font-medium underline underline-offset-2">Try again</span>
        </button>
      )}
    </p>
  );
}

/**
 * One row's detail, opened beside the list: a column on the right of a wide
 * screen, the whole screen on a phone. It closes with its back arrow, the
 * Escape key, or a press outside it.
 */
export function Panel({
  open, onClose, title, note, lead, children, foot,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  note?: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[rgba(23,25,28,0.32)] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white font-page text-[15px] leading-5 text-bp-ink outline-none",
            "sm:w-[440px] sm:border-l sm:border-bp-line sm:shadow-[-12px_0_32px_rgba(23,25,28,0.10)]",
            "data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4",
          )}
        >
          <header className="flex min-h-[60px] flex-none items-center gap-1 border-b border-bp-line py-2 pr-5 pl-2">
            <Dialog.Close aria-label="Close" className={cn("grid size-11 flex-none place-items-center rounded-full hover:bg-bp-ground", FOCUS)}>
              <ArrowLeft className="size-5" aria-hidden />
            </Dialog.Close>
            {lead && <span className="mr-2 flex flex-none">{lead}</span>}
            <div className="flex min-w-0 flex-col">
              <Dialog.Title className="m-0 truncate text-[18px] leading-6 font-semibold tracking-normal">{title}</Dialog.Title>
              {note && <span className="truncate text-[13px] leading-[18px] text-bp-ink-2">{note}</span>}
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">{children}</div>
          {foot && <div className="flex flex-none flex-wrap gap-2 border-t border-bp-line px-5 py-3">{foot}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
