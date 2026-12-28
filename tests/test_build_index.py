import io
import json
import os
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))
import build_index as bi  # noqa: E402

DAY = 86400 * 1000
NOW = 100 * DAY


def ev(i, start):
    return {'id': i, 'name': 'E%d' % i, 'unit': 'light_sound', 'eventType': 'marathon', 'startAt': start, 'closedAt': start + 9 * DAY}


def story(i):
    return {'eventId': i, 'assetbundleName': 'event_%d' % i, 'bannerGameCharacterUnitId': 1,
            'eventStoryEpisodes': [{'episodeNo': 2, 'title': 'b', 'scenarioId': 'event_%d_02' % i},
                                   {'episodeNo': 1, 'title': 'a', 'scenarioId': 'event_%d_01' % i}]}


EVENTS = {9: ev(9, 10 * DAY), 12: ev(12, 50 * DAY), 20: ev(20, 200 * DAY)}
STORIES = [story(9), story(12), story(20)]
UNITS = [{'id': 1, 'gameCharacterId': 1, 'unit': 'light_sound', 'colorCode': '#33aaee'}]


class GetRetryTest(unittest.TestCase):
    def run_get(self, answers):
        with mock.patch.object(bi.urllib.request, 'urlopen', side_effect=answers) as u, \
                mock.patch.object(bi.time, 'sleep') as sl, mock.patch('builtins.print'):
            try:
                return bi.get('events'), u.call_count, sl.call_count
            except urllib.error.HTTPError as e:
                return e.code, u.call_count, sl.call_count

    def err(self, code):
        return urllib.error.HTTPError('u', code, 'x', {}, None)

    def test_a_passing_503_is_asked_again(self):
        self.assertEqual(self.run_get([self.err(503), self.err(503), io.BytesIO(b'[1]')]), ([1], 3, 2))

    def test_a_lasting_503_still_fails(self):
        self.assertEqual(self.run_get([self.err(503)] * 9), (503, 5, 4))

    def test_a_404_is_not_retried(self):
        self.assertEqual(self.run_get([self.err(404)] * 9), (404, 1, 0))


