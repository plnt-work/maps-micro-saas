/**
 * The icons the design draws, as one path each, at the stroke widths the
 * canvas uses. Shapes the design draws as circles and rectangles are written
 * here as arcs so every icon is one <path>.
 */
import type { CSSProperties } from "react";

const I = {
  search: "M18 11a7 7 0 1 1-14 0a7 7 0 1 1 14 0M20 20l-4-4",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3",
  close: "M6 6l12 12M18 6L6 18",
  person: "M16 8a4 4 0 1 1-8 0a4 4 0 1 1 8 0M4 21a8 8 0 0 1 16 0",
  locate: "M3 11l18-8-8 18-2-8z",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  book: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 14.5l2 2 4-4",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  directions: "M12 21.5s-7-6.3-7-11.8a7 7 0 0 1 14 0c0 5.5-7 11.8-7 11.8zM14.6 9.6a2.6 2.6 0 1 1-5.2 0a2.6 2.6 0 1 1 5.2 0",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  whatsapp: "M4 20l1.4-4A8 8 0 1 1 8.3 19z",
  ask: "M4 20l1.4-4A8 8 0 1 1 8.3 19zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16.5v.01",
  save: "M6 3h12v18l-6-4-6 4z",
  share: "M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7",
  back: "M15 5l-7 7 7 7",
  recent: "M20.5 12a8.5 8.5 0 1 1-17 0a8.5 8.5 0 1 1 17 0M12 7.5V12l3 2",
  shield: "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM9 12l2 2 4-4",
  chevron: "M6 9l6 6 6-6",
  send: "M12 19V5M6 11l6-6 6 6",
  check: "m5 12.5 4.5 4.5L19 7.5",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  chats: "M3 5h12v9H7l-4 3V5ZM15 9h6v11l-4-3h-6v-3",
  numbers: "M5 20V11M12 20V5M19 20v-6",
  home: "M4 10.5 12 4l8 6.5V20H4v-9.5ZM10 20v-5h4v5",
  move: "M19.5 13a7.5 7.5 0 1 1-15 0a7.5 7.5 0 1 1 15 0M12 9.5V13l2.5 1.5M9 3h6",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  signout: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2ZM9 4v14M15 6v14",
  people: "M12.5 8a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.5a6.5 6.5 0 0 1 3 5.5",
  helpers: "M12 3l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 8.3l5-.7L12 3Z",
  settings: "M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1",
  // kinds of shop, as the map's pins draw them
  clinic: "M12 5v14M5 12h14",
  salon: "M9 7a3 3 0 1 1-6 0a3 3 0 1 1 6 0M9 17a3 3 0 1 1-6 0a3 3 0 1 1 6 0M8.6 8.6L20 18M8.6 15.4L20 6",
  food: "M7 3v6a2 2 0 0 0 4 0V3M9 3v18M17 21V3c-2.2 1.2-3.5 3.8-3.5 8H17",
  pharmacy: "M4.9 13.4l8.5-8.5a4.2 4.2 0 0 1 6 6l-8.5 8.5a4.2 4.2 0 0 1-6-6zM9.2 9.1l5.7 5.7",
  dental: "M7 3c-2.5 0-4 2-4 4.5 0 3 1.5 4.5 2 7.5.4 2.6 1 6 2.5 6s1.8-3 2.5-5c.3-1 .7-1.5 2-1.5s1.7.5 2 1.5c.7 2 1 5 2.5 5s2.1-3.4 2.5-6c.5-3 2-4.5 2-7.5C21 5 19.5 3 17 3c-2 0-3 1-5 1S9 3 7 3z",
  gym: "M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12",
  shop: "M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0",
} as const;

export type IconName = keyof typeof I;

interface Props {
  name: IconName;
  size?: number;
  /** Stroke width, as the design sets it per icon. */
  sw?: number;
  /** Filled shapes: the star, a saved bookmark. */
  fill?: boolean;
  className?: string;
  style?: CSSProperties;
  label?: string;
}

export function Ico({ name, size = 20, sw = 2, fill = false, className, style, label }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? "currentColor" : "none"}
      stroke={fill && name === "star" ? "none" : "currentColor"}
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={I[name]} />
    </svg>
  );
}

/** The grey round close button the design puts on every sheet and card. */
/** A small grey round button: close, unless it is given another icon. */
export function DotButton({ onClick, label = "Close", icon = "close", pressed }: {
  onClick: () => void; label?: string; icon?: IconName; pressed?: boolean;
}) {
  const close = icon === "close";
  return (
    <button className="ibtn" type="button" aria-label={label} aria-pressed={pressed} onClick={onClick}>
      <span className="close-dot">
        <Ico name={icon} size={close ? 14 : 16} sw={close ? 2.8 : 2} fill={pressed} />
      </span>
    </button>
  );
}
