#!/usr/bin/env python3
"""Fetcher for one event's (or one episode's) assets into assets/raw/ (git-ignored).

Usage: python3 scripts/fetch_episode.py --event <id> | --banners <ids> | --chibis <names> | <sid>
       [--index data/tc-event-index.json] [--out assets/raw]

Mirrors (spec 2026-12-05, owner-approved): TC scripts and banners come from storage.pjsk.moe first and from
storage.sekai.best only when that fails (404, error, Japanese or invalid); backgrounds and character images come
from storage.pjsk.moe only (owner, 2026-12-23: sekai.best's Cloudflare blocks non-browser clients since 2026-12-19);
chibis come from storage.sekai.best only. Every request, fallback included, counts toward the budget and keeps the gap.

Constraints (spec 2026-11-04): one event per run, at most 40 requests, >= 5 s between requests, no Referer
header, User-Agent names this project, existing files are never re-fetched. Started only by the hourly
pipeline or by a person; never loop this over many events.
--event prints a JSON result as its last line; exit codes: done 0, jp 3, partial 4, missing 5, error 1.
missing = a script is on neither mirror yet (HTTP 404); the pipeline rechecks it (daily the first week after the event closes, then weekly).
A Japanese first episode (kana ratio > 0.05) reports jp and keeps no script.
A background the mirror lacks (404) is recorded as bg/<id>.missing and the episode is still built.
--event and SID refuse, before any request, an event whose TC close time (`closed` in the index) is missing or
still ahead: the official fan-work guideline bans posting full episodes of an ongoing event (AGENTS.md).
Main-story chapters (`mains` in the index, spec 2026-12-06, owner-approved) are fetched the same way under
scenario/unitstory/; the guideline allows main stories, so they have no close time to wait for.
--banners (spec 2026-11-07, owner-approved): the home banner only, at most 4 events, one request per mirror each, 5 s apart,
and only events the pipeline state (--state) lists with assets done and no banner record, or (owner-approved
2026-12-06) a running event, started and not closed, not tried yet that UTC day. Since 2026-12-06 (owner-approved)
the same list may name main-story banners (`main_...`, unit_story/{name}/screen_image/banner_unit_story.webp) within the
same cap of 4: only names the index's `mains` list, of a chapter whose assets are done, with no `mainBanner` record.
--chibis (spec 2026-11-18, owner-approved): Spine chibis, at most 4 sets (atlas + texture, two requests each)
plus the shared skeleton once, 5 s apart, and only names the committed chibi catalogue (--chibi-index) lists
and the pipeline state has no record of.
--lang jp (owner-approved 2026-12-26; the pipeline uses it while JAPANESE=on): the Japanese script of an event or
episode, from storage.pjsk.moe's sekai-jp-assets only, kept apart under <out>/jp/. The index must be the JP one
(`server: "jp"`, data/jp-event-index.json), so `closed` is the JP server's close time; a script that is not
Japanese is rejected. Same budget, gap and one event per run. With --banners: the JP server's banners, from the same
place, into <out>/jp/banner/.
"""
import argparse
import calendar
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

BASE = 'https://storage.sekai.best'
# Moesekai's TW mirror; it keeps the parsed scenario as .json (no m_Name) under sekai-tw-assets.
MOE = 'https://storage.pjsk.moe'
USER_AGENT = 'sekai-reader'
SID_RE = re.compile(r'^[a-z0-9_]+$')
EFFECT_CHANGE_BACKGROUND = 7
PHONE_SUFFIX = '的訊息'


class Fetcher:
    def __init__(self, opener, max_requests=40, delay=5.0, sleep=time.sleep, log=print):
        self.opener = opener
        self.exhausted = False
        self.max_requests = max_requests
        self.delay = delay
        self.sleep = sleep
        self.log = log
        self.count = 0

    def get(self, url, dest):
        if os.path.exists(dest):
            return False
        if self.count >= self.max_requests:
            self.exhausted = True
            return False
        if self.count:
            self.sleep(self.delay)
        self.count += 1
        req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
        with self.opener(req, timeout=30) as res:
            body = res.read()
        os.makedirs(os.path.dirname(dest) or '.', exist_ok=True)
        tmp = dest + '.part'
        with open(tmp, 'wb') as f:
            f.write(body)
        os.replace(tmp, dest)
        self.log('fetched', url, len(body), 'bytes')
        return True


