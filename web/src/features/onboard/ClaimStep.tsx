import { useState } from "react";

import { OnboardApiError, type Candidate } from "@/lib/api/onboard";
import { useBusinessSearch, useClaimBusiness } from "@/lib/queries/onboard";
import { Ico } from "@/features/map/icons";

import { KINDS } from "./kinds";
import { Field, Next, Pick, Refused, Step } from "./parts";
import { manualPlaceId } from "./slug";
import { errText, type ClaimedBusiness } from "./types";
import { useDebouncedValue } from "./useDebouncedValue";


/**
 * Finding the business: a search of Google Maps as the owner types; picking
 * a result asks the server for a link to suggest and hands both up. A
 * business that is not on Google Maps is added by its name, address and
 * kind.
 */
export function ClaimStep({ onClaimed }: { onClaimed: (b: ClaimedBusiness) => void }) {
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q);
  const searchQ = useBusinessSearch(debouncedQ);
  const claim = useClaimBusiness();
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualAddress, setManualAddress] = useState("");
  const [kind, setKind] = useState("");
  // Typing its own kind, for a business none of the listed ones fits.
  const [own, setOwn] = useState(false);
  const [ownKind, setOwnKind] = useState("");
  const picked = (own ? ownKind : kind).trim();

  const claimCandidate = (c: Candidate) => {
    claim.mutate(
      { place_id: c.place_id, name: c.name, address: c.address },
      { onSuccess: (d) => onClaimed({ place_id: c.place_id, name: c.name, address: c.address, lat: c.lat, lng: c.lng, suggestedSlug: d.slug }) },
    );
  };
  const claimManual = () => {
    const name = manualName.trim();
    if (!name || !picked) return;
    const address = manualAddress.trim();
    const place_id = manualPlaceId(name);
    claim.mutate({ place_id, name, address }, { onSuccess: (d) => onClaimed({ place_id, name, address, category: picked, suggestedSlug: d.slug }) });
  };

  const searching = searchQ.isFetching;
  const candidates = searchQ.data?.candidates ?? [];
  const typed = debouncedQ.trim().length >= 2;
  const signedOut = searchQ.error instanceof OnboardApiError && searchQ.error.status === 401;
  const nothing = typed && !searching && (searchQ.isError ? !signedOut : searchQ.isSuccess && candidates.length === 0);

  return (
    <Step title="Find your business" note="Your page starts from its Google Maps listing: the name, address, hours and photos.">
      <Field label="Business name and area">
        <Ico name="search" size={18} sw={2.2} style={{ color: "var(--ink-2)", flex: "none" }} />
        <input className="line-in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sanjeevani Clinic, Kothrud" enterKeyHint="search" />
      </Field>
      {searching ? (
        <div className="group" style={{ height: 120 }} aria-busy />
      ) : candidates.length > 0 && (
        <div className="group">
          {candidates.map((c) => (
            <Pick key={c.place_id} title={c.name} disabled={claim.isPending}
              note={[c.address, c.category?.replace(/_/g, " ")].filter(Boolean).join(", ")}
              onPick={() => claimCandidate(c)} />
          ))}
        </div>
      )}
      {signedOut && <Refused>{errText(searchQ.error)}</Refused>}
      {!manual ? (
        (nothing || candidates.length > 0) && (
          <p className="t-sub">
            {nothing ? "Nothing found on Google Maps. Check the spelling, or add your business by hand." : "Not in the list?"}{" "}
            <button className="d-link" type="button" onClick={() => setManual(true)} style={{ fontSize: 15 }}>Add it by hand</button>
          </p>
        )
      ) : (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <p className="t-head">Add it by hand</p>
            <p className="t-foot">For a business that is not on Google Maps.</p>
          </div>
          <Field label="Business name">
            <input className="line-in" value={manualName} onChange={(e) => setManualName(e.target.value)} maxLength={80} />
          </Field>
          <Field label="Address">
            <input className="line-in" value={manualAddress} onChange={(e) => setManualAddress(e.target.value)} maxLength={200} placeholder="Street, area, city" />
          </Field>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="t-foot" style={{ padding: "0 4px", color: "var(--ink)", fontWeight: 600 }}>What kind of business</span>
            <div className="pills" role="radiogroup" aria-label="What kind of business">
              {KINDS.map((k) => (
                <button key={k} className={!own && k === kind ? "pill on" : "pill"} type="button" role="radio" aria-checked={!own && k === kind}
                  onClick={() => { setKind(k); setOwn(false); }}>{k}</button>
              ))}
              <button className={own ? "pill on" : "pill"} type="button" role="radio" aria-checked={own} onClick={() => setOwn(true)}>Something else</button>
            </div>
            {own && (
              <Field label="Your kind of business">
                <input className="line-in" value={ownKind} onChange={(e) => setOwnKind(e.target.value)} maxLength={40} autoFocus
                  placeholder="Tailor, tuition class, yoga studio" />
              </Field>
            )}
          </div>
          <Next busy={claim.isPending} disabled={!manualName.trim() || !picked} onNext={claimManual} />
        </div>
      )}
      {claim.isError && <Refused>{errText(claim.error)}</Refused>}
    </Step>
  );
}
