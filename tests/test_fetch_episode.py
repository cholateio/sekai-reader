import calendar
import json
import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))
import fetch_episode as fe  # noqa: E402


class FakeResponse:
    def __init__(self, body):
        self.body = body

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class FakeOpener:
    def __init__(self, bodies=None, missing=()):
        self.requests = []
        self.bodies = bodies or {}
        self.missing = set(missing)

    def __call__(self, req, timeout=None):
        self.requests.append(req)
        if req.full_url in self.missing:
            import urllib.error
            raise urllib.error.HTTPError(req.full_url, 404, 'Not Found', {}, None)
        return FakeResponse(self.bodies.get(req.full_url, b'x'))


def primary(bundle, sid):
    return fe.scenario_urls(bundle, sid)[0]


def fallback(bundle, sid):
    return fe.scenario_urls(bundle, sid)[1]


def banner_primary(bundle):
    return fe.banner_urls(bundle)[0]


class FetcherTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.sleeps = []

    def tearDown(self):
        self.tmp.cleanup()

    def fetcher(self, opener, **kw):
        return fe.Fetcher(opener, sleep=self.sleeps.append, log=lambda *a: None, **kw)

    def test_existing_file_is_not_requested(self):
        dest = os.path.join(self.dir, 'a.webp')
        open(dest, 'wb').close()
        opener = FakeOpener()
        self.assertFalse(self.fetcher(opener).get('https://example.test/a.webp', dest))
        self.assertEqual(opener.requests, [])

    def test_download_writes_file(self):
        opener = FakeOpener({'https://example.test/a': b'data'})
        dest = os.path.join(self.dir, 'sub', 'a')
        self.assertTrue(self.fetcher(opener).get('https://example.test/a', dest))
        with open(dest, 'rb') as f:
            self.assertEqual(f.read(), b'data')

    def test_budget_of_40_then_exhausted_without_raise(self):
        f = self.fetcher(FakeOpener())
        for i in range(40):
            self.assertTrue(f.get('https://example.test/%d' % i, os.path.join(self.dir, str(i))))
        self.assertFalse(f.exhausted)
        self.assertFalse(f.get('https://example.test/41', os.path.join(self.dir, '41')))
        self.assertTrue(f.exhausted)
        self.assertFalse(os.path.exists(os.path.join(self.dir, '41')))

    def test_headers_have_user_agent_and_no_referer(self):
        opener = FakeOpener()
        self.fetcher(opener).get('https://example.test/a', os.path.join(self.dir, 'a'))
        req = opener.requests[0]
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertNotIn('referer', headers)
        self.assertIn('sekai-reader', headers['user-agent'])
        self.assertNotIn('github.com', headers['user-agent'])

    def test_sleeps_five_seconds_between_requests(self):
        f = self.fetcher(FakeOpener())
        f.get('https://example.test/a', os.path.join(self.dir, 'a'))
        self.assertEqual(self.sleeps, [])
        f.get('https://example.test/b', os.path.join(self.dir, 'b'))
        self.assertEqual(self.sleeps, [5.0])

    def test_kana_ratio(self):
        self.assertEqual(fe.kana_ratio({'TalkData': [{'Body': '今天天氣真好'}]}), 0.0)
        self.assertGreater(fe.kana_ratio({'TalkData': [{'Body': 'きょうはいい天気ですね'}]}), 0.5)
        self.assertEqual(fe.kana_ratio({'TalkData': []}), 0.0)
        self.assertEqual(fe.kana_ratio({}), 0.0)


class PlanTest(unittest.TestCase):
    ASSET = {
        'm_Name': 'event_9_01', 'FirstBackground': 'bg_a',
        'TalkData': [{'WindowDisplayName': '一歌', 'Body': '早安。'}, {'WindowDisplayName': '咲希的訊息'},
                     {'WindowDisplayName': '真堂'}, {'WindowDisplayName': '星乃一歌'}],
        'Snippets': [{'Action': 1, 'ReferenceIndex': 0}],
        'SpecialEffectData': [{'EffectType': 7, 'StringVal': 'bg_b'}, {'EffectType': 8, 'StringVal': '中庭'},
                              {'EffectType': 7, 'StringVal': 'bg_a'}],
    }
    CHARS = [{'id': 1, 'first': '星乃', 'given': '一歌'}, {'id': 2, 'first': '天馬', 'given': '咲希'}]

    def test_backgrounds_in_order_without_duplicates(self):
        self.assertEqual(fe.backgrounds(self.ASSET), ['bg_a', 'bg_b'])

    def test_characters_resolve_names_and_skip_side_characters(self):
        self.assertEqual(fe.character_ids(self.ASSET, self.CHARS), [1, 2])

    def test_urls(self):
        self.assertEqual(fe.scenario_urls('event_x_2025', 'event_9_01'), [
            'https://storage.pjsk.moe/sekai-tw-assets/event_story/event_x_2025/scenario/event_9_01.json',
            'https://storage.sekai.best/sekai-tc-assets/event_story/event_x_2025/scenario/event_9_01.asset'])
        self.assertEqual(fe.background_url('bg_a'),
                         'https://storage.pjsk.moe/sekai-jp-assets/scenario/background/bg_a/bg_a.webp')
        self.assertEqual(fe.sd_url(3),
                         'https://storage.pjsk.moe/sekai-jp-assets/bonds_honor/character/chr_sd_03_01/chr_sd_03_01.webp')

    def test_main_story_urls_use_the_unitstory_folder(self):
        self.assertEqual(fe.scenario_urls('light-sound-story-chapter', 'leo_01_00', main=True), [
            'https://storage.pjsk.moe/sekai-tw-assets/scenario/unitstory/light-sound-story-chapter/leo_01_00.json',
            'https://storage.sekai.best/sekai-tc-assets/scenario/unitstory/light-sound-story-chapter/leo_01_00.asset'])
        for bad in ['../x', 'a/b', 'A', '']:
            with self.assertRaises(ValueError):
                fe.scenario_urls(bad, 'leo_01_00', main=True)

    def test_find_bundle(self):
        index = {'server': 'tc', 'events': [{'id': 9, 'bundle': 'event_x_2025', 'eps': [[1, 't', 'event_9_01']]}]}
        self.assertEqual(fe.find_bundle(index, 'event_9_01'), 'event_x_2025')
        with self.assertRaises(KeyError):
            fe.find_bundle(index, 'event_9_02')

    def test_run_end_to_end_with_fake_http(self):
        index = {'server': 'tc', 'events': [{'id': 9, 'bundle': 'b', 'eps': [[1, 't', 'event_9_01']]}], 'chars': self.CHARS}
        opener = FakeOpener({primary('b', 'event_9_01'): json.dumps(self.ASSET).encode()})
        with tempfile.TemporaryDirectory() as out:
            f = fe.Fetcher(opener, sleep=lambda s: None, log=lambda *a: None)
            fe.run('event_9_01', index, out, f)
            self.assertTrue(os.path.exists(os.path.join(out, 'event_9_01.asset')))
            self.assertTrue(os.path.exists(os.path.join(out, 'bg', 'bg_b.webp')))
            self.assertTrue(os.path.exists(os.path.join(out, 'sd', 'chr_sd_02_01.webp')))
            self.assertEqual(len(opener.requests), 5)
            fe.run('event_9_01', index, out, f)
            self.assertEqual(len(opener.requests), 5)

    def test_rejects_bad_sid(self):
        with self.assertRaises(ValueError):
            fe.run('../etc', {'server': 'tc', 'events': [], 'chars': []}, '/nonexistent', fe.Fetcher(FakeOpener()))


