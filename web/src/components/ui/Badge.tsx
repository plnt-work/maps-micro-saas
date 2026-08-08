import type { HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/cn";

// Material tonal chips: a soft tint background with saturated text. The
// tokens (sage/amber/rust/sky, paper/ink, coal) resolve to Google status
// hues inside `.theme-console` and to the warm paper palette on Atlas — but
// Badge is console-only, so it always reads Google here.
const badgeStyles = cva(
  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-paper-200 text-ink-500",
        ok: "bg-sage/12 text-sage",
        warn: "bg-amber/12 text-amber",
        danger: "bg-rust/12 text-rust",
        info: "bg-sky/12 text-sky",
        coal: "bg-paper-200 text-ink-500",
      },
      size: {
        sm: "text-[10px] px-1.5",
        md: "text-[11px]",
      },
    },
    defaultVariants: { tone: "neutral", size: "md" },
  },
);

interface Props extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeStyles> {}

export function Badge({ tone, size, className, ...props }: Props) {
  return <span className={cn(badgeStyles({ tone, size }), className)} {...props} />;
}