MAIN_BUNDLE_RE = re.compile(r'^[a-z0-9-]+$')


LANGS = ('tc', 'jp')


def scenario_urls(bundle, sid, main=False, lang='tc'):
    """Primary first: sekai.best's TC assets stopped updating after event 180 (owner, 2026-12-05)."""
    if main and not MAIN_BUNDLE_RE.match(bundle):
        raise ValueError('invalid main-story bundle: %r' % bundle)
    path = ('scenario/unitstory/%s/%s' if main else 'event_story/%s/scenario/%s') % (bundle, sid)
    if lang == 'jp':
        return ['%s/sekai-jp-assets/%s.json' % (MOE, path)]
    return ['%s/sekai-tw-assets/%s.json' % (MOE, path), '%s/sekai-tc-assets/%s.asset' % (BASE, path)]


def background_url(bg):
    return '%s/sekai-jp-assets/scenario/background/%s/%s.webp' % (MOE, bg, bg)


def sd_url(char_id):
    # Moesekai keeps each image in a folder of its own name, unlike sekai.best's flat bonds_honor/character/.
    name = 'chr_sd_%02d_01' % char_id
    return '%s/sekai-jp-assets/bonds_honor/character/%s/%s.webp' % (MOE, name, name)


def banner_urls(bundle, lang='tc'):
    path = 'home/banner/%s/%s.webp' % (bundle, bundle)
    if lang == 'jp':
        return ['%s/sekai-jp-assets/%s' % (MOE, path)]
    return ['%s/sekai-tw-assets/%s' % (MOE, path), '%s/sekai-tc-assets/%s' % (BASE, path)]


MAIN_BANNER_RE = re.compile(r'^main_[a-z_]+$')


def main_banner_urls(name, lang='tc'):
    """A main-story episode group's banner (spec 2026-12-06), same mirror order as the home banners."""
    if not MAIN_BANNER_RE.match(name):
        raise ValueError('invalid main-story banner: %r' % name)
    path = 'unit_story/%s/screen_image/banner_unit_story.webp' % name
    if lang == 'jp':
        return ['%s/sekai-jp-assets/%s' % (MOE, path)]
    return ['%s/sekai-tw-assets/%s' % (MOE, path), '%s/sekai-tc-assets/%s' % (BASE, path)]


# Whatever a mirror request can raise that should send the fetch on to the next mirror.
MIRROR_ERRORS = (OSError, http.client.HTTPException)


CHIBI_DIR = 'sekai-jp-assets/area_sd/v2_sd_main'
CHIBI_SKEL = 'v2_sd_main.skel'
CHIBI_ATLAS = 'sekai_atlas.atlas.txt'
CHIBI_TEXTURE = 'sekai_atlas.png'


def chibi_skel_url():
    return '%s/%s/v2_base_model/%s' % (BASE, CHIBI_DIR, CHIBI_SKEL)


def chibi_url(name, file):
    return '%s/%s/%s/%s' % (BASE, CHIBI_DIR, name, file)


def is_running(event, now):
    """Started (its `date` is today or earlier, UTC) and not closed. Only its home banner may be fetched before it
    closes (owner-approved 2026-12-06); its scripts and images still wait for the close."""
    start = event.get('date')
    if not isinstance(start, str) or not re.match(r'^\d{4}-\d\d-\d\d$', start):
        return False
    return start <= time.strftime('%Y-%m-%d', time.gmtime(now)) and not is_closed(event, now)


def is_closed(event, now):
    """True once the event's TC close time has passed; a missing or unparsable time counts as still running."""
    closed = event.get('closed')
    if not isinstance(closed, str):
        return False
    try:
        return calendar.timegm(time.strptime(closed, '%Y-%m-%dT%H:%M:%SZ')) <= now
    except ValueError:
        return False


def _stories(index):
    """Index rows with whether each is a main-story chapter; membership in `mains` decides, not a field of the row."""
    return [(e, False) for e in index['events']] + [(e, True) for e in index.get('mains') or []]


def find_story(index, story_id):
    hits = [x for x in _stories(index) if x[0]['id'] == story_id]
    if len(hits) != 1:
        raise KeyError(story_id)
    return hits[0]


def story_of_sid(index, sid):
    """(row, is_main) of the story listing this episode, or None."""
    return next((x for x in _stories(index) if any(ep[2] == sid for ep in x[0]['eps'])), None)


