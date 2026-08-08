import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { useSaveOnboardLocation } from "@/lib/queries/onboard";

import { LocationPicker, type LatLng } from "./LocationPicker";
import { errText, type ClaimedBusiness } from "./types";

/**
 * Step 4 — set the business location on a map.
 *
 * If the claim returned coordinates (Places), we centre + pin there and let
 * the merchant nudge it. Otherwise the map starts empty and they drop a pin.
 * Saves via POST /v1/onboard/location {tenant_id,lat,lng}. Skippable — a
 * merchant can set it later in Settings — but strongly encouraged, since
 * without it the business never plots on the Atlas map.
 *
 * `business` may be null after a refresh (it lives in memory only); the map
 * then just starts empty and drop-a-pin still works.
 */
export function LocationStep({
  tenantId,
  business,
  onDone,
}: {
  tenantId: string;
  business: ClaimedBusiness | null;
  onDone: () => void;
}) {
  const claimed: LatLng | null =
    business?.lat != null && business?.lng != null
      ? { lat: business.lat, lng: business.lng }
      : null;
  const [pin, setPin] = useState<LatLng | null>(claimed);
  const save = useSaveOnboardLocation();

  const submit = () => {
    if (!pin) return;
    save.mutate(
      { tenant_id: tenantId, lat: pin.lat, lng: pin.lng },
      { onSuccess: onDone },
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold text-ink-700">Set your location</h1>
        <p className="mt-1 text-sm text-ink-200">
          {claimed
            ? "We found your place — adjust the pin if it's off."
            : "Drop a pin so customers can find you on the map."}
        </p>
      </div>

      <LocationPicker value={pin} onChange={setPin} hintCenter={claimed} />

      <div className="flex items-center gap-3">
        <Button onClick={submit} disabled={!pin || save.isPending}>
          {save.isPending ? "Saving…" : "Save location"}
        </Button>
        <button
          type="button"
          onClick={onDone}
          className="text-sm text-ink-200 underline underline-offset-2 hover:text-ink-700"
        >
          Skip for now
        </button>
      </div>
      {save.isError && <p className="text-sm text-rust">{errText(save.error)}</p>}
    </div>
  );
}
