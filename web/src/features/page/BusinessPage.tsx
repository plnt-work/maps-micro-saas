/**
 * BusinessPage: the one drawing of a business's page.
 *
 * The same component is the sheet over the map, the page a phone opens from
 * the business's own link, and the preview in the owner's editor. It is drawn
 * from two things only: the business profile and the page document
 * (tenancy/page.py).
 *
 * It draws only what works. A button with nothing behind it (Call with no
 * phone on file, Book with no booking agent installed) is left out, and so is
 * a section with nothing in it. The first button left standing is the main
 * one.
 *
 * The page's own wording is in the customer's language (lang.ts), which they
 * choose at its foot. What the owner wrote is shown as they wrote it.
 *
 * The page is black, white and cool grey. The business's own colour shows
 * only as much as the `look` allows (see look.ts): not at all, as a small
 * letter tile, or as a faint tint behind the name.
 *
 * Text size, weight and colour are set on a span inside each button and link,
 * never on the element itself: styles.css resets `button { font: inherit }`
 * and `a { color: inherit }` outside any layer, which beats every utility
 * class put on those elements.
 */
import type { CSSProperties, ReactNode } from "react";
import {
  CalendarDays,
  ChevronRight,
  ExternalLink,
  MessageCircle,
  MessageSquare,
  Navigation,
  Phone,
  ShieldCheck,
  Star,
  X,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/cn";
import type { StorefrontAgent, StorefrontBusiness } from "@/lib/api/storefront";

import { isOpenNow, openLine, weekRows } from "./hours";
import { given, LANGS, say, setLang, useLang } from "./lang";
import { DEFAULT_LOOK, type Look } from "./look";
import { actionBlocked, directionsHref, located, sectionEmpty } from "./rules";
import type { ActionType, PageAction, PageDoc, PageSection } from "./types";

interface Props {
  business: StorefrontBusiness;
  page: PageDoc;
  agents: StorefrontAgent[];
  /** Start a booking, about one service when a service row was tapped. */
  onBook: (about?: string) => void;
  /** Open the chat, with a question to send when one was tapped. */
  onAsk: (question?: string) => void;
  /** The page is a picked pin's: it can be put down again (`onClose`), and
   *  on a phone, where it is a sheet over the map, a handle on the sign makes
   *  the sheet taller or shorter. */
  sheet?: { tall: boolean; onToggle: () => void; onClose: () => void };
  /** Told each time a customer presses something on the page, by the kind of
   *  button it was. The host counts these for the owner's stats. */
  onTap?: (kind: ActionType) => void;
  look?: Look;
  className?: string;
}

const ICON: Record<ActionType, LucideIcon> = {
  book: CalendarDays,
  ask: MessageSquare,
  call: Phone,
  directions: Navigation,
  whatsapp: MessageCircle,
  link: ExternalLink,
};

export default function BusinessPage({
  business, page, agents, onBook, onAsk, sheet, onTap, look = DEFAULT_LOOK, className,
}: Props) {
  const actions = page.actions.filter((a) => actionBlocked(a, business, agents) === null);
  const [main, ...rest] = actions;
  const sections = page.sections.filter((s) => s.on && !sectionEmpty(s, business));
  const canBook = actions.some((a) => a.type === "book");
  const canAsk = actions.some((a) => a.type === "ask");
  const lang = useLang();

  const actionProps = (a: PageAction): ActionTarget => {
    const tap = () => onTap?.(a.type);
    switch (a.type) {
      case "book": return { onClick: () => { tap(); onBook(); } };
      case "ask": return { onClick: () => { tap(); onAsk(); } };
      case "call": return { onClick: tap, href: `tel:${(business.phone ?? "").replace(/[^\d+]/g, "")}` };
      case "directions": return { onClick: tap, href: directionsHref(business), external: true };
      case "whatsapp": return { onClick: tap, href: `https://wa.me/${a.number}`, external: true };
      case "link": return { onClick: tap, href: a.url, external: true };
    }
  };

  return (
    <article
      className={cn("bg-white font-page text-bp-ink", className)}
      style={{ "--mark": page.sign.hex } as CSSProperties}
    >
      <Sign business={business} nameLocal={page.sign.name_local} sheet={sheet} look={look} />

      {main && (
        <div className="flex flex-col gap-2 px-5 pt-3.5 pb-3">
          <ActionButton main icon={ICON[main.type]} label={given(lang, main.label)} {...actionProps(main)} />
          {/* Each button is as wide as its words need and the row shares what
              is left, so a short label never squeezes a long one into dots;
              a label too long for the row takes the next one. */}
          {rest.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {rest.map((a, i) => (
                <ActionButton key={`${a.type}-${i}`} icon={ICON[a.type]} label={given(lang, a.label)} {...actionProps(a)} />
              ))}
            </div>
          )}
        </div>
      )}

      {sections.map((s, i) => (
        <section
          key={s.id}
          data-section={s.id}
          className={cn(
            "flex flex-col",
            i === 0 ? "pt-2.5" : "border-t-8 border-bp-ground pt-4",
            s.type === "photos" ? "gap-2.5 pb-4 pl-5" : "gap-1 px-5 pb-2",
          )}
        >
          <h2 className="m-0 text-[18px] leading-6 font-semibold tracking-normal [font-stretch:92%]">
            {given(lang, s.title)}
          </h2>
          <SectionBody
            section={s}
            business={business}
            onTap={onTap}
            onPickService={
              canBook ? (name) => { onTap?.("book"); onBook(name); }
                : canAsk ? (name) => { onTap?.("ask"); onAsk(say(lang, "tellMeAbout", { name })); }
                : undefined
            }
          />
        </section>
      ))}

      {/* The customer's language, each named in itself. */}
      <div role="group" aria-label={say(lang, "language")} className="flex items-center gap-1 border-t-8 border-bp-ground px-3 py-2">
        {LANGS.map((l) => (
          <button
            key={l.id}
            type="button"
            lang={l.id}
            aria-pressed={l.id === lang}
            onClick={() => setLang(l.id)}
            className={cn("flex h-11 items-center rounded-[10px] px-2.5 hover:bg-bp-ground", FOCUS)}
          >
            <span className={cn("text-[14px] leading-5", l.id === lang ? "font-semibold text-bp-ink underline underline-offset-4" : "text-bp-ink-2")}>
              {l.name}
            </span>
          </button>
        ))}
      </div>
    </article>
  );
}