class BuildRowsTest(unittest.TestCase):
    def test_build_rows_sorts_newest_first_and_skips_future(self):
        rows = bi.build_rows(EVENTS, STORIES, UNITS, now_ms=NOW, jp_ids=set(), event_chars={})
        self.assertEqual([r['id'] for r in rows], [12, 9])
        self.assertEqual(rows[0]['eps'], [[1, 'a', 'event_12_01'], [2, 'b', 'event_12_02']])
        self.assertEqual(rows[0]['color'], '#33aaee')
        self.assertFalse(any(r['jp'] for r in rows))

    def test_rows_carry_close_time_or_none(self):
        rows = bi.build_rows(EVENTS, STORIES, UNITS, now_ms=NOW, jp_ids=set(), event_chars={})
        self.assertEqual(rows[0]['closed'], '1970-03-01T00:00:00Z')
        no_close = {**EVENTS, 12: {k: v for k, v in EVENTS[12].items() if k != 'closedAt'}}
        rows = bi.build_rows(no_close, STORIES, UNITS, now_ms=NOW, jp_ids=set(), event_chars={})
        self.assertIsNone(rows[0]['closed'])

    def test_jp_flag_comes_from_state(self):
        self.assertEqual(bi.jp_ids_from_state({'events': {'181': {'assets': 'jp'}, '173': {'assets': 'done'}}}), {181})
        self.assertEqual(bi.jp_ids_from_state(None), set())
        rows = bi.build_rows(EVENTS, STORIES, UNITS, now_ms=NOW, jp_ids={12}, event_chars={})
        self.assertTrue(next(r for r in rows if r['id'] == 12)['jp'])
        self.assertFalse(next(r for r in rows if r['id'] == 9)['jp'])

    def test_event_chars_dedupes_in_card_order(self):
        cards = [{'id': 1, 'characterId': 3}, {'id': 2, 'characterId': 1}, {'id': 3, 'characterId': 3}, {'id': 9, 'characterId': 7}]
        ec = [{'eventId': 9, 'cardId': 1}, {'eventId': 9, 'cardId': 2}, {'eventId': 9, 'cardId': 3},
              {'eventId': 9, 'cardId': 404}, {'eventId': 12, 'cardId': 9}]
        self.assertEqual(bi.event_chars(ec, cards), {9: [3, 1], 12: [7]})

    def test_build_rows_carries_chars_and_defaults_empty(self):
        rows = bi.build_rows(EVENTS, STORIES, UNITS, now_ms=NOW, jp_ids=set(), event_chars={9: [3, 1]})
        self.assertEqual([r['chars'] for r in rows], [[], [3, 1]])

    def test_unit_none_is_derived_from_cards(self):
        # Master data tags events[].unit only from #37 (2022-10) on; earlier box events are "none" there.
        chars = [{'id': 1, 'unit': 'light_sound'}, {'id': 2, 'unit': 'light_sound'}, {'id': 5, 'unit': 'idol'},
                 {'id': 21, 'unit': 'piapro'}]
        # Once the master data starts tagging (#14 here), "none" is the game's own mixed value: #15 stays none.
        events = {9: dict(ev(9, 10 * DAY), unit='none'), 12: dict(ev(12, 50 * DAY), unit='none'),
                  13: dict(ev(13, 60 * DAY), unit='none'), 14: dict(ev(14, 70 * DAY), unit='theme_park'),
                  15: dict(ev(15, 80 * DAY), unit='none')}
        stories = [story(9), story(12), story(13), story(14), story(15)]
        ec = {9: [2, 21, 1], 12: [1, 5, 21], 13: [21], 14: [1, 2], 15: [1, 2, 21]}
        rows = {r['id']: r['unit'] for r in bi.build_rows(events, stories, UNITS, now_ms=NOW, jp_ids=set(), event_chars=ec, chars=chars)}
        self.assertEqual(rows, {9: 'light_sound', 12: 'none', 13: 'none', 14: 'theme_park', 15: 'none'})
        self.assertEqual(bi.first_tagged_event(events), 14)
        self.assertEqual(bi.first_tagged_event({9: events[9]}), 0)

    def test_no_hard_coded_jp_boundary(self):
        self.assertFalse(hasattr(bi, 'JP_TEXT_FROM'))


def chapter(cid, bundle, eps):
    return {'id': cid, 'chapterNo': 1, 'assetbundleName': bundle,
            'episodes': [{'episodeNo': n, 'episodeNoLabel': lab, 'title': t, 'scenarioId': sid} for n, lab, t, sid in eps]}


UNIT_STORIES = [
    {'unit': 'piapro', 'seq': 1, 'chapters': [chapter(1, 'piapro-story-chapter', [(5, '第2章', 'y', 'vsleo_01_02'), (4, '第1章', 'x', 'vsleo_01_01')])]},
    {'unit': 'light_sound', 'seq': 2, 'chapters': [chapter(5, 'light-sound-story-chapter', [(1, '序幕', '序幕', 'leo_01_00')])]},
]
CHARS = [{'id': 1, 'unit': 'light_sound'}, {'id': 21, 'unit': 'piapro'}, {'id': 2, 'unit': 'light_sound'}]


