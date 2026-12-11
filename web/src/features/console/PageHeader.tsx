import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface Props {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

/** The top of every dashboard page: what it is, in one line, and at most one
 *  thing to do. The heading is set the way the page editor sets "Your page".
 *  It runs edge to edge over the page's padding (ConsoleShell). */
export default function PageHeader({ title, description, actions, className }: Props) {
  return (
    <div
      className={cn(
        "-mx-8 -mt-8 mb-2 flex items-start justify-between gap-4 border-b border-bp-line px-8 py-6",
        "max-md:-mx-4 max-md:-mt-4 max-md:px-4 max-md:py-4",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="m-0 text-[22px] leading-7 font-bold tracking-normal text-bp-ink [font-stretch:90%]">{title}</h1>
        {description && <p className="m-0 mt-1 text-[15px] leading-[22px] text-bp-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