def find_bundle(index, sid):
    found = story_of_sid(index, sid)
    if found is None:
        raise KeyError(sid)
    return found[0]['bundle']


def backgrounds(asset):
    seen = []
    ids = [asset.get('FirstBackground')] + [
        e.get('StringVal') for e in asset.get('SpecialEffectData') or [] if e.get('EffectType') == EFFECT_CHANGE_BACKGROUND]
    for bg in ids:
        bg = (bg or '').strip()
        if bg and SID_RE.match(bg) and bg not in seen:
            seen.append(bg)
    return seen


def character_ids(asset, chars):
    by_name = {}
    for c in chars:
        by_name[c['given']] = c['id']
        if c.get('first'):
            by_name[c['first'] + c['given']] = c['id']
    ids = []
    for t in asset.get('TalkData') or []:
        name = (t.get('WindowDisplayName') or '').strip()
        if name.endswith(PHONE_SUFFIX):
            name = name[:-len(PHONE_SUFFIX)]
        cid = by_name.get(name)
        if cid is not None and cid not in ids:
            ids.append(cid)
    return sorted(ids)


JP_KANA_RATIO = 0.05
EXIT = {'done': 0, 'jp': 3, 'partial': 4, 'missing': 5, 'error': 1}


def kana_ratio(asset):
    kana = han = 0
    for t in asset.get('TalkData') or []:
        for ch in t.get('Body') or '':
            if '\u3040' <= ch <= '\u30ff':
                kana += 1
            elif '\u4e00' <= ch <= '\u9fff':
                han += 1
    return kana / (kana + han) if kana + han else 0.0


def _load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def _episode_assets(asset, index, out, fetcher):
    for bg in backgrounds(asset):
        # A background the mirror does not have (404) gets a .missing marker: build_episode draws plain panels
        # there, and the marker keeps later runs from asking again (owner, 2026-11-08). Other errors still raise.
        marker = os.path.join(out, 'bg', bg + '.missing')
        if os.path.exists(marker):
            continue
        try:
            fetcher.get(background_url(bg), os.path.join(out, 'bg', bg + '.webp'))
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            os.makedirs(os.path.dirname(marker), exist_ok=True)
            open(marker, 'w').close()
            fetcher.log('missing background', bg)
    for cid in character_ids(asset, index['chars']):
        fetcher.get(sd_url(cid), os.path.join(out, 'sd', 'chr_sd_%02d_01.webp' % cid))
    return not fetcher.exhausted


def _get_script(fetcher, url, dest):
    """Returns False when the mirror has no such script yet (404), which is not an error for a new event."""
    try:
        fetcher.get(url, dest)
        return True
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return False
        raise


def _sids(event):
    sids = [ep[2] for ep in sorted(event['eps'])]
    for sid in sids:
        if not SID_RE.match(sid):
            raise ValueError('invalid sid: %r' % sid)
    return sids


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def _valid_talk(t):
    if not isinstance(t, dict):
        return False
    if not isinstance(t.get('Body', ''), (str, type(None))) or not isinstance(t.get('WindowDisplayName', ''), (str, type(None))):
        return False
    motions = t.get('Motions')
    return motions is None or (isinstance(motions, list) and all(isinstance(m, dict) for m in motions))


def _valid_script(asset):
    """Mirrors the field types src/scenario/parse.ts reads; must yield at least one line."""
    if not isinstance(asset, dict):
        return False
    talk, snippets = asset.get('TalkData'), asset.get('Snippets')
    if not isinstance(talk, list) or not isinstance(snippets, list) or not snippets:
        return False
    if not all(_valid_talk(t) for t in talk) or not all(isinstance(x, dict) for x in snippets):
        return False
    # Background fields: backgrounds() here and parse.ts (StringVal.trim() on every effect) read them.
    if not isinstance(asset.get('FirstBackground'), (str, type(None))):
        return False
    effects = asset.get('SpecialEffectData')
    if effects is not None and not (isinstance(effects, list) and all(
            isinstance(e, dict) and isinstance(e.get('StringVal'), (str, type(None))) for e in effects)):
        return False
    for x in snippets:
        i, action = x.get('ReferenceIndex'), x.get('Action')
        if not (_is_int(i) and _is_int(action)):
            return False
    return any(x['Action'] == 1 and 0 <= x['ReferenceIndex'] < len(talk) and (talk[x['ReferenceIndex']].get('Body') or '').strip()
               for x in snippets)


