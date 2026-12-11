/**
 * The forms of the page editor: the sign, the buttons ("What people can
 * do"), one section, and the list of kinds a new section can be.
 *
 * They hold no state of their own. The editor keeps the draft, so it knows
 * when something is unsaved, and these draw it and report edits.
 */
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import type { ActionKind, PageRegistry, SectionKind } from "@/lib/api/page";

import { colourName } from "../rules";
import type { ActionType, PageAction, PageSign, SectionType } from "../types";
import { Btn, FieldInput, Fields, FOCUS, IconBtn, Labelled } from "./controls";

function FormHead({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex flex-col">
      <h2 className="m-0 text-[16px] leading-[22px] font-semibold tracking-normal">{title}</h2>
      <span className="text-[13px] leading-[18px] text-bp-ink-2">{note}</span>
    </div>
  );
}

/** Save and Discard, with whatever else the form offers on the right. */
export function SaveRow({
  dirty, saving, onSave, onDiscard, saveLabel = "Save changes", children,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  saveLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      <Btn kind="solid" className="flex-1" disabled={!dirty || saving} onClick={onSave}>
        {saving ? "Saving" : saveLabel}
      </Btn>
      <Btn disabled={!dirty || saving} onClick={onDiscard}>Discard</Btn>
      {children}
    </div>
  );
}

/* ───────────────────────────── the sign ───────────────────────────── */

export function SignForm({
  sign, nameLocal, colours, maxName, businessName, busy, onColour, onNameLocal,
}: {
  sign: PageSign;
  /** The draft of the name in the owner's script. */
  nameLocal: string;
  /** The colours to choose from; empty when the page's look shows no colour. */
  colours: Record<string, string>;
  maxName: number;
  businessName: string;
  busy: boolean;
  /** A colour applies as soon as it is picked. */
  onColour: (key: string) => void;
  onNameLocal: (v: string) => void;
}) {
  return (
    <>
      <FormHead title="Your name" note="The top of your page: your business name, as customers read it." />
      {Object.keys(colours).length > 0 && (
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <span className="text-[13px] leading-[18px] font-medium">Your colour</span>
          <span className="text-[13px] leading-[18px] text-bp-ink-2">{colourName(sign.colour)}</span>
        </div>
        <div className="flex flex-wrap gap-[7px]">
          {Object.entries(colours).map(([key, hex]) => (
            <button
              key={key}
              type="button"
              aria-label={colourName(key)}
              aria-pressed={key === sign.colour}
              disabled={busy}
              onClick={() => onColour(key)}
              className={cn(
                "size-11 rounded-[13px] border-2 bg-white p-[3px]",
                FOCUS,
                key === sign.colour ? "border-bp-ink" : "border-white",
              )}
            >
              <span className="block size-full rounded-lg" style={{ background: hex }} />
            </button>
          ))}
        </div>
      </div>
      )}
      <Labelled
        label="Name in your own script"
        hint={`Shown under "${businessName}". Leave it empty to show the one name.`}
      >
        <FieldInput
          spec={{ type: "text", label: "Name in your own script", max: maxName }}
          value={nameLocal}
          onChange={(v) => onNameLocal(String(v))}
        />
      </Labelled>
    </>
  );
}

/* ───────────────────────────── the buttons ────────────────────────── */

