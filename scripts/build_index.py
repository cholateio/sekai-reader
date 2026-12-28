"""Build the Taiwan-server event index used by the reader.

Downloads eight master DB tables from Sekai-World's TC diff repo and writes a compact
index: started events (newest first), their episodes, the units' main-story chapters (`mains`), banner colour, featured characters
(from the event's cards) and character colours. Events the master data leaves untagged
(`unit: "none"`, everything before #37) get their unit from the cards.

The `jp` flag comes from the pipeline state file (events whose first episode is still Japanese).

Also writes the chibi catalogue (spec 2026-11-18) from two more tables: the Spine chibis of the 26 game
characters, the costume -> chibi map and each character's default chibi. It is a separate file so that
it is not bundled into the site.

Also writes the official event outlines (`eventStories.outline`, spec 2026-12-06) keyed by event id to a third
file, so they load only with an event page and do not grow the site's main script.

Usage: python3 scripts/build_index.py [out=data/tc-event-index.json] [--state data/pipeline-state.json]
       [--chibi data/chibi-index.json] [--outlines data/tc-event-outlines.json]
"""
import argparse
import json
import os
import re
import time
import urllib.error
import urllib.request

BASES = {
    "tc": "https://raw.githubusercontent.com/Sekai-World/sekai-master-db-tc-diff/main/",
    "jp": "https://raw.githubusercontent.com/Sekai-World/sekai-master-db-diff/main/",
}
BASE = BASES["tc"]


# raw.githubusercontent.com now and then answers 503 (Backend.max_conn reached) for a moment.
RETRY_WAITS = (5, 15, 30, 60)


def get(table):
    for wait in (*RETRY_WAITS, None):
        try:
            with urllib.request.urlopen(BASE + table + ".json", timeout=60) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            # Any other HTTP status (a removed table is 404) will not change by asking again.
            passing = not isinstance(e, urllib.error.HTTPError) or e.code == 429 or e.code >= 500
            if wait is None or not passing:
                raise
            print("%s: %s; retrying in %d s" % (table, e, wait), flush=True)
            time.sleep(wait)


def jp_ids_from_state(state):
    if not state:
        return set()
    return {int(k) for k, v in (state.get("events") or {}).items() if v.get("assets") == "jp"}


def event_chars(event_cards, cards):
    """Character ids per event, deduped in eventCards order; cards missing from `cards` are skipped."""
    char_of = {c["id"]: c["characterId"] for c in cards}
    out = {}
    for ec in event_cards:
        cid = char_of.get(ec["cardId"])
        if cid is None:
            continue
        lst = out.setdefault(ec["eventId"], [])
        if cid not in lst:
            lst.append(cid)
    return out


def first_tagged_event(events):
    """Id of the oldest event whose master-data unit is set; older events are all "none" (untagged, not mixed)."""
    return min((e["id"] for e in events.values() if e.get("unit", "none") != "none"), default=0)


def event_unit(event, chars, unit_of_char, first_tagged):
    """Master data tags events[].unit only from #37 (2022-10) on; before that every event is "none".
    For those untagged events, cards (ignoring VIRTUAL SINGERs) all from one unit mean that unit's box event.
    From the first tagged event on, "none" is the game's own mixed-event value and is kept."""
    unit = event.get("unit", "none")
    if unit != "none" or event["id"] >= first_tagged:
        return unit
    units = {unit_of_char[c] for c in chars if c in unit_of_char} - {"piapro"}
    return units.pop() if len(units) == 1 else "none"


def build_rows(events, stories, units, now_ms, jp_ids, event_chars, chars=()):
    unit_by_id = {u["id"]: u for u in units}
    unit_of_char = {c["id"]: c["unit"] for c in chars}
    first_tagged = first_tagged_event(events)
    rows = []
    for s in stories:
        e = events.get(s["eventId"])
        if not e or e["startAt"] > now_ms:
            continue
        banner = unit_by_id.get(s.get("bannerGameCharacterUnitId"))
        rows.append({
            "id": e["id"],
            "name": e["name"],
            "unit": event_unit(e, event_chars.get(e["id"], []), unit_of_char, first_tagged),
            "type": e["eventType"],
            "date": time.strftime("%Y-%m-%d", time.gmtime(e["startAt"] / 1000)),
            # The pipeline publishes a story only after this (official guideline: no full episodes of an ongoing event).
            "closed": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(e["closedAt"] / 1000)) if e.get("closedAt") else None,
            "bundle": s["assetbundleName"],
            "color": banner["colorCode"] if banner else None,
            "jp": e["id"] in jp_ids,
            "chars": event_chars.get(e["id"], []),
            "eps": [[x["episodeNo"], x["title"], x["scenarioId"]]
                    for x in sorted(s["eventStoryEpisodes"], key=lambda x: x["episodeNo"])],
        })
    rows.sort(key=lambda r: -r["id"])
    return rows