class BuildMainsTest(unittest.TestCase):
    def test_bands_first_vs_last_with_labels_and_members(self):
        rows = bi.build_mains(UNIT_STORIES, CHARS)
        self.assertEqual([(r['id'], r['unit']) for r in rows], [(9005, 'light_sound'), (9001, 'piapro')])
        self.assertEqual(rows[0]['eps'], [[1, '序幕', 'leo_01_00', '序幕']])
        self.assertEqual(rows[1]['eps'][0], [4, 'x', 'vsleo_01_01', '第1章'])
        self.assertEqual(rows[0]['chars'], [1, 2])
        self.assertEqual(rows[1]['chars'], [21])
        self.assertEqual((rows[0]['type'], rows[0]['closed'], rows[0]['bundle']), ('main', None, 'light-sound-story-chapter'))

    def test_groups_carry_banner_world_and_outline(self):
        groups = [{'id': 6, 'unit': 'light_sound', 'unitEpisodeCategory': 'none', 'outline': 'L', 'assetbundleName': 'main_lightsound'},
                  {'id': 2, 'unit': 'piapro', 'unitEpisodeCategory': 'idol', 'outline': 'B', 'assetbundleName': 'main_idol_piapro'},
                  {'id': 1, 'unit': 'piapro', 'unitEpisodeCategory': 'light_sound', 'outline': 'A', 'assetbundleName': 'main_lightsound_piapro'}]
        rows = bi.build_mains(UNIT_STORIES, CHARS, groups)
        self.assertEqual(rows[0]['groups'], [{'banner': 'main_lightsound', 'world': None, 'outline': 'L'}])
        self.assertEqual([g['banner'] for g in rows[1]['groups']], ['main_lightsound_piapro', 'main_idol_piapro'])
        self.assertEqual(rows[1]['groups'][0]['world'], 'light_sound')
        with self.assertRaises(ValueError):
            bi.build_mains(UNIT_STORIES, CHARS, [dict(groups[0], assetbundleName='../x')])

    def test_problems_and_losses_of_a_truncated_list(self):
        g = lambda b, w=None, o='x': {'banner': b, 'world': w, 'outline': o}
        good = [{'id': 9005, 'eps': [[1, 'a', 'leo_01_00']], 'groups': [g('main_lightsound')]},
                {'id': 9001, 'eps': [[4, 'b', 'vsleo_01_01']], 'groups': [g('main_lightsound_piapro', 'light_sound'), g('main_idol_piapro', 'idol')]}]
        self.assertEqual(bi.mains_problems(good), [])
        self.assertEqual(bi.mains_lost(good, good), [])
        self.assertEqual(bi.mains_lost(None, []), [])
        self.assertTrue(bi.mains_problems([dict(good[0], groups=[])]))
        self.assertTrue(bi.mains_problems([dict(good[0], groups=[g('main_lightsound', o=' ')])]))
        self.assertTrue(bi.mains_problems([dict(good[1], groups=[g('main_a', 'idol'), g('main_b', 'idol')])]))
        self.assertTrue(bi.mains_problems([good[0], dict(good[0], id=9002)]))
        self.assertEqual(bi.mains_lost(good, [good[0]]), ['chapter 9001'])
        self.assertEqual(bi.mains_lost(good, [good[0], dict(good[1], groups=good[1]['groups'][:1])]), ['banner main_idol_piapro'])
        self.assertEqual(bi.mains_lost(good, [dict(good[0], eps=[]), good[1]]), ['episode leo_01_00'])
        self.assertEqual(bi.mains_lost(good, [dict(good[0], groups=[g('main_lightsound', o='')]), good[1]]), ['outline main_lightsound'])

    def test_main_keeps_committed_main_stories_when_master_data_shrinks(self):
        import tempfile
        from unittest import mock
        stories = [{'unit': 'light_sound', 'seq': 2, 'chapters': [chapter(5, 'light-sound-story-chapter', [(1, '序幕', '序幕', 'leo_01_00')])]}]
        groups = [{'id': 6, 'unit': 'light_sound', 'unitEpisodeCategory': 'none', 'outline': 'L', 'assetbundleName': 'main_lightsound'}]
        full = [{'id': c, 'characterType': 'game_character', 'characterId': c} for c in range(1, 27)]
        costumes = [{'character2dId': c, 'spineAssetbundleName': f'v2_sd_{c:02d}c_school', 'live2dAssetbundleName': f'v2_{c:02d}c'} for c in range(1, 27)]
        base = {'events': [], 'eventStories': [], 'gameCharacters': [], 'gameCharacterUnits': [], 'eventCards': [], 'cards': [],
                'costume2ds': costumes, 'character2ds': full}
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, 'index.json')
            def run(us, gs):
                data = dict(base, unitStories=us, unitStoryEpisodeGroups=gs)
                with mock.patch.object(bi, 'get', side_effect=lambda t: data[t]), mock.patch('builtins.print'):
                    bi.main([out, '--state', os.path.join(d, 'none.json'), '--chibi', os.path.join(d, 'chibi.json'),
                             '--outlines', os.path.join(d, 'outlines.json')])
                with open(out, encoding='utf-8') as f:
                    return json.load(f)['mains']
            first = run(stories, groups)
            self.assertEqual(first[0]['groups'][0]['outline'], 'L')
            self.assertEqual(run([], []), first)                                   # table came back empty
            self.assertEqual(run(stories, []), first)                              # groups missing
            self.assertEqual(run(stories, [dict(groups[0], outline='')]), first)   # outline emptied
            with self.assertRaises(SystemExit):                                    # nothing committed to keep
                os.remove(out)
                run(stories, [])

    def test_rejects_a_bundle_that_is_not_a_plain_path_segment(self):
        bad = [{'unit': 'idol', 'seq': 3, 'chapters': [chapter(3, '../x', [(1, '序幕', 'a', 'mmj_01_00')])]}]
        with self.assertRaises(ValueError):
            bi.build_mains(bad, CHARS)


