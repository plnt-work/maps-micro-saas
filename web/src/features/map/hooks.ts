/**
 * Small hooks the customer screens share: the screen's size class and
 * height, a toast that clears itself, speaking instead of typing, and a
 * finger's speed for the sheets it drags.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import type { Lang } from "@/features/page/lang";

/** Whether a media query holds, kept up to date as the window changes. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () => window.matchMedia(query).matches,
  );
}

/** A laptop or a tablet held wide: the sheet becomes a panel at the left. */
export const useWide = () => useMedia("(min-width: 768px)");

/** The visible height, which a phone's browser bar changes as it scrolls. */
export function useViewH(): number {
  return useSyncExternalStore(
    (on) => {
      window.addEventListener("resize", on);
      return () => window.removeEventListener("resize", on);
    },
    () => window.innerHeight,
  );
}

/** A short line at the top that goes away by itself after 2.2 seconds. */
export function useToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState("");
  const t = useRef<number | undefined>(undefined);
  const say = useCallback((m: string) => {
    window.clearTimeout(t.current);
    setMsg(m);
    t.current = window.setTimeout(() => setMsg(""), 2200);
  }, []);
  useEffect(() => () => window.clearTimeout(t.current), []);
  return [msg, say];
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

const RECOGNITION = typeof window === "undefined" ? undefined
  : ((window as unknown as Record<string, unknown>).SpeechRecognition
    ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as (new () => Recognition) | undefined;

const SPEECH_LANG: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", mr: "mr-IN" };

/** Speaking instead of typing, where the browser can listen (Chrome, Safari).
 *  `supported` is false elsewhere, and the mic is not drawn. */
export function useSpeech(lang: Lang, onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const cb = useRef(onText);
  useLayoutEffect(() => {
    cb.current = onText;
  });

  const listen = useCallback(() => {
    if (!RECOGNITION || rec.current) return;
    const r = new RECOGNITION();
    r.lang = SPEECH_LANG[lang];
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript?.trim();
      if (text) cb.current(text);
    };
    r.onend = r.onerror = () => {
      rec.current = null;
      setListening(false);
    };
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
    }
  }, [lang]);

  useEffect(() => () => rec.current?.stop(), []);
  return { supported: !!RECOGNITION, listening, listen };
}

/** What in-app links carry, so the screen they open can close by going back. */
export const IN_APP = { back: true } as const;

/** Close a screen: back to the one under it when an in-app link opened it,
 *  or on to `to` when it was opened from a shared link. */
export function useBack(): (to: string) => void {
  const nav = useNavigate();
  const { state } = useLocation();
  return (to) => {
    if ((state as { back?: boolean } | null)?.back) nav(-1);
    else nav(to, { replace: true });
  };
}

/** How far past the finger a release at `v` px/s carries on, by Apple's
 *  projection from Designing Fluid Interfaces, at its scroll rate. */
export const project = (v: number, rate = 0.998) => ((v / 1000) * rate) / (1 - rate);

/** The speed of the finger in px/s, from its last moves; positive is down. */
export function useSpeed() {
  const pts = useRef<{ y: number; t: number }[]>([]);
  return {
    reset: () => { pts.current = []; },
    add: (y: number) => {
      const t = performance.now();
      pts.current = [...pts.current.filter((p) => t - p.t < 100), { y, t }];
    },
    get: () => {
      const p = pts.current;
      if (p.length < 2) return 0;
      const a = p[0], b = p[p.length - 1];
      return b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0;
    },
  };
}

/**
 * A bottom sheet that a finger can pull down to close: it follows the finger
 * from its grab bar and title, and closes when the release, carried on by
 * its speed, ends past a quarter of its height; short of that it settles back.
 * Every close (the X, the dimmed map behind it) slides it out the way it came
 * in and fades the dim, then calls `onClose`. A mouse does not drag it.
 *
 * It moves the sheet with `translate`, not `transform`, because the sheet's
 * own entrance animation holds `transform` after it ends.
 */
export function useSwipeClose(onClose: () => void) {
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const start = useRef<{ y: number; id: number; on: boolean } | null>(null);
  const speed = useSpeed();
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const at = () => parseFloat((sheet.current?.style.translate ?? "").split(" ")[1] ?? "0") || 0;
  const slide = (to: number, ms: number, then?: () => void) => {
    const el = sheet.current;
    if (!el) return then?.();
    const run = el.animate([{ translate: `0 ${at()}px` }, { translate: `0 ${to}px` }],
      { duration: reduce() ? 0 : ms, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" });
    run.onfinish = () => {
      el.style.translate = `0 ${to}px`;
      run.cancel();
      then?.();
    };
  };
  const close = () => {
    const h = sheet.current?.offsetHeight ?? 0;
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduce() ? 0 : 200, fill: "forwards" });
    slide(h, 240, onClose);
  };
  const zone = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") return;
      start.current = { y: e.clientY, id: e.pointerId, on: false };
      speed.reset();
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = start.current;
      const el = sheet.current;
      if (!s || !el) return;
      const dy = e.clientY - s.y;
      // A tap on the X or the back arrow stays a tap until the finger travels.
      if (!s.on && Math.abs(dy) < 8) return;
      if (!s.on) {
        s.on = true;
        (e.currentTarget as HTMLElement).setPointerCapture(s.id);
      }
      speed.add(e.clientY);
      // Up past where it rests, it gives a little and no more.
      el.style.translate = `0 ${dy >= 0 ? dy : -Math.sqrt(-dy) * 2}px`;
    },
    onPointerUp: () => {
      const s = start.current;
      start.current = null;
      if (!s?.on) return;
      const h = sheet.current?.offsetHeight ?? 0;
      if (at() + project(speed.get()) > h / 4) close();
      else slide(0, 320);
    },
  };
  return { sheet, scrim, zone: { ...zone, onPointerCancel: zone.onPointerUp }, close };
}
