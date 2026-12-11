/**
 * Your page: the owner's editor for their business page, on a screen of its
 * own so the page and its preview get the whole width.
 *
 * Which business comes from ?tenant=, else the first one this owner has. Who
 * may edit is the server's call: the editor's requests go through the same
 * owner gate as the rest of the dashboard.
 */
import { Link, useSearchParams } from "react-router-dom";

import PageEditor from "../features/page/editor/PageEditor";
import { useOnboardMe } from "../lib/queries/onboard";

export default function YourPage() {
  const [params] = useSearchParams();
  const meQ = useOnboardMe();
  const tenantId = params.get("tenant") || meQ.data?.tenants[0]?.tenant_id || null;

  if (!tenantId) {
    return (
      <div className="grid h-full place-items-center bg-white p-6 font-page text-[15px] leading-[22px] text-bp-ink-2">
        {meQ.isLoading ? (
          <p className="m-0">Loading.</p>
        ) : (
          <p className="m-0 text-center">
            Sign in and claim your business to shape its page.{" "}
            <Link to="/onboard" className="underline underline-offset-2">Sign in</Link>
          </p>
        )}
      </div>
    );
  }

  const back = new URLSearchParams({ tenant: tenantId });
  if (params.get("internal") === "true") back.set("internal", "true");
  return <PageEditor tenantId={tenantId} backHref={`/console?${back.toString()}`} />;
}
