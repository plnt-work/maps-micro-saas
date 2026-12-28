import { useState } from "react";

import { patchBusiness } from "@/lib/api/admin-v2";
import { useCreateTenant } from "@/lib/queries/onboard";

import { Field, Next, Refused, Step } from "./parts";
import { SLUG_RE, SLUG_RULE_TEXT } from "./slug";
import { errText, type ClaimedBusiness } from "./types";

/**
 * Choosing the link and creating the business. The link is a path on the
 * site (example.com/sanjeevani). Its rules are checked here as the owner
 * types and again by the server, whose refusal is shown in a sentence. A
 * business added by hand gets the kind the owner picked, so the next steps
 * offer what suits it.
 */
export function SlugStep({ business, onCreated }: { business: ClaimedBusiness; onCreated: (tenantId: string) => void }) {
  const [slug, setSlug] = useState(business.suggestedSlug);
  const create = useCreateTenant();
  const valid = SLUG_RE.test(slug);
  const submit = () => {
    create.mutate(
      {
        slug,
        place_id: business.place_id,
        name: business.name,
        address: business.address,
        lat: business.lat,
        lng: business.lng,
        // Booking times are kept in the business's own zone; the browser
        // claiming it is nearly always there.
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      {
        onSuccess: async (d) => {
          // The kind is a nicety: a business without it still works.
          if (business.category) await patchBusiness(d.tenant_id, { category: business.category }).catch(() => {});
          onCreated(d.tenant_id);
        },
      },
    );
  };
  return (
    <Step title="Choose your link" note={`The address you share with customers. It opens the page for ${business.name}.`}>
      <Field label="Your link" hint={SLUG_RULE_TEXT} bad={!!slug && !valid}>
        <span className="t-sub" style={{ flex: "none" }}>{window.location.host}/</span>
        <input className="line-in" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())}
          spellCheck={false} autoCapitalize="none" aria-invalid={!!slug && !valid} />
      </Field>
      <Next busy={create.isPending} disabled={!valid} onNext={submit} />
      {create.isError && <Refused>{errText(create.error)}</Refused>}
    </Step>
  );
}
