"""The business page: what a customer sees for one business, kept as data.

One document per tenant, stored under `page` in tenant.json beside `business`
and `faqs`:

    {"version": 3,
     "sign": {"colour": "bottle-green", "name_local": "..."},
     "actions": [{"type": "book", "label": "Book an appointment",
                  "questions": [{"label": "Age", "required": true}]},
                 {"type": "ask", "label": "Ask"}, {"type": "call", "label": "Call"}],
     "sections": [{"id": "s1a2b3", "type": "services", "title": "Treatments",
                   "on": true, "data": {"items": [{"name": ..., "price": ...}]}}]}

The first action a business can serve is its main button. A tenant with no
stored page gets a default built from its profile, so every business has a
page before its owner touches anything.

Everything that changes a page goes through `apply_ops`: the owner's editor
sends operations directly and the chat helper proposes the same operations.
`SECTION_TYPES` and `ACTION_TYPES` are the one list of what a page may hold;
they check every write and are served to the web to draw the editor's forms.
"""
from __future__ import annotations

import copy
import re
import secrets
from typing import Any, Callable
from urllib.parse import urlsplit


class PageError(ValueError):
    """A change the page cannot take. The message is written for the owner."""


class PageStale(PageError):
    """The page was changed by someone else after these changes were made."""


# The sign colours. Each one carries white text at a readable contrast, which
# is why an owner picks from this set instead of typing any colour.
SIGN_COLOURS = {
    "bottle-green": "#1E6B45",
    "sindoor-red": "#A8261C",
    "royal-blue": "#1F47A8",
    "jamun-purple": "#5B2A86",
    "rani-pink": "#B5174F",
    "kesar-orange": "#B8500A",
    "slate": "#22262B",
}

MAX_SECTIONS = 12
MAX_ACTIONS = 7

_TITLE = {"type": "text", "label": "Heading", "max": 40}
_ACTION_LABEL = {"type": "text", "label": "Button text", "max": 28}
_NAME_LOCAL = {"type": "text", "label": "Name in your own script", "max": 80}

# type -> its name in the editor, default heading, what it is for (shown to
# the owner and given to the helper), and the fields of its `data`. `once`: a
# page holds one at most.
# `store`: the items live under that key of the tenant record, not in the page,
# because something else reads them too. A list field also says what one row
# is called (`each`) and what its add button reads (`add`).
SECTION_TYPES: dict[str, dict[str, Any]] = {
    "services": {
        "name": "Price list",
        "title": "Services",
        "purpose": "What you offer. Each line can carry a short note, a price, and a booking "
                   "fee in rupees that a customer pays online to book it.",
        "fields": {"items": {"type": "list", "label": "Lines", "each": "line", "add": "Add a line",
                             "max": 40, "item": {
            "name": {"type": "text", "label": "Name", "max": 80, "required": True},
            "note": {"type": "text", "label": "Note", "max": 120},
            "price": {"type": "text", "label": "Price", "max": 20},
            "fee": {"type": "amount", "label": "Booking fee", "max": 12},
        }}},
    },
    "photos": {
        "name": "Photos",
        "title": "Photos",
        "purpose": "Your own photos, then the ones on your Google Maps listing.",
        "once": True,
        "fields": {},
    },
    "questions": {
        "name": "Common questions",
        "title": "Common questions",
        "purpose": "Questions customers ask often, with your answers. "
                   "Your chat agent answers from the same list.",
        "once": True,
        "store": "faqs",
        "fields": {"items": {"type": "list", "label": "Questions", "each": "question",
                             "add": "Add a question", "max": 30, "item": {
            "q": {"type": "text", "label": "Question", "max": 140, "required": True},
            "a": {"type": "longtext", "label": "Answer", "max": 1000, "required": True},
        }}},
    },
    "hours": {
        "name": "Hours and location",
        "title": "Hours and location",
        "purpose": "Your opening hours, address and directions, from your business profile.",
        "once": True,
        "fields": {},
    },
    "links": {
        "name": "Links",
        "title": "Links",
        "purpose": "Links to anything else: Instagram, a menu, a form, a price list.",
        "fields": {"items": {"type": "list", "label": "Links", "each": "link", "add": "Add a link",
                             "max": 12, "item": {
            "label": {"type": "text", "label": "Name", "max": 40, "required": True},
            "note": {"type": "text", "label": "Note", "max": 80},
            "url": {"type": "url", "label": "Link", "max": 400, "required": True},
        }}},
    },
    "text": {
        "name": "Text",
        "title": "About",
        "purpose": "A few lines in your own words.",
        "fields": {
            "name": {"type": "text", "label": "Who you are, if a person greets people here", "max": 60},
            "line": {"type": "text", "label": "Line under the name", "max": 80},
            "body": {"type": "longtext", "label": "Text", "max": 1200, "required": True},
        },
    },
}