def _stamp_name(path, asset, sid):
    """parse.ts takes m_Name as the episode's identity (ScenarioId is stale in some files); the .json mirror omits it."""
    if 'm_Name' in asset:
        return
    asset['m_Name'] = sid
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(asset, f, ensure_ascii=False)


def _classify(path, sid, lang='tc'):
    """'ok', 'jp' or 'invalid'; a rejected file is removed, an accepted one gets its m_Name. With lang 'jp' the
    script must be Japanese: anything else is 'invalid', never 'jp'."""
    try:
        asset = _load(path)
        japanese = kana_ratio(asset) > JP_KANA_RATIO
        if not _valid_script(asset):
            verdict = 'invalid'
        elif lang == 'jp':
            verdict = 'ok' if japanese else 'invalid'
        else:
            verdict = 'jp' if japanese else 'ok'
        if verdict == 'ok':
            _stamp_name(path, asset, sid)
    except Exception:  # noqa: BLE001 - anything unclassifiable is treated as an invalid script
        verdict = 'invalid'
    if verdict != 'ok':
        os.remove(path)
    return verdict


# When no mirror has a usable script, the most benign answer wins: jp and missing are rechecked later.
SCRIPT_VERDICT_RANK = ('jp', 'missing', 'invalid')


def script_dir(out, lang='tc'):
    """Japanese scripts share their sids with the TC ones, so they live in a folder of their own."""
    return os.path.join(out, 'jp') if lang == 'jp' else out


def _checked_script(fetcher, urls, out, sid, lang='tc'):
    """Fetch (or reuse) one script from the first mirror that has a usable one; promote it only if it parses and
    is not Japanese.

    Returns 'ok', 'missing' (404), 'partial' (budget), 'jp' or 'invalid'; nothing rejected stays on disk.
    Raises the last mirror's error only when every mirror failed with an error.
    """
    final = os.path.join(script_dir(out, lang), sid + '.asset')
    if os.path.exists(final):
        return _classify(final, sid, lang)
    # Staged in .tmp so a rejected script never sits at its final path (or reaches R2).
    path = os.path.join(script_dir(out, lang), '.tmp', sid + '.asset')
    verdicts, error = [], None
    for url in urls:
        try:
            found = _get_script(fetcher, url, path)
        except MIRROR_ERRORS as e:
            fetcher.log('mirror error', url, '%s: %s' % (type(e).__name__, e))
            error = e
            continue
        if fetcher.exhausted:
            return 'partial'
        v = _classify(path, sid, lang) if found else 'missing'
        if v == 'ok':
            os.replace(path, final)
            return 'ok'
        fetcher.log('mirror', v, url)
        verdicts.append(v)
    if not verdicts:
        raise error
    return min(verdicts, key=SCRIPT_VERDICT_RANK.index)


def _purge(out, sids, lang='tc'):
    removed = []
    for sid in sids:
        f = os.path.join(script_dir(out, lang), sid + '.asset')
        if os.path.exists(f):
            os.remove(f)
            removed.append(sid + '.asset')
    return removed


def run_event(event, index, out, fetcher, main=False, lang='tc'):
    sids = _sids(event)
    start = fetcher.count
    result = lambda status, done: {'status': status, 'requests': fetcher.count - start, 'sids': done}
    scripts = script_dir(out, lang)
    existed = {sid for sid in sids if os.path.exists(os.path.join(scripts, sid + '.asset'))}
    done = []
    for sid in sids:
        v = _checked_script(fetcher, scenario_urls(event['bundle'], sid, main, lang), out, sid, lang)
        if v in ('jp', 'invalid'):
            removed = sorted(set(_purge(out, sids, lang)) | ({sid + '.asset'} if sid in existed else set()))
            r = result('jp' if v == 'jp' else 'error', [])
            if v == 'invalid':
                r['error'] = 'invalid script %s' % sid
            if removed:
                r['removed'] = removed
            return r
        if v != 'ok':
            return result(v, done)
        if not _episode_assets(_load(os.path.join(scripts, sid + '.asset')), index, out, fetcher):
            return result('partial', done)
        done.append(sid)
    return result('done', done)


BANNER_MAX = 4


def _is_webp(path):
    with open(path, 'rb') as f:
        head = f.read(12)
    return head[:4] == b'RIFF' and head[8:12] == b'WEBP'


