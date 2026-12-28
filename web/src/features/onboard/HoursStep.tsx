import { useState } from "react";

import { RefusedError } from "@/lib/api/admin-v2";
import { useBusiness, usePatchBusiness } from "@/lib/queries/admin";

import { Next, Refused, Step } from "./parts";
import { USUAL_WEEK, weekFromGoogle, type WeekHours } from "./week";
import { WeekEdit } from "./WeekEdit";

/**
 * The opening hours. Customers can book only inside them, and the page shows
 * them. A business from Google Maps starts with the hours on its listing;
 * one added by hand starts with a usual week to change. Without them a
 * booking helper would offer times at any hour.
 */
export function HoursStep({ tenantId, onDone }: { tenantId: string; onDone: () => void }) {
  const biz = useBusiness(tenantId);
  const patch = usePatchBusiness(tenantId);
  if (biz.isPending) return <Step title="Your opening hours"><div className="group" style={{ height: 300 }} aria-busy /></Step>;
  const own = biz.data?.open_hours;
  const google = weekFromGoogle(biz.data?.hours);
  const start: WeekHours = own && Object.keys(own).length ? own : Object.keys(google).length ? google : USUAL_WEEK;
  const fromGoogle = !(own && Object.keys(own).length) && Object.keys(google).length > 0;
  return <Hours key={JSON.stringify(start)} start={start} fromGoogle={fromGoogle} saving={patch.isPending}
    why={patch.error instanceof RefusedError && patch.error.detail ? patch.error.detail : patch.isError ? "That did not save. Try again." : ""}
    onSave={(week) => patch.mutate({ open_hours: week }, { onSuccess: onDone })} onSkip={onDone} />;
}

function Hours({ start, fromGoogle, saving, why, onSave, onSkip }: {
  start: WeekHours; fromGoogle: boolean; saving: boolean; why: string; onSave: (w: WeekHours) => void; onSkip: () => void;
}) {
  const [week, setWeek] = useState<WeekHours>(start);
  return (
    <Step
      title="Your opening hours"
      note={fromGoogle ? "These are your hours on Google Maps. Change them if they are off." : "Customers can book only inside these. Change them to your own."}
    >
      <WeekEdit value={week} onChange={setWeek} disabled={saving} />
      <Next label="Save and continue" busy={saving} onNext={() => onSave(week)} onSkip={onSkip} />
      {why && <Refused>{why}</Refused>}
    </Step>
  );
}