# type -> its name in the editor, default button text, what it does, and its
# own fields.
ACTION_TYPES: dict[str, dict[str, Any]] = {
    "book": {
        "name": "Book",
        "label": "Book an appointment",
        "purpose": "Opens booking. Works once a booking agent is installed.",
        "once": True,
        "fields": {"questions": {"type": "list", "label": "Questions before booking", "each": "question",
                                 "add": "Add a question", "max": 6, "item": {
            "label": {"type": "text", "label": "Question", "max": 60, "required": True},
            "choices": {"type": "text", "label": "Answers to tap, with commas between",
                        "max": 160},
            "required": {"type": "boolean", "label": "Must be answered",
                         "on": "Required", "off": "Optional"},
        }}},
    },
    "ask": {
        "name": "Ask",
        "label": "Ask",
        "purpose": "Opens a chat with your agent. Works once an agent is installed.",
        "once": True,
        "fields": {},
    },
    "call": {
        "name": "Call",
        "label": "Call",
        "purpose": "Calls the phone number on your business profile.",
        "once": True,
        "fields": {},
    },
    "directions": {
        "name": "Directions",
        "label": "Directions",
        "purpose": "Opens directions to your map location.",
        "once": True,
        "fields": {},
    },
    "whatsapp": {
        "name": "WhatsApp",
        "label": "WhatsApp",
        "purpose": "Opens a WhatsApp chat with your number.",
        "once": True,
        "fields": {"number": {"type": "phone", "label": "WhatsApp number with country code",
                              "max": 20, "required": True}},
    },
    "link": {
        "name": "Link",
        "label": "",
        "purpose": "Opens any link you choose.",
        "fields": {"url": {"type": "url", "label": "Link", "max": 400, "required": True}},
    },
}

# The kind of business, from words in its category, with the sign colour and
# the main button wording a new page starts with. First match wins; the owner
# can change the colour and the wording.
_BY_CATEGORY = (
    ("restaurant", ("restaurant", "cafe", "café", "food", "dining", "bar", "bistro", "bhojanalay"),
     "sindoor-red", "Reserve a table"),
    ("clinic", ("clinic", "doctor", "hospital", "dental", "dentist", "medical", "health", "physio",
                "acupressure", "acupuncture"), "bottle-green", "Book an appointment"),
    ("salon", ("salon", "spa", "barber", "beauty", "parlour", "parlor"), "rani-pink", "Book an appointment"),
    ("gym", ("gym", "fitness", "yoga"), "kesar-orange", "Book a session"),
    ("shop", ("store", "shop", "kirana", "grocery", "pharmacy", "chemist", "mart"),
     "royal-blue", "Book an appointment"),
)


def _by_category(meta: dict[str, Any]) -> tuple[str, str, str]:
    """(kind, sign colour, Book button wording) for a business's category."""
    biz = meta.get("business") if isinstance(meta.get("business"), dict) else {}
    category = str(biz.get("category") or "").lower()
    for kind, words, colour, label in _BY_CATEGORY:
        if any(w in category for w in words):
            return kind, colour, label
    return "", "slate", ACTION_TYPES["book"]["label"]


def kind_of(meta: dict[str, Any]) -> str:
    """restaurant, clinic, salon, gym or shop; empty when the category says
    none of them. The dashboard offers a business the agents made for its kind."""
    return _by_category(meta)[0]


def registry() -> dict[str, Any]:
    """Everything the editor needs to draw its forms, and the helper its tools."""
    return {
        "sections": SECTION_TYPES,
        "actions": ACTION_TYPES,
        "colours": SIGN_COLOURS,
        "limits": {"sections": MAX_SECTIONS, "actions": MAX_ACTIONS,
                   "title": _TITLE["max"], "action_label": _ACTION_LABEL["max"],
                   "name_local": _NAME_LOCAL["max"]},
    }


