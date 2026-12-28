/**
 * The business page document, as tenancy/page.py serves it. One shape for the
 * customer's page (`GET /v1/tenants/{tid}/storefront` → `page`, only the
 * sections switched on) and the owner's editor (`GET /v1/admin/tenants/{tid}/page`,
 * every section, with `version`).
 */

export interface PageSign {
  /** One of the fixed sign colours, by name. */
  colour: string;
  hex: string;
  /** The business name in the owner's own script; may be empty. */
  name_local: string;
}

export interface BookQuestion {
  label: string;
  /** Answers to tap, with commas between ("Under 12, 12 to 40"); may be empty. */
  choices?: string;
  required: boolean;
}

export type PageAction =
  | { type: "book"; label: string; questions: BookQuestion[] }
  | { type: "ask" | "call" | "directions"; label: string }
  | { type: "whatsapp"; label: string; number: string }
  | { type: "link"; label: string; url: string };

export type ActionType = PageAction["type"];

/** `fee`: whole rupees a customer pays online to book it, "" for none. */
export interface ServiceItem { name: string; note: string; price: string; fee?: string }
export interface QuestionItem { q: string; a: string }
export interface LinkItem { label: string; note: string; url: string }

interface SectionBase { id: string; title: string; on: boolean }

export type PageSection = SectionBase & (
  | { type: "services"; data: { items: ServiceItem[] } }
  | { type: "questions"; data: { items: QuestionItem[] } }
  | { type: "links"; data: { items: LinkItem[] } }
  | { type: "text"; data: { body: string; name?: string; line?: string } }
  | { type: "photos" | "hours"; data: Record<string, never> }
);

export type SectionType = PageSection["type"];

export interface PageDoc {
  /** Present for the owner; the customer's copy does not carry it. */
  version?: number;
  sign: PageSign;
  /** In order. The first one the business can serve is its main button. */
  actions: PageAction[];
  sections: PageSection[];
}
