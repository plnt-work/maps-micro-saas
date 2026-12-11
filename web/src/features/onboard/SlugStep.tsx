import { useState } from "react";

import { cn } from "@/lib/cn";
import { useCreateTenant } from "@/lib/queries/onboard";
import { INPUT } from "@/features/page/editor/controls";

import { Next, Refused, Step } from "./parts";
import { SLUG_RE, SLUG_RULE_TEXT } from "./slug";
import { errText, type ClaimedBusiness } from "./types";

/**
 * Step 3: choose the link and create the business. The link is a path on
 * the site (example.com/sanjeevani). Its rules are checked here as the owner
 * types and again by the server, whose refusal is shown in a sentence.
 */
export function SlugStep({
  business,
  onCreated,
}: {
  business: ClaimedBusiness;
  onCreated: (tenantId: string) => void;
}) {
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
      { onSuccess: (d) => onCreated(d.tenant_id) },
    );
  };

  return (
    <Step title="Choose your link" note={`The address you share with customers. It opens the page for ${business.name}.`}>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] leading-[18px] font-medium">Your link</span>
        <span className="flex items-center gap-1.5">
          <span className="flex-none text-[15px] leading-5 text-bp-ink-2">{window.location.host}/</span>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={!!slug && !valid}
            className={cn(INPUT, "h-11 flex-1")}
          />
        </span>
        <span className={cn("text-[13px] leading-[18px]", slug && !valid ? "text-[#A8261C]" : "text-bp-ink-2")}>{SLUG_RULE_TEXT}</span>
      </label>
      <Next busy={create.isPending} disabled={!valid} onNext={submit} />
      {create.isError && <Refused>{errText(create.error)}</Refused>}
    </Step>
  );
}
