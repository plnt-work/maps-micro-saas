import { useState } from "react";

import { cn } from "@/lib/cn";
import { pageLink, pageLinkWords } from "@/lib/tenant";
import { FOCUS } from "@/features/page/editor/controls";
import { LinkBtn } from "@/features/console/parts";

import { Step } from "./parts";

/**
 * The last step: the page exists. What is left is showing that the business
 * is the owner's, which is done on the dashboard (Business, On the map), so
 * that is where the main button goes. Until then the page opens for the
 * owner only.
 */
export function DoneStep({ tenantId }: { tenantId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Step
      title="Your page is ready"
      note="One thing is left before customers can open it: showing that the business is yours. It is the first thing on your dashboard and takes a minute."
    >
      <div className="flex h-11 min-w-0 items-center justify-between gap-1.5 rounded-[12px] bg-white pr-1 pl-3.5 ring-1 ring-bp-line">
        <span className="truncate text-[15px] leading-5">{pageLinkWords(tenantId)}</span>
        <button
          type="button"
          className={cn("flex h-10 flex-none items-center rounded-[10px] px-2.5", FOCUS)}
          onClick={() => {
            void navigator.clipboard?.writeText(pageLink(tenantId));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <span className="text-[14px] leading-5 font-semibold" aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkBtn kind="solid" href={`/console?tenant=${encodeURIComponent(tenantId)}&tab=settings`}>Open your dashboard</LinkBtn>
        <LinkBtn href={`/${encodeURIComponent(tenantId)}`}>See your page</LinkBtn>
      </div>
    </Step>
  );
}