def _banner_from(url, dest, fetcher):
    try:
        fetcher.get(url, dest)
    except urllib.error.HTTPError as e:
        return 'missing' if e.code == 404 else 'error'
    except MIRROR_ERRORS:
        return 'error'
    if not os.path.exists(dest):
        return 'error'
    if not _is_webp(dest):
        os.remove(dest)
        return 'error'
    return 'done'


def _banner_of(event, out, fetcher, lang='tc'):
    bundle = event['bundle']
    if not SID_RE.match(bundle):
        raise ValueError('invalid bundle: %r' % bundle)
    return _banner_file(bundle, banner_urls(bundle, lang), script_dir(out, lang), fetcher)


def _banner_file(name, urls, out, fetcher):
    """done from the first mirror that has it; missing only when every mirror answered 404."""
    dest = os.path.join(out, 'banner', name + '.webp')
    statuses = []
    for url in urls:
        statuses.append(_banner_from(url, dest, fetcher))
        if statuses[-1] == 'done':
            return 'done'
    return 'missing' if all(st == 'missing' for st in statuses) else 'error'


def run_banners(events, out, fetcher, mains=(), lang='tc'):
    """Home banners of a few events and main-story banners by name, one request per mirror each; a 404 from every
    mirror is reported as missing."""
    if len(events) + len(mains) > BANNER_MAX:
        raise ValueError('at most %d banners per run' % BANNER_MAX)
    start = fetcher.count
    results = [{'id': e['id'], 'status': _banner_of(e, out, fetcher, lang)} for e in events]
    r = {'status': 'done', 'events': results}
    if mains:
        r['mains'] = [{'name': n, 'status': _banner_file(n, main_banner_urls(n, lang), script_dir(out, lang), fetcher)} for n in mains]
    r['requests'] = fetcher.count - start
    return r


CHIBI_MAX = 4
CHIBI_RE = re.compile(r'^v2_sd_\d{2}[a-z]+_[a-z0-9_]+$')
# The reader's Spine runtime is 4.1; a skeleton exported by another version cannot be loaded.
CHIBI_SKEL_VERSION = b'4.1.'


def _is_skel(path):
    with open(path, 'rb') as f:
        return CHIBI_SKEL_VERSION in f.read(32)


def _is_png(path):
    with open(path, 'rb') as f:
        return f.read(8) == b'\x89PNG\r\n\x1a\n'


def _is_atlas(path):
    """The atlas must name the one texture fetched next to it."""
    try:
        with open(path, encoding='utf-8') as f:
            first = next((line.strip() for line in f if line.strip()), '')
    except UnicodeDecodeError:
        return False
    return first == CHIBI_TEXTURE


def _chibi_file(url, dest, valid, fetcher):
    """done / missing (404) / error; a file that fails its content check is not kept."""
    try:
        fetcher.get(url, dest)
    except urllib.error.HTTPError as e:
        return 'missing' if e.code == 404 else 'error'
    except OSError:
        return 'error'
    if not os.path.exists(dest):
        return 'error'
    if not valid(dest):
        os.remove(dest)
        return 'error'
    return 'done'


def _chibi_of(name, out, fetcher):
    if not CHIBI_RE.match(name):
        raise ValueError('invalid chibi name: %r' % name)
    folder = os.path.join(out, 'chibi', name)
    atlas = os.path.join(folder, CHIBI_ATLAS)
    status = _chibi_file(chibi_url(name, CHIBI_ATLAS), atlas, _is_atlas, fetcher)
    if status != 'done':
        return status
    status = _chibi_file(chibi_url(name, CHIBI_TEXTURE), os.path.join(folder, CHIBI_TEXTURE), _is_png, fetcher)
    if status == 'missing':
        os.remove(atlas)
    return status


def run_chibis(names, out, fetcher, skel=True):
    """The shared skeleton (when `skel`), then a few chibi sets; nothing else is fetched unless the skeleton is there.
    The first error ends the run: the sets after it are not requested and not reported (the lane rests for the day)."""
    if len(names) > CHIBI_MAX or len(set(names)) != len(names):
        raise ValueError('at most %d distinct chibis per run' % CHIBI_MAX)
    start = fetcher.count
    skel_status = None
    if skel:
        skel_status = _chibi_file(chibi_skel_url(), os.path.join(out, 'chibi', CHIBI_SKEL), _is_skel, fetcher)
    results = []
    for n in ([] if skel_status in ('missing', 'error') else names):
        results.append({'name': n, 'status': _chibi_of(n, out, fetcher)})
        if results[-1]['status'] == 'error':
            break
    return {'status': 'done', 'requests': fetcher.count - start, 'skel': skel_status, 'chibis': results}


