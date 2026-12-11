/**
 * HelperPanel: the owner tells the helper what to change, in their own words.
 *
 * The helper never changes the page. Each answer may carry a proposal: a slip
 * that lists the changes, one plain line each (the server writes those lines
 * from the operations themselves), with Apply and Not now. Apply sends the
 * same operations through the editor's own save, so the page's rules and its
 * version check hold for the helper exactly as they do for a hand edit.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, Check } from "lucide-react";

import { cn } from "@/lib/cn";
import { askHelper, PageApiError, type HelperProposal } from "@/lib/api/page";

import { Btn, FOCUS } from "./controls";

type Turn =
  | { who: "owner"; text: string }
  | {
      who: "helper";
      text: string;
      proposal: HelperProposal | null;
      /** Where its proposal stands. */
      state: "open" | "applying" | "applied" | "set-aside" | "failed";
      /** Why it was not applied, when it was not. */
      note?: string;
    };

interface Props {
  tenantId: string;
  /** The saved page's version now; a proposal made against an older one is stale. */
  pageVersion: number;
  /** Apply a proposal's operations. Resolves when saved; rejects with the
   *  reason, in words for the owner, when not. */
  onApply: (proposal: HelperProposal) => Promise<void>;
  /** Shown on screens where the panel takes the place of the list. */
  onBack: () => void;
  className?: string;
}

const STARTERS = ["Hide the photos", "Make my sign royal blue", "Add a section for my price list"];

export default function HelperPanel({ tenantId, pageVersion, onApply, onBack, className }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [turns]);

  const ask = useMutation({
    mutationFn: (message: string) =>
      askHelper(tenantId, message, turns.slice(-8).map((t) => ({ who: t.who, text: t.text }))),
    onSuccess: (reply) =>
      setTurns((t) => [...t, { who: "helper", text: reply.say, proposal: reply.proposal, state: "open" }]),
    onError: (e) =>
      setTurns((t) => [...t, {
        who: "helper",
        text: e instanceof PageApiError && e.status === 503
          ? e.message
          : "That did not reach the helper. Check your connection and try again.",
        proposal: null,
        state: "open",
      }]),
  });

  const send = (text: string) => {
    const message = text.trim();
    if (!message || ask.isPending) return;
    setTurns((t) => [...t, { who: "owner", text: message }]);
    setDraft("");
    ask.mutate(message);
  };

  const settle = (i: number, state: Extract<Turn, { who: "helper" }>["state"], note?: string) =>
    setTurns((t) => t.map((turn, j) => (j === i && turn.who === "helper" ? { ...turn, state, note } : turn)));

  const apply = (i: number, proposal: HelperProposal) => {
    if (proposal.version !== pageVersion) {
      settle(i, "failed", "Your page has changed since I suggested this. Ask me again and I will work from the page as it is now.");
      return;
    }
    settle(i, "applying");
    onApply(proposal).then(
      () => settle(i, "applied"),
      (e: unknown) => settle(i, "failed", e instanceof Error ? e.message : "That did not save."),
    );
  };

  return (
    <section className={cn("min-h-0 bg-white", className)} aria-label="Page helper">
      <div className="flex flex-none items-start gap-1 px-5 pt-4 pb-2 max-xl:pl-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to editing by hand"
          className={cn("grid size-11 flex-none place-items-center rounded-full hover:bg-bp-ground xl:hidden", FOCUS)}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <div className="flex flex-col max-xl:pt-0.5">
          <h2 className="m-0 text-[15px] leading-5 font-semibold tracking-normal">Page helper</h2>
          <span className="text-[13px] leading-[18px] text-bp-ink-2">Tell it what to change, in your own words.</span>
        </div>
      </div>

      <div ref={logRef} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-2" aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-col gap-2 pt-1">
            <span className="text-[13px] leading-[18px] text-bp-ink-2">
              It shows you each change before anything is saved. Try one of these:
            </span>
            {STARTERS.map((s) => (
              <Btn key={s} className="justify-start" onClick={() => send(s)}>{s}</Btn>
            ))}
          </div>
        )}

        {turns.map((t, i) =>
          t.who === "owner" ? (
            <p key={i} className="m-0 max-w-[85%] self-end rounded-[16px_16px_4px_16px] bg-bp-ground px-3.5 py-2.5 text-[15px] leading-[21px] whitespace-pre-line">
              {t.text}
            </p>
          ) : (
            <div key={i} className="flex flex-col gap-3">
              <p className="m-0 text-[15px] leading-[21px] whitespace-pre-line">{t.text}</p>
              {t.proposal && (
                <div className="flex flex-col gap-3 rounded-[14px] border border-bp-edge px-4 py-3.5">
                  <h3 className="m-0 text-[16px] leading-[22px] font-semibold tracking-normal">
                    {t.proposal.changes.length} {t.proposal.changes.length === 1 ? "change" : "changes"} to your page
                  </h3>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">
                    {t.proposal.changes.map((line, n) => (
                      <li key={n} className="flex gap-2.5">
                        <span aria-hidden className="mt-0.5 grid size-5 flex-none place-items-center rounded-full bg-bp-ground">
                          <Check className="size-3" strokeWidth={2.4} />
                        </span>
                        <span className="text-[15px] leading-6 font-medium">{line}</span>
                      </li>
                    ))}
                  </ul>
                  {t.state === "open" || t.state === "applying" ? (
                    <div className="flex gap-2">
                      <Btn kind="solid" className="h-12 flex-1 rounded-[12px]" disabled={t.state === "applying"} onClick={() => apply(i, t.proposal!)}>
                        {t.state === "applying" ? "Applying" : "Apply to page"}
                      </Btn>
                      <Btn className="h-12 rounded-[12px]" disabled={t.state === "applying"} onClick={() => settle(i, "set-aside")}>
                        Not now
                      </Btn>
                    </div>
                  ) : (
                    <p className="m-0 text-[14px] leading-5 text-bp-ink-2" role="status">
                      {t.state === "applied" ? "Applied to your page."
                        : t.state === "set-aside" ? "Not applied."
                        : `Not applied. ${t.note ?? ""}`}
                    </p>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {ask.isPending && <p className="m-0 text-[14px] leading-5 text-bp-ink-2">Working on it.</p>}
      </div>

      <form
        className="flex flex-none items-center gap-2 border-t border-bp-line px-4 pt-2.5 pb-4"
        onSubmit={(e) => { e.preventDefault(); send(draft); }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={1000}
          aria-label="Message to the page helper"
          placeholder="Tell the helper what to change"
          autoComplete="off"
          className="h-12 min-w-0 flex-1 rounded-full border-0 bg-bp-ground px-[18px] outline-none placeholder:text-bp-ink-2 focus-visible:ring-2 focus-visible:ring-bp-ink"
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!draft.trim() || ask.isPending}
          className={cn("grid size-12 flex-none place-items-center rounded-full bg-bp-ink disabled:opacity-40", FOCUS)}
        >
          <ArrowUp className="size-5 text-white" aria-hidden />
        </button>
      </form>
    </section>
  );
}
