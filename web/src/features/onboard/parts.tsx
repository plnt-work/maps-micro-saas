/**
 * The parts every sign up step is made of: a title, a line under it, and the
 * step's own form in a white card. They are the page editor's type and
 * spacing, so signing up reads like the rest of the app.
 */
import type { ReactNode } from "react";

import { Btn } from "@/features/page/editor/controls";

export function Step({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] leading-7 font-bold tracking-normal [font-stretch:90%]">{title}</h1>
        {note && <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">{note}</p>}
      </div>
      {children}
    </div>
  );
}

/** What was refused, in a sentence. */
export function Refused({ children }: { children: ReactNode }) {
  return <p role="alert" className="m-0 rounded-[10px] bg-[#FDF3E7] px-3.5 py-2.5 text-[14px] leading-5">{children}</p>;
}

/** The buttons at the foot of a step: carry on, and when the step can wait,
 *  leave it for later. */
export function Next({
  label = "Continue", busy, disabled, onNext, onSkip,
}: { label?: string; busy?: boolean; disabled?: boolean; onNext: () => void; onSkip?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Btn kind="solid" className="min-w-[160px]" disabled={disabled || busy} onClick={onNext}>
        {busy ? "Saving" : label}
      </Btn>
      {onSkip && <Btn kind="quiet" disabled={busy} onClick={onSkip}>Skip for now</Btn>}
    </div>
  );
}
