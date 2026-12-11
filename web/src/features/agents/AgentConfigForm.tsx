/**
 * AgentConfigForm: what an owner sets an agent up with, drawn from the
 * agent's own description of its settings (`config_schema` in skill.toml).
 *
 * It is made of the page editor's controls, so setting up an agent reads like
 * editing the page. One control per kind of field:
 *   number    a count and what it counts ("90 minutes")
 *   money     an amount typed in rupees, kept in paise
 *   boolean   a switch
 *   hours     a week: each day open or closed, from when to when
 *   services  what is offered and how long each takes
 *   stylists  who does the work, each with a week of their own
 *
 * Controlled: the parent owns `value` and gets every edit through `onChange`.
 * A field of a kind this form does not know is left out, never shown as a
 * raw text box.
 */
import { Plus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import type { ConfigField, ConfigSchema } from "@/lib/api/admin-v2";
import { Btn, FieldInput, IconBtn, INPUT, Labelled, Switch } from "@/features/page/editor/controls";

type ConfigValue = Record<string, unknown>;

const DAYS = [
  ["mon", "Mon", "Monday"], ["tue", "Tue", "Tuesday"], ["wed", "Wed", "Wednesday"], ["thu", "Thu", "Thursday"],
  ["fri", "Fri", "Friday"], ["sat", "Sat", "Saturday"], ["sun", "Sun", "Sunday"],
] as const;

/** One stretch of a day: ["11:00", "23:00"]. */
type Span = [string, string];
export type WeekHours = Record<string, Span[]>;
interface Service { name: string; duration_min: number }
interface Stylist { name: string; hours: WeekHours }

const LABEL = "text-[13px] leading-[18px] font-medium";
const HINT = "text-[13px] leading-[18px] text-bp-ink-2";

interface Props {
  schema: ConfigSchema;
  value: ConfigValue;
  onChange: (next: ConfigValue) => void;
  className?: string;
}

export function AgentConfigForm({ schema, value, onChange, className }: Props) {
  return (
    <div className={cn("flex flex-col gap-5 font-page text-[15px] leading-5 text-bp-ink", className)}>
      {Object.entries(schema).map(([key, field]) => (
        <Field key={key} field={field} value={value[key]} onChange={(v) => onChange({ ...value, [key]: v })} />
      ))}
    </div>
  );
}

function Field({ field, value, onChange }: { field: ConfigField; value: unknown; onChange: (v: unknown) => void }) {
  switch (field.type) {
    case "boolean":
      return (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="text-[15px] leading-5">{field.label}</span>
            {field.hint && <span className={HINT}>{field.hint}</span>}
          </span>
          <Switch on={value === true} label={field.label} onChange={onChange} />
        </div>
      );
    case "number":
      return (
        <Labelled label={field.label} hint={field.hint}>
          <Amount value={Number(value) || 0} onChange={onChange} after={field.unit} />
        </Labelled>
      );
    case "money":
      return (
        <Labelled label={field.label} hint={field.hint}>
          <Amount value={(Number(value) || 0) / 100} onChange={(v) => onChange(Math.round(v * 100))} before="₹" />
        </Labelled>
      );
    case "hours":
      return (
        <Group label={field.label} hint={field.hint}>
          <Week value={week(value)} onChange={onChange} />
        </Group>
      );
    case "services":
      return (
        <Group label={field.label} hint={field.hint}>
          <Services value={Array.isArray(value) ? (value as Service[]) : []} onChange={onChange} />
        </Group>
      );
    case "stylists":
      return (
        <Group label={field.label} hint={field.hint}>
          <Stylists value={Array.isArray(value) ? (value as Stylist[]) : []} onChange={onChange} />
        </Group>
      );
    default:
      return null;
  }
}

/** A field made of several controls: its label is a heading, not a <label>. */
function Group({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={label}>
      <span className="flex flex-col">
        <span className={LABEL}>{label}</span>
        {hint && <span className={HINT}>{hint}</span>}
      </span>
      {children}
    </div>
  );
}

/** A whole number with what it counts beside it. */
function Amount({
  value, onChange, before, after, label,
}: { value: number; onChange: (v: number) => void; before?: string; after?: string; label?: string }) {
  return (
    <span className="flex items-center gap-2">
      {before && <span className="text-[15px] leading-5 text-bp-ink-2">{before}</span>}
      <input
        type="number"
        inputMode="numeric"
        min={0}
        aria-label={label}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
        className={cn(INPUT, "h-11 w-24 flex-none tabular-nums")}
      />
      {after && <span className="text-[14px] leading-5 text-bp-ink-2">{after}</span>}
    </span>
  );
}

function week(value: unknown): WeekHours {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as WeekHours) : {};
}

/** The hours a day starts with when it is switched to open: the same as a day
 *  that is already open, so a week is filled in with a few taps. */
function likeTheOthers(value: WeekHours): Span {
  const other = DAYS.map(([key]) => value[key]?.[0]).find(Boolean);
  return other ? [other[0], other[1]] : ["09:00", "17:00"];
}

/** A second stretch for a day that shuts in the middle: it opens an hour
 *  after the last one ends, for two hours, and stays inside the day. */
function afterABreak(spans: Span[]): Span {
  const [h, m] = spans[spans.length - 1][1].split(":").map(Number);
  const at = (hour: number) => `${String(Math.min(hour, 23)).padStart(2, "0")}:${hour > 23 ? "59" : String(m).padStart(2, "0")}`;
  return [at(h + 1), at(h + 3)];
}