def talk(name, body):
    return {'WindowDisplayName': name, 'Body': body}


class EventTest(unittest.TestCase):
    CHARS = PlanTest.CHARS
    EP1 = {'FirstBackground': 'bg_a', 'TalkData': [talk('一歌', '今天一起練習吧。')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}
    EP2 = {'FirstBackground': 'bg_a', 'TalkData': [talk('咲希', '好啊，放學後見。')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}
    JP = {'FirstBackground': 'bg_a', 'TalkData': [talk('一歌', 'きょうはいっしょにれんしゅうしよう')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}
    EVENT = {'id': 9, 'bundle': 'b', 'eps': [[1, 't1', 'event_9_01'], [2, 't2', 'event_9_02']], 'closed': '2026-01-01T00:00:00Z'}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = self.tmp.name
        self.index = {'server': 'tc', 'events': [self.EVENT], 'chars': self.CHARS}

    def tearDown(self):
        self.tmp.cleanup()

    def opener(self, ep1=None):
        return FakeOpener({primary('b', 'event_9_01'): json.dumps(ep1 or self.EP1).encode(),
                           primary('b', 'event_9_02'): json.dumps(self.EP2).encode()})

    def fetcher(self, opener, **kw):
        return fe.Fetcher(opener, sleep=lambda s: None, log=lambda *a: None, **kw)

    def assets(self):
        found = []
        for root, _, files in os.walk(self.out):
            found += [f for f in files if f.endswith('.asset')]
        return found

    def test_run_event_japanese_episode_leaves_no_file(self):
        opener = self.opener(self.JP)
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.JP).encode()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'jp', 'requests': 2, 'sids': []})
        self.assertEqual(self.assets(), [])
        self.assertEqual(os.listdir(os.path.join(self.out, '.tmp')), [])

    def test_run_event_fetches_whole_event_and_reports_done(self):
        opener = self.opener()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'done', 'requests': 2 + 1 + 2, 'sids': ['event_9_01', 'event_9_02']})
        for rel in ['event_9_01.asset', 'event_9_02.asset', 'bg/bg_a.webp', 'sd/chr_sd_01_01.webp', 'sd/chr_sd_02_01.webp']:
            self.assertTrue(os.path.exists(os.path.join(self.out, rel)), rel)
        self.assertEqual(os.listdir(os.path.join(self.out, '.tmp')), [])

    def test_run_event_reuses_existing_files(self):
        fe.run_event(self.EVENT, self.index, self.out, self.fetcher(self.opener()))
        opener = self.opener()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r['status'], 'done')
        self.assertEqual(r['requests'], 0)

    def test_run_event_stops_at_budget_and_reports_partial(self):
        f = self.fetcher(self.opener(), max_requests=3)
        r = fe.run_event(self.EVENT, self.index, self.out, f)
        self.assertEqual(r, {'status': 'partial', 'requests': 3, 'sids': ['event_9_01']})
        self.assertTrue(f.exhausted)
        r2 = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(self.opener()))
        self.assertEqual(r2, {'status': 'done', 'requests': 2, 'sids': ['event_9_01', 'event_9_02']})

    def test_jp_recheck_turning_chinese_moves_script_into_place(self):
        fe.run_event(self.EVENT, self.index, self.out, self.fetcher(self.opener(self.JP)))
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(self.opener()))
        self.assertEqual(r['status'], 'done')
        self.assertTrue(os.path.exists(os.path.join(self.out, 'event_9_01.asset')))

    def test_existing_japanese_first_episode_is_still_classified_and_removed(self):
        with open(os.path.join(self.out, 'event_9_01.asset'), 'w', encoding='utf-8') as f:
            json.dump(self.JP, f)
        opener = self.opener()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'jp', 'requests': 0, 'sids': [], 'removed': ['event_9_01.asset']})
        self.assertEqual(self.assets(), [])

    def read(self, sid):
        with open(os.path.join(self.out, sid + '.asset'), encoding='utf-8') as f:
            return json.load(f)

    def test_primary_script_is_used_without_asking_the_fallback_and_gets_its_m_name(self):
        opener = self.opener()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r['status'], 'done')
        urls = [q.full_url for q in opener.requests]
        self.assertNotIn(fallback('b', 'event_9_01'), urls)
        self.assertNotIn(fallback('b', 'event_9_02'), urls)
        self.assertEqual(self.read('event_9_01')['m_Name'], 'event_9_01')
        self.assertEqual(self.read('event_9_01')['TalkData'], self.EP1['TalkData'])

    def test_an_existing_m_name_is_kept(self):
        opener = self.opener({**self.EP1, 'm_Name': 'from_the_file'})
        fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(self.read('event_9_01')['m_Name'], 'from_the_file')

    def test_primary_404_falls_back(self):
        opener = self.opener()
        opener.missing.add(primary('b', 'event_9_01'))
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'done', 'requests': 2 + 1 + 1 + 2, 'sids': ['event_9_01', 'event_9_02']})
        self.assertEqual(self.read('event_9_01')['m_Name'], 'event_9_01')

    def test_japanese_primary_falls_back_to_a_chinese_script(self):
        opener = self.opener(self.JP)
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r['status'], 'done')
        self.assertEqual(self.read('event_9_01')['TalkData'], self.EP1['TalkData'])
        self.assertEqual(os.listdir(os.path.join(self.out, '.tmp')), [])

    def test_primary_connection_error_falls_back(self):
        import urllib.error
        opener = self.opener()
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
        bad = primary('b', 'event_9_01')
        def flaky(req, timeout=None):
            if req.full_url == bad:
                opener.requests.append(req)
                raise urllib.error.URLError('EOF occurred in violation of protocol')
            return opener(req, timeout)
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(flaky))
        self.assertEqual(r['status'], 'done')

    def test_error_on_one_mirror_and_404_on_the_other_is_missing(self):
        import urllib.error
        opener = self.opener()
        opener.missing.add(fallback('b', 'event_9_01'))
        bad = primary('b', 'event_9_01')
        def flaky(req, timeout=None):
            if req.full_url == bad:
                raise urllib.error.HTTPError(bad, 503, 'busy', {}, None)
            return opener(req, timeout)
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(flaky))
        self.assertEqual(r, {'status': 'missing', 'requests': 2, 'sids': []})

    def test_errors_on_every_mirror_raise(self):
        import urllib.error
        def down(req, timeout=None):
            raise urllib.error.URLError('down')
        with self.assertRaises(urllib.error.URLError):
            fe.run_event(self.EVENT, self.index, self.out, self.fetcher(down))
        self.assertEqual(self.assets(), [])

    def test_budget_runs_out_between_mirrors_reports_partial(self):
        opener = self.opener()
        opener.missing.add(primary('b', 'event_9_01'))
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener, max_requests=1))
        self.assertEqual(r, {'status': 'partial', 'requests': 1, 'sids': []})
        self.assertEqual(self.assets(), [])

    def test_single_episode_run_falls_back_and_stamps_m_name(self):
        opener = self.opener()
        opener.missing.add(primary('b', 'event_9_01'))
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
        self.assertEqual(fe.run('event_9_01', self.index, self.out, self.fetcher(opener)), 'done')
        self.assertEqual(self.read('event_9_01')['m_Name'], 'event_9_01')

    def test_single_episode_run_falls_back_from_japanese_or_invalid(self):
        for bad in [json.dumps(self.JP).encode(), b'<html>oops</html>']:
            with self.subTest(bad=bad[:6]):
                for f in self.assets():
                    os.remove(os.path.join(self.out, f))
                opener = self.opener()
                opener.bodies[primary('b', 'event_9_01')] = bad
                opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
                self.assertEqual(fe.run('event_9_01', self.index, self.out, self.fetcher(opener)), 'done')
                self.assertEqual(self.read('event_9_01')['TalkData'], self.EP1['TalkData'])

    def test_malformed_background_fields_fall_back_instead_of_sticking(self):
        for broken in [{'FirstBackground': 7}, {'FirstBackground': []}, {'SpecialEffectData': ['x']},
                       {'SpecialEffectData': 3}, {'SpecialEffectData': [{'EffectType': 7, 'StringVal': []}]},
                       {'SpecialEffectData': [{'EffectType': 8, 'StringVal': 5}]}]:
            with self.subTest(broken=broken):
                for f in self.assets():
                    os.remove(os.path.join(self.out, f))
                opener = self.opener({**self.EP1, **broken})
                opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.EP1).encode()
                r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
                self.assertEqual(r['status'], 'done')
                self.assertEqual(self.read('event_9_01')['FirstBackground'], 'bg_a')

    def test_single_episode_run_keeps_nothing_when_every_mirror_is_japanese(self):
        opener = self.opener(self.JP)
        opener.bodies[fallback('b', 'event_9_01')] = json.dumps(self.JP).encode()
        self.assertEqual(fe.run('event_9_01', self.index, self.out, self.fetcher(opener)), 'jp')
        self.assertEqual(self.assets(), [])

    def test_cli_single_episode_exit_codes(self):
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        cases = [(self.EP1, None, 0), (self.JP, self.JP, 3)]
        for i, (ep1, fb, code) in enumerate(cases):
            opener = self.opener(ep1)
            if fb is not None:
                opener.bodies[fallback('b', 'event_9_01')] = json.dumps(fb).encode()
            out = os.path.join(self.out, 'raw%d' % i)
            with open(os.devnull, 'w') as devnull:
                import contextlib
                with contextlib.redirect_stdout(devnull):
                    got = fe.main(['event_9_01', '--index', idx, '--out', out], opener=opener, sleep=lambda s: None,
                                  log=lambda *a: None, now=calendar.timegm((2026, 6, 1, 0, 0, 0)))
            self.assertEqual(got, code)

    def test_cli_bad_index_still_prints_json_error(self):
        import io
        from contextlib import redirect_stdout
        bad = os.path.join(self.out, 'bad.json')
        with open(bad, 'w') as f:
            f.write('{not json')
        for idx in [bad, os.path.join(self.out, 'missing.json')]:
            buf = io.StringIO()
            with redirect_stdout(buf):
                self.assertEqual(fe.main(['--event', '9', '--index', idx], opener=FakeOpener(), sleep=lambda s: None), 1)
            self.assertEqual(json.loads(buf.getvalue().strip().splitlines()[-1])['status'], 'error')

    def test_help_documents_limits_and_exit_codes(self):
        import io
        from contextlib import redirect_stdout
        buf = io.StringIO()
        with redirect_stdout(buf), self.assertRaises(SystemExit):
            fe.main(['--help'])
        text = buf.getvalue()
        for needle in ['40', '5 s', 'jp 3', 'partial 4', '--event']:
            self.assertIn(needle, text)

    def cli(self, ep1=None, **kw):
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        lines = []
        code = fe.main(['--event', '9', '--index', idx, '--out', os.path.join(self.out, 'raw')],
                       opener=self.opener(ep1), sleep=lambda s: None, log=lambda *a: lines.append(a), **kw)
        return code, lines

    def test_first_script_404_reports_missing_without_file(self):
        opener = self.opener()
        opener.missing.update(fe.scenario_urls('b', 'event_9_01'))
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'missing', 'requests': 2, 'sids': []})
        self.assertEqual(self.assets(), [])

    def test_later_script_404_reports_missing_with_fetched_sids(self):
        opener = self.opener()
        opener.missing.update(fe.scenario_urls('b', 'event_9_02'))
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'missing', 'requests': 5, 'sids': ['event_9_01']})

    def test_background_404_is_recorded_as_missing_and_the_event_still_completes(self):
        # Owner, 2026-11-08: events 162 and 171 each lack one background on the mirror; the episode is built
        # with a plain panel there instead of the whole event failing. The marker stops further requests.
        opener = self.opener()
        opener.missing.add(fe.background_url('bg_a'))
        r = fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertEqual(r['status'], 'done')
        self.assertTrue(os.path.exists(os.path.join(self.out, 'bg', 'bg_a.missing')))
        self.assertFalse(os.path.exists(os.path.join(self.out, 'bg', 'bg_a.webp')))
        before = len(opener.requests)
        fe.run_event(self.EVENT, self.index, self.out, self.fetcher(opener))
        self.assertNotIn(fe.background_url('bg_a'), [q.full_url for q in opener.requests[before:]])

    def test_background_server_error_is_still_an_error(self):
        import urllib.error
        opener = self.opener()
        url = fe.background_url('bg_a')
        inner = opener.__call__
        def broken(req, timeout=None):
            if req.full_url == url:
                raise urllib.error.HTTPError(url, 500, 'boom', {}, None)
            return inner(req, timeout)
        with self.assertRaises(Exception):
            fe.run_event(self.EVENT, self.index, self.out, self.fetcher(broken))

    def test_cli_missing_exit_code_5(self):
        import io
        from contextlib import redirect_stdout
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        opener = self.opener()
        opener.missing.update(fe.scenario_urls('b', 'event_9_01'))
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = fe.main(['--event', '9', '--index', idx, '--out', os.path.join(self.out, 'raw')], opener=opener, sleep=lambda s: None, log=lambda *a: None)
        self.assertEqual(code, 5)
        self.assertEqual(json.loads(buf.getvalue().strip().splitlines()[-1])['status'], 'missing')

    def test_cli_event_exit_codes(self):
        import io
        from contextlib import redirect_stdout
        buf = io.StringIO()
        with redirect_stdout(buf):
            self.assertEqual(self.cli(self.JP)[0], 3)
            self.assertEqual(self.cli(max_requests=3)[0], 4)
            self.assertEqual(self.cli()[0], 0)
        last = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual(last['status'], 'done')

    def test_cli_unknown_event_is_error(self):
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        import io
        from contextlib import redirect_stdout
        with redirect_stdout(io.StringIO()):
            self.assertEqual(fe.main(['--event', '99', '--index', idx], opener=FakeOpener(), sleep=lambda s: None), 1)