/* ───────────────────────────── the sign ───────────────────────────── */

function Sign({
  business, nameLocal, sheet, look,
}: Pick<Props, "business" | "sheet"> & { nameLocal: string; look: Look }) {
  const lang = useLang();
  const open = openLine(business.hours, undefined, lang);
  const rated = typeof business.rating === "number" && typeof business.user_rating_count === "number";
  return (
    <header
      className={cn(
        "relative flex gap-3.5 px-[22px] pt-5 pb-1",
        look === "tint" && "bg-[color-mix(in_srgb,var(--mark)_10%,white)] pb-4",
        sheet && "max-md:pt-[26px]",
      )}
    >
      {sheet && (
        <button
          type="button"
          onClick={sheet.onToggle}
          aria-expanded={sheet.tall}
          aria-label={sheet.tall ? "Show less of this page" : "Show more of this page"}
          className="absolute inset-x-12 top-0 z-10 flex h-[26px] items-start justify-center pt-2 outline-none md:hidden focus-visible:[&>span]:bg-bp-ink"
        >
          <span className="h-1 w-9 rounded-sm bg-bp-edge" />
        </button>
      )}
      {sheet && (
        <button
          type="button"
          onClick={sheet.onClose}
          aria-label={`Close ${business.name}`}
          className="absolute top-2 right-2 z-10 grid size-11 place-items-center rounded-full text-bp-ink-2 outline-none hover:bg-bp-ink/5 hover:text-bp-ink focus-visible:ring-2 focus-visible:ring-bp-ink max-md:top-[14px]"
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
      {look === "mark" && (
        <span aria-hidden className="mt-0.5 grid size-11 flex-none place-items-center rounded-[11px] bg-[var(--mark)]">
          <span className="text-[21px] leading-none font-bold text-white">{business.name.trim().charAt(0).toUpperCase()}</span>
        </span>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className={cn(
          "m-0 text-[28px] leading-[30px] font-bold tracking-normal [font-stretch:85%] [overflow-wrap:anywhere]",
          sheet && "pr-9",
        )}>
          {business.name}
        </h1>
        {nameLocal && (
          <p className="m-0 text-[17px] leading-6 font-medium text-bp-ink-2 [overflow-wrap:anywhere]">
            {nameLocal}
          </p>
        )}
        {(business.category || business.verified) && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[14px] leading-5 text-bp-ink-2">
            {business.category && <span className="inline-block first-letter:uppercase">{business.category}</span>}
            {business.verified && (
              <span className="inline-flex items-center gap-1 font-semibold text-bp-ink">
                <ShieldCheck className="size-4" aria-hidden />
                {say(lang, "verified")}
              </span>
            )}
          </div>
        )}
        {business.listing && (
          <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
            {say(lang, "notJoined")}{" "}
            <a href="/onboard" className={cn("rounded-[4px]", FOCUS)}>
              <span className="font-medium text-bp-ink underline underline-offset-2">{say(lang, "claimPage")}</span>
            </a>
          </p>
        )}
        {(rated || open) && (
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[14px] leading-5 text-bp-ink-2">
            {rated && (
              <span className="inline-flex items-center gap-1">
                <Star className="size-3.5 fill-current text-bp-ink" aria-hidden />
                <strong className="font-semibold text-bp-ink">{business.rating!.toFixed(1)}</strong>
                <span>{say(lang, "onGoogle", { n: business.user_rating_count!.toLocaleString() })}</span>
              </span>
            )}
            {open && (
              <span className="inline-flex items-center gap-1.5">
                {/* The one place colour carries meaning: open or not. */}
                <span aria-hidden className={cn("size-2 rounded-full", isOpenNow(business.hours) ? "bg-g-green" : "bg-[#9AA0A8]")} />
                {open}
              </span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

/* ───────────────────────────── buttons ────────────────────────────── */

interface ActionTarget {
  onClick?: () => void;
  href?: string;
  /** Opens outside the app (Maps, WhatsApp, the owner's link). */
  external?: boolean;
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-bp-ink focus-visible:ring-offset-2";

function ActionButton({
  main, icon: Icon, label, onClick, href, external,
}: ActionTarget & { main?: boolean; icon: LucideIcon; label: string }) {
  const className = cn(
    "flex items-center justify-center rounded-[12px] px-2 transition-colors",
    FOCUS,
    main
      ? "h-[52px] bg-bp-ink hover:bg-black"
      : "h-12 min-w-fit flex-1 basis-auto border border-bp-edge bg-white px-3 hover:bg-bp-ground",
  );
  const body = (
    <span
      className={cn(
        "flex min-w-0 items-center",
        main
          ? "gap-2 text-[17px] leading-[22px] font-semibold text-white"
          : "gap-1.5 text-[15px] leading-5 font-medium text-bp-ink",
      )}
    >
      <Icon className={cn("shrink-0", main ? "size-5" : "size-[18px]")} strokeWidth={1.8} aria-hidden />
      <span className={main ? "truncate" : "whitespace-nowrap"}>{label}</span>
    </span>
  );
  if (href) {
    return (
      <a
        href={href}
        onClick={onClick}
        className={className}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {body}
      </a>
    );
  }
  return <button type="button" onClick={onClick} className={className}>{body}</button>;
}

/* ───────────────────────────── sections ───────────────────────────── */

const ROW = "flex min-h-[52px] items-center justify-between gap-3 border-t border-bp-line";

function SectionBody({
  section: s, business, onPickService, onTap,
}: {
  section: PageSection;
  business: StorefrontBusiness;
  onPickService?: (name: string) => void;
  onTap?: (kind: ActionType) => void;
}) {
  const lang = useLang();
  switch (s.type) {
    case "services":
      return (
        <ul className="m-0 flex list-none flex-col p-0">
          {s.data.items.map((item, i) => {
            const row: ReactNode = (
              <>
                <span className="flex min-w-0 flex-col py-2">
                  <span className="text-[15px] leading-5 font-medium">{item.name}</span>
                  {item.note && <span className="text-[13px] leading-[18px] text-bp-ink-2">{item.note}</span>}
                </span>
                {item.price && (
                  <span className="shrink-0 text-[15px] leading-5 font-semibold tabular-nums">{item.price}</span>
                )}
              </>
            );
            return (
              <li key={i}>
                {onPickService ? (
                  <button
                    type="button"
                    onClick={() => onPickService(item.name)}
                    className={cn(ROW, FOCUS, "min-h-14 w-full bg-transparent p-0 text-left hover:bg-bp-ground/60")}
                  >
                    {row}
                  </button>
                ) : (
                  <div className={cn(ROW, "min-h-14")}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      );

    case "questions":
      return (
        <div className="flex flex-col">
          {s.data.items.map((item, i) => (
            <details key={i} className="group border-t border-bp-line">
              <summary
                className={cn(
                  "flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 text-[15px] leading-5 [&::-webkit-details-marker]:hidden",
                  FOCUS,
                )}
              >
                <span className="py-2">{item.q}</span>
                <ChevronRight
                  className="size-[18px] shrink-0 text-bp-ink-2 transition-transform group-open:rotate-90"
                  strokeWidth={1.8}
                  aria-hidden
                />
              </summary>
              <p className="m-0 pb-3.5 pr-8 text-[14px] leading-5 whitespace-pre-line text-bp-ink-2">{item.a}</p>
            </details>
          ))}
        </div>
      );

    case "links":
      return (
        <ul className="m-0 flex list-none flex-col p-0">
          {s.data.items.map((item, i) => (
            <li key={i}>
              <a
                href={item.url}
                onClick={() => onTap?.("link")}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(ROW, FOCUS, "hover:bg-bp-ground/60")}
              >
                <span className="flex min-w-0 flex-col py-2">
                  <span className="text-[15px] leading-5 font-medium">{item.label}</span>
                  {item.note && <span className="text-[13px] leading-[18px] text-bp-ink-2">{item.note}</span>}
                </span>
                <ExternalLink className="size-[18px] shrink-0 text-bp-ink-2" strokeWidth={1.8} aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      );

    case "text":
      return <p className="m-0 pb-2 text-[15px] leading-[22px] whitespace-pre-line">{s.data.body}</p>;

    case "photos": {
      const photos = business.photos ?? [];
      const credit = [...new Set(photos.map((p) => p.attribution).filter(Boolean))].join(", ");
      return (
        <>
          <div className="flex gap-2 overflow-x-auto pr-5 [scrollbar-width:none]">
            {photos.map((p, i) => (
              <img
                key={p.url}
                src={p.url}
                alt={`${business.name}, photo ${i + 1}`}
                loading="lazy"
                className={cn(
                  "h-[132px] flex-none rounded-[12px] bg-bp-fill object-cover",
                  i === 0 ? "w-44" : "w-[148px]",
                )}
              />
            ))}
          </div>
          {/* Google asks that a photo's author is named beside it. */}
          {credit && <p className="m-0 truncate pr-5 text-[12px] leading-4 text-bp-ink-2">{say(lang, "photosBy", { names: credit })}</p>}
        </>
      );
    }

    case "hours": {
      const rows = weekRows(business.hours, lang);
      return (
        <div className="flex flex-col gap-3 pt-1 pb-2">
          {rows.length > 0 && (
            <dl className="m-0 flex flex-col text-[15px] leading-[22px] tabular-nums">
              {rows.map((r) => (
                <div key={r.days} className={cn("flex justify-between gap-3", r.closed && "text-bp-ink-2")}>
                  <dt>{r.days}</dt>
                  <dd className={cn("m-0 text-right", !r.closed && "font-medium")}>{r.hours}</dd>
                </div>
              ))}
            </dl>
          )}
          {business.address && <p className="m-0 text-[15px] leading-5 text-bp-ink-2">{business.address}</p>}
          {located(business) && (
            <ActionButton
              icon={Navigation}
              label={say(lang, "getDirections")}
              href={directionsHref(business)}
              onClick={() => onTap?.("directions")}
              external
            />
          )}
        </div>
      );
    }
  }
}
