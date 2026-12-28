/**
 * useWsChat — connects to /v1/ws/{tenantId}/{sessionId}, sends user messages,
 * collects replies in arrival order. One instance per ChatPanel.
 *
 * WS protocol (Python side):
 *   { event: "session_started", workflow_id }
 *   { event: "ack", received_chars }
 *   { event: "reply", seq, role, content }
 *   { event: "error", where, detail }
 *
 * Besides chat text the client sends two JSON control frames: `set_contact`
 * (the customer's email) and `book` (a booking made on the business page's
 * form; a frame the server refuses comes back as an `error` event).
 *
 * Timeline model: a single `items` array holding both user messages and
 * replies, each tagged with a local timestamp on insertion. Render in array
 * order — no merging logic needed at the component layer.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface Reply {
  seq: number;
  role: string;
  content: Record<string, unknown>;
}

export interface UserMessage {
  id: number;
  text: string;
}

export type TimelineItem =
  | { kind: "user"; ts: number; seq: number; text: string }
  | { kind: "reply"; ts: number; reply: Reply };

export type Status = "idle" | "connecting" | "connected" | "closed" | "error";

/** A booking made on the business page's form. */
export interface BookRequest {
  /** The picked time, as the slots endpoint gave it. */
  slot: string;
  /** The booking agent the times came from. */
  agent: string;
  name: string;
  /** The number the business can ring the customer on. */
  phone: string;
  /** The service picked on the page, when one was. */
  service?: string;
  /** How many people the booking is for, where the business takes a number. */
  party_size?: number;
  /** Answers to the questions the owner put on the Book button. */
  answers: { label: string; answer: string }[];
}

interface Opts {
  tenantId: string;
  sessionId: string;
  userId: string;
  enabled?: boolean;
}

/** localStorage key for the cached timeline of one conversation. The user is
 *  part of it because the workflow is: the same session under another user id
 *  is a different conversation, and its replies restart at seq 1. */
function cacheKey(tenantId: string, userId: string, sessionId: string): string {
  return `atlas_timeline:${tenantId}:${userId}:${sessionId}`;
}

function readCache(tenantId: string, userId: string, sessionId: string): TimelineItem[] {
  try {
    const raw = localStorage.getItem(cacheKey(tenantId, userId, sessionId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TimelineItem[]) : [];
  } catch {
    return [];
  }
}

function writeCache(tenantId: string, userId: string, sessionId: string, items: TimelineItem[]) {
  try {
    // Bound at 300 items so the cache can't grow unbounded.
    const trimmed = items.slice(-300);
    localStorage.setItem(cacheKey(tenantId, userId, sessionId), JSON.stringify(trimmed));
  } catch {
    // localStorage full or disabled — non-fatal
  }
}

export function useWsChat({ tenantId, sessionId, userId, enabled = true }: Opts) {
  // Seed status to "connecting" eagerly so the effect doesn't need to call
  // setStatus during mount — keeps react-hooks/set-state-in-effect happy.
  const [status, setStatus] = useState<Status>(enabled ? "connecting" : "idle");
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  // Hydrate from localStorage so a nav away + back shows the chat immediately
  // instead of a blank panel while the WS reconnects and replays.
  const [items, setItems] = useState<TimelineItem[]>(() => readCache(tenantId, userId, sessionId));
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Reset the timeline when the (tenant, user, session) changes — e.g. switching to a
  // different business gives that business its own conversation, and returning
  // to one restores it from its cache. React's documented "reset state on key
  // change" pattern (during render, not an effect).
  const convoKey = `${tenantId}:${userId}:${sessionId}`;
  const [prevConvoKey, setPrevConvoKey] = useState(convoKey);
  if (convoKey !== prevConvoKey) {
    setPrevConvoKey(convoKey);
    setItems(readCache(tenantId, userId, sessionId));
  }

  // Save every change. Skipping the initial empty state because it would
  // overwrite a freshly-hydrated cache during render.
  useEffect(() => {
    if (items.length > 0) writeCache(tenantId, userId, sessionId, items);
  }, [tenantId, userId, sessionId, items]);

  useEffect(() => {
    if (!enabled) return;

    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    // Same-origin (Vite proxy handles /v1) — works without CORS in dev.
    const qs = new URLSearchParams({ user_id: userId });
    const url = `${proto}://${window.location.host}/v1/ws/${encodeURIComponent(
      tenantId,
    )}/${encodeURIComponent(sessionId)}?${qs.toString()}`;

    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus("connected");
      setError(null);
    };
    ws.onclose = (evt) => {
      setStatus("closed");
      if (evt.reason) setError(evt.reason);
    };
    ws.onerror = () => {
      setStatus("error");
      setError("WebSocket error — is uvicorn running on :8080?");
    };
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.event === "session_started") {
          setWorkflowId(String(msg.workflow_id));
          setError(null);
        } else if (msg.event === "reply") {
          const seq = Number(msg.seq);
          const role = String(msg.role);
          const content = msg.content || {};
          setItems((prev) => {
            // Guard against duplicate seqs (StrictMode reconnect, replay overlap).
            if (prev.some((it) => it.kind === "reply" && it.reply.seq === seq) ||
                prev.some((it) => it.kind === "user" && it.seq === seq)) {
              return prev;
            }
            if (role === "user") {
              return [...prev, { kind: "user", ts: Date.now(), seq, text: String(content.text || "") }];
            }
            return [...prev, { kind: "reply", ts: Date.now(), reply: { seq, role, content } }];
          });
          setError(null);
        } else if (msg.event === "error") {
          setError(String(msg.detail || "unknown error"));
        }
        // 'ack' intentionally ignored
      } catch {
        // ignore malformed
      }
    };

    return () => {
      try { ws.close(); } catch { /* noop */ }
      wsRef.current = null;
    };
  }, [tenantId, sessionId, userId, enabled]);

  const send = useCallback((text: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    // No optimistic insert — the workflow echoes back as a role="user" reply
    // and the onmessage handler appends it. Avoids duplicates on reconnect.
    ws.send(text);
    return true;
  }, []);

  // Control frame: attach the customer's email to the booking (not a chat
  // message — the backend routes it to the set_contact signal).
  const sendContact = useCallback((email: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify({ type: "set_contact", email }));
    return true;
  }, []);

  // Control frame: book a time picked on the page's form. Clears the last
  // error first, so an error seen after this call is about this booking.
  const sendBook = useCallback((req: BookRequest) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    setError(null);
    ws.send(JSON.stringify({ type: "book", ...req }));
    return true;
  }, []);

  return { status, workflowId, items, error, send, sendContact, sendBook };
}