class ScriptValidityTest(unittest.TestCase):
    CHARS = PlanTest.CHARS
    TC = {'FirstBackground': 'bg_a', 'TalkData': [talk('一歌', '今天一起練習吧。')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}
    JP = EventTest.JP
    E9 = {'id': 9, 'bundle': 'b9', 'eps': [[1, 't', 'event_9_01'], [2, 't', 'event_9_02']]}
    E8 = {'id': 8, 'bundle': 'b8', 'eps': [[1, 't', 'event_8_01'], [2, 't', 'event_8_02'], [3, 't', 'event_8_03']]}
    E7 = {'id': 7, 'bundle': 'b7', 'eps': [[1, 't', 'event_7_01']], 'closed': '2026-01-01T00:00:00Z'}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def opener(self):
        bodies = {}
        for e in [self.E9, self.E8, self.E7]:
            for ep in e['eps']:
                bodies[primary(e['bundle'], ep[2])] = json.dumps(self.TC).encode()
        return FakeOpener(bodies)

    def fetcher(self, opener, **kw):
        return fe.Fetcher(opener, sleep=lambda s: None, log=lambda *a: None, **kw)

    def event(self, e, opener):
        return fe.run_event(e, {'server': 'tc', 'events': [e], 'chars': self.CHARS}, self.out, self.fetcher(opener))

    def assets(self):
        return sorted(f for f in os.listdir(self.out) if f.endswith('.asset'))

    def test_malformed_episode_is_error_and_leaves_no_script(self):
        opener = self.opener()
        opener.bodies[primary('b9', 'event_9_02')] = b'<html>oops</html>'
        r = self.event(self.E9, opener)
        self.assertEqual(r['status'], 'error')
        self.assertEqual(r['removed'], ['event_9_01.asset'])
        self.assertEqual(self.assets(), [])

    def test_existing_japanese_later_file_is_caught_and_listed(self):
        with open(os.path.join(self.out, 'event_8_03.asset'), 'w', encoding='utf-8') as f:
            json.dump(self.JP, f)
        r = self.event(self.E8, self.opener())
        self.assertEqual(r['status'], 'jp')
        self.assertIn('event_8_03.asset', r['removed'])
        self.assertEqual(self.assets(), [])

    def test_japanese_later_episode_removes_whole_event(self):
        opener = self.opener()
        opener.bodies[primary('b8', 'event_8_02')] = json.dumps(self.JP).encode()
        r = self.event(self.E8, opener)
        self.assertEqual(r['status'], 'jp')
        self.assertEqual(r['removed'], ['event_8_01.asset'])
        self.assertEqual(self.assets(), [])

    def test_schema_matches_parse_scenario(self):
        self.assertTrue(fe._valid_script(self.TC))
        for bad in [{'TalkData': []}, {'TalkData': [talk('a', 'b')]}, {'TalkData': ['x'], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]},
                    {'TalkData': [talk('a', 'b')], 'Snippets': ['x']}, {'TalkData': [talk('a', '')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]},
                    [], 'x', None,
                    {'TalkData': [{'Body': 123}], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]},
                    {'TalkData': [talk('a', 'b')], 'Snippets': [{'Action': True, 'ReferenceIndex': 0}]},
                    {'TalkData': [talk('a', 'b')], 'Snippets': [{'Action': 1, 'ReferenceIndex': False}]},
                    {'TalkData': [dict(talk('a', 'b'), Motions='x')], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]},
                    {'TalkData': [dict(talk('a', 'b'), WindowDisplayName=5)], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}]:
            self.assertFalse(fe._valid_script(bad), bad)

    def test_classification_exception_counts_as_invalid(self):
        orig = fe.kana_ratio
        fe.kana_ratio = lambda a: (_ for _ in ()).throw(TypeError('boom'))
        try:
            r = self.event(self.E7, self.opener())
        finally:
            fe.kana_ratio = orig
        self.assertEqual(r['status'], 'error')
        self.assertEqual(self.assets(), [])

    def test_nested_garbage_is_error(self):
        opener = self.opener()
        opener.bodies[primary('b9', 'event_9_01')] = json.dumps({'TalkData': [1, 2], 'Snippets': [{'Action': 1, 'ReferenceIndex': 0}]}).encode()
        self.assertEqual(self.event(self.E9, opener)['status'], 'error')

    def test_existing_invalid_script_returns_error_with_removed(self):
        self.assertEqual(self.event(self.E8, self.opener())['status'], 'done')
        with open(os.path.join(self.out, 'event_8_02.asset'), 'w') as f:
            f.write('{"TalkData": []}')
        r = self.event(self.E8, self.opener())
        self.assertEqual(r['status'], 'error')
        self.assertEqual(r['removed'], ['event_8_01.asset', 'event_8_02.asset', 'event_8_03.asset'])
        self.assertEqual(self.assets(), [])

    def test_cli_event_invalid_prints_removed_and_exits_1(self):
        import io
        from contextlib import redirect_stdout
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump({'server': 'tc', 'events': [self.E7], 'chars': self.CHARS}, f)
        raw = os.path.join(self.out, 'raw')
        os.makedirs(raw)
        with open(os.path.join(raw, 'event_7_01.asset'), 'w') as f:
            f.write('{"TalkData": []}')
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = fe.main(['--event', '7', '--index', idx, '--out', raw], opener=self.opener(), sleep=lambda s: None, log=lambda *a: None)
        self.assertEqual(code, 1)
        last = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual((last['status'], last['removed']), ('error', ['event_7_01.asset']))

    def test_scripts_for_option_is_gone(self):
        import io
        from contextlib import redirect_stderr
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            fe.main(['--scripts-for', '9'])


