/**
 * The parts every sign up step is made of, in the clean design: a title and
 * a line under it, the step's fields in white groups, rows to pick from, and
 * the buttons at its foot. The same kit as the map and the owner's screens,
 * so signing up reads like the rest of plnt.
 */
import type { ReactNode } from "react";

import { Ico } from "@/features/map/icons";

export function Step({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <h1 className="ob-title">{title}</h1>
        {note && <p className="t-sub" style={{ marginTop: 6 }}>{note}</p>}
      </div>
      {children}
    </section>
  );
}

/** What was refused, in a sentence. */
export function Refused({ children }: { children: ReactNode }) {
  return <p className="alert" role="alert">{children}</p>;
}

/** The buttons at the foot of a step: carry on, and when the step can wait,
 *  leave it for later. */
export function Next({
  label = "Continue", busy, disabled, onNext, onSkip,
}: { label?: string; busy?: boolean; disabled?: boolean; onNext: () => void; onSkip?: () => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <button className="btn primary" type="button" disabled={disabled || busy} onClick={onNext} style={{ minWidth: 180 }}>
        {busy ? "Saving" : label}
      </button>
      {onSkip && <button className="btn plain" type="button" disabled={busy} onClick={onSkip}>Skip for now</button>}
    </div>
  );
}

/** A labelled field: the label above, the input in a white group. */
export function Field({ label, hint, bad, children }: { label: string; hint?: ReactNode; bad?: boolean; children: ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span className="t-foot" style={{ padding: "0 4px", color: "var(--ink)", fontWeight: 600 }}>{label}</span>
      <span className="group ob-field">{children}</span>
      {hint && <span className="t-foot" style={{ padding: "0 4px", color: bad ? "var(--closed)" : undefined }}>{hint}</span>}
    </label>
  );
}

/** A row to open or pick, with a chevron, inside a `.group`. */
export function Pick({ title, note, onPick, disabled }: { title: string; note?: string; onPick: () => void; disabled?: boolean }) {
  return (
    <button className="line ob-pick" type="button" onClick={onPick} disabled={disabled}>
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", textAlign: "left" }}>
        <span className="t-head">{title}</span>
        {note && <span className="t-foot">{note}</span>}
      </span>
      <Ico name="chevron" size={16} style={{ transform: "rotate(-90deg)", color: "var(--ink-3)", flex: "none" }} />
    </button>
  );
}