def _default(meta: dict[str, Any]) -> dict[str, Any]:
    """The page a business has before its owner edits it. Section ids are fixed
    words so a change made against the default still finds its section."""
    _kind, colour, book = _by_category(meta)
    return {
        "version": 0,
        "sign": {"colour": colour, "name_local": ""},
        "actions": [
            {"type": "book", "label": book, "questions": []},
            {"type": "ask", "label": "Ask"},
            {"type": "call", "label": "Call"},
            {"type": "directions", "label": "Directions"},
        ],
        "sections": [
            {"id": t, "type": t, "title": SECTION_TYPES[t]["title"], "on": True, "data": {}}
            for t in ("photos", "questions", "hours")
        ],
    }


def view(meta: dict[str, Any]) -> dict[str, Any]:
    """The page as its editor reads it: the stored page (or the default), each
    section's data filled in from where it lives, and the sign colour's hex."""
    stored = meta.get("page")
    page = copy.deepcopy(stored) if isinstance(stored, dict) else _default(meta)
    # A section type this build does not know (a page saved by a newer one)
    # is left out so the rest of the page still loads.
    page["sections"] = [s for s in page["sections"] if s.get("type") in SECTION_TYPES]
    for s in page["sections"]:
        store = SECTION_TYPES[s["type"]].get("store")
        if store:
            items = meta.get(store)
            s["data"] = {"items": items if isinstance(items, list) else []}
    page["sign"]["hex"] = SIGN_COLOURS.get(page["sign"].get("colour"), SIGN_COLOURS["slate"])
    return page


def public(meta: dict[str, Any]) -> dict[str, Any]:
    """The page as a customer reads it: only the sections switched on."""
    page = view(meta)
    return {
        "sign": page["sign"],
        "actions": page["actions"],
        "sections": [s for s in page["sections"] if s.get("on")],
    }


# ─────────────────────────────────────────────────────────── cleaning input


def _clean_text(v: Any, spec: dict[str, Any], where: str) -> str:
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise PageError(f"{where} must be text")
    # One line fields lose stray line breaks; long text keeps its own.
    v = v.strip() if spec["type"] == "longtext" else " ".join(v.split())
    if len(v) > spec["max"]:
        raise PageError(f"{where} is longer than {spec['max']} characters")
    return v


def _clean_url(v: Any, spec: dict[str, Any], where: str) -> str:
    v = _clean_text(v, spec, where)
    if not v:
        return v
    if "://" not in v and not v.startswith(("mailto:", "tel:")):
        v = "https://" + v  # "instagram.com/shop" is what owners type
    parts = urlsplit(v)
    web = parts.scheme in ("http", "https") and "." in parts.netloc
    other = parts.scheme in ("mailto", "tel") and bool(parts.path)
    if not (web or other):
        raise PageError(f"{where} must be a web link, for example https://example.com")
    return v


def _clean_phone(v: Any, spec: dict[str, Any], where: str) -> str:
    digits = re.sub(r"[\s()+-]", "", _clean_text(v, spec, where))
    if digits and not re.fullmatch(r"\d{11,15}", digits):
        raise PageError(f"{where} needs the country code and digits only, for example 919876543210")
    return digits


_FEE_MAX = 100_000  # rupees


def _clean_amount(v: Any, spec: dict[str, Any], where: str) -> str:
    """Whole rupees as digits ("1200"), "" for none. "₹1,200" and "Rs 200"
    are what owners type."""
    if isinstance(v, int) and not isinstance(v, bool):
        v = str(v)
    text = re.sub(r"[\s,]", "", _clean_text(v, spec, where))
    text = re.sub(r"(?i)^(₹|rs\.?|inr)", "", text)
    if not text or re.fullmatch(r"0+", text):
        return ""
    if not re.fullmatch(r"\d+", text) or int(text) > _FEE_MAX:
        raise PageError(f"{where} must be an amount in rupees, for example 200")
    return str(int(text))


def _clean_bool(v: Any, spec: dict[str, Any], where: str) -> bool:
    if v is None:
        return False
    if not isinstance(v, bool):
        raise PageError(f"{where} must be yes or no")
    return v