/** A week of opening times: each day open or closed, from when to when. A day
 *  that shuts in the middle (lunch, an afternoon break) has two stretches. */
export function Week({ value, onChange }: { value: WeekHours; onChange: (v: WeekHours) => void }) {
  return (
    <div className="flex flex-col">
      {DAYS.map(([key, short, full]) => {
        const spans = value[key] ?? [];
        const open = spans.length > 0;
        const setSpan = (i: number, at: 0 | 1, time: string) =>
          onChange({ ...value, [key]: spans.map((s, j) => (j === i ? (at === 0 ? [time, s[1]] : [s[0], time]) : s)) });
        return (
          <div key={key} className="flex min-h-12 items-center gap-2 border-t border-bp-line first:border-t-0">
            <span className="w-9 flex-none text-[15px] leading-5" title={full}>{short}</span>
            <Switch
              on={open}
              label={`Open on ${full}`}
              onChange={(on) => onChange({ ...value, [key]: on ? [likeTheOthers(value)] : [] })}
            />
            {open ? (
              <span className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                {spans.map((s, i) => (
                  <span key={i} className="flex items-center gap-1.5">
                    <input
                      type="time"
                      aria-label={`${full}, from`}
                      value={s[0]}
                      onChange={(e) => setSpan(i, 0, e.target.value)}
                      className={cn(INPUT, "h-10 min-w-0 flex-1 px-2 tabular-nums")}
                    />
                    <span className="flex-none text-[14px] leading-5 text-bp-ink-2">to</span>
                    <input
                      type="time"
                      aria-label={`${full}, until`}
                      value={s[1]}
                      onChange={(e) => setSpan(i, 1, e.target.value)}
                      className={cn(INPUT, "h-10 min-w-0 flex-1 px-2 tabular-nums")}
                    />
                    {i === 0 ? (
                      <IconBtn
                        label={`${full}: add a second opening time`}
                        className={cn("size-10", spans.length > 1 && "invisible")}
                        onClick={() => onChange({ ...value, [key]: [...spans, afterABreak(spans)] })}
                      >
                        <Plus className="size-[18px]" aria-hidden />
                      </IconBtn>
                    ) : (
                      <IconBtn
                        label={`${full}: remove this opening time`}
                        className="size-10"
                        onClick={() => onChange({ ...value, [key]: spans.filter((_, j) => j !== i) })}
                      >
                        <X className="size-[18px]" aria-hidden />
                      </IconBtn>
                    )}
                  </span>
                ))}
              </span>
            ) : (
              <span className="text-[15px] leading-5 text-bp-ink-2">Closed</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Services({ value, onChange }: { value: Service[]; onChange: (v: Service[]) => void }) {
  const set = (i: number, patch: Partial<Service>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="flex flex-col gap-2.5">
      {value.map((s, i) => (
        <div key={i} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <FieldInput
              spec={{ type: "text", label: "Service", max: 60 }}
              value={s.name}
              onChange={(v) => set(i, { name: String(v) })}
              label={`Service ${i + 1}`}
              placeholder="Haircut"
            />
          </div>
          <Amount value={s.duration_min} onChange={(v) => set(i, { duration_min: v })} after="min" label={`How long service ${i + 1} takes, in minutes`} />
          <IconBtn label={`Remove service ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <X className="size-[18px]" aria-hidden />
          </IconBtn>
        </div>
      ))}
      <Btn onClick={() => onChange([...value, { name: "", duration_min: 30 }])}>
        <Plus className="size-[18px]" aria-hidden />
        Add a service
      </Btn>
    </div>
  );
}

/** "Works 6 days a week" */
function daysOpen(hours: WeekHours): string {
  const n = DAYS.filter(([key]) => (hours[key] ?? []).length > 0).length;
  return n === 0 ? "No working days set" : n === 7 ? "Works every day" : `Works ${n} ${n === 1 ? "day" : "days"} a week`;
}

function Stylists({ value, onChange }: { value: Stylist[]; onChange: (v: Stylist[]) => void }) {
  const set = (i: number, patch: Partial<Stylist>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className="flex flex-col gap-2.5">
      {value.map((s, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-[12px] border border-bp-line p-3">
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <FieldInput
                spec={{ type: "text", label: "Name", max: 60 }}
                value={s.name}
                onChange={(v) => set(i, { name: String(v) })}
                label={`Name of person ${i + 1}`}
                placeholder="Name"
              />
            </div>
            <IconBtn label={`Remove ${s.name || `person ${i + 1}`}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <X className="size-[18px]" aria-hidden />
            </IconBtn>
          </div>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-[10px] px-1 outline-none focus-visible:ring-2 focus-visible:ring-bp-ink [&::-webkit-details-marker]:hidden">
              <span className="text-[14px] leading-5 text-bp-ink-2">{daysOpen(week(s.hours))}</span>
              <span className="text-[14px] leading-5 font-medium group-open:hidden">Change hours</span>
              <span className="hidden text-[14px] leading-5 font-medium group-open:inline">Done</span>
            </summary>
            <Week value={week(s.hours)} onChange={(hours) => set(i, { hours })} />
          </details>
        </div>
      ))}
      <Btn onClick={() => onChange([...value, { name: "", hours: value[0]?.hours ?? {} }])}>
        <Plus className="size-[18px]" aria-hidden />
        Add a person
      </Btn>
    </div>
  );
}