# Main-story chapters share the events' row shape and id space: 9000 + the chapter id (spec 2026-12-06).
MAIN_ID_BASE = 9000
MAIN_BUNDLE_RE = re.compile(r'^[a-z0-9-]+$')
# The unit-story banner names the banner lane fetches (scripts/fetch_episode.py MAIN_BANNER_RE).
MAIN_BANNER_RE = re.compile(r'^main_[a-z_]+$')


def main_groups(groups, unit):
    """A chapter's episode groups in id order: `banner` (unit_story/{banner}/screen_image), `world` (the unit SEKAI a
    VIRTUAL SINGER group is set in; None for a band's own story) and the official `outline`."""
    out = []
    for g in sorted((g for g in groups if g.get("unit") == unit), key=lambda g: g["id"]):
        if not MAIN_BANNER_RE.match(g.get("assetbundleName") or ""):
            raise ValueError("bad unit-story banner %r" % g.get("assetbundleName"))
        world = g.get("unitEpisodeCategory")
        out.append({"banner": g["assetbundleName"], "world": None if world in (None, "none") else world,
                    "outline": g.get("outline") or ""})
    return out


def build_mains(unit_stories, chars, groups=()):
    """One row per unit-story chapter (the units' main stories), five bands in game order, VIRTUAL SINGER last.
    `eps` rows carry the game's chapter label (序幕, 第1章, ...) as a fourth field; `chars` are the unit's members;
    `groups` come from unitStoryEpisodeGroups (spec 2026-12-06)."""
    members = {}
    for c in chars:
        members.setdefault(c["unit"], []).append(c["id"])
    rows = []
    for u in sorted(unit_stories, key=lambda u: (u["unit"] == "piapro", u.get("seq", 0))):
        for c in sorted(u["chapters"], key=lambda c: c["chapterNo"]):
            if not MAIN_BUNDLE_RE.match(c["assetbundleName"]):
                raise ValueError("bad main-story bundle %r" % c["assetbundleName"])
            rows.append({
                "id": MAIN_ID_BASE + c["id"],
                "name": "",
                "unit": u["unit"],
                "type": "main",
                "date": "",
                "closed": None,
                "bundle": c["assetbundleName"],
                "color": None,
                "jp": False,
                "chars": sorted(members.get(u["unit"], [])),
                "groups": main_groups(groups, u["unit"]),
                "eps": [[x["episodeNo"], x["title"], x["scenarioId"], x.get("episodeNoLabel") or ""]
                        for x in sorted(c["episodes"], key=lambda x: x["episodeNo"])],
            })
    return rows


def mains_problems(mains):
    """Why a freshly built `mains` list cannot be right: a chapter without episodes or groups, a group without an
    outline, a repeated banner or SEKAI. Empty means it looks whole."""
    bad, banners = [], set()
    for m in mains:
        if not m["eps"] or not m["groups"]:
            bad.append("chapter %d: no episodes or groups" % m["id"])
        worlds = [g["world"] for g in m["groups"]]
        if len(set(worlds)) != len(worlds):
            bad.append("chapter %d: a SEKAI twice" % m["id"])
        for g in m["groups"]:
            if not g["outline"].strip():
                bad.append("%s: no outline" % g["banner"])
            if g["banner"] in banners:
                bad.append("%s: twice" % g["banner"])
            banners.add(g["banner"])
    return bad


