/**
 * EmptyState — shown in the right rail when no business is selected.
 * Says what to do next, and nothing else.
 */
import { MapPin } from "lucide-react";

export default function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center font-page">
      <div className="grid size-10 place-items-center rounded-full bg-bp-ground text-bp-ink-2">
        <MapPin className="size-5" aria-hidden />
      </div>
      <div>
        <h3 className="m-0 text-[16px] leading-[22px] font-semibold text-bp-ink">Pick a business on the map</h3>
        <p className="m-0 mt-1 max-w-[260px] text-[14px] leading-5 text-bp-ink-2">
          Tap any pin to see its page, ask a question or book.
        </p>
      </div>
    </div>
  );
}
