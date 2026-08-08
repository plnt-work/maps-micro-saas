import type { ReactNode } from "react";
import { type LucideProps } from "lucide-react";

import { cn } from "@/lib/cn";

interface Props {
  icon?: React.ComponentType<LucideProps>;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: IconCmp, title, description, action, className }: Props) {
  return (
    <div className={cn("flex flex-col items-center justify-center text-center px-8 py-16 gap-3", className)}>
      {IconCmp && (
        <div className="size-12 rounded-full bg-[color:var(--color-g-canvas-2)] text-[color:var(--color-g-ink-2)] grid place-items-center">
          <IconCmp className="size-5" />
        </div>
      )}
      <div>
        <h3 className="text-sm font-medium text-[color:var(--color-g-ink)]">{title}</h3>
        {description && (
          <p className="mt-1 text-xs text-[color:var(--color-g-ink-2)] max-w-[320px]">{description}</p>
        )}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
