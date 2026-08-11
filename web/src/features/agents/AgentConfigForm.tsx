/**
 * AgentConfigForm — renders a catalog agent's `config_schema` as a real,
 * editable form (not a JSON blob). One component, two themes:
 *   - tone="light" for onboarding (paper canvas)
 *   - tone="dark"  for the console Agents drawer (coal canvas)
 *
 * Field types (from the Phase-1 skill.toml contract):
 *   number       → numeric input
 *   text         → text input
 *   time-range   → per-weekday open/close pairs (open_hours)
 *   list         → add/remove list of objects, each field from `item[]`
 *                  (salon services [{name,duration_min}], stylists [{name,hours}])
 *
 * Controlled: the parent owns `value` (the config object) and gets every
 * edit through `onChange`. `initFromSchema` seeds an empty config from the
 * schema defaults so install starts from sane values.
 */
import { useMemo } from "react";
import { Plus, Trash2 } from "lucide-react";

import { cn } from "@/lib/cn";
import type {
  ConfigField,
  ConfigItemField,
  ConfigSchema,
} from "@/lib/api/admin-v2";

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Weekday = (typeof WEEKDAYS)[number];
type TimeRange = { open: string; close: string };
type OpenHours = Partial<Record<Weekday, TimeRange[]>>;
type ConfigValue = Record<string, unknown>;

export type ConfigTone = "light" | "dark";

interface Props {
  schema: ConfigSchema;
  value: ConfigValue;
  onChange: (next: ConfigValue) => void;
  tone?: ConfigTone;
  className?: string;
}

export function AgentConfigForm({ schema, value, onChange, tone = "light", className }: Props) {
  const fields = useMemo(() => Object.entries(schema), [schema]);
  if (fields.length === 0) {
    return (
      <p className={cn("text-sm", tone === "dark" ? "text-coal-200" : "text-ink-200")}>
        This agent has no configuration.
      </p>
    );
  }

  const set = (key: string, v: unknown) => onChange({ ...value, [key]: v });

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {fields.map(([key, field]) => (
        <FieldRow key={key} label={field.label} tone={tone}>
          <FieldControl
            fieldKey={key}
            field={field}
            value={value[key]}
            onChange={(v) => set(key, v)}
            tone={tone}
          />
        </FieldRow>
      ))}
    </div>
  );
}

/* ─── layout ────────────────────────────────────────────────────── */

