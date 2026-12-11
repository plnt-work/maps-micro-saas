/**
 * AppNav — the top bar of the customer side (the map and business pages).
 *
 * One quiet white bar: the brand on the left; on the right whatever the page
 * adds (a customer's bookings), the way into the owner's side, and the
 * signed-in account. The owner's dashboard has its own sidebar and does not
 * use this bar.
 */
import { Link, useLocation } from "react-router-dom";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import { pathTenant } from "@/lib/tenant";
import Logo from "./Logo";
import AccountMenu from "./AccountMenu";

interface Props {
  /** Right-aligned chrome the page adds. */
  children?: ReactNode;
  className?: string;
}

export default function AppNav({ children, className }: Props) {
  // An owner looking at their own page keeps their business when they cross over.
  const { search, pathname } = useLocation();
  const tenant = new URLSearchParams(search).get("tenant") ?? pathTenant(pathname);
  return (
    <header className={cn("relative z-30 flex h-14 flex-none items-center gap-3 border-b border-bp-line bg-white px-4 text-bp-ink", className)}>
      <Link
        to="/atlas"
        className="inline-flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-bp-ink"
        aria-label="plnt, go to the map"
      >
        <Logo size={20} />
      </Link>
      <div className="ml-auto flex items-center gap-2">
        {children}
        <Link
          to={tenant ? `/console?tenant=${encodeURIComponent(tenant)}` : "/console"}
          className="flex h-9 items-center rounded-[8px] px-2.5 outline-none hover:bg-bp-ground focus-visible:ring-2 focus-visible:ring-bp-ink"
        >
          <span className="font-page text-[14px] leading-5 text-bp-ink-2">For businesses</span>
        </Link>
        <AccountMenu />
      </div>
    </header>
  );
}