class ClosedGateTest(unittest.TestCase):
    """AGENTS.md: no story of an event still running on the TC server, by hand either."""
    CLOSE = '2026-11-20T06:59:00Z'
    EV = {'id': 185, 'bundle': 'b185', 'eps': [[1, 't', 'event_185_01']], 'closed': CLOSE}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.idx = os.path.join(self.tmp.name, 'index.json')

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, ev):
        with open(self.idx, 'w', encoding='utf-8') as f:
            json.dump({'server': 'tc', 'events': [ev], 'chars': PlanTest.CHARS}, f)

    def call(self, argv, now):
        import io
        from contextlib import redirect_stdout
        opener = FakeOpener()
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = fe.main(argv + ['--index', self.idx, '--out', os.path.join(self.tmp.name, 'raw')],
                           opener=opener, sleep=lambda s: None, log=lambda *a: None, now=now)
        return code, opener.requests, buf.getvalue()

    def test_is_closed_boundary_and_fail_closed(self):
        t = calendar.timegm(time.strptime(self.CLOSE, '%Y-%m-%dT%H:%M:%SZ'))
        self.assertFalse(fe.is_closed(self.EV, t - 1))
        self.assertTrue(fe.is_closed(self.EV, t))
        for bad in [None, '', '2026-11-20', 'soon', 5]:
            self.assertFalse(fe.is_closed(dict(self.EV, closed=bad), t + 10 ** 9), bad)
        self.assertFalse(fe.is_closed({'id': 1}, t + 10 ** 9))

    def test_cli_event_and_sid_refuse_a_running_event_without_any_request(self):
        t = calendar.timegm(time.strptime(self.CLOSE, '%Y-%m-%dT%H:%M:%SZ'))
        for ev in [self.EV, dict(self.EV, closed=None), {k: v for k, v in self.EV.items() if k != 'closed'}]:
            self.write(ev)
            code, reqs, out = self.call(['--event', '185'], t - 60)
            self.assertEqual((code, reqs), (1, []))
            self.assertEqual(json.loads(out.strip().splitlines()[-1])['status'], 'error')
            code, reqs, _ = self.call(['event_185_01'], t - 60)
            self.assertEqual((code, reqs), (1, []))

    MAIN = {'id': 9005, 'type': 'main', 'bundle': 'light-sound-story-chapter', 'eps': [[1, '序幕', 'leo_01_00', '序幕']], 'closed': None}

    def write_index(self, data):
        with open(self.idx, 'w', encoding='utf-8') as f:
            json.dump(dict(data, chars=PlanTest.CHARS), f)

    def test_cli_main_story_has_no_close_time_and_uses_unitstory(self):
        self.write_index({'server': 'tc', 'events': [self.EV], 'mains': [self.MAIN]})
        for argv in (['--event', '9005'], ['leo_01_00']):
            _, reqs, _ = self.call(argv, 0)
            self.assertTrue(reqs and reqs[0].full_url.endswith('/scenario/unitstory/light-sound-story-chapter/leo_01_00.json'), argv)

    def test_cli_main_story_is_known_by_its_list_not_its_type_field(self):
        # A row that only claims to be a main story is still an event and still waits for its close time.
        self.write_index({'server': 'tc', 'events': [dict(self.MAIN, id=185)]})
        code, reqs, _ = self.call(['--event', '185'], 0)
        self.assertEqual((code, reqs), (1, []))
        # An id in both lists is ambiguous: refused before any request.
        self.write_index({'server': 'tc', 'events': [dict(self.EV, id=9005)], 'mains': [self.MAIN]})
        code, reqs, _ = self.call(['--event', '9005'], 10 ** 10)
        self.assertEqual((code, reqs), (1, []))

    def test_cli_event_fetches_after_close(self):
        self.write(self.EV)
        t = calendar.timegm(time.strptime(self.CLOSE, '%Y-%m-%dT%H:%M:%SZ'))
        _, reqs, _ = self.call(['--event', '185'], t)
        self.assertGreater(len(reqs), 0)