def _clean_list(v: Any, spec: dict[str, Any], where: str) -> list[dict[str, Any]]:
    if v is None:
        v = []
    if not isinstance(v, list):
        raise PageError(f"{where} must be a list")
    if len(v) > spec["max"]:
        raise PageError(f"{where} can hold {spec['max']} at most")
    return [_clean_fields(item, spec["item"], f"{where}, row {i + 1}") for i, item in enumerate(v)]


_CLEAN: dict[str, Callable[[Any, dict[str, Any], str], Any]] = {
    "text": _clean_text, "longtext": _clean_text, "url": _clean_url,
    "phone": _clean_phone, "boolean": _clean_bool, "list": _clean_list, "amount": _clean_amount,
}


def _clean_fields(data: Any, fields: dict[str, Any], where: str) -> dict[str, Any]:
    """`data` checked against a type's fields. A field the type does not have
    is refused, not dropped, so a wrong change is reported, not half applied."""
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise PageError(f"{where} must be a set of fields")
    extra = sorted(set(data) - set(fields))
    if extra:
        raise PageError(f"{where} has no field {extra[0]!r}")
    out: dict[str, Any] = {}
    for key, spec in fields.items():
        label = f"{where}: {spec['label']}"
        value = _CLEAN[spec["type"]](data.get(key), spec, label)
        if spec.get("required") and value in ("", None):
            raise PageError(f"{label} is needed")
        out[key] = value
    return out


# ─────────────────────────────────────────────────────────── operations


def _section(page: dict[str, Any], sid: Any) -> dict[str, Any]:
    for s in page["sections"]:
        if s["id"] == sid:
            return s
    raise PageError(f"the page has no section {sid!r}")


def _set_data(meta: dict[str, Any], section: dict[str, Any], data: Any) -> None:
    kind = SECTION_TYPES[section["type"]]
    clean = _clean_fields(data, kind["fields"], section["title"])
    if kind.get("store"):
        meta[kind["store"]] = clean.get("items", [])
    else:
        section["data"] = clean


def _title(v: Any) -> str:
    title = _clean_text(v, _TITLE, "The heading")
    if not title:
        raise PageError("a section needs a heading")
    return title