def check_server(index, lang):
    """The index's `closed` times belong to one server, and so does the publish rule: a TC script must never be
    fetched on the strength of the JP close time, which comes a year earlier.
    An index that does not say which server it is for is refused too (build_index.py always writes `server`)."""
    server = index.get('server') if isinstance(index, dict) else None
    if server not in LANGS or server != lang:
        raise ValueError('index is for the %s server, --lang is %s' % (server if server in LANGS else 'unknown', lang))


def run(sid, index, out, fetcher, lang='tc'):
    if not SID_RE.match(sid):
        raise ValueError('invalid sid: %r' % sid)
    found = story_of_sid(index, sid)
    if found is None:
        raise KeyError(sid)
    v = _checked_script(fetcher, scenario_urls(found[0]['bundle'], sid, found[1], lang), out, sid, lang)
    if v != 'ok':
        return v
    if not _episode_assets(_load(os.path.join(script_dir(out, lang), sid + '.asset')), index, out, fetcher):
        return 'partial'
    return 'done'


def main(argv=None, opener=None, sleep=time.sleep, log=print, max_requests=40, now=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
                                 usage='%(prog)s (--event ID | --banners ID,ID | --chibis NAME,NAME | SID) [--index PATH] [--out DIR]')
    target = ap.add_mutually_exclusive_group(required=True)
    target.add_argument('sid', nargs='?', metavar='SID', help='fetch one episode (e.g. event_173_02)')
    target.add_argument('--event', type=int, metavar='ID', help='fetch one whole event; prints a JSON result line')
    target.add_argument('--banners', metavar='ID,ID,...',
                        help='home banners of these events and main-story banners (main_...), at most %d in all, one request per mirror each, 5 s apart' % BANNER_MAX)
    target.add_argument('--chibis', metavar='NAME,NAME,...',
                        help='Spine chibis (at most %d sets, two requests each) plus the shared skeleton once' % CHIBI_MAX)
    ap.add_argument('--index', default=None, help='default data/tc-event-index.json, or data/jp-event-index.json with --lang jp')
    ap.add_argument('--lang', choices=LANGS, default='tc', help='jp: the Japanese script or banner; not for --chibis')
    ap.add_argument('--chibi-index', default='data/chibi-index.json', help='chibi catalogue; --chibis only')
    ap.add_argument('--state', default='data/pipeline-state.json', help='pipeline state; --banners and --chibis only')
    ap.add_argument('--out', default='assets/raw')
    args = ap.parse_args(argv)
    now = time.time() if now is None else now
    if args.index is None:
        args.index = 'data/%s-event-index.json' % args.lang
    if args.lang != 'tc' and args.chibis is not None:
        ap.error('--lang does not apply to --chibis')
    if args.banners is not None:
        return _main_banners(args, opener, sleep, log, now)
    if args.chibis is not None:
        return _main_chibis(args, opener, sleep, log)
    if args.event is not None:
        return _main_event(args, opener, sleep, log, max_requests, now)
    index = _load(args.index)
    try:
        check_server(index, args.lang)
    except ValueError as e:
        print(e)
        return 1
    found = story_of_sid(index, args.sid)
    if found is not None and not found[1] and not is_closed(found[0], now):
        print('event %d has not closed on the %s server yet; not fetching %s' % (found[0]['id'], args.lang.upper(), args.sid))
        return 1
    fetcher = Fetcher(opener or urllib.request.urlopen, max_requests=max_requests, sleep=sleep, log=log)
    status = run(args.sid, index, args.out, fetcher, args.lang)
    print('%s, requests made: %d' % (status, fetcher.count))
    return EXIT.get(status, EXIT['error'])


def _main_event(args, opener, sleep, log, max_requests, now):
    fetcher = Fetcher(opener or urllib.request.urlopen, max_requests=max_requests, sleep=sleep, log=log)
    try:
        index = _load(args.index)
        check_server(index, args.lang)
        event, main = find_story(index, args.event)
        if not main and not is_closed(event, now):
            raise ValueError('event %d has not closed on the %s server yet' % (event['id'], args.lang.upper()))
        r = run_event(event, index, args.out, fetcher, main, args.lang)
    except Exception as e:  # noqa: BLE001 - reported to the pipeline as a JSON line
        print(json.dumps({'status': 'error', 'requests': fetcher.count, 'sids': [], 'error': '%s: %s' % (type(e).__name__, e)}))
        return 1
    print(json.dumps(r))
    return EXIT[r['status']]


