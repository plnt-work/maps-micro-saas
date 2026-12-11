/**
 * Customers: the people who booked with you or asked a question.
 *
 *   [A] Asha Kulkarni                              2 bookings  >
 *       asha@example.com                           8 December
 *
 * A customer is shown by the name they gave with a booking, else their email.
 * Someone who only asked a question and left neither is a visitor. A row
 * opens their bookings and chats beside the list, with the ways to reach
 * them; each booking and chat opens on its own page.
 */
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/AlertDialog";
import type { UserSummary } from "@/lib/api/admin-v2";
import { useDeleteUserData, useUser, useUsers } from "@/lib/queries/admin";
import { Btn } from "@/features/page/editor/controls";

import type { ConsoleTab } from "../ConsoleShell";
import PageHeader from "../PageHeader";
import { Avatar, Empty, LinkBtn, Loading, Panel, Problem, Row, Rows, Section } from "../parts";
import { count, happened, phoneWords, plain, serviceOf, statusWord, whatsappHref, when, who } from "../words";

interface Props {
  tenantId: string;
  /** Open a booking or a chat on its own page. */
  onNavigate: (tab: ConsoleTab, open?: Record<string, string>) => void;
}

export default function UsersTab({ tenantId, onNavigate }: Props) {
  const { data, isLoading, isError, refetch } = useUsers(tenantId);
  const [openId, setOpenId] = useState<string | null>(null);
  const people = data?.users ?? [];
  const open = people.find((u) => u.user_id === openId) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Customers" description="The people who booked with you or asked a question." />

      <Section>
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <Problem onRetry={() => void refetch()}>Your customers did not load.</Problem>
        ) : people.length === 0 ? (
          <Empty>No customers yet. Everyone who books or asks a question on your page is listed here.</Empty>
        ) : (
          <Rows>
            {people.map((u) => (
              <Row
                key={u.user_id}
                lead={<Avatar name={u.name} email={u.email} />}
                title={who(u.name, u.email)}
                note={reach(u) ?? (!u.name && !u.email ? "Left no name" : undefined)}
                meta={u.bookings > 0 ? count(u.bookings, "booking") : "Asked a question"}
                metaNote={happened(u.last_seen)}
                active={u.user_id === openId}
                onOpen={() => setOpenId(u.user_id)}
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
        note={open ? reach(open) ?? `First here ${happened(open.first_seen)}` : undefined}
        foot={
          open && (open.phone || open.email) ? (
            <>
              {open.phone && (
                <>
                  <LinkBtn href={`tel:${open.phone}`}>Call</LinkBtn>
                  <LinkBtn href={whatsappHref(open.phone)} external>WhatsApp</LinkBtn>
                </>
              )}
              {open.email && <LinkBtn href={`mailto:${open.email}`}>Email</LinkBtn>}
            </>
          ) : undefined
        }
      >
        {open && (
          <Person
            tenantId={tenantId}
            person={open}
            onNavigate={onNavigate}
            onGone={() => setOpenId(null)}
          />
        )}
      </Panel>
    </div>
  );
}

/** The line under a customer's name: how to reach them, when they are known
 *  by name. (Someone known only by their email already has it as their name.) */
function reach(u: UserSummary): string | undefined {
  if (!u.name) return u.phone ? phoneWords(u.phone) : undefined;
  return u.email || phoneWords(u.phone) || undefined;
}

const HEAD = "m-0 text-[13px] leading-[18px] font-medium tracking-normal";

function Person({
  tenantId, person, onNavigate, onGone,
}: { tenantId: string; person: UserSummary; onNavigate: Props["onNavigate"]; onGone: () => void }) {
  const { data, isLoading, isError, refetch } = useUser(tenantId, person.user_id);
  const erase = useDeleteUserData(tenantId);
  const [confirm, setConfirm] = useState(false);
  const name = who(person.name, person.email);

  if (isLoading) return <div className="-mx-5"><Loading /></div>;
  if (isError || !data) {
    return <div className="-mx-5"><Problem onRetry={() => void refetch()}>This customer did not load.</Problem></div>;
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <h3 className={HEAD}>Bookings</h3>
        {data.bookings.length === 0 ? (
          <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">Has not booked yet.</p>
        ) : (
          <Section>
            <Rows>
              {data.bookings.map((b) => (
                <Row
                  key={b.booking_id}
                  title={when(b.slot)}
                  note={serviceOf(b.notes) || undefined}
                  meta={b.status === "confirmed" ? undefined : statusWord(b.status)}
                  muted={b.status !== "confirmed"}
                  onOpen={() => onNavigate("reservations", { booking: b.booking_id })}
                />
              ))}
            </Rows>
          </Section>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={HEAD}>Chats</h3>
        {data.sessions.length === 0 ? (
          <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">Has not written to you.</p>
        ) : (
          <Section>
            <Rows>
              {data.sessions.map((c) => (
                <Row
                  key={c.session_id}
                  title={c.preview ? plain(c.preview) : count(c.message_count, "message")}
                  note={happened(c.last_message_at)}
                  onOpen={() => onNavigate("conversations", { session: c.session_id })}
                />
              ))}
            </Rows>
          </Section>
        )}
      </div>

      <Btn kind="danger" className="mt-2 self-start px-2" disabled={erase.isPending} onClick={() => setConfirm(true)}>
        Delete everything about this customer
      </Btn>
      {erase.isError && (
        <p role="alert" className="m-0 text-[14px] leading-5">That did not delete. Check your connection and try again.</p>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete everything about {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Their bookings, including any still to come, and their chats are removed from your records.
              They are not told. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirm(false);
                erase.mutate(person.user_id, { onSuccess: onGone });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
