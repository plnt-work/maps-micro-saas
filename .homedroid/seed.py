"""The businesses a new phone starts with. start.sh runs this on every start;
a business that is already here is left alone, so what is changed on the phone
is kept.

The showcase: Sanjeevani Acupressure Clinic, the sample business from the
laptop (showcase.json, with a made up phone number). It belongs to the first
operator, so it is in their dashboard when they sign in. It is approved and
its page opens from its link; Go live puts it on the map.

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


def showcase() -> None:
    from surface.admin import _load_meta, provision_tenant_record
    from surface.admin_v2 import AgentInstall, install_agent

    data = json.loads((ROOT / ".homedroid" / "showcase.json").read_text())
    tid = data["tenant_id"]
    if _load_meta(tid):
        return
    owners = [e.strip().lower() for e in os.environ.get("PLNT_CLOUD_OPERATORS", "").split(",") if e.strip()]
    if not owners:
        print("seed: PLNT_CLOUD_OPERATORS is empty, so there is no one to give the showcase business to")
        return
    provision_tenant_record(tid, display_name=data["business"]["name"], extra={
        "owner_email": owners[0],
        "business": data["business"],
        "page": data["page"],
        "faqs": data["faqs"],
        "verification": {"status": "verified", "method": "operator"},
        "published": False,
    })
    for slug, config in data["agents"].items():
        install_agent(tid, slug, AgentInstall(config=config))
    print(f"seed: the showcase business {tid} belongs to {owners[0]}")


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
    listings()
