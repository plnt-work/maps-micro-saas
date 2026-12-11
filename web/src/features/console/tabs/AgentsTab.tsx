/**
 * Agents: the helpers that answer customers and take bookings for a business.
 *
 *   Working for you
 *     Clinic appointments                              (on)  >
 *     Books appointments and asks what the visit is for.
 *   You can add
 *     Table bookings                                  [ Add ]
 *
 * A switch turns one on or off at once. A row opens what it can be set up
 * with, drawn from the agent's own description of its settings, with the
 * same Save and Discard as the page editor. An agent that has settings is
 * set up before it is added, so it never starts taking bookings at hours
 * nobody chose.
 *
 * A business is offered the agents made for its kind (a clinic is not shown
 * table bookings); the rest are one press away.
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
import type { InstalledAgent, MarketplaceAgent } from "@/lib/api/admin-v2";
import {
  useBusiness, useInstallAgent, useInstalledAgents, useMarketplace, usePatchAgent, useUninstallAgent,
} from "@/lib/queries/admin";
import { AgentConfigForm } from "@/features/agents/AgentConfigForm";
import { fits, initFromSchema } from "@/features/agents/config-schema";
import { Btn, Switch } from "@/features/page/editor/controls";
import { SaveRow } from "@/features/page/editor/forms";

import PageHeader from "../PageHeader";
import { Empty, LinkBtn, Loading, Panel, Problem, Row, Rows, Section } from "../parts";
import { count, happened } from "../words";

type Config = Record<string, unknown>;

/** The agent whose panel is showing, with what has been typed into it. `add`
 *  marks one that is being set up and is not working yet. */
interface Open {
  slug: string;
  add: boolean;
  draft: Config;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const hasSettings = (m?: MarketplaceAgent) => !!m?.config_schema && Object.keys(m.config_schema).length > 0;
const books = (m?: MarketplaceAgent) => !!m?.tools.includes("create_booking");

export default function AgentsTab({ tenantId }: { tenantId: string }) {
  const installedQ = useInstalledAgents(tenantId);
  const marketQ = useMarketplace();
  const install = useInstallAgent(tenantId);
  const patch = usePatchAgent(tenantId);
  const uninstall = useUninstallAgent(tenantId);

  const kind = useBusiness(tenantId).data?.kind ?? "";
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showOthers, setShowOthers] = useState(false);

  const installed = installedQ.data?.agents ?? [];
  const catalog = marketQ.data?.agents ?? [];
  const bySlug = new Map(catalog.map((m) => [m.slug, m]));
  const working = new Set(installed.map((a) => a.slug));
  const notWorking = catalog.filter((m) => !working.has(m.slug));
  const others = notWorking.filter((m) => !fits(m, kind));
  const addable = showOthers ? notWorking : notWorking.filter((m) => fits(m, kind));

  const failed = () => setNotice("That did not save. Check your connection and try again.");
  const nameOf = (slug: string) => bySlug.get(slug)?.display_name ?? slug;

  const openAgent = installed.find((a) => a.slug === open?.slug);
  const openMarket = open ? bySlug.get(open.slug) : undefined;
  const dirty = !!open && !open.add && !!openAgent && !same(open.draft, openAgent.config ?? {});
  const busy = install.isPending || patch.isPending || uninstall.isPending;

  const add = (m: MarketplaceAgent) => {
    setNotice(null);
    if (hasSettings(m)) {
      setOpen({ slug: m.slug, add: true, draft: initFromSchema(m.config_schema) });
      return;
    }
    install.mutate({ slug: m.slug }, { onError: failed });
  };

