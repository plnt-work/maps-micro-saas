/**
 * Chats: what customers asked your agents, and what they were told.
 *
 *   [A] Asha Kulkarni                         Today, 5:18 PM  >
 *       Do you take walk-ins?
 *
 * A row opens the chat beside the list, read the way a messaging app shows
 * it: the customer on the left, your agent on the right. ?session=<id> opens
 * one directly; a customer's page links here that way.
 */
import { useSearchParams } from "react-router-dom";

import { cn } from "@/lib/cn";
import type { TranscriptEntry } from "@/lib/api/admin-v2";
import { useSessions, useTranscript } from "@/lib/queries/admin";

import PageHeader from "../PageHeader";
import { Avatar, Empty, Loading, Panel, Problem, Row, Rows, Section } from "../parts";
import { clock, count, happened, plain, who } from "../words";

export default function ConversationsTab({ tenantId }: { tenantId: string }) {
  const [params, setParams] = useSearchParams();
  const openId = params.get("session");
  const setOpenId = (id: string | null) => {
    if (id) params.set("session", id);
    else params.delete("session");
    setParams(params, { replace: true });
  };

  const { data, isLoading, isError, refetch } = useSessions(tenantId, { limit: 200 });
  const chats = data?.sessions ?? [];
  const open = chats.find((c) => c.session_id === openId) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Chats" description="What customers asked your agents, and what they were told." />

      <Section>
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <Problem onRetry={() => void refetch()}>Your chats did not load.</Problem>
        ) : chats.length === 0 ? (
          <Empty>Nobody has written yet. When a customer asks a question on your page, the chat shows here.</Empty>
        ) : (
          <Rows>
            {chats.map((c) => (
              <Row
                key={c.session_id}
                lead={<Avatar name={c.name} email={c.email} />}
                title={who(c.name, c.email)}
                note={c.preview ? plain(c.preview) : count(c.message_count, "message")}
                metaNote={happened(c.last_message_at)}
                active={c.session_id === openId}
                onOpen={() => setOpenId(c.session_id)}
              />
            ))}
          </Rows>
        )}
      </Section>

      <Panel
        open={!!open}
        onClose={() => setOpenId(null)}
        lead={<Avatar name={open?.name} email={open?.email} />}
        title={who(open?.name, open?.email)}
        note={open ? `${count(open.message_count, "message")}, ${happened(open.started_at)}` : undefined}
      >
        {open && <Transcript tenantId={tenantId} sessionId={open.session_id} customer={who(open.name, open.email)} />}
      </Panel>
    </div>
  );
}

function Transcript({ tenantId, sessionId, customer }: { tenantId: string; sessionId: string; customer: string }) {
  const { data, isLoading, isError, refetch } = useTranscript(tenantId, sessionId);
  if (isLoading) return <div className="-mx-5"><Loading /></div>;
  if (isError) return <div className="-mx-5"><Problem onRetry={() => void refetch()}>This chat did not load.</Problem></div>;
  const said = data?.transcript ?? [];
  if (said.length === 0) return <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">Nothing was said in this chat.</p>;
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {said.map((line, i) => (
        <Said key={i} line={line} customer={customer} />
      ))}
    </ol>
  );
}

/** One thing said. The customer's words sit on the left in grey, the agent's
 *  on the right in black, each signed with who said it and when. */
function Said({ line, customer }: { line: TranscriptEntry; customer: string }) {
  const time = clock(new Date(line.ts * 1000));
  if (line.role !== "user" && line.role !== "agent") {
    return <li className="self-center text-center text-[13px] leading-[18px] text-bp-ink-2">{plain(line.text)}</li>;
  }
  const theirs = line.role === "user";
  return (
    <li className={cn("flex max-w-[86%] flex-col gap-1", theirs ? "items-start self-start" : "items-end self-end")}>
      <span
        className={cn(
          "rounded-[16px] px-3.5 py-2 text-[15px] leading-[22px] break-words whitespace-pre-wrap",
          theirs ? "rounded-bl-[4px] bg-bp-fill" : "rounded-br-[4px] bg-bp-ink text-white",
        )}
      >
        {plain(line.text)}
      </span>
      <span className="px-1 text-[12px] leading-4 text-bp-ink-2">
        {theirs ? customer : "Your agent"}, {time}
      </span>
    </li>
  );
}
