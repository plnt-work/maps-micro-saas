/**
 * Logo — the plnt brand mark + wordmark.
 *
 * The mark is a folded violet glyph (a stacked chevron that reads as a
 * downward "flow", echoing the discovery → book funnel). It is the same
 * path shipped in public/favicon.svg, minus the decorative gradient blobs
 * — one flat `iri-violet` fill so it stays crisp at 16px and prints clean.
 *
 * Usage:
 *   <Logo />               brand lockup (mark + "plnt") for nav
 *   <Logo wordmark={false} />   just the mark (favicons, tight chrome)
 *   <Logo tone="light" />  white wordmark for dark surfaces (console)
 */
import { cn } from "@/lib/cn";

const BRAND = "#863bff"; // iri-violet

interface Props {
  /** Show the "plnt" wordmark next to the mark. Default true. */
  wordmark?: boolean;
  /** Wordmark ink: "dark" for paper surfaces, "light" for coal. */
  tone?: "dark" | "light";
  /** Mark height in px (wordmark scales with it). Default 22. */
  size?: number;
  className?: string;
}

export function LogoMark({ size = 22, className }: { size?: number; className?: string }) {
  // viewBox 48×46 → keep the source aspect ratio.
  const w = (size * 48) / 46;
  return (
    <svg
      width={w}
      height={size}
      viewBox="0 0 48 46"
      fill="none"
      role="img"
      aria-label="plnt"
      className={className}
    >
      <path
        fill={BRAND}
        d="M25.946 44.938c-.664.845-2.021.375-2.021-.698V33.937a2.26 2.26 0 0 0-2.262-2.262H10.287c-.92 0-1.456-1.04-.92-1.788l7.48-10.471c1.07-1.497 0-3.578-1.842-3.578H1.237c-.92 0-1.456-1.04-.92-1.788L10.013.474c.214-.297.556-.474.92-.474h28.894c.92 0 1.456 1.04.92 1.788l-7.48 10.471c-1.07 1.498 0 3.579 1.842 3.579h11.377c.943 0 1.473 1.088.89 1.83L25.947 44.94z"
      />
    </svg>
  );
}

export default function Logo({
  wordmark = true,
  tone = "dark",
  size = 22,
  className,
}: Props) {
  return (
    <span className={cn("inline-flex items-center gap-2 select-none", className)}>
      <LogoMark size={size} />
      {wordmark && (
        <span
          className={cn(
            "font-semibold tracking-[-0.02em] leading-none",
            tone === "light" ? "text-coal-50" : "text-ink-800",
          )}
          style={{ fontSize: size * 0.82 }}
        >
          plnt
        </span>
      )}
    </span>
  );
}
