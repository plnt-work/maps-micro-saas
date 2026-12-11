/**
 * MapSurface — the dominant left column of /atlas.
 *
 * Wraps @vis.gl/react-google-maps. One <AdvancedMarker> per visible
 * business, drawn as a small black tile with the business's first letter,
 * its name beside it once the map is zoomed in far enough to have room.
 * Black tiles read as "ours" against Google's own round, coloured place
 * icons. The picked one is larger, with a white edge and a tail.
 *
 * Default Google Maps look is preserved (no disableDefaultUI, no paper
 * restyle). The `mapId` is read from VITE_GOOGLE_MAPS_VECTOR_MAP_ID with a
 * harmless fallback — without it AdvancedMarker degrades silently and the
 * map still renders.
 *
 * When VITE_GOOGLE_MAPS_KEY is unset we render a static fallback panel so
 * the page doesn't blow up in dev without the secret.
 */
import { useCallback, useEffect, useState } from "react";
import {
  APIProvider,
  Map,
  AdvancedMarker,
  useMap,
} from "@vis.gl/react-google-maps";

import { cn } from "@/lib/cn";

import type { Business } from "./types";
import { COLABA_CENTER } from "./sample-businesses";

/** From this zoom in, every pin carries its name; further out only the tiles
 *  show, so a whole city of them does not turn into a wall of words. */
const NAMES_FROM_ZOOM = 15;

const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;
// DEMO_MAP_ID is Google's documented dev fallback — an *invalid* id (the old
// "atlas-vector") makes the vector map render zero tiles AND silently drops
// every AdvancedMarker. Set a real map id in .env.local for production.
const MAP_ID =
  (import.meta.env.VITE_GOOGLE_MAPS_VECTOR_MAP_ID as string | undefined) ||
  "DEMO_MAP_ID";

