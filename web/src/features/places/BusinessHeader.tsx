/**
 * BusinessHeader — top of the right rail when a business is selected.
 *
 * Renders a hybrid profile: merchant-editable fields + live Google data
 * (rating, photos, hours) for real claimed tenants. Every row is gated on
 * real data — no fabricated stars, no placeholder photos. When `gallery` is
 * present it renders a scrollable photo strip with the required Google
 * attribution; otherwise it falls back to `photo_uri`, then to a soft
 * vertical-tinted gradient mark.
 */
import { Phone, Globe, MapPin, Clock, BadgeCheck } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";

import type { Business } from "./types";
import { metaFor } from "./verticals";

interface Props {
  business: Business;
}

const PRICE_LABEL: Record<string, string> = {
  PRICE_LEVEL_INEXPENSIVE: "$",
  PRICE_LEVEL_MODERATE: "$$",
  PRICE_LEVEL_EXPENSIVE: "$$$",
  PRICE_LEVEL_VERY_EXPENSIVE: "$$$$",
};

export default function BusinessHeader({ business }: Props) {
  const meta = metaFor(business.vertical);
  const hasRating =
    typeof business.rating === "number" &&
    typeof business.user_ratings === "number";
  const price = business.priceLevel ? PRICE_LABEL[business.priceLevel] : undefined;
  const gallery = business.gallery ?? [];
  const attribution = gallery.map((p) => p.attribution).filter(Boolean).join(", ");
  const dirHref = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${business.lat},${business.lng}`,
  )}&destination_place_id=${encodeURIComponent(business.place_id)}`;

  return (
    <header className="px-4 pt-4 pb-3 border-b border-paper-500/60">
      {gallery.length > 0 ? (
        <div className="mb-3">
          <div className="flex gap-1.5 overflow-x-auto rounded-lg">
            {gallery.map((p, i) => (
              <img
                key={p.url}
                src={p.url}
                alt={`${business.display_name} photo ${i + 1}`}
                loading="lazy"
                className={cn(
                  "h-32 w-auto shrink-0 object-cover",
                  gallery.length === 1 ? "w-full" : "min-w-[60%]",
                )}
              />
            ))}
          </div>
          {attribution && (
            <div className="mt-1 text-[10px] text-ink-100/80 truncate">
              Photos: {attribution}
            </div>
          )}
        </div>
      ) : (
        <div
          className="h-32 rounded-lg overflow-hidden mb-3 relative"
          style={{
            background: business.photo_uri
              ? `center/cover url(${business.photo_uri})`
              : `linear-gradient(135deg, ${meta.color}33 0%, ${meta.color}1a 50%, ${meta.border}26 100%)`,
          }}
        >
          {!business.photo_uri && (
            <div
              className="absolute inset-0 flex items-end p-3 text-[11px] uppercase tracking-wide font-medium"
              style={{ color: meta.border }}
            >
              {meta.label.slice(0, -1)}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <h2 className="text-lg font-semibold text-ink-700 leading-tight">
          {business.display_name}
        </h2>
        {business.verified && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="inline-flex items-center gap-1 rounded-full bg-iri-blue/10 px-1.5 py-0.5 text-[10.5px] font-medium text-iri-blue shrink-0"
                aria-label="Ownership verified"
              >
                <BadgeCheck className="size-3" />
                Verified
              </span>
            </TooltipTrigger>
            <TooltipContent>Business ownership verified by plnt</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="mt-1 flex items-center gap-2 flex-wrap text-[12.5px] text-ink-200">
        {hasRating && (
          <>
            <span className="font-mono">★ {business.rating!.toFixed(1)}</span>
            <span className="text-ink-100">
              {business.user_ratings!.toLocaleString()} reviews
            </span>
          </>
        )}
        {price && <span className="text-ink-100">{price}</span>}
        <span
          className={cn(
            "px-2 py-0.5 rounded-full text-[10.5px] font-medium uppercase tracking-wide",
            (hasRating || price) && "ml-1",
          )}
          style={{ background: `${meta.color}1a`, color: meta.border }}
        >
          {meta.label.slice(0, -1)}
        </span>
      </div>

      {business.summary && (
        <p className="mt-1.5 text-[12.5px] text-ink-200 leading-snug">
          {business.summary}
        </p>
      )}

      {/* Hours: live open-now badge + expandable per-day lines (Google), or
          the seed's single hours string. */}
      {business.hoursLines ? (
        <details className="mt-1.5 group">
          <summary className="flex items-center gap-1.5 text-[12px] cursor-pointer list-none select-none">
            <Clock className="size-3.5 text-ink-100" />
            {typeof business.openNow === "boolean" && (
              <span className={business.openNow ? "text-green-600 font-medium" : "text-ink-200"}>
                {business.openNow ? "Open now" : "Closed"}
              </span>
            )}
            <span className="text-ink-100 group-open:hidden">· hours</span>
          </summary>
          <ul className="mt-1 ml-5 text-[11.5px] text-ink-100 space-y-0.5">
            {business.hoursLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : (
        business.hours && (
          <div className="mt-1 text-[12px] text-ink-100">{business.hours}</div>
        )
      )}

      <div className="mt-0.5 text-[12px] text-ink-100">{business.address}</div>

      {business.noLocation && (
        <div className="mt-1.5 text-[11.5px] text-ink-100">
          No map location set for this business yet.
        </div>
      )}

      <div className="mt-3 flex gap-2">
        {business.phone && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild size="sm" variant="outline">
                <a href={`tel:${business.phone.replace(/\s+/g, "")}`}>
                  <Phone className="size-3.5" />
                  <span>Call</span>
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{business.phone}</TooltipContent>
          </Tooltip>
        )}
        {business.web && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild size="sm" variant="outline">
                <a href={business.web} target="_blank" rel="noreferrer noopener">
                  <Globe className="size-3.5" />
                  <span>Website</span>
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{business.web}</TooltipContent>
          </Tooltip>
        )}
        {!business.noLocation && (
          <Button asChild size="sm" variant="outline">
            <a href={dirHref} target="_blank" rel="noreferrer noopener">
              <MapPin className="size-3.5" />
              <span>Directions</span>
            </a>
          </Button>
        )}
      </div>
    </header>
  );
}