  const save = () => {
    if (!open) return;
    setNotice(null);
    if (open.add) {
      install.mutate({ slug: open.slug, config: open.draft }, { onSuccess: () => setOpen(null), onError: failed });
    } else {
      patch.mutate(
        { slug: open.slug, body: { config: open.draft } },
        { onSuccess: (saved) => setOpen({ slug: open.slug, add: false, draft: saved.config ?? {} }), onError: failed },
      );
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Agents" description="They answer customers and take bookings on your page, at any hour." />

      {notice && !open && (
        <p role="alert" className="m-0 rounded-[12px] border border-bp-line bg-[#FDF3E7] px-5 py-3 text-[14px] leading-5">{notice}</p>
      )}

      <Section title="Working for you" note="Switch one off to stop it answering. Open one to set it up.">
        {installedQ.isLoading || marketQ.isLoading ? (
          <Loading />
        ) : installedQ.isError ? (
          <Problem onRetry={() => void installedQ.refetch()}>Your agents did not load.</Problem>
        ) : installed.length === 0 ? (
          <Empty>No agent is working for you yet. Add one below and it starts answering on your page.</Empty>
        ) : (
          <Rows>
            {installed.map((a) => (
              <Row
                key={a.slug}
                title={nameOf(a.slug)}
                note={a.enabled ? bySlug.get(a.slug)?.description : "Switched off. It is not answering customers."}
                wrap
                muted={!a.enabled}
                active={open?.slug === a.slug}
                onOpen={() => {
                  setNotice(null);
                  setOpen({ slug: a.slug, add: false, draft: structuredClone(a.config ?? {}) });
                }}
                trailing={
                  <Switch
                    on={a.enabled}
                    label={`${nameOf(a.slug)} is working`}
                    disabled={busy}
                    onChange={(enabled) => {
                      setNotice(null);
                      patch.mutate({ slug: a.slug, body: { enabled } }, { onError: failed });
                    }}
                  />
                }
              />
            ))}
          </Rows>
        )}
      </Section>

      {notWorking.length > 0 && (
        <Section
          title="You can add"
          action={others.length > 0 && (
            <Btn className="h-9 flex-none px-3" onClick={() => setShowOthers(!showOthers)}>
              {showOthers ? "Only ones for your kind of business" : "Show all agents"}
            </Btn>
          )}
        >
          {addable.length === 0 && <Empty>Every agent made for your kind of business is already working for you.</Empty>}
          <Rows>
            {addable.map((m) => (
              <Row
                key={m.slug}
                title={m.display_name}
                note={m.description}
                wrap
                muted={m.available === false}
                trailing={
                  m.available === false ? (
                    <span className="pr-2 text-[14px] leading-5 text-bp-ink-2">Coming soon</span>
                  ) : (
                    <Btn disabled={busy} onClick={() => add(m)} aria-label={`Add ${m.display_name}`}>Add</Btn>
                  )
                }
              />
            ))}
          </Rows>
        </Section>
      )}

      <Panel
        open={!!open}
        onClose={() => {
          if (dirty) {
            setNotice("Save or discard your changes first.");
            return;
          }
          setNotice(null);
          setOpen(null);
        }}
        title={open ? nameOf(open.slug) : ""}
        note={open?.add ? "Set it up, then add it" : openAgent && !openAgent.enabled ? "Switched off" : undefined}
      >
        {open && (
          <>
            {notice && <p role="alert" className="m-0 rounded-[10px] bg-[#FDF3E7] px-3.5 py-2.5 text-[14px] leading-5">{notice}</p>}
            {openMarket && <p className="m-0 text-[15px] leading-[22px] text-bp-ink-2">{openMarket.description}</p>}

            {hasSettings(openMarket) ? (
              <AgentConfigForm
                schema={openMarket!.config_schema!}
                value={open.draft}
                onChange={(draft) => setOpen({ ...open, draft })}
              />
            ) : (
              <p className="m-0 text-[15px] leading-[22px]">
                There is nothing to set up.{" "}
                {books(openMarket)
                  ? "It offers times inside the opening hours on your profile."
                  : "It answers from your profile and the common questions on your page."}
              </p>
            )}

            {open.add ? (
              <SaveRow dirty saving={busy} onSave={save} onDiscard={() => setOpen(null)} saveLabel="Add this agent" />
            ) : (
              <>
                {hasSettings(openMarket) && (
                  <SaveRow
                    dirty={dirty}
                    saving={busy}
                    onSave={save}
                    onDiscard={() => {
                      setNotice(null);
                      setOpen({ ...open, draft: structuredClone(openAgent?.config ?? {}) });
                    }}
                  />
                )}
                {openAgent && <p className="m-0 text-[13px] leading-[18px] text-bp-ink-2">{used(openAgent)}</p>}
                <div className="flex flex-wrap gap-2">
                  <LinkBtn href={`/atlas?tenant=${encodeURIComponent(tenantId)}&agent=${encodeURIComponent(open.slug)}`} external>
                    Try it as a customer
                  </LinkBtn>
                  <Btn kind="danger" className="px-2" disabled={busy} onClick={() => setConfirmRemove(true)}>
                    Remove this agent
                  </Btn>
                </div>
              </>
            )}
          </>
        )}
      </Panel>

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {open ? nameOf(open.slug) : "this agent"}?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops answering customers and what you set it up with is deleted.
              {books(openMarket) && " If it is your only booking agent, the Book button leaves your page."}
              {" "}You can add it again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!open) return;
                setConfirmRemove(false);
                uninstall.mutate(open.slug, { onSuccess: () => setOpen(null), onError: failed });
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** "Used in 3 chats, last Today, 5:18 PM." */
function used(a: InstalledAgent): string {
  if (!a.conversation_count || !a.last_used_at) return "No customer has used it yet.";
  return `Used in ${count(a.conversation_count, "chat")}, last ${happened(a.last_used_at)}.`;
}
