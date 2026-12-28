/**
 * The conversation a customer has with one shop: booking from its page and
 * asking it things go over the same socket, so the shop's helper remembers
 * what was said either way.
 *
 * The user id comes from the server, from an httponly cookie only this
 * browser holds; that is what lets Your bookings trust a booking made under
 * it. The session id is this browser's, one per shop.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getIdentity } from "@/lib/api/reservations";

import { useWsChat } from "./useWsChat";

function freshId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `web-${crypto.randomUUID().slice(0, 8)}`;
  }
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  return `web-${Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** This browser's session base, kept for the tab and across visits. */
function sessionBase(key = "atlas_session_id"): string {
  const existing = sessionStorage.getItem(key) || localStorage.getItem(key);
  if (existing) return existing;
  const fresh = freshId();
  sessionStorage.setItem(key, fresh);
  try {
    localStorage.setItem(key, fresh);
  } catch {
    // A private window: the session lasts as long as the tab.
  }
  return fresh;
}

/** Connects only while `enabled` (the booking sheet or the chat is open):
 *  a page view alone opens no conversation. */
export function useShopChat(tenantId: string, enabled: boolean) {
  const identity = useQuery({ queryKey: ["guest-identity"], queryFn: getIdentity, staleTime: Infinity, retry: 1 });
  const [base] = useState(() => sessionBase());
  const sessionId = `${base}~${tenantId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 48)}`;
  return useWsChat({ tenantId, sessionId, userId: identity.data ?? "", enabled: enabled && !!identity.data });
}