class BuildChibiTest(unittest.TestCase):
    C2D = [{'id': 1, 'characterType': 'game_character', 'characterId': 1},
           {'id': 2, 'characterType': 'game_character', 'characterId': 21, 'isEnabledFlipDisplay': False},
           {'id': 3, 'characterType': 'sub_game_character', 'characterId': 15},
           {'id': 4, 'characterType': 'mob', 'characterId': 900}]

    def row(self, c2d, live, spine):
        return {'character2dId': c2d, 'live2dAssetbundleName': live, 'spineAssetbundleName': spine}

    def test_only_game_characters_v2_chibis(self):
        r = bi.build_chibi([
            self.row(1, 'v2_01ichika_school01', 'v2_sd_01ichika_school'),
            self.row(1, 'v2_01ichika_school02', 'v2_sd_01ichika_school'),
            self.row(1, 'v2_01ichika_casual', 'v2_sd_01ichika_casual'),
            self.row(1, '01ichika_normal', 'sd_01ichika_normal'),        # old family: another skeleton
            self.row(1, 'v2_01ichika_x', None),
            self.row(1, None, 'v2_sd_01ichika_kakizome'),                # seasonal set without a costume name
            self.row(2, 'v2_21miku_street', 'v2_sd_21miku_street'),
            self.row(2, 'v2_21miku_odd', 'v2_sd_22rin_street'),          # number does not match the character
            self.row(3, 'v2_15nene_casual', 'v2_sd_15nene_casual'),      # not a game_character row
            self.row(4, 'mob', 'v2_sd_staff001'),
            self.row(2, 'clb', 'v2_sd_kitty'),
            self.row(1, 'bad', 'v2_sd_01ichika_../x'),
        ], self.C2D)
        self.assertEqual(r['chibis'], ['v2_sd_01ichika_casual', 'v2_sd_01ichika_kakizome', 'v2_sd_01ichika_school', 'v2_sd_21miku_street'])
        self.assertEqual(r['costumes'], {'v2_01ichika_casual': 'v2_sd_01ichika_casual', 'v2_01ichika_school01': 'v2_sd_01ichika_school',
                                         'v2_01ichika_school02': 'v2_sd_01ichika_school', 'v2_21miku_street': 'v2_sd_21miku_street'})
        self.assertEqual(r['default'], {'1': 'v2_sd_01ichika_school', '21': 'v2_sd_21miku_street'})
        self.assertEqual(r['chars'], {'1': 1, '2': 21})
        self.assertEqual(r['noflip'], ['v2_sd_21miku_street'])

    def test_lacking_lists_characters_without_a_chibi(self):
        full = {'default': {str(c): f'v2_sd_{c:02d}x_school' for c in range(1, 27)}}
        self.assertEqual(bi.chibi_lacking(full), [])
        del full['default']['17']
        self.assertEqual(bi.chibi_lacking(full), [17])
        self.assertEqual(bi.chibi_lacking({'default': {'1': 'v2_sd_01ichika_school'}}), list(range(2, 27)))

    def test_lost_lists_dropped_entries_only(self):
        old = {'chibis': ['a', 'b'], 'costumes': {'x': 'a', 'y': 'b'}, 'chars': {'1': 1, '2': 2}, 'default': {'1': 'a'}}
        grown = {'chibis': ['a', 'b', 'c'], 'costumes': {'x': 'a', 'y': 'b', 'z': 'c'}, 'chars': {'1': 1, '2': 2, '3': 3}}
        self.assertEqual(bi.chibi_lost(old, grown), [])
        self.assertEqual(bi.chibi_lost(None, grown), [])
        self.assertEqual(bi.chibi_lost(old, {'chibis': ['a'], 'costumes': {'x': 'a'}, 'chars': {'1': 1}}),
                         ['chibis:b', 'costumes:y', 'chars:2'])
        self.assertEqual(bi.chibi_lost(dict(old, noflip=['a', 'b']), dict(grown, noflip=['a'])), ['noflip:b'])
        self.assertEqual(bi.chibi_lost(old, dict(grown, noflip=['a'])), [])          # first noflip list: growth
        # Same keys, other values: a remap counts as a loss too.
        self.assertEqual(bi.chibi_lost(old, dict(grown, costumes={'x': 'b', 'y': 'b'}, chars={'1': 1, '2': 5})),
                         ['costumes:x', 'chars:2'])

    def test_main_keeps_catalogue_that_would_shrink_or_lack_characters(self):
        import tempfile
        from unittest import mock
        full = [{'id': c, 'characterType': 'game_character', 'characterId': c} for c in range(1, 27)]
        rows = [self.row(c, f'v2_{c:02d}c_school01', f'v2_sd_{c:02d}c_school') for c in range(1, 27)]
        extra = self.row(1, 'v2_01c_casual', 'v2_sd_01c_casual')
        tables = {'events': [], 'eventStories': [], 'gameCharacters': [], 'gameCharacterUnits': [], 'eventCards': [], 'cards': [], 'unitStories': [], 'unitStoryEpisodeGroups': []}
        with tempfile.TemporaryDirectory() as d:
            cat = os.path.join(d, 'chibi.json')
            def run(costumes, c2d):
                data = dict(tables, costume2ds=costumes, character2ds=c2d)
                with mock.patch.object(bi, 'get', side_effect=lambda t: data[t]), mock.patch('builtins.print'):
                    bi.main([os.path.join(d, 'index.json'), '--state', os.path.join(d, 'none.json'), '--chibi', cat,
                             '--outlines', os.path.join(d, 'outlines.json')])
                with open(cat, 'rb') as f:
                    return f.read()
            first = run(rows + [extra], full)
            self.assertIn(b'v2_sd_01c_casual', first)
            self.assertEqual(run(rows, full), first)                      # one costume gone: kept byte for byte
            self.assertEqual(run(rows[:25] + [extra], full[:25]), first)  # a character gone: kept
            remapped = [extra] + [self.row(c, f'v2_{c:02d}c_school01', 'v2_sd_01c_casual' if c == 1 else f'v2_sd_{c:02d}c_school')
                                  for c in range(1, 27)] + [self.row(1, 'v2_01c_spare', 'v2_sd_01c_school')]
            self.assertEqual(run(remapped, full), first)                  # same keys, a costume remapped: kept
            grown = run(rows + [extra, self.row(2, 'v2_02c_casual', 'v2_sd_02c_casual')], full)
            self.assertIn(b'v2_sd_02c_casual', grown)                     # growth is written

    def test_default_prefers_school_then_casual(self):
        r = bi.build_chibi([self.row(1, 'a', 'v2_sd_01ichika_band'), self.row(1, 'b', 'v2_sd_01ichika_casual')], self.C2D)
        self.assertEqual(r['default'], {'1': 'v2_sd_01ichika_casual'})


if __name__ == '__main__':
    unittest.main()


class OutlinesTest(unittest.TestCase):
    ROWS = [{'id': 12}, {'id': 9}]

    def test_outline_per_indexed_event_trimmed_and_keyed_by_string_id(self):
        stories = [{'eventId': 12, 'outline': ' 開場。\n然後── '}, {'eventId': 9, 'outline': '九'}, {'eventId': 20, 'outline': '未開始'}]
        self.assertEqual(bi.build_outlines(stories, self.ROWS), {'12': '開場。\n然後──', '9': '九'})

    def test_missing_outline_keeps_the_committed_one_and_empty_is_left_out(self):
        stories = [{'eventId': 12, 'outline': ''}, {'eventId': 9}]
        self.assertEqual(bi.build_outlines(stories, self.ROWS, {'12': '舊的'}), {'12': '舊的'})
        self.assertEqual(bi.build_outlines(stories, self.ROWS, None), {})
