/**
 * Chats (design board 10): every conversation the helper had, the ones with
 * a question waiting for the owner first and in warm, then today's, then
 * earlier ones. A chat opens the conversation as the customer saw it, with
 * Helper or You under each reply. The owner writes back as the shop: it
 * reaches the customer's own chat, and when it answers the waiting question
 * it can go onto the page too, so the helper answers it the next time.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getTranscript, replyInChat, type ChatRow } from "@/lib/api/admin-v2";
import { useStorefront } from "@/lib/queries/storefront";
import { clockOf, weekday } from "@/features/page/lang";
import { Ico } from "@/features/map/icons";
import { useToast } from "@/features/map/hooks";

import { firstName, initials, phoneWords, useChats, useDesk, useOwner } from "./owner";

const when = (ts: number) => {
  const d = new Date(ts * 1000);
  return d.toDateString() === new Date().toDateString() ? clockOf(d) : weekday("en", d);
};
const nameOf = (c: ChatRow) => c.name || (c.phone ? phoneWords(c.phone) : "") || c.email || "Someone";

/** Waiting for you first, then today's, then earlier ones. */
function groupsOf(chats: ChatRow[]) {
  const today = new Date().toDateString();
  return [
    { title: "Waiting for you", rows: chats.filter((c) => c.waiting) },
    { title: "Today", rows: chats.filter((c) => !c.waiting && new Date(c.last_message_at * 1000).toDateString() === today) },
    { title: "Earlier", rows: chats.filter((c) => !c.waiting && new Date(c.last_message_at * 1000).toDateString() !== today) },
  ].filter((g) => g.rows.length);
}

