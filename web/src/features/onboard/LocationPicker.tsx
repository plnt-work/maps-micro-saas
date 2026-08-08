/**
 * LocationPicker — a Google Map with a single draggable pin the merchant
 * uses to set (or adjust) their business location. Controlled: the parent
 * owns `value` ({lat,lng} | null) and receives every move via `onChange`.
 *
 * Behaviours:
 *   - If `value` is set, the map centres and drops the pin there.
 *   - Clicking anywhere on the map moves the pin (drop-a-pin flow when the
 *     claim returned no coordinates).
 *   - Dragging the pin fine-tunes it.
 *
 * No-key fallback: when VITE_GOOGLE_MAPS_KEY is unset we render two numeric
 * inputs instead of a map — a real, saveable location, never a fake map.
 *
 * Shared by the onboarding "Set your location" step and the Settings
 * location card, so both surfaces behave identically.
 */
import { useCallback } from "react";
import {
  APIProvider,
  Map,
  AdvancedMarker,
  Pin,
  type MapMouseEvent,
} from "@vis.gl/react-google-maps";

import { Field, FieldInput, FieldLabel } from "@/components/ui/Field";

const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;
const MAP_ID =
  (import.meta.env.VITE_GOOGLE_MAPS_VECTOR_MAP_ID as string | undefined) ||
  "atlas-vector";

// India-centred default so the map isn't staring at the Atlantic before a
// pin exists. (Overridden the moment `value` is set.)
const DEFAULT_CENTER = { lat: 19.076, lng: 72.8777 };

export type LatLng = { lat: number; lng: number };

interface Props {
  value: LatLng | null;
  onChange: (v: LatLng) => void;
  /** Optional starting centre when there's no pin yet (e.g. Places result). */
  hintCenter?: LatLng | null;
  className?: string;
}

export function LocationPicker({ value, onChange, hintCenter, className }: Props) {
  if (!MAPS_KEY) {
    return <NumericFallback value={value} onChange={onChange} />;
  }
  return (
    <MapPicker value={value} onChange={onChange} hintCenter={hintCenter} className={className} />
  );
}

function MapPicker({ value, onChange, hintCenter, className }: Props) {
  const center = value ?? hintCenter ?? DEFAULT_CENTER;

  const onMapClick = useCallback(
    (e: MapMouseEvent) => {
      const ll = e.detail.latLng;
      if (ll) onChange({ lat: ll.lat, lng: ll.lng });
    },
    [onChange],
  );

  const onDragEnd = useCallback(
    (e: google.maps.MapMouseEvent) => {
      const ll = e.latLng;
      if (ll) onChange({ lat: ll.lat(), lng: ll.lng() });
    },
    [onChange],
  );

  return (
    <div className={className}>
      <div className="h-64 w-full overflow-hidden rounded-md border border-paper-600">
        <APIProvider apiKey={MAPS_KEY!} libraries={["marker"]}>
          <Map
            defaultCenter={center}
            defaultZoom={value ? 16 : 12}
            mapId={MAP_ID}
            gestureHandling="greedy"
            clickableIcons={false}
            onClick={onMapClick}
            className="size-full"
          >
            {value && (
              <AdvancedMarker
                position={value}
                draggable
                onDragEnd={onDragEnd}
                title="Your business"
              >
                <Pin background="#1a73e8" borderColor="#1257b8" glyphColor="#ffffff" />
              </AdvancedMarker>
            )}
          </Map>
        </APIProvider>
      </div>
      <p className="mt-1.5 text-xs text-ink-100">
        {value
          ? "Drag the pin, or click the map, to fine-tune."
          : "Click the map to drop a pin on your business."}
      </p>
    </div>
  );
}

function NumericFallback({
  value,
  onChange,
}: {
  value: LatLng | null;
  onChange: (v: LatLng) => void;
}) {
  const lat = value?.lat ?? 0;
  const lng = value?.lng ?? 0;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-paper-600 bg-paper-200 p-4">
      <p className="text-xs text-ink-200">
        Map key not set — enter your coordinates manually.
      </p>
      <div className="flex gap-3">
        <Field className="flex-1">
          <FieldLabel htmlFor="loc-lat">Latitude</FieldLabel>
          <FieldInput
            id="loc-lat"
            type="number"
            step="any"
            value={value ? String(lat) : ""}
            placeholder="19.0760"
            onChange={(e) => onChange({ lat: Number(e.target.value), lng })}
          />
        </Field>
        <Field className="flex-1">
          <FieldLabel htmlFor="loc-lng">Longitude</FieldLabel>
          <FieldInput
            id="loc-lng"
            type="number"
            step="any"
            value={value ? String(lng) : ""}
            placeholder="72.8777"
            onChange={(e) => onChange({ lat, lng: Number(e.target.value) })}
          />
        </Field>
      </div>
    </div>
  );
}
