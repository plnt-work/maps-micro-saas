/**
 * /:slug/poster: a sheet for the shop's counter or door. The name, a code a
 * phone camera opens the shop's page from, and the link written out for a
 * phone that cannot scan. It prints on one page, in the customer's language
 * chosen under it; the owner opens it from Your page.
 */
import { useParams } from "react-router-dom";
import { encode } from "uqr";

import { LogoMark } from "@/components/Logo";
import { useBack } from "@/features/map/hooks";
import { Ico } from "@/features/map/icons";
import { useStorefront } from "@/lib/queries/storefront";
import { pageLink, pageLinkWords } from "@/lib/tenant";

import { say, useLang } from "./lang";
import { LangPick } from "./ShopPage";

/** The code as one path of dark squares, so it prints sharp at any size. */
function Code({ text }: { text: string }) {
  const qr = encode(text, { ecc: "M", border: 2 });
  const d = qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg className="poster-code" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" role="img" aria-label={text}>
      <rect width={qr.size} height={qr.size} fill="#FFFFFF" />
      <path d={d} fill="#000000" />
    </svg>
  );
}

export default function Poster() {
  const { slug = "" } = useParams();
  const lang = useLang();
  const store = useStorefront(slug);
  const b = store.data?.business;
  const local = store.data?.page?.sign.name_local ?? "";
  const back = useBack();
  if (store.isPending) return <div className="p screen poster" aria-busy />;
  if (!b) return <div className="p screen poster"><p className="t-head">{say(lang, store.isError ? "notOnPlnt" : "pageFailed")}</p></div>;
  return (
    <div className="p screen poster">
      <button className="ibtn poster-close" type="button" aria-label={say(lang, "cancel")} onClick={() => back(`/${slug}`)}>
        <span className="close-dot"><Ico name="close" size={14} sw={2.8} /></span>
      </button>
      <article className="poster-sheet">
        <h1 className="poster-name">{b.name}</h1>
        {local && local !== b.name && <p className="poster-local">{local}</p>}
        <Code text={pageLink(slug)} />
        <p className="poster-say">{say(lang, store.data?.agents.some((a) => a.books) ? "posterScan" : "posterScanAsk")}</p>
        <p className="poster-link">{pageLinkWords(slug)}</p>
        <p className="poster-mark"><LogoMark size={16} color="currentColor" /> plnt</p>
      </article>
      <div className="poster-tools">
        <button className="btn primary" type="button" onClick={() => window.print()}>{say(lang, "posterPrint")}</button>
        <LangPick />
      </div>
    </div>
  );
}