function FieldRow({
  label,
  tone,
  children,
}: {
  label: string;
  tone: ConfigTone;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span
        className={cn(
          "text-xs font-medium uppercase tracking-wide",
          tone === "dark" ? "text-coal-200" : "text-ink-200",
        )}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

/* ─── shared input styling per tone ─────────────────────────────── */

function inputCls(tone: ConfigTone, extra?: string) {
  return cn(
    "h-9 rounded-md border px-3 text-sm outline-none transition-colors",
    tone === "dark"
      ? "border-coal-500 bg-coal-700/60 text-coal-50 placeholder:text-coal-300 focus-visible:ring-2 focus-visible:ring-iri-blue/40"
      : "border-paper-600 bg-white text-ink-700 placeholder:text-ink-100 focus-visible:border-iri-blue focus-visible:ring-2 focus-visible:ring-iri-blue/25",
    extra,
  );
}

/* ─── per-type controls ─────────────────────────────────────────── */

function FieldControl({
  fieldKey,
  field,
  value,
  onChange,
  tone,
}: {
  fieldKey: string;
  field: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
  tone: ConfigTone;
}) {
  switch (field.type) {
    case "number":
      return (
        <input
          type="number"
          aria-label={field.label}
          className={inputCls(tone, "w-32")}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      );
    case "boolean":
      return (
        <input
          type="checkbox"
          aria-label={field.label}
          className="h-4 w-4 accent-iri-blue cursor-pointer"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case "time-range":
      return <OpenHoursControl value={(value as OpenHours) ?? {}} onChange={onChange} tone={tone} />;
    case "list":
      return (
        <ListControl
          item={field.item ?? []}
          value={Array.isArray(value) ? (value as ConfigValue[]) : []}
          onChange={onChange}
          tone={tone}
          addLabel={field.label}
        />
      );
    case "text":
    default:
      return (
        <input
          type="text"
          aria-label={field.label}
          className={inputCls(tone, "w-full")}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
          id={`cfg-${fieldKey}`}
        />
      );
  }
}

/* ─── time-range (per weekday open/close) ───────────────────────── */

function OpenHoursControl({
  value,
  onChange,
  tone,
}: {
  value: OpenHours;
  onChange: (v: OpenHours) => void;
  tone: ConfigTone;
}) {
  const toggle = (day: Weekday, on: boolean) => {
    const next = { ...value };
    if (on) next[day] = value[day]?.length ? value[day] : [{ open: "09:00", close: "17:00" }];
    else delete next[day];
    onChange(next);
  };
  const setRange = (day: Weekday, patch: Partial<TimeRange>) => {
    const cur = value[day]?.[0] ?? { open: "09:00", close: "17:00" };
    onChange({ ...value, [day]: [{ ...cur, ...patch }] });
  };

  return (
    <div className="flex flex-col gap-1.5">
      {WEEKDAYS.map((day) => {
        const on = !!value[day]?.length;
        const range = value[day]?.[0];
        return (
          <div key={day} className="flex items-center gap-2">
            <label
              className={cn(
                "flex w-20 items-center gap-1.5 text-[13px] capitalize",
                tone === "dark" ? "text-coal-100" : "text-ink-700",
              )}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={(e) => toggle(day, e.target.checked)}
                aria-label={`Open on ${day}`}
              />
              {day}
            </label>
            {on && range ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="time"
                  aria-label={`${day} open`}
                  className={inputCls(tone, "w-28")}
                  value={range.open}
                  onChange={(e) => setRange(day, { open: e.target.value })}
                />
                <span className={tone === "dark" ? "text-coal-300" : "text-ink-100"}>–</span>
                <input
                  type="time"
                  aria-label={`${day} close`}
                  className={inputCls(tone, "w-28")}
                  value={range.close}
                  onChange={(e) => setRange(day, { close: e.target.value })}
                />
              </div>
            ) : (
              <span className={cn("text-[13px]", tone === "dark" ? "text-coal-300" : "text-ink-100")}>
                Closed
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ─── list of objects ───────────────────────────────────────────── */

function ListControl({
  item,
  value,
  onChange,
  tone,
  addLabel,
}: {
  item: ConfigItemField[];
  value: ConfigValue[];
  onChange: (v: ConfigValue[]) => void;
  tone: ConfigTone;
  addLabel: string;
}) {
  const blank = (): ConfigValue =>
    Object.fromEntries(item.map((f) => [f.key, f.type === "number" ? 0 : ""]));

  const update = (i: number, key: string, v: unknown) => {
    const next = value.slice();
    next[i] = { ...next[i], [key]: v };
    onChange(next);
  };
  const remove = (i: number) => onChange(value.filter((_, j) => j !== i));

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && (
        <p className={cn("text-[13px]", tone === "dark" ? "text-coal-300" : "text-ink-100")}>
          None yet.
        </p>
      )}
      {value.map((row, i) => (
        <div
          key={i}
          className={cn(
            "flex items-center gap-2 rounded-md border p-2",
            tone === "dark" ? "border-coal-500 bg-coal-700/40" : "border-paper-600 bg-paper-200",
          )}
        >
          {item.map((f) => (
            <input
              key={f.key}
              type={f.type === "number" ? "number" : "text"}
              aria-label={f.label}
              placeholder={f.label}
              className={inputCls(tone, f.type === "number" ? "w-24" : "flex-1")}
              value={row[f.key] === undefined || row[f.key] === null ? "" : String(row[f.key])}
              onChange={(e) =>
                update(i, f.key, f.type === "number" ? Number(e.target.value) : e.target.value)
              }
            />
          ))}
          <button
            type="button"
            onClick={() => remove(i)}
            aria-label="Remove"
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-md",
              tone === "dark"
                ? "text-coal-200 hover:bg-coal-600 hover:text-rust"
                : "text-ink-200 hover:bg-paper-300 hover:text-rust",
            )}
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...value, blank()])}
        className={cn(
          "inline-flex w-fit items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors",
          tone === "dark"
            ? "border-coal-500 text-coal-100 hover:bg-coal-600"
            : "border-paper-600 text-ink-700 hover:bg-paper-200",
        )}
      >
        <Plus className="size-3.5" />
        Add {addLabel.replace(/s$/, "").toLowerCase()}
      </button>
    </div>
  );
}
