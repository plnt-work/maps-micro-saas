import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface Props {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

export default function PageHeader({ title, description, actions, className }: Props) {
  return (
    <div className={cn("flex items-start justify-between gap-4 mb-5", className)}>
      <div className="min-w-0">
        <h1 className="text-[22px] font-normal text-[color:var(--color-g-ink)] leading-tight">{title}</h1>
        {description && (
          <p className="mt-1.5 text-[13px] text-[color:var(--color-g-ink-2)]">{description}</p>
        )}
      </div>
      {actions && <div className="shrink-0 flex items-center gap-2">{actions}</div>}
    </div>
  );
}
