/**
 * A tapped shop's card, in the sheet over the map: name, its own script,
 * rating, kind and distance, open or closed, the round buttons, a photo,
 * today's free times and the way to its page. A shop not on plnt yet gets
 * the claim box instead of times (the Google Maps place card, as the design
 * has it).
 */
import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";

import type { AreaBusiness } from "@/lib/api/discovery";
import { seen } from "@/lib/api/storefront";
import { openParts } from "@/features/page/hours";
import { clockOf, given, say, useLang } from "@/features/page/lang";
import { directionsHref } from "@/features/page/rules";

import { DotButton, Ico } from "./icons";
import { IN_APP } from "./hooks";
import { areaOf, freeHead, isSaved, kindWords, shareLink, toggleSaved } from "./look";

interface Props {
  b: AreaBusiness;
  /** "450 m", or the area when the phone has not said where it is. */
  far: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export default function PlaceCard({ b, far, onClose, onToast }: Props) {
  const lang = useLang();
  const nav = useNavigate();
  const tid = b.tenant_id;
  const st = openParts(b.hours, new Date(), lang);
  const onPlnt = !b.listing;
  const [saved, setSaved] = useState(() => isSaved(tid));
  const ref = { id: tid, name: b.name, where: areaOf(b.address) };
  const go = { lat: b.lat, lng: b.lng, id: b.place_id, name: b.name, address: b.address };

  const save = () => {
    const on = toggleSaved(ref);
    setSaved(on);
    onToast(say(lang, on ? "savedOne" : "save"));
  };
  const share = async () => {
    if (await shareLink(b.name, `${window.location.origin}/${tid}`)) onToast(say(lang, "linkCopied"));
  };

  return (
    <div className="sheet-body card-body" style={{ padding: "2px 16px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", gap: 4, alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 className="t-title">{b.name}{b.sample && <span className="tag">{say(lang, "sampleShop")}</span>}</h2>
          {b.name_local && <p className="t-local" lang={lang === "en" ? undefined : lang}>{b.name_local}</p>}
          <p className="meta" style={{ marginTop: 4 }}>
            {b.rating != null && (
              <span className="star">{b.rating.toFixed(1)}<Ico name="star" size={13} fill /></span>
            )}
            {b.user_rating_count != null && <span>{say(lang, "nReviews", { n: b.user_rating_count })}</span>}
            <span>{[kindWords(b), far].filter(Boolean).join(", ")}</span>
          </p>
          {st && (
            <p className="t-sub" style={{ marginTop: 2 }}>
              <span className={st.open ? "open" : "closed"}>{st.word}</span> {st.rest}
            </p>
          )}
        </div>
        <div style={{ margin: "-6px -8px 0 0" }}><DotButton onClick={onClose} /></div>
      </div>

      <div className="acts">
        {onPlnt && b.books && (
          <Link className="act primary" to={`/${tid}/book`} state={IN_APP} onClick={() => seen(tid, "book")}>
            <span className="act-c"><Ico name="book" size={22} sw={1.9} /></span>
            {given(lang, b.kind === "restaurant" ? "Reserve" : "Book")}
          </Link>
        )}
        {b.phone && (
          <a className="act" href={`tel:${b.phone.replace(/\s/g, "")}`} onClick={() => seen(tid, "call")}>
            <span className="act-c"><Ico name="phone" size={21} sw={1.8} /></span>
            {given(lang, "Call")}
          </a>
        )}
        <a className="act" href={directionsHref(go)} target="_blank" rel="noreferrer" onClick={() => seen(tid, "directions")}>
          <span className="act-c"><Ico name="directions" size={21} sw={1.8} /></span>
          {given(lang, "Directions")}
        </a>
        {onPlnt && b.whatsapp ? (
          <a className="act" href={`https://wa.me/${b.whatsapp}`} target="_blank" rel="noreferrer" onClick={() => seen(tid, "whatsapp")}>
            <span className="act-c"><Ico name="whatsapp" size={21} sw={1.8} /></span>
            WhatsApp
          </a>
        ) : (
          <button className="act" type="button" aria-pressed={saved} onClick={save}>
            <span className="act-c"><Ico name="save" size={20} sw={1.9} fill={saved} /></span>
            {say(lang, saved ? "savedOne" : "save")}
          </button>
        )}
        <button className="act" type="button" onClick={() => void share()}>
          <span className="act-c"><Ico name="share" size={20} sw={1.9} /></span>
          {say(lang, "share")}
        </button>
      </div>

      {b.photo && (
        <div className="hscroll" aria-label={given(lang, "Photos")}>
          <span className="photo" style={{ width: 200, height: 96 }}><img src={b.photo} alt="" loading="lazy" /></span>
        </div>
      )}

      {onPlnt && (
        <>
          {b.books && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <p className="t-foot">{(b.free ?? []).length ? freeHead(lang, b) : say(lang, "noneLeftToday")}</p>
              {(b.free ?? []).length > 0 && (
                <div className="pills">
                  {(b.free ?? []).map((t) => (
                    <Link key={t} className="pill free" to={`/${tid}/book?time=${encodeURIComponent(t)}`} state={IN_APP} onClick={() => seen(tid, "book")}>
                      {clockOf(new Date(t))}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
          <button className="btn plain wide" type="button" onClick={() => nav(`/${tid}`, { state: IN_APP })} style={{ marginTop: "auto" }}>
            {say(lang, "seePage")}
          </button>
        </>
      )}

      {!onPlnt && (
        <div style={{ marginTop: "auto", borderRadius: 20, background: "var(--surface)", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
          <p className="t-sub" style={{ color: "var(--ink)" }}>{say(lang, "claimShop")}</p>
          <Link className="btn plain" to="/onboard" style={{ alignSelf: "flex-start", minHeight: 44 }}>{say(lang, "claimThisShop")}</Link>
        </div>
      )}
    </div>
  );
}
