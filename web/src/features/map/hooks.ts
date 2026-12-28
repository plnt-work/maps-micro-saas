/**
 * Small hooks the customer screens share: the screen's size class and
 * height, a toast that clears itself, and speaking instead of typing.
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