export default function Chats() {
  const { tenantId, keep } = useOwner();
  const desk = useDesk();
  const q = useChats(tenantId);
  if (desk) return <DeskChats />;
  const chats = q.data?.chats ?? [];
  const waiting = chats.filter((c) => c.waiting);
  const groups = groupsOf(chats);

  return (
    <div className="owner-col">
      <div className="o-head">
        <div>
          <h1>Chats</h1>
          <p className="t-sub">{waiting.length ? `${waiting.length} waiting for your answer` : chats.length ? "Your helper answered everything" : ""}</p>
        </div>
      </div>
      {q.isPending && <div className="day" style={{ height: 180 }} aria-busy />}
      {q.isError && <p className="alert" role="alert">Chats could not load. Try again in a moment.</p>}
      {q.isSuccess && chats.length === 0 && (
        <div className="card"><p className="t-sub">No chats yet. When someone asks your page something, it shows here.</p></div>
      )}
      {groups.map((g) => (
        <div key={g.title}>
          <div className="sec"><h2 className="t-sec">{g.title}</h2></div>
          <div className="day d-rows" style={{ padding: 6 }}>
            {g.rows.map((c) => (
              <Link key={c.session_id} className={c.waiting ? "d-item warn" : "d-item"} to={`/business/chats/${encodeURIComponent(c.session_id)}${keep}`}>
                <span className="av" aria-hidden>{initials(nameOf(c))}</span>
                <span className="grow">
                  <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span className="one t-head" style={{ flex: 1, minWidth: 0 }}>{nameOf(c)}</span>
                    <span className="t-foot">{when(c.last_message_at)}</span>
                  </span>
                  <span className="one t-sub" style={c.waiting ? { color: "var(--warn-ink)", fontWeight: 600 } : undefined}>
                    {c.waiting ? c.waiting.text : c.preview}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** /business/chats/:sid, one conversation: the whole phone screen, or on a
 *  laptop the pane beside the list. */
export function Thread() {
  const { sid = "" } = useParams();
  return useDesk() ? <DeskChats sid={sid} /> : <ThreadView sid={sid} />;
}

/** The laptop: every chat at the left, the open one beside it. */
function DeskChats({ sid }: { sid?: string }) {
  const { tenantId, keep } = useOwner();
  const q = useChats(tenantId);
  const [find, setFind] = useState("");
  const chats = (q.data?.chats ?? []).filter((c) => !find.trim() || nameOf(c).toLowerCase().includes(find.trim().toLowerCase()));
  const waiting = (q.data?.chats ?? []).filter((c) => c.waiting).length;
  return (
    <>
      <div className="n-head">
        <div>
          <h1>Chats</h1>
          <p className="d-mut">{waiting ? `${waiting} waiting for your answer` : "Your helper answered everything"}</p>
        </div>
        <div className="n-tools">
          <label className="d-search">
            <Ico name="search" size={16} sw={2.2} />
            <input className="d-in" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a chat" aria-label="Find a chat" />
          </label>
        </div>
      </div>
      <div className="n-grid">
        <section className="d-card s4" style={{ padding: 8, display: "flex", flexDirection: "column", gap: 4 }} aria-label="Chats">
          {q.isSuccess && chats.length === 0 && <p className="d-mut" style={{ padding: 10 }}>{find ? "No chat with that name" : "No chats yet"}</p>}
          {groupsOf(chats).map((g) => (
            <div key={g.title}>
              <p className="d-lab" style={{ padding: "8px 10px 4px" }}>{g.title}</p>
              {g.rows.map((c) => (
                <Link key={c.session_id} className={["d-item", c.waiting && "warn", c.session_id === sid && "on"].filter(Boolean).join(" ")}
                  to={`/business/chats/${encodeURIComponent(c.session_id)}${keep}`}>
                  <span className="av" aria-hidden>{initials(nameOf(c))}</span>
                  <span className="grow">
                    <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                      <span className="d-title one" style={{ flex: 1, minWidth: 0 }}>{nameOf(c)}</span>
                      <span className="d-mut">{when(c.last_message_at)}</span>
                    </span>
                    <span className="d-mut one" style={c.waiting ? { color: "var(--warn-ink)", fontWeight: 600 } : undefined}>{c.waiting ? c.waiting.text : c.preview}</span>
                  </span>
                </Link>
              ))}
            </div>
          ))}
        </section>
        <div className="s8">
          {sid ? <ThreadView key={sid} sid={sid} pane /> : (
            <section className="d-card d-pad"><p className="d-title">Pick a chat</p><p className="d-mut">The conversation shows here, and you can write back as your business.</p></section>
          )}
        </div>
      </div>
    </>
  );
}

function ThreadView({ sid, pane }: { sid: string; pane?: boolean }) {
  const { tenantId, keep } = useOwner();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [draft, setDraft] = useState("");
  const [save, setSave] = useState(true);
  const chat = useChats(tenantId).data?.chats.find((c) => c.session_id === sid);
  const shop = useStorefront(tenantId).data?.business;
  const t = useQuery({ queryKey: ["transcript", tenantId, sid], queryFn: () => getTranscript(tenantId, sid), refetchInterval: 20_000 });
  const lines = (t.data?.transcript ?? []).filter((x) => x.role !== "system" && x.text.trim());
  const asks = t.data?.waiting ?? null;
  const name = chat ? nameOf(chat) : "Someone";

  const send = useMutation({
    mutationFn: (text: string) => replyInChat(tenantId, sid, text, save),
    onSuccess: (r) => {
      setDraft("");
      void qc.invalidateQueries({ queryKey: ["transcript", tenantId, sid] });
      void qc.invalidateQueries({ queryKey: ["chats", tenantId] });
      showToast(`Sent to ${firstName(name)}${r.kept ? ". Added to your page" : ""}`);
    },
    onError: () => showToast("That did not send. Try again."),
  });

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [lines.length, asks]);

  return (
    <div className={pane ? "ask c-pane" : "p screen ask"} style={pane ? undefined : { zIndex: 9 }}>
      <div className="ask-col">
        <div className="ask-scroll" ref={scroller}>
          <div style={{ minHeight: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", padding: "calc(env(safe-area-inset-top, 0px) + 84px) 0 110px" }}>
            {t.isPending && <p className="t-foot" style={{ alignSelf: "center" }} aria-busy>Loading</p>}
            <div className="msgs" aria-live="polite">
              {lines.map((m, i) => {
                const mine = m.role === "user";
                const by = m.role === "owner" ? "You" : m.role === "agent" ? "Helper" : "";
                return (
                  <div key={`${m.ts}${i}`} style={{ display: "contents" }}>
                    <div className={mine ? "msg them" : m.role === "owner" ? "msg mine" : "msg helper"}>
                      <span style={{ whiteSpace: "pre-line" }}>{m.text}</span>
                      <span className="tm">{clockOf(new Date(m.ts * 1000))}</span>
                    </div>
                    {by && <span className="msg-by">{by}</span>}
                  </div>
                );
              })}
              {asks && (
                <div className="msg them" style={{ display: "flex", alignItems: "center", gap: 12, maxWidth: "88%" }}>
                  <span style={{ flex: 1 }}>Also add your answer to your page, so the helper can answer it next time</span>
                  <button className="switch" type="button" role="switch" aria-checked={save} aria-label="Add the answer to your page" onClick={() => setSave(!save)} />
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="edge-top" />
        <div className="edge-bottom" />

        <div className="glass thick ask-top">
          {!pane && (
            <button className="ibtn" type="button" aria-label="Back to chats" onClick={() => nav(`/business/chats${keep}`)} style={{ color: "var(--ink)" }}>
              <Ico name="back" size={22} sw={2.2} />
            </button>
          )}
          <span className="av" aria-hidden>{initials(name)}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="t-head" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
            <span className="t-foot">{chat?.phone ? phoneWords(chat.phone) : chat?.email || (asks ? "Waiting for your answer" : "")}</span>
          </span>
          {chat?.phone && (
            <a className="ibtn" href={`tel:${chat.phone}`} aria-label={`Call ${name}`} style={{ color: "var(--ink)" }}>
              <Ico name="phone" size={21} sw={1.8} />
            </a>
          )}
        </div>

        <form className="glass thick ask-bar" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) send.mutate(draft.trim()); }}>
          <input
            placeholder={`Reply as ${shop?.name ?? "your business"}`}
            aria-label={`Reply as ${shop?.name ?? "your business"}`}
            enterKeyHint="send"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="gbtn" type="submit" aria-label="Send" disabled={!draft.trim() || send.isPending}
            style={{ width: 46, height: 46, background: draft.trim() ? "var(--accent)" : "var(--fill-2)", color: draft.trim() ? "var(--on-accent)" : "var(--ink-2)" }}>
            <Ico name="send" size={20} sw={2.2} />
          </button>
        </form>
      </div>
      {toast && (
        <div className="toast glass dark" role="status" style={{ position: "fixed", zIndex: 30 }}>
          <Ico name="check" size={18} sw={2.4} />
          {toast}
        </div>
      )}
    </div>
  );
}
