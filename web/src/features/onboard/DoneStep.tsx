import { useState } from "react";
import { Link } from "react-router-dom";

import { pageLink, pageLinkWords } from "@/lib/tenant";

import { Step } from "./parts";

/**
 * The last screen: the page exists. What is left is showing that the
 * business is the owner's, which is the first thing on the owner's Today
 * screen, so that is where the main button goes. Until then the page opens
 * for the owner only.
 */
export function DoneStep({ tenantId }: { tenantId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Step
      title="Your page is ready"
      note="One thing is left before customers can open it: showing that the business is yours. It is the first thing on your dashboard and takes a minute."
    >
      <div className="group">
        <div className="line" style={{ gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pageLinkWords(tenantId)}</span>
          <button className="d-link" type="button" style={{ fontSize: 15 }} aria-live="polite"
            onClick={() => {
              void navigator.clipboard?.writeText(pageLink(tenantId));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}>
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <Link className="btn primary" to={`/business?tenant=${encodeURIComponent(tenantId)}`}>Open your dashboard</Link>
        <Link className="btn plain" to={`/${encodeURIComponent(tenantId)}`}>See your page</Link>
      </div>
    </Step>
  );
}