def mains_lost(old, new):
    """Chapters, episodes, banners and outlines of the committed `mains` that the new list drops or empties; the
    main stories only ever grow, so any loss means truncated master data (as with the chibi catalogue)."""
    if not isinstance(old, list):
        return []
    by_id = {m["id"]: m for m in new}
    lost = []
    for m in old:
        if not isinstance(m, dict) or "id" not in m:
            continue
        n = by_id.get(m["id"])
        if n is None:
            lost.append("chapter %s" % m["id"])
            continue
        sids = {e[2] for e in n["eps"]}
        lost += ["episode %s" % e[2] for e in m.get("eps") or [] if e[2] not in sids]
        groups = {g["banner"]: g for g in n.get("groups") or []}
        for g in m.get("groups") or []:
            if g.get("banner") not in groups:
                lost.append("banner %s" % g.get("banner"))
            elif g.get("outline") and not groups[g["banner"]]["outline"]:
                lost.append("outline %s" % g.get("banner"))
    return lost


# Only the 26 game characters' own v2 chibis: collab characters, mobs and staff have other name shapes.
CHIBI_RE = re.compile(r'^v2_sd_(\d{2})[a-z]+_[a-z0-9_]+$')
# Game characters 1-26 all have v2 chibis; fewer means truncated master data (kept in step with src/scenario/chibi.ts).
GAME_CHARACTERS = 26


def build_chibi(costumes, character2ds):
    """The chibi lane's list (`chibis`), costume -> chibi (`costumes`), each character's default chibi, and
    character2d id -> character id (`chars`) for characters that have one, so a script's unmapped costume falls back,
    and the chibis the game never mirrors (`noflip`: a costume row whose character2d has isEnabledFlipDisplay false)."""
    char_of = {c["id"]: c["characterId"] for c in character2ds if c.get("characterType") == "game_character"}
    no_flip = {c["id"] for c in character2ds if c.get("isEnabledFlipDisplay") is False}
    by_costume, by_char, noflip = {}, {}, set()
    for c in costumes:
        name = c.get("spineAssetbundleName") or ""
        m = CHIBI_RE.match(name)
        cid = char_of.get(c.get("character2dId"))
        if not m or cid is None or int(m.group(1)) != cid:
            continue
        by_char.setdefault(cid, set()).add(name)
        if c.get("character2dId") in no_flip:
            noflip.add(name)
        live = c.get("live2dAssetbundleName")
        if live:
            by_costume.setdefault(live, name)
    default = {}
    for cid, names in by_char.items():
        ordered = sorted(names)
        default[str(cid)] = next((n for suffix in ("_school", "_casual") for n in ordered if n.endswith(suffix)), ordered[0])
    return {"chibis": sorted(n for names in by_char.values() for n in names),
            "costumes": dict(sorted(by_costume.items())),
            "default": dict(sorted(default.items(), key=lambda kv: int(kv[0]))),
            "chars": {str(k): v for k, v in sorted(char_of.items()) if v in by_char},
            "noflip": sorted(noflip)}


def chibi_lacking(chibi):
    """Game characters without a default chibi; non-empty means the master data was truncated."""
    return [c for c in range(1, GAME_CHARACTERS + 1) if str(c) not in chibi["default"]]


def chibi_lost(old, new):
    """Entries of the existing catalogue that the new one drops or remaps (chibis and noflip; costumes and chars by key
    and value); the catalogue only grows. `default` may change: a newly added school or casual set legitimately becomes it."""
    if not isinstance(old, dict):
        return []
    lost = []
    for table in ("chibis", "noflip"):
        before = old.get(table)
        now = set(new.get(table) or [])
        lost += [f"{table}:{k}" for k in (before if isinstance(before, list) else []) if k not in now]
    for table in ("costumes", "chars"):
        before, after = old.get(table), new.get(table) or {}
        for k, v in (before.items() if isinstance(before, dict) else []):
            if k not in after or after[k] != v:
                lost.append(f"{table}:{k}")
    return lost


