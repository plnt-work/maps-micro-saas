import { useState } from "react";

import { useBusiness } from "@/lib/queries/admin";
import { useSaveOnboardLocation } from "@/lib/queries/onboard";

import { LocationPicker, type LatLng } from "./LocationPicker";
import { Next, Refused, Step } from "./parts";
import { errText, type ClaimedBusiness } from "./types";

/**
 * Putting the business on the map.
 *
 * The pin starts where the business already is: its Google Maps listing, or
 * for one added by hand the address the owner typed, which the server found
 * on the map when it made the business. The owner nudges it, or drops one
 * when neither is known. It can be left for later, but a business with no
 * pin cannot go on the map.
 */
export function LocationStep({ tenantId, business, onDone }: { tenantId: string; business: ClaimedBusiness | null; onDone: () => void }) {
  const stored = useBusiness(tenantId).data;
  const known: LatLng | null =
    business?.lat != null && business?.lng != null ? { lat: business.lat, lng: business.lng }
      : stored?.lat != null && stored?.lng != null ? { lat: stored.lat, lng: stored.lng } : null;
  const [picked, setPicked] = useState<LatLng | null>(null);
  const pin = picked ?? known;
  const save = useSaveOnboardLocation();
  return (
    <Step
      title="Where you are"
      note={known ? "The pin is where your address is on the map. Move it if it is off." : "Put a pin on your business, so customers can find you on the map."}
    >
      <div className="card" style={{ padding: 8, overflow: "hidden" }}>
        <LocationPicker key={known ? `${known.lat},${known.lng}` : "none"} value={pin} onChange={setPicked} hintCenter={known} />
      </div>
      <Next
        label="Save and continue"
        busy={save.isPending}
        disabled={!pin}
        onNext={() => pin && save.mutate({ tenant_id: tenantId, lat: pin.lat, lng: pin.lng }, { onSuccess: onDone })}
        onSkip={onDone}
      />
      {save.isError && <Refused>{errText(save.error)}</Refused>}
    </Step>
  );
}