def _set_sign(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    if "colour" in op:
        if op["colour"] not in SIGN_COLOURS:
            raise PageError(f"{op['colour']!r} is not one of the sign colours")
        page["sign"]["colour"] = op["colour"]
    if "name_local" in op:
        page["sign"]["name_local"] = _clean_text(op["name_local"], _NAME_LOCAL, _NAME_LOCAL["label"])


def _set_actions(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    actions = op.get("actions")
    if not isinstance(actions, list) or not actions:
        raise PageError("a page needs at least one button")
    if len(actions) > MAX_ACTIONS:
        raise PageError(f"a page can hold {MAX_ACTIONS} buttons at most")
    out: list[dict[str, Any]] = []
    for i, a in enumerate(actions):
        kind = ACTION_TYPES.get(a.get("type")) if isinstance(a, dict) else None
        if kind is None:
            raise PageError(f"button {i + 1} is not a kind of button a page has")
        if kind.get("once") and any(b["type"] == a["type"] for b in out):
            raise PageError(f"a page holds one {kind['name']} button")
        label = _clean_text(a.get("label") or kind["label"], _ACTION_LABEL, f"Button {i + 1} text")
        if not label:
            raise PageError(f"button {i + 1} needs its text")
        rest = {k: v for k, v in a.items() if k not in ("type", "label")}
        out.append({"type": a["type"], "label": label, **_clean_fields(rest, kind["fields"], label)})
    page["actions"] = out


def _add_section(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    kind = SECTION_TYPES.get(op.get("type"))
    if kind is None:
        raise PageError(f"{op.get('type')!r} is not a kind of section a page has")
    if len(page["sections"]) >= MAX_SECTIONS:
        raise PageError(f"a page can hold {MAX_SECTIONS} sections at most")
    if kind.get("once") and any(s["type"] == op["type"] for s in page["sections"]):
        raise PageError(f"the page already has {kind['title']}")
    section = {"id": "s" + secrets.token_hex(3), "type": op["type"],
               "title": _title(op.get("title") or kind["title"]), "on": True, "data": {}}
    # A stored kind keeps what it already has unless this change brings data.
    if "data" in op or not kind.get("store"):
        _set_data(meta, section, op.get("data"))
    at = op.get("at", len(page["sections"]))
    if not isinstance(at, int) or isinstance(at, bool) or not 0 <= at <= len(page["sections"]):
        raise PageError("that place is not on the page")
    page["sections"].insert(at, section)


def _update_section(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    """A field the change leaves out, or gives as nothing, stays as it is: a
    change to one field must not empty the others (the questions most of all,
    which the chat answers from)."""
    section = _section(page, op.get("id"))
    if "title" in op:
        section["title"] = _title(op["title"])
    if "data" in op:
        data = op["data"]
        if isinstance(data, dict):
            kind = SECTION_TYPES[section["type"]]
            now = {"items": meta.get(kind["store"]) or []} if kind.get("store") else dict(section.get("data") or {})
            data = {**now, **{k: v for k, v in data.items() if v is not None}}
        _set_data(meta, section, data)


def _move_section(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    section, to = _section(page, op.get("id")), op.get("to")
    if not isinstance(to, int) or isinstance(to, bool) or not 0 <= to < len(page["sections"]):
        raise PageError("that place is not on the page")
    page["sections"].remove(section)
    page["sections"].insert(to, section)


def _switch_section(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    section = _section(page, op.get("id"))
    if not isinstance(op.get("on"), bool):
        raise PageError("a section is switched on or off")
    section["on"] = op["on"]


def _remove_section(meta: dict[str, Any], page: dict[str, Any], op: dict[str, Any]) -> None:
    # A stored kind keeps its items: removing Common questions from the page
    # does not take the answers away from the chat agent.
    page["sections"].remove(_section(page, op.get("id")))


OPS: dict[str, Callable[[dict[str, Any], dict[str, Any], dict[str, Any]], None]] = {
    "set_sign": _set_sign,
    "set_actions": _set_actions,
    "add_section": _add_section,
    "update_section": _update_section,
    "move_section": _move_section,
    "switch_section": _switch_section,
    "remove_section": _remove_section,
}


def apply_ops(meta: dict[str, Any], ops: Any, version: Any) -> dict[str, Any]:
    """The tenant record with `ops` applied in order, as a new dict. All or
    nothing: one bad change raises `PageError` and the record is untouched.
    `version` is the page version the changes were made against."""
    if not isinstance(ops, list) or not ops:
        raise PageError("there is nothing to change")
    meta = copy.deepcopy(meta)
    page = view(meta)
    if version != page["version"]:
        raise PageStale("the page was changed somewhere else; load it again")
    page["sign"].pop("hex")
    for i, op in enumerate(ops):
        fn = OPS.get(op.get("op")) if isinstance(op, dict) else None
        if fn is None:
            raise PageError(f"change {i + 1} is not something a page can do")
        try:
            fn(meta, page, op)
        except PageError as e:
            raise PageError(f"change {i + 1}: {e}") from None
    for s in page["sections"]:
        if SECTION_TYPES[s["type"]].get("store"):
            s["data"] = {}
    page["version"] += 1
    meta["page"] = page
    return meta


# ─────────────────────────────────────────────────────────── a proposal, in words


def _count(n: int, each: str) -> str:
    return f"{n} {each}{'' if n == 1 else 's'}"


def _describe(page: dict[str, Any], op: dict[str, Any]) -> str:
    """One operation as a line the owner can read, against the page as it is
    just before that operation."""
    kind = op["op"]
    if kind == "set_sign":
        parts = []
        if "colour" in op:
            parts.append(f"Sign colour: {op['colour'].replace('-', ' ')}")
        if "name_local" in op:
            parts.append(f"Name in your script: {op['name_local'] or 'none'}")
        return ". ".join(parts)
    if kind == "set_actions":
        labels = [str(a.get("label") or ACTION_TYPES[a["type"]]["label"] or ACTION_TYPES[a["type"]]["name"])
                  for a in op["actions"]]
        asks = [q["label"] for a in op["actions"] if a["type"] == "book" for q in a.get("questions") or []]
        line = "Buttons, in order: " + ", ".join(labels)
        return line + (f". Before booking, ask: {', '.join(asks)}" if asks else "")
    if kind == "add_section":
        spec = SECTION_TYPES[op["type"]]
        items = (op.get("data") or {}).get("items")
        each = spec["fields"].get("items", {}).get("each", "row")
        return f"Add {op.get('title') or spec['title']}" + (f", with {_count(len(items), each)}" if items else "")
    section = _section(page, op.get("id"))
    title = section["title"]
    if kind == "update_section":
        parts = []
        if "title" in op and op["title"] != title:
            parts.append(f"rename to {op['title']}")
        given = {k: v for k, v in (op.get("data") or {}).items() if v is not None} if isinstance(op.get("data"), dict) else {}
        if given:
            items = given.get("items")
            each = SECTION_TYPES[section["type"]]["fields"].get("items", {}).get("each", "row")
            parts.append(f"now {_count(len(items), each)}" if isinstance(items, list) else "new text")
        return f"{title}: {', '.join(parts) or 'no change'}"
    if kind == "switch_section":
        return f"{'Show' if op['on'] else 'Hide'} {title}"
    if kind == "remove_section":
        return f"Remove {title}"
    return f"Move {title}"


def describe_ops(meta: dict[str, Any], ops: list[dict[str, Any]]) -> list[str]:
    """`ops` as one plain line each, for the owner to read before applying.

    Built from the operations themselves, played forward on a copy of the
    page, so the list says what Apply will do whatever the helper said in its
    own words. Call it only with operations `apply_ops` has accepted.
    """
    meta = copy.deepcopy(meta)
    page = view(meta)
    lines: list[str] = []
    for op in ops:
        line = _describe(page, op)
        OPS[op["op"]](meta, page, op)
        if op["op"] == "move_section":
            order = [s["id"] for s in page["sections"]]
            i = order.index(op["id"])
            line += (" to the top" if i == 0 else " to the bottom" if i == len(order) - 1
                     else f" above {page['sections'][i + 1]['title']}")
        lines.append(line)
    return lines


# ─────────────────────────────────────────────────────────── booking questions

_ANSWER_MAX = 300


def booking_phone(v: Any) -> str:
    """The phone number a customer gives with a booking, as digits (with the
    plus they typed, if any). Raises `PageError` when it is not a number a
    person could be rung on. Unlike a WhatsApp button's number it need not
    carry a country code: a customer types theirs the way they say it. Given
    with India's code (+91 or 0091), ten digits must follow it."""
    typed = v.strip() if isinstance(v, str) else ""
    digits = re.sub(r"[\s().-]", "", typed)
    india = re.match(r"(\+|00)91", digits)
    if not re.fullmatch(r"(\+|00)91\d{10}" if india else r"\+?\d{8,15}", digits):
        raise PageError("Please give a phone number the business can reach you on")
    return digits


def service_fee(meta: dict[str, Any], name: str) -> int | None:
    """The booking fee in rupees the page names for a service (0: none), or
    None when the page lists no service by that name."""
    want = " ".join(str(name or "").split()).lower()
    for s in public(meta)["sections"]:
        if s["type"] != "services":
            continue
        for item in s["data"].get("items") or []:
            if " ".join(str(item.get("name") or "").split()).lower() == want:
                return int(item.get("fee") or 0)
    return None


def booking_notes(meta: dict[str, Any], service: Any = "", answers: Any = None) -> str:
    """What goes to the business with a booking made on the page: the service
    picked and the customer's answer to each question on the Book button.

    The questions are the owner's, read from the page, never the client's:
    an answer to a question the page does not ask is ignored, and a missing
    answer to a required one raises `PageError`. One "Question: answer" per line.
    """
    book = next((a for a in view(meta)["actions"] if a["type"] == "book"), None)
    given = {str(a.get("label") or ""): a.get("answer") for a in answers or []
             if isinstance(a, dict)} if isinstance(answers, list) else {}
    lines: list[str] = []
    picked = _clean_text(service if isinstance(service, str) else "",
                         {"type": "text", "max": 80}, "The service")
    if picked:
        lines.append(f"For: {picked}")
    for q in (book or {}).get("questions") or []:
        answer = given.get(q["label"])
        answer = " ".join(answer.split())[:_ANSWER_MAX] if isinstance(answer, str) else ""
        if q.get("required") and not answer:
            raise PageError(f"Please answer: {q['label']}")
        if answer:
            lines.append(f"{q['label']}: {answer}")
    return "\n".join(lines)

