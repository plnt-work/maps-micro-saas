/**
 * The week, one row a day: a switch for open or closed, and the times it is
 * open (a morning and an evening, when the day has a break). Native time
 * inputs, so a phone shows its own time wheel.
 */
import { Ico } from "@/features/map/icons";

import { DAYS, type WeekHours } from "./week";

export function WeekEdit({ value, onChange, disabled }: { value: WeekHours; onChange: (w: WeekHours) => void; disabled?: boolean }) {
  const set = (day: string, spans: [string, string][]) => onChange({ ...value, [day]: spans });
  return (
    <div className="group wk">
      {DAYS.map((d) => {
        const spans = value[d.key] ?? [];
        const open = spans.length > 0;
        return (
          <div key={d.key} className="line wk-day">
            <span className="wk-name">{d.name}{!open && <span className="t-sub"> Closed</span>}</span>
            {open && <span className="wk-times">
              {spans.map(([from, to], i) => (
                <span key={i} className="wk-span">
                  <input type="time" className="wk-time" value={from} disabled={disabled} aria-label={`${d.name}, opens`}
                    onChange={(e) => set(d.key, spans.map((s, j) => (j === i ? [e.target.value, s[1]] : s)))} />
                  <span className="t-foot">to</span>
                  <input type="time" className="wk-time" value={to} disabled={disabled} aria-label={`${d.name}, closes`}
                    onChange={(e) => set(d.key, spans.map((s, j) => (j === i ? [s[0], e.target.value] : s)))} />
                  {i > 0 ? (
                    <button className="ibtn" type="button" aria-label={`Remove the second time on ${d.name}`} disabled={disabled}
                      onClick={() => set(d.key, spans.filter((_, j) => j !== i))} style={{ color: "var(--ink-3)" }}>
                      <Ico name="close" size={14} sw={2.6} />
                    </button>
                  ) : spans.length === 1 ? (
                    <button className="ibtn" type="button" aria-label={`Add a second time on ${d.name}, after a break`} disabled={disabled}
                      onClick={() => set(d.key, [...spans, ["17:00", "20:00"]])} style={{ color: "var(--accent)" }}>
                      <Ico name="plus" size={16} sw={2.4} />
                    </button>
                  ) : null}
                </span>
              ))}
            </span>}
            <button className="switch" type="button" role="switch" aria-checked={open} aria-label={`Open on ${d.name}`} disabled={disabled}
              onClick={() => set(d.key, open ? [] : [["10:00", "19:00"]])} />
          </div>
        );
      })}
    </div>
  );
}