interface Props {
  businesses: Business[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  userLoc?: { lat: number; lng: number } | null;
  /** Optional set of place_ids to render with a stronger accent ring.
   *  Used by SearchResultBanner to surface the agent's matches on the map. */
  highlightedPlaceIds?: Set<string>;
  /** Share of the map's height (0 to 1) that a phone's bottom sheet covers
   *  while a business is picked. Ignored at widths where the page sits
   *  beside the map, not over it. */
  coveredBottom?: number;
}

export default function MapSurface(props: Props) {
  if (!MAPS_KEY) return <MapFallback />;

  return (
    <APIProvider apiKey={MAPS_KEY} libraries={["marker"]}>
      <Map
        // Open where the customer is, not a hard-coded city — MapBody then fits
        // to the visible pins. Falls back to Colaba when geolocation is denied.
        defaultCenter={props.userLoc ?? COLABA_CENTER}
        defaultZoom={props.userLoc ? 13 : 15}
        mapId={MAP_ID}
        gestureHandling="greedy"
        clickableIcons={false}
        // The map / satellite switch sits top left, where the search panel is.
        mapTypeControl={false}
        // Default UI preserved per CLAUDE.md
        className="size-full"
      >
        <MapBody {...props} />
      </Map>
    </APIProvider>
  );
}

function MapBody({ businesses, selectedId, onSelect, userLoc, highlightedPlaceIds, coveredBottom = 0 }: Props) {
  const map = useMap();

  // Watchdog for a silent vector-map init stall (observed: map div mounts at
  // full size but requests zero tiles and drops every AdvancedMarker until
  // *another* Map is constructed, which kicks the shared renderer awake).
  // If nothing has painted shortly after mount, construct a throwaway map —
  // the empirically proven kick — then let GC reclaim it. No-op when healthy.
  useEffect(() => {
    if (!map) return;
    const t = window.setTimeout(() => {
      const div = map.getDiv();
      const painted = div.querySelector("canvas") || div.querySelectorAll("img").length > 1;
      if (!painted) {
        google.maps.event.trigger(map, "resize");
        new google.maps.Map(document.createElement("div"), {
          center: COLABA_CENTER,
          zoom: 3,
        });
      }
    }, 1200);
    return () => window.clearTimeout(t);
  }, [map]);

  const fitToBusinesses = useCallback(() => {
    if (!map || businesses.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    for (const b of businesses) bounds.extend({ lat: b.lat, lng: b.lng });
    if (userLoc) bounds.extend(userLoc);
    // Keep clear of the search panel, so no pin starts out under it: it runs
    // across the top on a phone and sits top left on a wider screen.
    const phone = window.matchMedia("(max-width: 767px)").matches;
    map.fitBounds(bounds, phone
      ? { top: 190, right: 32, bottom: 32, left: 32 }
      : { top: 64, right: 64, bottom: 64, left: 460 });
  }, [map, businesses, userLoc]);

  // Re-fit whenever the filtered set shrinks/grows so chip changes land
  // visibly. Skip when a business is already selected — panning out from
  // under the user mid-conversation is jarring.
  useEffect(() => {
    if (selectedId) return;
    fitToBusinesses();
  }, [businesses.length, selectedId, fitToBusinesses]);

  const [zoom, setZoom] = useState(15);
  useEffect(() => {
    if (!map) return;
    const listener = map.addListener("zoom_changed", () => setZoom(map.getZoom() ?? 15));
    return () => listener.remove();
  }, [map]);

  // Pan to the selected pin without changing zoom.
  useEffect(() => {
    if (!map || !selectedId) return;
    const sel = businesses.find((b) => b.place_id === selectedId);
    if (!sel) return;
    map.panTo({ lat: sel.lat, lng: sel.lng });
    // Under a phone's sheet the centre of the map is hidden: shift the pin
    // up into the middle of what still shows.
    if (coveredBottom > 0 && window.matchMedia("(max-width: 767px)").matches) {
      map.panBy(0, (map.getDiv().clientHeight * coveredBottom) / 2);
    }
  }, [map, selectedId, businesses, coveredBottom]);

  return (
    <>
      {businesses.map((b) => {
        const isSelected = b.place_id === selectedId;
        const isHighlighted = !isSelected && !!highlightedPlaceIds?.has(b.place_id);
        return (
          <AdvancedMarker
            key={b.place_id}
            position={{ lat: b.lat, lng: b.lng }}
            title={b.display_name}
            onClick={() => onSelect(b.place_id)}
            zIndex={isSelected ? 1000 : isHighlighted ? 500 : undefined}
          >
            <div className="relative flex flex-col items-center font-page">
              <span
                className={cn(
                  "grid place-items-center bg-bp-ink font-bold leading-none text-white",
                  isSelected
                    ? "size-[42px] rounded-[11px] border-[3px] border-white text-[19px] shadow-[0_4px_12px_rgba(23,25,28,0.35)]"
                    : "size-7 rounded-[7px] text-[14px] shadow-[0_1px_3px_rgba(23,25,28,0.3)]",
                  isHighlighted && "animate-pulse-soft ring-4 ring-bp-ink/25",
                )}
              >
                {b.display_name.trim().charAt(0).toUpperCase()}
              </span>
              {isSelected && (
                <span aria-hidden className="-mt-[7px] size-3 rotate-45 bg-white shadow-[2px_2px_3px_rgba(23,25,28,0.2)]" />
              )}
              {/* Beside the tile, and out of the marker's own box, so the
                  tile stays on the business's spot whatever the name's length. */}
              {(isSelected || zoom >= NAMES_FROM_ZOOM) && (
                <span
                  className={cn(
                    "absolute left-full ml-1.5 max-w-[180px] truncate text-[12px] leading-4 font-semibold text-bp-ink",
                    "[text-shadow:0_0_3px_#fff,0_0_3px_#fff,0_0_3px_#fff]",
                    isSelected ? "top-3" : "top-1.5",
                  )}
                >
                  {b.display_name}
                </span>
              )}
            </div>
          </AdvancedMarker>
        );
      })}

      {userLoc && (
        <AdvancedMarker position={userLoc} title="Your location">
          <span
            aria-label="Your location"
            className="relative grid place-items-center"
          >
            {/* Blue is what "you are here" looks like on every map. */}
            <span className="absolute size-5 rounded-full bg-[#1A73E8]/25" />
            <span className="size-3 rounded-full bg-[#1A73E8] ring-2 ring-white" />
          </span>
        </AdvancedMarker>
      )}
    </>
  );
}

function MapFallback() {
  return (
    <div className="size-full grid place-items-center bg-[var(--color-map-land)] text-ink-200 text-sm p-6 text-center">
      <div className="max-w-sm">
        <div className="font-medium text-ink-700">Google Maps key not set</div>
        <p className="text-ink-100 mt-1">
          Set <code className="font-mono text-[12px]">VITE_GOOGLE_MAPS_KEY</code> in{" "}
          <code className="font-mono text-[12px]">web/.env.local</code> to render the
          map. Pins and filtering still work in the floating panel above.
        </p>
      </div>
    </div>
  );
}
