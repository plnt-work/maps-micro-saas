/**
 * The live map under the glass.
 *
 * A Google map drawn in the design's colours (land, parks, water, roads) with
 * Google's own place icons and business names turned off, so the only places
 * on it are the shops on plnt. That needs the styled raster map: a map id
 * would bring Google's default look back and ignore the styles.
 *
 * Pins are the design's (a round dot by kind, the name and the first free
 * time beside it), drawn in one overlay above the map's tiles. Google's
 * markers cannot carry a two line label.
 *
 * Without a Maps key (a developer's machine) the land colour shows and the
 * list still works.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { APIProvider, Map, useMap } from "@vis.gl/react-google-maps";

import { Ico, type IconName } from "./icons";
import type { KindCls, Spot } from "./look";

const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined;

/** Kothrud, Pune: where the map opens before it knows where the shops are. */
const START: Spot = { lat: 18.5074, lng: 73.8077 };

/** The design's map colours (bsf/plnt-design/canvas/assets/map-kothrud-color.svg). */
const STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#F4F1EA" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#6B6B70" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#F4F1EA" }, { weight: 3 }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#C4E5B1" }] },
  { featureType: "poi.park", elementType: "labels.text", stylers: [{ visibility: "on" }] },
  { featureType: "poi.park", elementType: "labels.text.fill", stylers: [{ color: "#3F7A3A" }] },
  { featureType: "poi.medical", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#F7DCE1" }] },
  { featureType: "poi.school", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#F0E4C9" }] },
  { featureType: "landscape.man_made", elementType: "geometry", stylers: [{ color: "#EFEBE2" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#FFFFFF" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#E2DBCF" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#FCD97A" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#E9B53F" }] },
  { featureType: "road.arterial", elementType: "labels.text.fill", stylers: [{ color: "#5C5C63" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#A9D6F3" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#3F76A0" }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.neighborhood", elementType: "labels.text.fill", stylers: [{ color: "#8A8A8F" }] },
];

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  cls: KindCls;
  icon: IconName;
  name: string;
  /** "Free 5:15 PM", in the accent colour under the name. */
  free?: string;
  /** Not on plnt yet: a smaller dot, a grey name. */
  plain?: boolean;
  /** Left out by a chip: faded, still there. */
  dim?: boolean;
  aria: string;
}

/** How much of the map floating glass covers on each side, in pixels, so
 *  fits and pans keep a pin in the part that shows. */
export interface Cover { top: number; right: number; bottom: number; left: number }

interface Props {
  pins: MapPin[];
  selected?: string | null;
  /** Bring the picked pin back into view when this changes: the sheet grew
   *  from a card into a page, or back. */
  focusKey?: string;
  onPick?: (id: string) => void;
  /** A tap on the map itself, away from any pin. */
  onBlank?: () => void;
  me?: Spot | null;
  cover?: Cover;
  /** The map moves under the finger. Off for the small maps on a page. */
  interactive?: boolean;
  center?: Spot;
  zoom?: number;
  /** Fit the map to every pin when this changes. */
  fitKey?: string;
  /** Pan to this point when it changes (where I am). */
  goTo?: Spot | null;
  /** Names beside pins from this zoom in; the picked pin always has one. */
  labelsFrom?: number;
  children?: ReactNode;
}

const NO_COVER: Cover = { top: 0, right: 0, bottom: 0, left: 0 };

export default function LiveMap(props: Props) {
  if (!MAPS_KEY) return <div className="map-live map-none" aria-hidden />;
  const { interactive = true, center, zoom } = props;
  return (
    <APIProvider apiKey={MAPS_KEY}>
      <div className="map-live">
        <Map
          defaultCenter={center ?? START}
          defaultZoom={zoom ?? 14}
          styles={STYLE}
          disableDefaultUI
          clickableIcons={false}
          keyboardShortcuts={interactive}
          gestureHandling={interactive ? "greedy" : "none"}
          draggable={interactive}
          style={{ width: "100%", height: "100%" }}
        >
          <Body {...props} />
        </Map>
      </div>
    </APIProvider>
  );
}

function Body({ pins, selected, focusKey, onPick, onBlank, me, cover = NO_COVER, fitKey, goTo, labelsFrom = 15, center, zoom }: Props) {
  const map = useMap();
  const coverRef = useRef(cover);
  useLayoutEffect(() => {
    coverRef.current = cover;
  });

  /** Bring a point to the middle of the part of the map that shows. */
  const bring = useCallback((p: Spot) => {
    if (!map) return;
    const div = map.getDiv();
    const c = coverRef.current;
    const w = div.clientWidth;
    const h = div.clientHeight;
    map.panTo(p);
    map.panBy(w / 2 - (c.left + (w - c.right)) / 2, h / 2 - (c.top + (h - c.bottom)) / 2);
  }, [map]);

  // A small map on a page keeps its point in the middle as the page resizes.
  useEffect(() => {
    if (map && center) map.setCenter(center);
    if (map && zoom) map.setZoom(zoom);
  }, [map, center, zoom]);

  useEffect(() => {
    if (!map || !fitKey || pins.length === 0) return;
    // One shop, or a shop's own link: close in on it.
    const on = pins.find((x) => x.id === selected);
    if (on || pins.length === 1) {
      // Zoom and centre at once: a pan made while setZoom still animates is lost.
      map.moveCamera({ center: on ?? pins[0], zoom: 16 });
      bring(on ?? pins[0]);
      return;
    }
    const bounds = new google.maps.LatLngBounds();
    for (const p of pins) bounds.extend(p);
    const c = coverRef.current;
    map.fitBounds(bounds, { top: c.top + 40, right: c.right + 40, bottom: c.bottom + 24, left: c.left + 40 });
    // fitBounds also works out the pins of nothing: never further in than a street.
    google.maps.event.addListenerOnce(map, "idle", () => {
      if ((map.getZoom() ?? 0) > 17) map.setZoom(17);
    });
    // Only a new set of shops refits; a pin picked or a chip tapped does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey]);

  useEffect(() => {
    const p = pins.find((x) => x.id === selected);
    if (p) bring(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, focusKey, bring]);

  useEffect(() => {
    if (goTo) bring(goTo);
  }, [goTo, bring]);

  useEffect(() => {
    if (!map || !onBlank) return;
    const l = map.addListener("click", () => onBlank());
    return () => l.remove();
  }, [map, onBlank]);

  const [z, setZ] = useState(14);
  useEffect(() => {
    if (!map) return;
    const l = map.addListener("zoom_changed", () => setZ(map.getZoom() ?? 14));
    return () => l.remove();
  }, [map]);

  return <PinLayer pins={pins} selected={selected} onPick={onPick} me={me} labels={z >= labelsFrom} />;
}

/** One overlay holds every pin: React draws them into its pane, at the pixel
 *  the map's projection gives each point, again each time the map redraws. */
function PinLayer({ pins, selected, onPick, me, labels }: {
  pins: MapPin[]; selected?: string | null; onPick?: (id: string) => void; me?: Spot | null; labels: boolean;
}) {
  const map = useMap();
  const [, redraw] = useState(0);
  const layer = useMemo(() => {
    if (!map) return null;
    const div = document.createElement("div");
    div.className = "pin-layer";
    class Layer extends google.maps.OverlayView {
      onAdd() {
        this.getPanes()?.overlayMouseTarget.appendChild(div);
      }
      draw() {
        redraw((n) => n + 1);
      }
      onRemove() {
        div.remove();
      }
    }
    return { div, ov: new Layer() };
  }, [map]);

  useEffect(() => {
    if (!map || !layer) return;
    layer.ov.setMap(map);
    google.maps.OverlayView.preventMapHitsAndGesturesFrom(layer.div);
    return () => layer.ov.setMap(null);
  }, [map, layer]);

  const proj = layer?.ov.getProjection();
  if (!layer || !proj || !map) return null;
  const width = map.getDiv().clientWidth;
  const at = (p: Spot) => proj.fromLatLngToDivPixel(new google.maps.LatLng(p.lat, p.lng));

  return createPortal(
    <>
      {me && (() => {
        const pt = at(me);
        return pt && <span className="me" role="img" aria-label="You are here" style={{ left: pt.x, top: pt.y }} />;
      })()}
      {pins.map((p) => {
        const pt = at(p);
        if (!pt) return null;
        const on = p.id === selected;
        const box = proj.fromLatLngToContainerPixel(new google.maps.LatLng(p.lat, p.lng));
        const left = !!box && box.x > width - 220;
        const cls = ["pin", p.cls, left && "left", p.plain && "plain", on && "on", p.dim && "dim"].filter(Boolean).join(" ");
        return (
          <button
            key={p.id}
            type="button"
            className={cls}
            style={{ left: pt.x, top: pt.y, zIndex: on ? 3 : p.dim ? 1 : 2 }}
            aria-label={p.aria}
            aria-pressed={on}
            onClick={(e) => {
              e.stopPropagation();
              onPick?.(p.id);
            }}
          >
            <span className="pin-dot"><Ico name={p.icon} size={16} sw={2.2} /></span>
            {(labels || on) && (
              <span className="pin-label">
                <span>{p.name}</span>
                {p.free && <span className="free">{p.free}</span>}
              </span>
            )}
          </button>
        );
      })}
    </>,
    layer.div,
  );
}
