/**
 * The owner's side of the business page: read the page document with the list
 * of what a page may hold, and change it with operations (tenancy/page.py).
 *
 *   GET  /v1/admin/tenants/{tid}/page      → { page, registry }
 *   POST /v1/admin/tenants/{tid}/page/ops  { version, ops } → { page }
 *        409: the page changed since `version`; 422: a change was refused,
 *        `detail` says which one and why, in words for the owner.
 */
import type { ActionType, PageAction, PageDoc, SectionType } from "../../features/page/types";

export type FieldType = "text" | "longtext" | "url" | "phone" | "boolean" | "list";

export interface FieldSpec {
  type: FieldType;
  label: string;
  max?: number;
  required?: boolean;
  /** `list`: the fields of one row, what a row is called ("line") and what
   *  the button that adds one reads ("Add a line"). */
  item?: Record<string, FieldSpec>;
  each?: string;
  add?: string;
  /** `boolean`: the words for its two states. */
  on?: string;
  off?: string;
}

export interface SectionKind {
  /** What the editor calls this kind ("Price list"). */
  name: string;
  /** The heading a new one starts with ("Services"). */
  title: string;
  purpose: string;
  fields: Record<string, FieldSpec>;
  /** A page holds one of these at most. */
  once?: boolean;
}

export interface ActionKind {
  name: string;
  /** The button text a new one starts with; empty for a link. */
  label: string;
  purpose: string;
  fields: Record<string, FieldSpec>;
  once?: boolean;
}

export interface PageRegistry {
  sections: Record<SectionType, SectionKind>;
  actions: Record<ActionType, ActionKind>;
  /** Sign colour name → hex. */
  colours: Record<string, string>;
  limits: { sections: number; actions: number; title: number; action_label: number; name_local: number };
}

export interface PageResponse {
  page: PageDoc & { version: number };
  registry: PageRegistry;
}

export type PageOp =
  | { op: "set_sign"; colour?: string; name_local?: string }
  | { op: "set_actions"; actions: PageAction[] }
  | { op: "add_section"; type: SectionType; title?: string; data?: unknown; at?: number }
  | { op: "update_section"; id: string; title?: string; data?: unknown }
  | { op: "move_section"; id: string; to: number }
  | { op: "switch_section"; id: string; on: boolean }
  | { op: "remove_section"; id: string };

/** A refused or stale change. `message` is the server's own sentence. */
export class PageApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Who is asking is carried by the sign in cookie, never by a token in the page. */
function headers(): HeadersInit {
  return { "Content-Type": "application/json" };
}

async function fail(r: Response): Promise<never> {
  const body = await r.json().catch(() => null);
  const detail = body && typeof body.detail === "string" ? body.detail : `request failed (${r.status})`;
  throw new PageApiError(r.status, detail);
}

export async function getPage(tenantId: string): Promise<PageResponse> {
  const r = await fetch(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/page`, { headers: headers() });
  if (!r.ok) return fail(r);
  return r.json();
}

export async function postPageOps(
  tenantId: string,
  version: number,
  ops: PageOp[],
): Promise<PageDoc & { version: number }> {
  const r = await fetch(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/page/ops`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ version, ops }),
  });
  if (!r.ok) return fail(r);
  return (await r.json()).page;
}

/** A change the helper offers. Nothing is saved until it is sent through
 *  `postPageOps` with this `version`. */
export interface HelperProposal {
  /** The page version the operations were checked against. */
  version: number;
  ops: PageOp[];
  /** One plain line per operation, written by the server from the operations. */
  changes: string[];
}

export interface HelperReply {
  say: string;
  proposal: HelperProposal | null;
}

/** `POST /v1/admin/tenants/{tid}/page/helper`: ask for a change in the
 *  owner's own words. 503 (as a `PageApiError`) when the helper cannot answer. */
export async function askHelper(
  tenantId: string,
  message: string,
  history: { who: "owner" | "helper"; text: string }[],
): Promise<HelperReply> {
  const r = await fetch(`/v1/admin/tenants/${encodeURIComponent(tenantId)}/page/helper`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ message, history }),
  });
  if (!r.ok) return fail(r);
  return r.json();
}
