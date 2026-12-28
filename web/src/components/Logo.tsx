/**
 * Logo — the plnt brand mark + wordmark.
 *
 * The mark is a map pin with a punched-out circular counter (evenodd fill, so
 * the hole shows the surface beneath and it reads on light OR dark chrome). It
 * ties the brand to what the product is: find a place on the map, talk to it,
 * book. One flat `iri-violet` fill → crisp at 16px, clean in print. Mirrored in
 * public/favicon.svg.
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

export function LogoMark({ size = 22, className, color = BRAND }: { size?: number; className?: string; color?: string }) {
  // viewBox 20×24 (pin is taller than wide) → keep the aspect ratio.
  const w = (size * 20) / 24;
  return (
    <svg
      width={w}
      height={size}
      viewBox="0 0 20 24"
      fill="none"
      role="img"
      aria-label="plnt"
      className={className}
    >
      <path
        fill={color}
        fillRule="evenodd"
        clipRule="evenodd"
        d="M10 1C5 1 1 4.8 1 9.5C1 15 7.5 21 9.2 22.6a1.1 1.1 0 0 0 1.6 0C12.5 21 19 15 19 9.5C19 4.8 15 1 10 1ZM10 6.1a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z"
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
            "font-bold tracking-[-0.045em] leading-none lowercase",
            tone === "light" ? "text-coal-50" : "text-ink-800",
          )}
          style={{ fontSize: size * 0.86 }}
        >
          plnt
        </span>
      )}
    </span>
  );
}