def build_outlines(stories, rows, old=None):
    """Official outline per indexed event, keyed by id (a string, as JSON keys are). An event the new master data
    gives no outline keeps its committed one: a truncated table must not blank the event pages."""
    new = {s["eventId"]: (s.get("outline") or "").strip() for s in stories}
    old = old if isinstance(old, dict) else {}
    out = {}
    for r in rows:
        k = str(r["id"])
        text = new.get(r["id"]) or old.get(k) or ""
        if text:
            out[k] = text
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("out", nargs="?", default=None, help="default data/{server}-event-index.json")
    ap.add_argument("--server", choices=sorted(BASES), default="tc",
                    help="jp (spec 2026-12-26): the JP master data; writes the index, marked server=jp, and its outlines")
    ap.add_argument("--state", default="data/pipeline-state.json")
    ap.add_argument("--chibi", default="data/chibi-index.json")
    ap.add_argument("--outlines", default=None, help="default data/{server}-event-outlines.json")
    args = ap.parse_args(argv)
    global BASE
    BASE = BASES[args.server]
    out = args.out or "data/%s-event-index.json" % args.server
    args.outlines = args.outlines or "data/%s-event-outlines.json" % args.server
    state = None
    # The `jp` flag marks TC scripts that are still Japanese; it means nothing in the JP index.
    if args.server == "tc" and os.path.exists(args.state):
        with open(args.state, encoding="utf-8") as f:
            state = json.load(f)
    events = {e["id"]: e for e in get("events")}
    stories = get("eventStories")
    chars = get("gameCharacters")
    units = get("gameCharacterUnits")
    chars_of = event_chars(get("eventCards"), get("cards"))
    rows = build_rows(events, stories, units, time.time() * 1000, jp_ids_from_state(state), chars_of, chars)

    char_rows = []
    for c in chars:
        u = next((u for u in units if u["gameCharacterId"] == c["id"] and u["unit"] == c["unit"]), None) \
            or next((u for u in units if u["gameCharacterId"] == c["id"]), None)
        char_rows.append({"id": c["id"], "first": c.get("firstName", ""), "given": c.get("givenName", ""),
                          "unit": c["unit"], "color": u["colorCode"] if u else "#888888"})

    if any(r["id"] >= MAIN_ID_BASE for r in rows):
        raise SystemExit("event ids reached %d, the main-story id range; moving MAIN_ID_BASE also changes the ids readers'"
                         " favourites store (sekai-reader:fav), which must then be migrated" % MAIN_ID_BASE)
    mains = build_mains(get("unitStories"), chars, get("unitStoryEpisodeGroups"))
    old_mains = None
    if os.path.exists(out):
        try:
            with open(out, encoding="utf-8") as f:
                old_mains = json.load(f).get("mains")
        except (OSError, ValueError, AttributeError):
            old_mains = None
    # Keep the committed chapters when the new ones look truncated: the pipeline deploys this index every hour.
    problems, lost = mains_problems(mains), mains_lost(old_mains, mains)
    if (problems or lost) and isinstance(old_mains, list):
        print(f"main stories not updated: {(problems + lost)[:10]} ({len(problems) + len(lost)} total)")
        mains = old_mains
    elif problems:
        raise SystemExit(f"main stories look incomplete and there is no committed list to keep: {problems[:10]}")
    for m in mains:
        m["jp"] = m["id"] in jp_ids_from_state(state)

    # fetch_episode.py refuses an index that is not marked for its --lang: `closed` is this server's close time.
    data = {"events": rows, "mains": mains, "chars": char_rows, "built": time.strftime("%Y-%m-%d"), "server": args.server}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(rows)} events, {sum(len(r['eps']) for r in rows)} episodes, {len(mains)} main-story chapters -> {out}")

    old_outlines = None
    if os.path.exists(args.outlines):
        try:
            with open(args.outlines, encoding="utf-8") as f:
                old_outlines = json.load(f)
        except (OSError, ValueError):
            old_outlines = None
    outlines = build_outlines(stories, rows, old_outlines)
    tmp = args.outlines + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(outlines, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, args.outlines)
    print(f"{len(outlines)} event outlines -> {args.outlines}")

    if args.server != "tc":
        # One chibi catalogue for both languages: the costumes are the JP server's assets either way.
        return
    chibi = build_chibi(get("costume2ds"), get("character2ds"))
    old = None
    if os.path.exists(args.chibi):
        try:
            with open(args.chibi, encoding="utf-8") as f:
                old = json.load(f)
        except (OSError, ValueError):
            old = None
    # Keep the committed catalogue when the new one is incomplete or lost entries: either would strip or downgrade
    # chibis in every rebuilt episode. Real removals are committed by hand.
    lacking, lost = chibi_lacking(chibi), chibi_lost(old, chibi)
    if lacking or lost:
        print(f"chibi catalogue not updated: no chibi for characters {lacking}; entries gone: {lost[:10]} ({len(lost)} total)")
        return
    tmp = args.chibi + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(chibi, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, args.chibi)
    print(f"{len(chibi['chibis'])} chibis -> {args.chibi}")


if __name__ == "__main__":
    main()
