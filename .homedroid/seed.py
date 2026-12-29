"""The businesses a new phone starts with. start.sh runs this on every start;
a business that is already here is left alone, so what is changed on the phone
is kept.

The samples: Sanjeevani Acupressure Clinic, the sample business from the
laptop (showcase.json, with a made up phone number), and three more made up
shops in Kothrud, where the map opens (samples.json): a dental studio, a
salon and a thali restaurant. Each is marked as a sample on its card and
page, is live on the map, and takes real bookings from anyone trying plnt.
A phone that already had Sanjeevani from before there were samples has it
marked and put on the map once; after that it is left alone too.

Demos (demos.json): a sample of the page of a real business we show plnt to,
made of what its Google listing shows (photos, rating, hours) under the page
we wrote for it. It waits for a start that has the Places key, and is not
made again once the business itself has joined: its own page is the one.

Every sample belongs to the operators (PLNT_CLOUD_OPERATORS): the first owns
it and the others are on its people, so a booking just made shows in the
dashboard of whoever is showing plnt. An operator added later gets every
sample at the next start.

Listings: the real South Mumbai places in scripts/demo_seed.py, found on
Google Maps with the Places key. They are on the map as businesses that have
not joined: no Verified owner, no booking or chat in their name, and a line
that invites the owner to claim the page. A place Google does not find is left
out rather than shown with made up details.
"""
from __future__ import annotations

import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _operators() -> list[str]:
    """PLNT_CLOUD_OPERATORS in its own order: the first owns the samples."""
    return [e.strip().lower() for e in os.environ.get("PLNT_CLOUD_OPERATORS", "").split(",") if e.strip()]


def _add_sample(data: dict) -> None:
    """One sample, live on the map and taking bookings, for the first
    operator. Its `week` (an owner's opening hours) is what the page shows
    and what can be booked. A demo's `place_id` brings what Google shows of
    the real business, with the details given here over it."""
    from services import places
    from surface.admin import _load_meta, provision_tenant_record
    from surface.admin_v2 import AgentInstall, install_agent
    from surface.onboard import _place_taken
    from workflows.activities import profile_hours

    tid = data["tenant_id"]
    if _load_meta(tid):
        return
    operators = _operators()
    if not operators:
        print(f"seed: PLNT_CLOUD_OPERATORS is empty, so there is no one to give {tid} to")
        return
    owner = operators[0]
    business = dict(data["business"])
    if data.get("place_id"):
        if _place_taken(data["place_id"]):
            return
        found = places.details(data["place_id"])
        if found is None:
            print(f"seed: Google gave nothing for {tid}, so it waits for the next start")
            return
        business = {**found.seed(), **business}
    if data.get("week"):
        business["open_hours"] = data["week"]
        business["hours"] = profile_hours(data["week"])
    provision_tenant_record(tid, display_name=business["name"], extra={
        "owner_email": owner,
        "business": business,
        "page": data["page"],
        "faqs": data["faqs"],
        "verification": {"status": "verified", "method": "operator"},
        "published": True,
        "sample": True,
    })
    for slug, config in data["agents"].items():
        install_agent(tid, slug, AgentInstall(config=config))
    print(f"seed: the sample {tid} belongs to {owner}")


def showcase() -> None:
    from surface.admin import _load_meta, _save_meta

    data = json.loads((ROOT / ".homedroid" / "showcase.json").read_text())
    meta = _load_meta(data["tenant_id"])
    if meta is None:
        _add_sample(data)
    elif "sample" not in meta:
        # Added before there were samples: mark it and put it on the map, once.
        _save_meta(data["tenant_id"], {**meta, "sample": True, "published": True})
        print(f"seed: {data['tenant_id']} is now a sample, on the map")


def samples() -> None:
    for name in ("samples.json", "demos.json"):
        for data in json.loads((ROOT / ".homedroid" / name).read_text()):
            _add_sample(data)


def share() -> None:
    """Every operator can run every sample: the ones after the first are put
    on its people, also when they join PLNT_CLOUD_OPERATORS after it was made."""
    from surface.admin import _list_tenant_ids, _load_meta, _save_meta

    for tid in _list_tenant_ids():
        meta = _load_meta(tid) or {}
        if not meta.get("sample"):
            continue
        staff = list(meta.get("staff_emails") or [])
        new = [e for e in _operators() if e != meta.get("owner_email") and e not in staff]
        if new:
            _save_meta(tid, {**meta, "staff_emails": staff + new})
            print(f"seed: {', '.join(new)} can now run the sample {tid}")


def listings() -> None:
    from scripts.demo_seed import DEMOS, _resolve_business
    from services import places
    from surface.admin import _load_meta, provision_tenant_record

    if not places.is_enabled():
        print("seed: no Places key, so no listings")
        return
    for d in DEMOS:
        tid = d["tid"]
        if _load_meta(tid):
            continue
        biz = _resolve_business(d)
        if biz["place_id"].startswith("demo:"):
            continue
        provision_tenant_record(tid, display_name=biz["name"], extra={
            "business": biz, "published": True, "listing": True,
        })
        print(f"seed: listed {biz['name']}")


if __name__ == "__main__":
    showcase()
    samples()
    share()
    listings()
