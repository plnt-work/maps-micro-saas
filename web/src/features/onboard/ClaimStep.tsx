import { useState } from "react";

import { OnboardApiError, type Candidate } from "@/lib/api/onboard";
import { useBusinessSearch, useClaimBusiness } from "@/lib/queries/onboard";
import { Btn, FieldInput, Labelled } from "@/features/page/editor/controls";
import { Loading, Row, Rows, Section } from "@/features/console/parts";

import { Next, Refused, Step } from "./parts";
import { manualPlaceId } from "./slug";
import { errText, type ClaimedBusiness } from "./types";
import { useDebouncedValue } from "./useDebouncedValue";

/**
 * Step 2: find the business. A search of Google Maps as the owner types;
 * picking a result asks the server for a link to suggest and hands both up.
 * A business that is not on Google Maps is added by its name and address.
 */
export function ClaimStep({ onClaimed }: { onClaimed: (b: ClaimedBusiness) => void }) {
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q);
  const searchQ = useBusinessSearch(debouncedQ);
  const claim = useClaimBusiness();

  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualAddress, setManualAddress] = useState("");

  const claimCandidate = (c: Candidate) => {
    claim.mutate(
      { place_id: c.place_id, name: c.name, address: c.address },
      {
        onSuccess: (d) =>
          onClaimed({ place_id: c.place_id, name: c.name, address: c.address, lat: c.lat, lng: c.lng, suggestedSlug: d.slug }),
      },
    );
  };

  const claimManual = () => {
    const name = manualName.trim();
    if (!name) return;
    const address = manualAddress.trim();
    const place_id = manualPlaceId(name);
    claim.mutate({ place_id, name, address }, { onSuccess: (d) => onClaimed({ place_id, name, address, suggestedSlug: d.slug }) });
  };

  const searching = searchQ.isFetching;
  const candidates = searchQ.data?.candidates ?? [];
  const typed = debouncedQ.trim().length >= 2;
  const signedOut = searchQ.error instanceof OnboardApiError && searchQ.error.status === 401;
  const nothing = typed && !searching && (searchQ.isError ? !signedOut : searchQ.isSuccess && candidates.length === 0);

  return (
    <Step title="Find your business" note="Your page starts from its Google Maps listing: the name, address, hours and photos.">
      <Labelled label="Business name and area">
        <FieldInput
          spec={{ type: "text", label: "Business name and area", max: 120 }}
          value={q}
          onChange={(v) => setQ(String(v))}
          placeholder="Sanjeevani Clinic, Kothrud"
        />
      </Labelled>

      {searching ? (
        <Section><Loading /></Section>
      ) : candidates.length > 0 && (
        <Section>
          <Rows>
            {candidates.map((c) => (
              <Row
                key={c.place_id}
                title={c.name}
                note={[c.address, c.category?.replace(/_/g, " ")].filter(Boolean).join(", ")}
                wrap
                onOpen={() => !claim.isPending && claimCandidate(c)}
              />
            ))}
          </Rows>
        </Section>
      )}

      {signedOut && <Refused>{errText(searchQ.error)}</Refused>}

      {!manual ? (
        (nothing || candidates.length > 0) && (
          <p className="m-0 text-[14px] leading-5 text-bp-ink-2">
            {nothing ? "Nothing found on Google Maps. Check the spelling, or add your business by hand." : "Not in the list?"}{" "}
            <Btn kind="quiet" className="inline-flex h-9 px-2" onClick={() => setManual(true)}>Add it by hand</Btn>
          </p>
        )
      ) : (
        <Section title="Add it by hand" note="For a business that is not on Google Maps.">
          <div className="flex flex-col gap-4 px-5 py-4">
            <Labelled label="Business name">
              <FieldInput spec={{ type: "text", label: "Business name", max: 80 }} value={manualName} onChange={(v) => setManualName(String(v))} />
            </Labelled>
            <Labelled label="Address">
              <FieldInput
                spec={{ type: "text", label: "Address", max: 200 }}
                value={manualAddress}
                onChange={(v) => setManualAddress(String(v))}
                placeholder="Street, area, city"
              />
            </Labelled>
            <Next busy={claim.isPending} disabled={!manualName.trim()} onNext={claimManual} />
          </div>
        </Section>
      )}

      {claim.isError && <Refused>{errText(claim.error)}</Refused>}
    </Step>
  );
}
