import { useState } from "react";

import { useSaveOnboardLocation } from "@/lib/queries/onboard";

import { LocationPicker, type LatLng } from "./LocationPicker";
import { Next, Refused, Step } from "./parts";
import { errText, type ClaimedBusiness } from "./types";

/**
 * Step 4: put the business on the map.
 *
 * When the claim came with coordinates (a Google Maps listing) the pin starts
 * there and the owner nudges it; otherwise they drop one. It can be left for
 * later (Business, Where you are), but a business with no pin cannot go on
 * the map. `business` is null after a refresh; the map then starts empty.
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
    business?.lat != null && business?.lng != null ? { lat: business.lat, lng: business.lng } : null;
  const [pin, setPin] = useState<LatLng | null>(claimed);
  const save = useSaveOnboardLocation();

  return (
    <Step
      title="Where you are"
      note={claimed
        ? "The pin is where Google Maps has you. Move it if it is off."
        : "Put a pin on your business, so customers can find you on the map."}
    >
      <LocationPicker value={pin} onChange={setPin} hintCenter={claimed} />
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
