/**
 * plnt brand mark + wordmark. The mark reuses the favicon glyph (a folded
 * "lightning" path in brand violet). Baseline component — the design pass
 * may refine spacing/weight, but keep the export shape stable.
 */
import { cn } from "@/lib/cn";

interface LogoProps {
  /** Icon height in px. Wordmark scales with it. */
  size?: number;
  /** Show the "plnt" wordmark next to the mark. */
  withWordmark?: boolean;
  className?: string;
}

export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={(size * 48) / 46}
      height={size}
      viewBox="0 0 48 46"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="currentColor"
        d="M25.946 44.938c-.664.845-2.021.375-2.021-.698V33.937a2.26 2.26 0 0 0-2.262-2.262H10.287c-.92 0-1.456-1.04-.92-1.788l7.48-10.471c1.07-1.497 0-3.578-1.842-3.578H1.237c-.92 0-1.456-1.04-.92-1.788L10.013.474c.214-.297.556-.474.92-.474h28.894c.92 0 1.456 1.04.92 1.788l-7.48 10.471c-1.07 1.498 0 3.579 1.842 3.579h11.377c.943 0 1.473 1.088.89 1.83L25.947 44.94z"
      />
    </svg>
  );
}

export default function Logo({ size = 24, withWordmark = true, className }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-iri-violet", className)}>
      <LogoMark size={size} />
      {withWordmark && (
        <span
          className="font-semibold tracking-tight text-ink-900"
          style={{ fontSize: size * 0.82 }}
        >
          plnt
        </span>
      )}
    </span>
  );
}
