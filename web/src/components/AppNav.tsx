/**
 * Global top navigation shell. Baseline component — the design pass owns its
 * styling/behavior; other surfaces just mount <AppNav /> and pass `right`.
 *
 * Keep the export shape stable: props `active`, `right`, `className`.
 */
import { Link } from "react-router-dom";

import Logo from "./Logo";
import { cn } from "@/lib/cn";

export interface AppNavProps {
  /** Which top-level surface is active, for nav highlighting. */
  active?: "atlas" | "console";
  /** Slot on the right (notifications, account, tenant pill, etc.). */
  right?: React.ReactNode;
  className?: string;
}

const LINKS: { key: "atlas" | "console"; label: string; to: string }[] = [
  { key: "atlas", label: "Chat", to: "/atlas" },
  { key: "console", label: "Dashboard", to: "/console" },
];

export default function AppNav({ active, right, className }: AppNavProps) {
  return (
    <header
      className={cn(
        "flex h-14 items-center justify-between gap-4 border-b border-paper-500 bg-paper-100/90 px-4 backdrop-blur",
        className,
      )}
    >
      <div className="flex items-center gap-6">
        <Link to="/atlas" aria-label="plnt home">
          <Logo size={22} />
        </Link>
        <nav className="flex items-center gap-1">
          {LINKS.map((l) => (
            <Link
              key={l.key}
              to={l.to}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                active === l.key
                  ? "bg-paper-300 text-ink-900"
                  : "text-ink-500 hover:bg-paper-200 hover:text-ink-900",
              )}
            >
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </header>
  );
}