WEBP = b'RIFF\x10\x00\x00\x00WEBPVP8 ' + b'\x00' * 8


class BannersTest(unittest.TestCase):
    E9 = {'id': 9, 'bundle': 'event_b9', 'eps': []}
    E8 = {'id': 8, 'bundle': 'event_b8', 'eps': []}
    E7 = {'id': 7, 'bundle': 'event_b7', 'eps': []}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = self.tmp.name
        self.sleeps = []

    def tearDown(self):
        self.tmp.cleanup()

    def fetcher(self, opener):
        return fe.Fetcher(opener, max_requests=2 * fe.BANNER_MAX, sleep=self.sleeps.append, log=lambda *a: None)

    def path(self, e):
        return os.path.join(self.out, 'banner', e['bundle'] + '.webp')

    def test_banner_urls_are_tw_then_tc_home_banner(self):
        self.assertEqual(fe.banner_urls('event_colors_2025'), [
            'https://storage.pjsk.moe/sekai-tw-assets/home/banner/event_colors_2025/event_colors_2025.webp',
            'https://storage.sekai.best/sekai-tc-assets/home/banner/event_colors_2025/event_colors_2025.webp'])

    def test_banners_done_missing_and_invalid(self):
        b8, b7 = fe.banner_urls('event_b8'), fe.banner_urls('event_b7')
        opener = FakeOpener({banner_primary('event_b9'): WEBP, b7[0]: b'<html>'}, missing=[*b8, b7[1]])
        r = fe.run_banners([self.E9, self.E8, self.E7], self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'done', 'requests': 5, 'events': [
            {'id': 9, 'status': 'done'}, {'id': 8, 'status': 'missing'}, {'id': 7, 'status': 'error'}]})
        self.assertTrue(os.path.exists(self.path(self.E9)))
        self.assertFalse(os.path.exists(self.path(self.E8)))
        self.assertFalse(os.path.exists(self.path(self.E7)))  # not a WebP: no file left behind
        self.assertEqual(self.sleeps, [5.0] * 4)
        self.assertEqual([q.full_url for q in opener.requests[:1]], [banner_primary('event_b9')])  # primary served it

    def test_banner_falls_back_only_when_the_primary_fails(self):
        import urllib.error
        b9, b8 = fe.banner_urls('event_b9'), fe.banner_urls('event_b8')
        opener = FakeOpener({b9[1]: WEBP}, missing=[b9[0], b8[1]])
        inner = opener.__call__
        def flaky(req, timeout=None):
            if req.full_url == b8[0]:
                opener.requests.append(req)
                raise urllib.error.URLError('EOF occurred in violation of protocol')
            return inner(req, timeout)
        r = fe.run_banners([self.E9, self.E8], self.out, self.fetcher(flaky))
        # A primary error plus a fallback 404 is not proof the banner does not exist: error, asked again later.
        self.assertEqual(r['events'], [{'id': 9, 'status': 'done'}, {'id': 8, 'status': 'error'}])
        self.assertEqual([q.full_url for q in opener.requests], [b9[0], b9[1], b8[0], b8[1]])
        self.assertTrue(os.path.exists(self.path(self.E9)))

    def test_existing_banner_is_done_without_request(self):
        os.makedirs(os.path.join(self.out, 'banner'))
        with open(self.path(self.E9), 'wb') as f:
            f.write(WEBP)
        opener = FakeOpener()
        r = fe.run_banners([self.E9], self.out, self.fetcher(opener))
        self.assertEqual((r['requests'], r['events']), (0, [{'id': 9, 'status': 'done'}]))
        self.assertEqual(opener.requests, [])

    def test_cli_banners_caps_at_four_and_rejects_bad_ids(self):
        import io
        from contextlib import redirect_stdout
        events = [{'id': i, 'bundle': 'event_b%d' % i, 'eps': []} for i in range(1, 7)]
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump({'server': 'tc', 'events': events, 'chars': []}, f)
        st = os.path.join(self.out, 'state.json')
        states = {str(i): {'assets': 'done'} for i in range(1, 7)}
        states['5'] = {'assets': 'pending'}
        states['6'] = {'assets': 'done', 'banner': 'missing'}
        with open(st, 'w', encoding='utf-8') as f:
            json.dump({'events': states}, f)
        self.assertEqual(fe.BANNER_MAX, 4)
        for arg in ['1,2,3,4,1', '1,99', '1;rm', '5', '6']:
            buf = io.StringIO()
            opener = FakeOpener()
            with redirect_stdout(buf):
                self.assertEqual(fe.main(['--banners', arg, '--index', idx, '--state', st], opener=opener, sleep=lambda s: None), 1)
            self.assertEqual(opener.requests, [])
            self.assertEqual(json.loads(buf.getvalue().strip().splitlines()[-1])['status'], 'error')
        sleeps = []
        buf = io.StringIO()
        opener = FakeOpener({banner_primary('event_b%d' % i): WEBP for i in range(1, 7)})
        with redirect_stdout(buf):
            code = fe.main(['--banners', '4,3', '--index', idx, '--state', st, '--out', self.out], opener=opener, sleep=sleeps.append, log=lambda *a: None)
        self.assertEqual(code, 0)
        self.assertEqual(sleeps, [5.0])
        last = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual(last['events'], [{'id': 4, 'status': 'done'}, {'id': 3, 'status': 'done'}])


    def test_cli_banner_of_a_running_event_once_a_day(self):
        # Owner-approved 2026-12-06: a started, unclosed event's banner may be asked before its story, once a UTC day.
        import calendar
        import io
        from contextlib import redirect_stdout
        now = calendar.timegm((2026, 12, 6, 10, 0, 0))
        events = [{'id': 188, 'bundle': 'event_b188', 'eps': [], 'date': '2026-11-30', 'closed': '2026-12-10T06:59:59Z'},
                  {'id': 189, 'bundle': 'event_b189', 'eps': [], 'date': '2026-12-15', 'closed': '2026-12-25T06:59:59Z'},
                  {'id': 190, 'bundle': 'event_b190', 'eps': [], 'date': '2026-12-01', 'closed': None}]
        self.assertTrue(fe.is_running(events[0], now))
        self.assertFalse(fe.is_running(events[1], now))
        self.assertFalse(fe.is_running(events[0], calendar.timegm((2026, 12, 10, 7, 0, 0))))
        self.assertTrue(fe.is_running(events[2], now))  # no known close time counts as running, as elsewhere
        idx = os.path.join(self.out, 'index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump({'server': 'tc', 'events': events, 'chars': []}, f)
        st = os.path.join(self.out, 'state.json')

        def run(arg, states, at=now):
            with open(st, 'w', encoding='utf-8') as f:
                json.dump({'events': states}, f)
            buf, opener = io.StringIO(), FakeOpener({banner_primary('event_b188'): WEBP})
            with redirect_stdout(buf):
                code = fe.main(['--banners', arg, '--index', idx, '--state', st, '--out', self.out], opener=opener, sleep=lambda s: None, log=lambda *a: None, now=at)
            return code, opener.requests
        pending = {'assets': 'pending'}
        # Not started yet; already tried today; already found.
        self.assertEqual(run('189', {'189': pending}), (1, []))
        self.assertEqual(run('188', {'188': {'assets': 'pending', 'bannerTriedAt': '2026-12-06'}}), (1, []))
        self.assertEqual(run('188', {'188': {'assets': 'pending', 'banner': 'done'}}), (1, []))
        # After the close, only the usual rule (images fetched) lets it through.
        self.assertEqual(run('188', {'188': pending}, calendar.timegm((2026, 12, 11, 0, 0, 0))), (1, []))
        code, reqs = run('188', {'188': {'assets': 'pending', 'bannerTriedAt': '2026-12-05'}})
        self.assertEqual(code, 0)
        self.assertEqual(len(reqs), 1)

    def test_cli_main_story_banners_share_the_cap_and_need_a_fetched_chapter(self):
        import io
        from contextlib import redirect_stdout
        self.assertEqual(fe.main_banner_urls('main_lightsound'), [
            'https://storage.pjsk.moe/sekai-tw-assets/unit_story/main_lightsound/screen_image/banner_unit_story.webp',
            'https://storage.sekai.best/sekai-tc-assets/unit_story/main_lightsound/screen_image/banner_unit_story.webp'])
        idx = os.path.join(self.out, 'index.json')
        mains = [{'id': 9005, 'bundle': 'light-sound-story-chapter', 'eps': [], 'groups': [{'banner': 'main_lightsound'}]},
                 {'id': 9001, 'bundle': 'piapro-story-chapter', 'eps': [], 'groups': [{'banner': 'main_idol_piapro'}, {'banner': 'main_street_piapro'}]},
                 {'id': 9003, 'bundle': 'idol-story-chapter', 'eps': [], 'groups': [{'banner': 'main_idol'}]}]
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump({'server': 'tc', 'events': [dict(self.E9, id=1, bundle='event_b1')], 'mains': mains, 'chars': []}, f)
        st = os.path.join(self.out, 'state.json')
        with open(st, 'w', encoding='utf-8') as f:
            json.dump({'events': {'1': {'assets': 'done'}, '9005': {'assets': 'done'}, '9001': {'assets': 'done'}, '9003': {'assets': 'pending'}},
                       'mainBanner': {'main_street_piapro': 'missing'}}, f)
        # Chapter not fetched, already recorded, unknown name, or five in all: refused before any request.
        for arg in ['main_idol', 'main_street_piapro', 'main_nope', 'main_lightsound,main_lightsound', '1,main_lightsound,main_idol_piapro,main_x,main_y']:
            buf, opener = io.StringIO(), FakeOpener()
            with redirect_stdout(buf):
                self.assertEqual(fe.main(['--banners', arg, '--index', idx, '--state', st], opener=opener, sleep=lambda s: None), 1, arg)
            self.assertEqual(opener.requests, [], arg)
        buf = io.StringIO()
        primary_url = fe.main_banner_urls('main_lightsound')[0]
        opener = FakeOpener({banner_primary('event_b1'): WEBP, primary_url: WEBP}, missing=fe.main_banner_urls('main_idol_piapro'))
        with redirect_stdout(buf):
            code = fe.main(['--banners', '1,main_lightsound,main_idol_piapro', '--index', idx, '--state', st, '--out', self.out],
                           opener=opener, sleep=lambda s: None, log=lambda *a: None)
        self.assertEqual(code, 0)
        last = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual(last['events'], [{'id': 1, 'status': 'done'}])
        self.assertEqual(last['mains'], [{'name': 'main_lightsound', 'status': 'done'}, {'name': 'main_idol_piapro', 'status': 'missing'}])
        self.assertEqual(last['requests'], 4)
        self.assertTrue(os.path.exists(os.path.join(self.out, 'banner', 'main_lightsound.webp')))


PNG = b'\x89PNG\r\n\x1a\n' + b'\0' * 16
ATLAS = b'\nsekai_atlas.png\nsize:1024,512\n'
SKEL = b'\xe1\r\x17\x90\r\xc4\xd7\xd7\x074.1.23\xc3' + b'\0' * 32
A, B = 'v2_sd_01ichika_school', 'v2_sd_02saki_casual'


class ChibisTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = self.tmp.name
        self.sleeps = []

    def tearDown(self):
        self.tmp.cleanup()

    def fetcher(self, opener):
        return fe.Fetcher(opener, max_requests=1 + 2 * fe.CHIBI_MAX, sleep=self.sleeps.append, log=lambda *a: None)

    def path(self, *parts):
        return os.path.join(self.out, 'chibi', *parts)

    def bodies(self, *names):
        b = {fe.chibi_skel_url(): SKEL}
        for n in names:
            b[fe.chibi_url(n, fe.CHIBI_ATLAS)] = ATLAS
            b[fe.chibi_url(n, fe.CHIBI_TEXTURE)] = PNG
        return b

    def cli(self, arg, chibis, state, opener, sleeps=None):
        import io
        from contextlib import redirect_stdout
        idx = os.path.join(self.out, 'chibi-index.json')
        with open(idx, 'w', encoding='utf-8') as f:
            json.dump({'chibis': chibis}, f)
        st = os.path.join(self.out, 'state.json')
        with open(st, 'w', encoding='utf-8') as f:
            json.dump({'events': {}, **state}, f)
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = fe.main(['--chibis', arg, '--chibi-index', idx, '--state', st, '--out', self.out], opener=opener,
                           sleep=(sleeps.append if sleeps is not None else (lambda s: None)), log=lambda *a: None)
        return code, json.loads(buf.getvalue().strip().splitlines()[-1])

    def test_chibi_urls_are_jp_area_sd(self):
        self.assertEqual(fe.chibi_skel_url(),
                         'https://storage.sekai.best/sekai-jp-assets/area_sd/v2_sd_main/v2_base_model/v2_sd_main.skel')
        self.assertEqual(fe.chibi_url(A, fe.CHIBI_ATLAS),
                         'https://storage.sekai.best/sekai-jp-assets/area_sd/v2_sd_main/v2_sd_01ichika_school/sekai_atlas.atlas.txt')

    def test_skeleton_then_sets_five_seconds_apart(self):
        opener = FakeOpener(self.bodies(A, B))
        r = fe.run_chibis([A, B], self.out, self.fetcher(opener))
        self.assertEqual(r, {'status': 'done', 'requests': 5, 'skel': 'done',
                             'chibis': [{'name': A, 'status': 'done'}, {'name': B, 'status': 'done'}]})
        self.assertEqual([q.full_url for q in opener.requests], [
            fe.chibi_skel_url(), fe.chibi_url(A, fe.CHIBI_ATLAS), fe.chibi_url(A, fe.CHIBI_TEXTURE),
            fe.chibi_url(B, fe.CHIBI_ATLAS), fe.chibi_url(B, fe.CHIBI_TEXTURE)])
        self.assertEqual(self.sleeps, [5.0] * 4)
        self.assertTrue(all(q.get_header('User-agent') == 'sekai-reader' for q in opener.requests))
        for parts in [('v2_sd_main.skel',), (A, 'sekai_atlas.atlas.txt'), (A, 'sekai_atlas.png'), (B, 'sekai_atlas.png')]:
            self.assertTrue(os.path.exists(self.path(*parts)))

    def test_missing_and_invalid_files_leave_nothing_behind(self):
        bodies = self.bodies(A, B)
        bodies[fe.chibi_url(B, fe.CHIBI_TEXTURE)] = b'<html>'
        C, D = 'v2_sd_03honami_school', 'v2_sd_04shiho_school'
        bodies[fe.chibi_url(C, fe.CHIBI_ATLAS)] = b'other.png\n'
        bodies[fe.chibi_url(D, fe.CHIBI_ATLAS)] = ATLAS
        opener = FakeOpener(bodies, missing=[fe.chibi_url(A, fe.CHIBI_ATLAS), fe.chibi_url(D, fe.CHIBI_TEXTURE)])
        r = fe.run_chibis([A, D, B, C], self.out, self.fetcher(opener), skel=False)
        self.assertEqual(r['skel'], None)
        # The first error (B's texture is not a PNG) ends the run: C is neither requested nor reported.
        self.assertEqual(r['chibis'], [{'name': A, 'status': 'missing'}, {'name': D, 'status': 'missing'}, {'name': B, 'status': 'error'}])
        self.assertEqual(r['requests'], 5)  # A atlas, D atlas + texture, B atlas + texture
        self.assertNotIn(fe.chibi_url(C, fe.CHIBI_ATLAS), [q.full_url for q in opener.requests])
        self.assertFalse(os.path.exists(self.path(A)))
        self.assertFalse(os.path.exists(self.path(D, 'sekai_atlas.atlas.txt')))  # no texture on the mirror: the set is missing
        # B keeps its valid atlas, so the next try only asks for the texture.
        self.assertTrue(os.path.exists(self.path(B, 'sekai_atlas.atlas.txt')))
        self.assertFalse(os.path.exists(self.path(B, 'sekai_atlas.png')))
        # An atlas that names another texture is an error too, and is not kept.
        opener = FakeOpener(bodies)
        r = fe.run_chibis([C, B], self.out, self.fetcher(opener), skel=False)
        self.assertEqual((r['chibis'], r['requests']), ([{'name': C, 'status': 'error'}], 1))
        self.assertFalse(os.path.exists(self.path(C, 'sekai_atlas.atlas.txt')))

    def test_no_sets_without_the_skeleton(self):
        for bodies, missing, want in [({fe.chibi_skel_url(): b'\0' * 9 + b'4.2.11' + b'\0' * 30}, [], 'error'),
                                      ({}, [fe.chibi_skel_url()], 'missing')]:
            opener = FakeOpener({**self.bodies(A), **bodies}, missing=missing)
            r = fe.run_chibis([A], self.out, self.fetcher(opener))
            self.assertEqual((r['skel'], r['chibis'], r['requests']), (want, [], 1))
            self.assertFalse(os.path.exists(self.path('v2_sd_main.skel')))

    def test_existing_files_are_done_without_request(self):
        fe.run_chibis([A], self.out, self.fetcher(FakeOpener(self.bodies(A))))
        opener = FakeOpener()
        r = fe.run_chibis([A], self.out, self.fetcher(opener))
        self.assertEqual((r['requests'], r['skel'], r['chibis']), (0, 'done', [{'name': A, 'status': 'done'}]))
        self.assertEqual(opener.requests, [])

    def test_cli_rejects_names_that_are_not_due(self):
        names = ['v2_sd_%02dx_school' % i for i in range(1, 7)]
        self.assertEqual(fe.CHIBI_MAX, 4)
        for arg, state in [(','.join(names[:5]), {}), (names[0] + ',' + names[0], {}), ('v2_sd_kitty', {}), ('../x', {}),
                           ('v2_sd_09y_school', {}), (names[0], {'chibi': {names[0]: 'missing'}}),
                           (names[0], {'chibi': {names[0]: 'done'}}), (names[0], {'chibiSkel': 'missing'}),
                           (names[0], {'chibiHalted': 'three failed lane runs'})]:
            opener = FakeOpener()
            code, last = self.cli(arg, names, state, opener)
            self.assertEqual((code, last['status'], last['requests']), (1, 'error', 0), arg)
            self.assertEqual(opener.requests, [])

    def test_cli_fetches_due_sets_and_skips_a_recorded_skeleton(self):
        sleeps = []
        opener = FakeOpener(self.bodies(A, B))
        code, last = self.cli(A + ',' + B, [A, B], {'chibiSkel': 'done'}, opener, sleeps)
        self.assertEqual(code, 0)
        self.assertEqual(last, {'status': 'done', 'requests': 4, 'skel': None,
                                'chibis': [{'name': A, 'status': 'done'}, {'name': B, 'status': 'done'}]})
        self.assertNotIn(fe.chibi_skel_url(), [q.full_url for q in opener.requests])
        self.assertEqual(sleeps, [5.0] * 3)
        # An empty list fetches the skeleton alone.
        opener = FakeOpener(self.bodies())
        code, last = self.cli('', [A], {}, opener)
        self.assertEqual((code, last['skel'], last['chibis'], last['requests']), (0, 'done', [], 1))

    def test_cli_never_exceeds_nine_requests(self):
        names = ['v2_sd_%02dx_school' % i for i in range(1, 5)]
        opener = FakeOpener(self.bodies(*names))
        code, last = self.cli(','.join(names), names, {}, opener)
        self.assertEqual((code, last['requests'], len(opener.requests)), (0, 9, 9))


class JapaneseTest(unittest.TestCase):
    """--lang jp (local trial, 2026-12-26): the JP script from one mirror, kept apart, under the JP close time."""
    EVENT = EventTest.EVENT
    JP_URL = fe.scenario_urls('b', 'event_9_01', lang='jp')[0]
    NOW = calendar.timegm((2026, 6, 1, 0, 0, 0))

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = os.path.join(self.tmp.name, 'raw')
        self.index = {'server': 'jp', 'events': [dict(self.EVENT, eps=[[1, 't', 'event_9_01']])], 'chars': []}
        self.idx = os.path.join(self.tmp.name, 'jp.json')
        with open(self.idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)

    def tearDown(self):
        self.tmp.cleanup()

    def main(self, argv, opener):
        import io
        from contextlib import redirect_stdout
        with redirect_stdout(io.StringIO()):
            return fe.main(argv + ['--out', self.out], opener=opener, sleep=lambda s: None, log=lambda *a: None, now=self.NOW)

    def test_one_mirror_and_the_jp_bucket(self):
        self.assertEqual(fe.scenario_urls('b', 'event_9_01', lang='jp'),
                         ['https://storage.pjsk.moe/sekai-jp-assets/event_story/b/scenario/event_9_01.json'])

    def test_japanese_script_is_kept_under_jp(self):
        opener = FakeOpener({self.JP_URL: json.dumps(EventTest.JP).encode()})
        self.assertEqual(self.main(['event_9_01', '--lang', 'jp', '--index', self.idx], opener), 0)
        self.assertTrue(os.path.exists(os.path.join(self.out, 'jp', 'event_9_01.asset')))
        self.assertFalse(os.path.exists(os.path.join(self.out, 'event_9_01.asset')))
        self.assertTrue(all('sekai-tw-assets' not in r.full_url and 'sekai-tc-assets' not in r.full_url for r in opener.requests))

    def test_a_script_that_is_not_japanese_is_rejected(self):
        opener = FakeOpener({self.JP_URL: json.dumps(EventTest.EP1).encode()})
        self.assertEqual(self.main(['event_9_01', '--lang', 'jp', '--index', self.idx], opener), 1)
        self.assertFalse(os.path.exists(os.path.join(self.out, 'jp', 'event_9_01.asset')))

    def test_index_of_the_other_server_is_refused_before_any_request(self):
        tc = os.path.join(self.tmp.name, 'tc.json')
        with open(tc, 'w', encoding='utf-8') as f:
            json.dump(dict(self.index, server='tc'), f)
        for argv in (['event_9_01', '--index', self.idx], ['--event', '9', '--index', self.idx],
                     ['event_9_01', '--lang', 'jp', '--index', tc], ['--event', '9', '--lang', 'jp', '--index', tc]):
            with self.subTest(argv=argv):
                opener = FakeOpener()
                self.assertEqual(self.main(argv, opener), 1)
                self.assertEqual(opener.requests, [])

    def test_index_without_a_server_mark_is_refused_before_any_request(self):
        bare = os.path.join(self.tmp.name, 'bare.json')
        for mark in ({}, {'server': 'kr'}, {'server': None}):
            with open(bare, 'w', encoding='utf-8') as f:
                json.dump(dict({k: v for k, v in self.index.items() if k != 'server'}, **mark), f)
            for argv in (['event_9_01'], ['--event', '9'], ['event_9_01', '--lang', 'jp'], ['--event', '9', '--lang', 'jp'], ['--banners', '9']):
                with self.subTest(mark=mark, argv=argv):
                    opener = FakeOpener()
                    self.assertEqual(self.main(argv + ['--index', bare], opener), 1)
                    self.assertEqual(opener.requests, [])

    def test_banner_of_an_event_running_on_the_jp_server_is_refused(self):
        self.index['events'][0].update(closed='2026-07-01T00:00:00Z', date='2026-05-20')
        with open(self.idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        opener = FakeOpener()
        self.assertEqual(self.banners('9', {'events': {'9': {'assets': 'done'}}}, opener), 1)
        self.assertEqual(opener.requests, [])

    def test_event_still_running_on_the_jp_server_is_refused(self):
        self.index['events'][0]['closed'] = '2026-07-01T00:00:00Z'
        with open(self.idx, 'w', encoding='utf-8') as f:
            json.dump(self.index, f)
        opener = FakeOpener()
        self.assertEqual(self.main(['--event', '9', '--lang', 'jp', '--index', self.idx], opener), 1)
        self.assertEqual(opener.requests, [])

    def test_lang_does_not_apply_to_chibis(self):
        import io
        from contextlib import redirect_stderr
        with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
            fe.main(['--chibis', 'v2_sd_01ichika_school', '--lang', 'jp'], opener=FakeOpener(), sleep=lambda s: None)

    def banners(self, arg, state, opener, index=None):
        st = os.path.join(self.tmp.name, 'state.json')
        with open(st, 'w', encoding='utf-8') as f:
            json.dump(state, f)
        return self.main(['--banners', arg, '--lang', 'jp', '--index', index or self.idx, '--state', st], opener)

    def test_jp_banner_comes_from_the_jp_bucket_only_and_is_kept_under_jp(self):
        url = 'https://storage.pjsk.moe/sekai-jp-assets/home/banner/b/b.webp'
        self.assertEqual(fe.banner_urls('b', 'jp'), [url])
        self.assertEqual(fe.main_banner_urls('main_idol', 'jp'),
                         ['https://storage.pjsk.moe/sekai-jp-assets/unit_story/main_idol/screen_image/banner_unit_story.webp'])
        # The TC server's fetch (its images are the same) or the Japanese script's makes it due; a TC banner record does not block it.
        for state in ({'events': {'9': {'assets': 'done', 'banner': 'done'}}}, {'events': {}, 'jp': {'9': {'assets': 'done'}}}):
            with self.subTest(state=state):
                opener = FakeOpener({url: WEBP})
                self.assertEqual(self.banners('9', state, opener), 0)
                self.assertEqual([r.full_url for r in opener.requests], [url])
                dest = os.path.join(self.out, 'jp', 'banner', 'b.webp')
                self.assertTrue(os.path.exists(dest))
                self.assertFalse(os.path.exists(os.path.join(self.out, 'banner', 'b.webp')))
                os.remove(dest)

    def test_jp_banner_not_due_or_from_the_tc_index_is_refused_before_any_request(self):
        tc = os.path.join(self.tmp.name, 'tc.json')
        with open(tc, 'w', encoding='utf-8') as f:
            json.dump(dict(self.index, server='tc'), f)
        done = {'events': {'9': {'assets': 'done'}}}
        for state, index in (({'events': {}}, None), ({'events': {'9': {'assets': 'pending'}}, 'jp': {'9': {'assets': 'pending'}}}, None),
                             (dict(done, jp={'9': {'assets': 'done', 'banner': 'missing'}}), None), (done, tc)):
            with self.subTest(state=state, index=index):
                opener = FakeOpener()
                self.assertEqual(self.banners('9', state, opener, index), 1)
                self.assertEqual(opener.requests, [])


if __name__ == '__main__':
    unittest.main()