def _main_banners(args, opener, sleep, log, now):
    # The fallback mirror is asked only after the primary fails, so each banner costs at most two requests.
    fetcher = Fetcher(opener or urllib.request.urlopen, max_requests=2 * BANNER_MAX, sleep=sleep, log=log)
    try:
        tokens = args.banners.split(',')
        if len(set(tokens)) != len(tokens) or not all(re.match(r'^\d{1,5}$', t) or MAIN_BANNER_RE.match(t) for t in tokens):
            raise ValueError('bad id list')
        index = _load(args.index)
        check_server(index, args.lang)
        by_id = {e['id']: e for e in index['events']}
        events = [by_id[int(x)] for x in tokens if x.isdigit()]
        full = _load(args.state)
        # The images behind an event are the same on both servers, so either language's fetch makes its JP banner due;
        # the JP banner's own record is kept apart from the TC one.
        fetched = [full['events'], full.get('jp') or {}] if args.lang == 'jp' else [full['events']]
        state = fetched[-1]
        has_assets = lambda i: any((f.get(str(i)) or {}).get('assets') == 'done' for f in fetched)
        main_record = full.get('jpMainBanner' if args.lang == 'jp' else 'mainBanner') or {}
        today = time.strftime('%Y-%m-%d', time.gmtime(now))
        for e in events:
            st = state.get(str(e['id'])) or {}
            # A running event's banner: at most one try a day (a 404 then is not final, see bannerTriedAt).
            early = args.lang == 'tc' and is_running(e, now) and st.get('bannerTriedAt') != today
            if args.lang == 'jp' and not is_closed(e, now):
                raise ValueError('event %d has not closed on the JP server yet' % e['id'])
            if st.get('banner') or not (has_assets(e['id']) or early):
                raise ValueError('event %d is not due for a banner' % e['id'])
        # Main-story banners: listed by a chapter in `mains` (no event shares its id), fetched, not yet recorded.
        chapter_of = {g.get('banner'): m for m in index.get('mains') or [] if m['id'] not in by_id for g in m.get('groups') or []}
        mains = [x for x in tokens if not x.isdigit()]
        for n in mains:
            m = chapter_of.get(n)
            if m is None or not has_assets(m['id']) or n in main_record:
                raise ValueError('main-story banner %s is not due' % n)
        r = run_banners(events, args.out, fetcher, mains, args.lang)
    except Exception as e:  # noqa: BLE001 - reported to the pipeline as a JSON line
        print(json.dumps({'status': 'error', 'requests': fetcher.count, 'events': [], 'mains': [], 'error': '%s: %s' % (type(e).__name__, e)}))
        return 1
    print(json.dumps(r))
    return 0


def _main_chibis(args, opener, sleep, log):
    # One skeleton plus two files per set.
    fetcher = Fetcher(opener or urllib.request.urlopen, max_requests=1 + 2 * CHIBI_MAX, sleep=sleep, log=log)
    try:
        names = args.chibis.split(',') if args.chibis else []
        if len(names) > CHIBI_MAX or len(set(names)) != len(names) or not all(CHIBI_RE.match(n) for n in names):
            raise ValueError('bad chibi list')
        listed = set(_load(args.chibi_index)['chibis'])
        state = _load(args.state)
        recorded = state.get('chibi') or {}
        skel = state.get('chibiSkel')
        if skel == 'missing' or state.get('chibiHalted'):
            raise ValueError('the chibi lane is stopped (skeleton missing or lane halted)')
        for n in names:
            if n not in listed or n in recorded:
                raise ValueError('chibi %s is not due' % n)
        r = run_chibis(names, args.out, fetcher, skel=skel != 'done')
    except Exception as e:  # noqa: BLE001 - reported to the pipeline as a JSON line
        print(json.dumps({'status': 'error', 'requests': fetcher.count, 'skel': None, 'chibis': [], 'error': '%s: %s' % (type(e).__name__, e)}))
        return 1
    print(json.dumps(r))
    return 0


if __name__ == '__main__':
    sys.exit(main())