export function ActionsForm({
  kinds, value, maxLabel, maxActions, blocked, onChange,
}: {
  kinds: PageRegistry["actions"];
  value: PageAction[];
  maxLabel: number;
  maxActions: number;
  /** Why this business cannot show a button yet, or null. */
  blocked: (a: PageAction) => string | null;
  onChange: (next: PageAction[]) => void;
}) {
  const swap = (i: number, j: number) => {
    const next = value.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const fresh = (type: ActionType, kind: ActionKind): PageAction => {
    const blank = Object.fromEntries(
      Object.entries(kind.fields).map(([k, f]) => [k, f.type === "list" ? [] : f.type === "boolean" ? false : ""]),
    );
    return { type, label: kind.label, ...blank } as PageAction;
  };
  const addable = (Object.entries(kinds) as [ActionType, ActionKind][]).filter(
    ([type, kind]) => !(kind.once && value.some((a) => a.type === type)),
  );
  return (
    <>
      <FormHead
        title="What people can do"
        note="The buttons under your sign. The first one is the big button in your colour."
      />
      <ul className="m-0 flex list-none flex-col p-0">
        {value.map((a, i) => {
          const kind = kinds[a.type];
          const { type: _type, label, ...rest } = a;
          const why = blocked(a);
          return (
            <li key={i} className="flex flex-col gap-2 border-t border-bp-line py-3">
              <div className="flex items-center gap-0.5">
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="text-[15px] leading-5 font-semibold">{kind.name}</span>
                  {i === 0 && <span className="text-[13px] leading-[18px] text-bp-ink-2">Main button</span>}
                </span>
                <IconBtn label={`Move ${kind.name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}>
                  <ArrowUp className="size-[18px]" aria-hidden />
                </IconBtn>
                <IconBtn label={`Move ${kind.name} down`} disabled={i === value.length - 1} onClick={() => swap(i, i + 1)}>
                  <ArrowDown className="size-[18px]" aria-hidden />
                </IconBtn>
                <IconBtn
                  label={`Remove ${kind.name}`}
                  disabled={value.length === 1}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                >
                  <X className="size-[18px]" aria-hidden />
                </IconBtn>
              </div>
              <Labelled label="Button text">
                <FieldInput
                  spec={{ type: "text", label: "Button text", max: maxLabel }}
                  value={label}
                  onChange={(v) => onChange(value.map((b, j) => (j === i ? ({ ...b, label: String(v) } as PageAction) : b)))}
                  placeholder={kind.label}
                />
              </Labelled>
              <Fields
                fields={kind.fields}
                value={rest}
                onChange={(next) => onChange(value.map((b, j) => (j === i ? ({ type: a.type, label, ...next } as PageAction) : b)))}
              />
              {why && (
                <p className="m-0 text-[13px] leading-[18px] text-bp-ink-2">
                  Not on your page yet. {why}.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {addable.length > 0 && value.length < maxActions && (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] leading-[18px] font-medium">Add a button</span>
          <div className="flex flex-wrap gap-2">
            {addable.map(([type, kind]) => (
              <Btn key={type} onClick={() => onChange([...value, fresh(type, kind)])}>
                <Plus className="size-[18px]" aria-hidden />
                {kind.name}
              </Btn>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/* ───────────────────────────── one section ────────────────────────── */

export function SectionForm({
  kind, isNew, title, data, maxTitle, onTitle, onData, children,
}: {
  kind: SectionKind;
  isNew: boolean;
  title: string;
  data: Record<string, unknown>;
  maxTitle: number;
  onTitle: (v: string) => void;
  onData: (v: Record<string, unknown>) => void;
  /** Shown in place of fields for a kind that has none (where its content
   *  comes from). */
  children?: ReactNode;
}) {
  return (
    <>
      <FormHead title={isNew ? `New section: ${kind.name}` : kind.name} note={kind.purpose} />
      <Labelled label="Heading">
        <FieldInput
          spec={{ type: "text", label: "Heading", max: maxTitle }}
          value={title}
          onChange={(v) => onTitle(String(v))}
          placeholder={kind.title}
        />
      </Labelled>
      {Object.keys(kind.fields).length > 0 ? <Fields fields={kind.fields} value={data} onChange={onData} /> : children}
    </>
  );
}

/* ───────────────────────────── a new section ──────────────────────── */

export function KindPicker({
  kinds, taken, full, onPick,
}: {
  kinds: PageRegistry["sections"];
  /** Kinds the page already holds its one of. */
  taken: Set<SectionType>;
  /** The page holds as many sections as it can. */
  full: boolean;
  onPick: (type: SectionType) => void;
}) {
  return (
    <>
      <FormHead
        title="Add a section"
        note={full ? "Your page holds as many sections as it can. Remove one to add another." : "Pick what the new section holds."}
      />
      <ul className="m-0 flex list-none flex-col p-0">
        {(Object.entries(kinds) as [SectionType, SectionKind][]).map(([type, kind]) => {
          const used = taken.has(type);
          return (
            <li key={type} className="border-t border-bp-line">
              <button
                type="button"
                disabled={used || full}
                onClick={() => onPick(type)}
                className={cn(
                  "flex min-h-14 w-full flex-col justify-center bg-transparent px-0 py-2 text-left enabled:hover:bg-bp-ground/60 disabled:cursor-not-allowed disabled:opacity-50",
                  FOCUS,
                )}
              >
                <span className="text-[15px] leading-5 font-medium">{kind.name}</span>
                <span className="text-[13px] leading-[18px] text-bp-ink-2">
                  {used ? "Already on your page." : kind.purpose}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
