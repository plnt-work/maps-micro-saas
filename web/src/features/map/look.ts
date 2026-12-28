/**
 * How a shop looks on the map and in lists: its pin colour and glyph by kind,
 * the words for its free times, how far it is, and the places this phone has
 * saved or opened lately.
 */
import type { AreaBusiness } from "../../lib/api/discovery";
import { clockOf, say, type Lang, type Word } from "../page/lang.ts";

import type { IconName } from "./icons";

/** The pin classes kit.css colours: clinic is the default red. */
export type KindCls = "clinic" | "salon" | "food" | "dental" | "gym" | "shop";

export interface KindLook {
  cls: KindCls;
  icon: IconName;
  /** The chip that shows only this kind. */
  chip: Word;
}

/** A shop's look from its kind, with the category deciding the cases the
 *  kind folds together (a dentist is a clinic, a pharmacy a shop). */
export function lookOf(kind: string | undefined, category: string): KindLook {
  const c = category.toLowerCase();
  if (/dent/.test(c)) return { cls: "dental", icon: "dental", chip: "chipClinics" };
  if (/pharmac|chemist|medical store|medicine/.test(c)) return { cls: "clinic", icon: "pharmacy", chip: "chipShops" };
  switch (kind) {
    case "clinic": return { cls: "clinic", icon: "clinic", chip: "chipClinics" };
    case "salon": return { cls: "salon", icon: "salon", chip: "chipSalons" };
    case "restaurant": return { cls: "food", icon: "food", chip: "chipFood" };
    case "gym": return { cls: "gym", icon: "gym", chip: "chipGyms" };
    default: return { cls: "shop", icon: "shop", chip: "chipShops" };
  }
}

/** The chips that pick a kind, in this order, shown when the map has one. */
export const KIND_CHIPS: Word[] = ["chipClinics", "chipSalons", "chipFood", "chipGyms", "chipShops"];

/** "Clinic", "Hair salon": the category as Google or the owner wrote it. */
/** Google's words for a place that say nothing of the business in it. */
const NOT_A_KIND = /^(building|premise|subpremise|establishment|point of interest|street address|route|locality|political|geocode|plus code)$/i;

export function kindWords(b: Pick<AreaBusiness, "category">): string {
  const c = b.category.trim().replace(/_/g, " ");
  if (!c || NOT_A_KIND.test(c)) return "";
  return c.charAt(0).toUpperCase() + c.slice(1);
}

/** The part of the address a neighbour knows the place by: "Kothrud" in
 *  "Shop 4, Karve Road, Kothrud, Pune, Maharashtra 411038, India". Google
 *  ends an address with the state and PIN code and the country; the place is
 *  the part before the city. */
export function areaOf(address: string): string {
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean)
    .filter((p) => !/^india$/i.test(p) && !/\b\d{6}\b/.test(p));
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0] ?? "";
}

const isFood = (b: Pick<AreaBusiness, "kind">) => b.kind === "restaurant";

export function firstFree(b: Pick<AreaBusiness, "free">): Date | null {
  const t = b.free?.[0];
  return t ? new Date(t) : null;
}

/** The pin's second line: "Free 5:15 PM", "Table 7:30 PM". */
export function pinFree(lang: Lang, b: AreaBusiness): string {
  const d = firstFree(b);
  if (!d) return "";
  return say(lang, isFood(b) ? "pinTable" : "pinFree", { time: clockOf(d) });
}

/** A list row's line: "Free at 5:30 PM", "Tables free from 7:30 PM". */
export function rowFree(lang: Lang, b: AreaBusiness): string {
  const d = firstFree(b);
  if (!d) return "";
  return say(lang, isFood(b) ? "tablesFrom" : "freeAt", { time: clockOf(d) });
}

export function freeHead(lang: Lang, b: AreaBusiness): string {
  return say(lang, isFood(b) ? "tablesTodayHead" : "freeTodayHead");
}

/* ───────────────────────────── distance ───────────────────────────── */

export interface Spot { lat: number; lng: number }

/** Metres between two points, on a round earth. */
export function metres(a: Spot, b: Spot): number {
  const r = 6371e3;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/** "450 m", "1.4 km". */
export function farWords(m: number): string {
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/* ─────────────────────── saved and recent places ──────────────────── */

export interface PlaceRef { id: string; name: string; where: string }

function readList(key: string): PlaceRef[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === "string") : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: PlaceRef[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Not kept on this phone, then; nothing else depends on it.
  }
}

const RECENT = "plnt_recent";
const SAVED = "plnt_saved";

export const recentPlaces = () => readList(RECENT);
export const savedPlaces = () => readList(SAVED);

/** Put a place at the top of the recent list, three at most. */
export function noteRecent(p: PlaceRef): void {
  writeList(RECENT, [p, ...readList(RECENT).filter((x) => x.id !== p.id)].slice(0, 3));
}

export function isSaved(id: string): boolean {
  return readList(SAVED).some((x) => x.id === id);
}

/** Save or unsave a place; returns whether it is saved now. */
export function toggleSaved(p: PlaceRef): boolean {
  const list = readList(SAVED);
  const on = list.some((x) => x.id === p.id);
  writeList(SAVED, on ? list.filter((x) => x.id !== p.id) : [p, ...list].slice(0, 20));
  return !on;
}

/** Share a page with the phone's own share sheet, or copy its link. Returns
 *  true when the link was copied, so the caller can say so. */
export async function shareLink(title: string, url: string): Promise<boolean> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return false;
    } catch {
      return false;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}
