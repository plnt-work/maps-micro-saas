/**
 * Small controls for the page editor, and the form fields drawn from the
 * server's list of what a page may hold (`PageRegistry`).
 *
 * Type size, weight and colour sit on spans and wrappers, never on a button
 * or input itself: styles.css resets those elements outside any layer, which
 * beats a utility class. Inputs take their type from the editor's root.
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Plus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import type { FieldSpec } from "@/lib/api/page";

export const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-bp-ink focus-visible:ring-offset-2";

export const INPUT =
  "w-full min-w-0 rounded-[10px] border border-bp-edge bg-white px-3 outline-none " +
  "placeholder:text-bp-ink-2/70 focus-visible:border-bp-ink focus-visible:ring-2 focus-visible:ring-bp-ink/15";

export function Btn({
  kind = "line", className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "solid" | "line" | "quiet" | "danger" }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "flex h-11 items-center justify-center rounded-[10px] px-4 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        FOCUS,
        kind === "solid" ? "bg-bp-ink enabled:hover:bg-black"
          : kind === "line" ? "border border-bp-edge bg-white enabled:hover:bg-bp-ground"
          : "enabled:hover:bg-bp-ground",
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center gap-1.5 text-[15px] leading-5 whitespace-nowrap",
          kind === "solid" ? "font-semibold text-white"
            : kind === "danger" ? "font-medium text-[#A8261C]"
            : "font-medium text-bp-ink",
        )}
      >
        {children}
      </span>
    </button>
  );
}

/** A square button that is only an icon; `label` is what it does. */
export function IconBtn({
  label, className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cn(
        "grid size-11 flex-none place-items-center rounded-[10px] text-bp-ink-2 transition-colors enabled:hover:bg-bp-ground enabled:hover:text-bp-ink disabled:opacity-30",
        FOCUS,
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Switch({
  on, label, onChange, disabled,
}: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn("grid h-11 w-[52px] flex-none place-items-center rounded-full disabled:opacity-50", FOCUS)}
    >
      <span
        className={cn(
          "flex h-7 w-[46px] rounded-full p-[3px] transition-colors",
          on ? "justify-end bg-bp-ink" : "justify-start bg-[#9AA0A8]",
        )}
      >
        <span className="size-[22px] rounded-full bg-white" />
      </span>
    </button>
  );
}

export function Labelled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[13px] leading-[18px] font-medium">{label}</span>
      {children}
      {hint && <span className="text-[13px] leading-[18px] text-bp-ink-2">{hint}</span>}
    </label>
  );
}

/** One value of a text-like or yes/no field. */
export function FieldInput({
  spec, value, onChange, label, placeholder,
}: {
  spec: FieldSpec;
  value: unknown;
  onChange: (v: unknown) => void;
  /** Read out for a field that shows no label of its own. */
  label?: string;
  placeholder?: string;
}) {
  if (spec.type === "boolean") {
    const on = value === true;
    return (
      <button
        type="button"
        aria-pressed={on}
        aria-label={label}
        onClick={() => onChange(!on)}
        className={cn(
          "flex h-11 flex-none items-center rounded-[10px] bg-white px-3",
          FOCUS,
          on ? "border-2 border-bp-ink" : "border border-bp-edge",
        )}
      >
        <span className={cn("text-[13px] leading-[18px]", on ? "font-semibold text-bp-ink" : "font-medium text-bp-ink-2")}>
          {on ? (spec.on ?? "Yes") : (spec.off ?? "No")}
        </span>
      </button>
    );
  }
  const text = typeof value === "string" ? value : "";
  if (spec.type === "longtext") {
    return (
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        maxLength={spec.max}
        rows={3}
        aria-label={label}
        placeholder={placeholder}
        className={cn(INPUT, "resize-y py-2.5 leading-5")}
      />
    );
  }
  return (
    <input
      type={spec.type === "phone" ? "tel" : "text"}
      inputMode={spec.type === "url" ? "url" : undefined}
      value={text}
      onChange={(e) => onChange(e.target.value)}
      maxLength={spec.max}
      aria-label={label}
      placeholder={placeholder}
      autoComplete="off"
      className={cn(INPUT, "h-11")}
    />
  );
}

type Row = Record<string, unknown>;

/** How much of a row one field of a list takes: a price sits beside its
 *  note, a link or an answer gets a line to itself. */
function rowShare(spec: FieldSpec, first: boolean, count: number): string {
  if (spec.type === "boolean") return "flex-none";
  if (spec.type === "longtext" || spec.type === "url" || (first && count > 2)) return "basis-full";
  if ((spec.max ?? 99) <= 20) return "w-24 flex-none";
  return "min-w-[140px] flex-1";
}

function ListField({
  spec, rows, onChange,
}: { spec: FieldSpec; rows: Row[]; onChange: (rows: Row[]) => void }) {
  const item = Object.entries(spec.item ?? {});
  const what = spec.each ?? "row";
  const blank: Row = Object.fromEntries(item.map(([k, f]) => [k, f.type === "boolean" ? false : ""]));
  const full = rows.length >= (spec.max ?? Infinity);
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[13px] leading-[18px] font-medium">{spec.label}</span>
      {rows.map((row, i) => (
        <div key={i} className="flex items-start gap-0.5">
          <div className="flex min-w-0 flex-1 flex-wrap gap-2">
            {item.map(([k, f], n) => (
              <div key={k} className={rowShare(f, n === 0, item.length)}>
                <FieldInput
                  spec={f}
                  value={row[k]}
                  onChange={(v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))}
                  label={`${f.label}, ${what} ${i + 1}`}
                  placeholder={f.required ? f.label : `${f.label} (optional)`}
                />
              </div>
            ))}
          </div>
          <IconBtn label={`Remove ${what} ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <X className="size-[18px]" aria-hidden />
          </IconBtn>
        </div>
      ))}
      <Btn onClick={() => onChange([...rows, blank])} disabled={full}>
        <Plus className="size-[18px]" aria-hidden />
        {full ? `${spec.max} is the most this holds` : (spec.add ?? "Add a row")}
      </Btn>
    </div>
  );
}

/** The fields of one section kind or button kind, drawn from its spec. */
export function Fields({
  fields, value, onChange,
}: {
  fields: Record<string, FieldSpec>;
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  return (
    <>
      {Object.entries(fields).map(([key, spec]) =>
        spec.type === "list" ? (
          <ListField
            key={key}
            spec={spec}
            rows={Array.isArray(value[key]) ? (value[key] as Row[]) : []}
            onChange={(rows) => onChange({ ...value, [key]: rows })}
          />
        ) : (
          <Labelled key={key} label={spec.label}>
            <FieldInput spec={spec} value={value[key]} onChange={(v) => onChange({ ...value, [key]: v })} />
          </Labelled>
        ),
      )}
    </>
  );
}
