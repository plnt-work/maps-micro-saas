/** What the owner's screens share: which business, the waiting questions,
 *  and the small words for people. */
import { useEffect } from "react";
import { useOutletContext } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";

import { listChats } from "../../lib/api/admin-v2";
import { useMedia } from "../map/hooks";

export interface Owner {
  tenantId: string;
  /** "?tenant=…" when the business came from the link, for links between tabs. */
  keep: string;
}

export const useOwner = () => useOutletContext<Owner>();

/** Waiting questions, shared by the tab bar, Today and Chats. */
export function useChats(tenantId: string) {
  return useQuery({
    queryKey: ["chats", tenantId],
    queryFn: () => listChats(tenantId),
    refetchInterval: 30_000,
  });
}

/** First name, for "Sent to Meera". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || "them";

/** "MD" for Meera Deshpande. */
export const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

/** "+91 98201 33456" for an Indian mobile number; anything else as it is. */
export const phoneWords = (p: string) => (/^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p);

/** A laptop: the owner's screens get the sidebar and the wide layouts. */
export const useDesk = () => useMedia("(min-width: 1024px)");

/** Added to the home screen from the owner's screens, plnt opens on the
 *  business, not the map. */
export function useBusinessApp() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    link.href = "/business.webmanifest";
    return () => { link.href = "/manifest.webmanifest"; };
  }, []);
}


/** "4 people" for a booking for more than one person; "" otherwise. */
export const partyWords = (b: { party_size?: number | null }) => ((b.party_size ?? 0) > 1 ? `${b.party_size} people` : "");
