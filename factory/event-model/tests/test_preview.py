"""Tests for the local board preview. Standard library only, no browser.

Run from the repository root:
  python3 -m unittest discover -s factory/event-model/tests -p "test_preview.py"
"""
import http.client
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import unittest

from test_engine import SAMPLE, SKILL, ProductCase

SCRIPTS = os.path.join(SKILL, 'scripts')
PREVIEW = os.path.join(SCRIPTS, 'preview.py')
sys.path.insert(0, SCRIPTS)
import preview  # noqa: E402  (first of the engine imports: it switches bytecode writing off)

model, wb = preview.model, preview.wb
BOARDS = ['00', 'em-01', 'es-01']

WEB = '''import sys
with open(sys.argv[1], 'w', encoding='utf-8') as f:
    f.write('<title>Bike Shop</title><style>p{color:red}</style><p>Caf\\u00e9 \\u00b7 \\u2713</p>')
'''


def run(folder, *args):
    env = dict(os.environ)
    env.pop('EVENT_MODEL_PRODUCT', None)
    return subprocess.run([sys.executable, PREVIEW, '--product', folder, *args], capture_output=True, text=True,
                          env=env, timeout=60)


def data(folder):
    r = run(folder, 'data')
    assert r.returncode == 0, r.stdout + r.stderr
    return json.loads(r.stdout)


def snapshot(folder):
    found = {}
    for root, dirs, files in os.walk(folder):
        for name in dirs:
            found[os.path.relpath(os.path.join(root, name), folder) + '/'] = None
        for name in files:
            with open(os.path.join(root, name), 'rb') as f:
                found[os.path.relpath(os.path.join(root, name), folder)] = f.read()
    return found


def write(folder, name, text):
    with open(os.path.join(folder, name), 'w', encoding='utf-8') as f:
        f.write(text)


class SampleCase(ProductCase):
    """The sample product loaded in this process too, for expected values."""

    def load(self):
        folder = self.product()
        path = list(sys.path)

        def forget():
            sys.path[:] = path
            for name in ('product', 'j01'):
                sys.modules.pop(name, None)
        forget()
        self.addCleanup(forget)
        wb.setup(folder)
        return folder


class DataTest(SampleCase):
    def test_every_board_has_the_ids_and_order_of_the_sync(self):
        folder = self.load()
        parts = wb.board_parts()
        urls = {k: f'/board/{k}' for k in parts}
        boards = data(folder)['boards']
        self.assertEqual([b['key'] for b in boards], BOARDS)
        for board in boards:
            title, frames = parts[board['key']]
            _, order, _ = wb.build_board(board['key'], title, frames, urls)
            self.assertEqual(board['title'], title)
            self.assertEqual([el['id'] for el in board['elements']], order, board['key'])

    def test_links_lead_to_the_local_boards(self):
        boards = {b['key']: b for b in data(self.product())['boards']}
        hrefs = [el['href'] for el in boards['em-01']['elements'] if el['type'] == 'link']
        self.assertEqual(hrefs, ['/board/00', '/board/es-01'])

    def test_board_note_links_the_local_page_only_when_there_is_one(self):
        folder = self.product()
        with open(os.path.join(folder, 'product.py'), encoding='utf-8') as f:
            source = f.read()
        write(folder, 'product.py', source + "PRODUCT['page_url'] = 'https://example.invalid/PAGE'\n")

        def note(d):
            return next(el['text'] for el in d['boards'][0]['elements'] if el['type'] == 'text' and el['y'] == -120)
        without = data(folder)
        self.assertFalse(without['page'])
        self.assertIn('(https://example.invalid/PAGE)', note(without))
        write(folder, 'web.py', WEB)
        with_page = data(folder)
        self.assertTrue(with_page['page'])
        self.assertIn('(/page)', note(with_page))

    def test_slices_and_the_slice_of_a_card(self):
        folder = self.load()
        boards = {b['key']: b for b in data(folder)['boards']}
        self.assertEqual(boards['00']['slices'], [])
        em = boards['em-01']
        self.assertEqual([(s['n'], s['name']) for s in em['slices']], [
            ('S1', 'S1 · Book a repair · State Change'),
            ('S2', 'S2 · See my bookings · State View'),
            ('S3', 'S3 · Finish a repair · State Change'),
            ('S4', 'S4 · Tell the customer · Automation'),
        ])
        self.assertEqual([[s[k] for k in 'xywh'] for s in em['slices']],
                         [[s[k] for k in 'xywh'] for s in model.em(wb.FRAMES[0])['slices']])
        card = next(el for el in em['elements'] if el.get('text') == 'Mark the repair finished')
        self.assertEqual(card['slice'], 'S3 · Finish a repair · State Change')
        legend = next(el for el in boards['00']['elements'] if el['type'] == 'shape')
        self.assertEqual(legend['slice'], '00 · Legend and how to read the Event Model')

    def test_wb_state_is_not_read(self):
        folder = self.product()
        write(folder, 'wb_state.json', 'not json')
        before = snapshot(folder)
        self.assertEqual(len(data(folder)['boards']), 3)
        self.assertEqual(snapshot(folder), before)

    def test_a_print_in_a_journey_does_not_break_the_json(self):
        folder = self.product()
        with open(os.path.join(folder, 'j01.py'), 'a', encoding='utf-8') as f:
            f.write("\nprint('loading')\n")
        self.assertEqual(len(data(folder)['boards']), 3)


def box(x, y, w=100, h=40):
    return {'x': x, 'y': y, 'w': w, 'h': h}


class ArrowTest(SampleCase):
    def test_sample_arrows_follow_the_engine_routes(self):
        folder = self.load()
        boards = {b['key']: b for b in data(folder)['boards']}
        frame = wb.FRAMES[0]
        for key, build in (('em-01', model.em), ('es-01', model.es)):
            f = build(frame)
            nodes = {n['id']: n for n in f['nodes']}
            arrows = [el for el in boards[key]['elements'] if el['type'] == 'arrow']
            self.assertEqual(len(arrows), len(f['edges']))
            for arrow, edge in zip(arrows, f['edges']):
                want = model.route_pts(edge, nodes)
                self.assertEqual(len(arrow['points']), len(want), edge['id'])
                for got, exp in zip(arrow['points'], want):
                    # bends are stored as whole offsets, so half a pixel may be lost
                    self.assertAlmostEqual(got[0], exp[0], delta=0.51, msg=f'{key} {edge["id"]}')
                    self.assertAlmostEqual(got[1], exp[1], delta=0.51, msg=f'{key} {edge["id"]}')

    def points(self, a, b, **arrow):
        return preview.arrow_points({'from': 'a', 'to': 'b', **arrow}, {'a': a, 'b': b})

    def test_hvh_to_the_right_and_left(self):
        self.assertEqual(self.points(box(0, 0), box(300, 200), bends=['h', 150]),
                         [[100, 20], [200, 20], [200, 220], [300, 220]])
        self.assertEqual(self.points(box(300, 0), box(0, 200), bends=['h', -150]),
                         [[300, 20], [200, 20], [200, 220], [100, 220]])

    def test_hvh_that_returns_to_the_same_side(self):
        self.assertEqual(self.points(box(0, 0), box(0, 200), bends=['h', -80]),
                         [[0, 20], [-30, 20], [-30, 220], [0, 220]])

    def test_hvhv_above_and_below(self):
        self.assertEqual(self.points(box(0, 0), box(300, 200), bends=['h', 100, -60]),
                         [[100, 20], [150, 20], [150, 160], [350, 160], [350, 200]])
        self.assertEqual(self.points(box(0, 0), box(300, 200), bends=['h', 100, 60]),
                         [[100, 20], [150, 20], [150, 280], [350, 280], [350, 240]])

    def test_vhv(self):
        self.assertEqual(self.points(box(0, 0), box(300, 200), bends=['v', 100]),
                         [[50, 40], [50, 120], [350, 120], [350, 200]])

    def test_straight(self):
        self.assertEqual(self.points(box(0, 0), box(0, 200), fromSide='bottom', toSide='top'),
                         [[50, 40], [50, 200]])
        self.assertEqual(self.points(box(0, 0), box(300, 200), fromSide='bottom', toSide='top'),
                         [[50, 40], [50, 120], [350, 120], [350, 200]])


class ServerTest(ProductCase):
    def start(self, folder):
        """A server on a free port; returns (port, its temp folder)."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = dict(os.environ, TMPDIR=tmp.name)
        env.pop('EVENT_MODEL_PRODUCT', None)
        self.proc = subprocess.Popen([sys.executable, PREVIEW, '--product', folder, '--port', '0'],
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
        self.addCleanup(self.stop)
        line = self.proc.stdout.readline()
        match = re.search(r'http://127\.0\.0\.1:(\d+)/', line)
        self.assertTrue(match, line)
        return int(match[1]), tmp.name

    def stop(self):
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.communicate(timeout=10)

    def get(self, port, path, host=None, method='GET'):
        con = http.client.HTTPConnection('127.0.0.1', port, timeout=60)
        self.addCleanup(con.close)
        con.request(method, path, headers={'Host': host} if host else {})
        r = con.getresponse()
        return r.status, dict(r.getheaders()), r.read()

    def test_routes_and_the_product_stays_untouched(self):
        folder = self.product()
        write(folder, 'wb_state.json', '{"boards": {"00": {"url": "https://example.invalid/SAMPLE"}}}')
        before = snapshot(folder)
        port, _ = self.start(folder)
        for path in ('/', '/fit', '/board/em-01', '/board/em-01?x=1'):
            status, headers, body = self.get(port, path)
            self.assertEqual(status, 200, path)
            self.assertEqual(headers['Content-Type'], 'text/html; charset=utf-8')
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertIn(b'function measureAll', body)
        status, headers, body = self.get(port, '/data.json')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Content-Type'], 'application/json; charset=utf-8')
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual([b['key'] for b in json.loads(body)['boards']], BOARDS)
        for path in ('/nope', '/preview.py', '/board/', '/board/../product.py', '/data.json/x'):
            self.assertEqual(self.get(port, path)[0], 404, path)
        self.assertEqual(self.get(port, '/', host=f'localhost:{port}')[0], 200)
        for host in ('example.com', f'example.com:{port}', '127.0.0.1.example.com', 'localhost.example.com'):
            self.assertEqual(self.get(port, '/data.json', host=host)[0], 403, host)
        self.assertNotEqual(self.get(port, '/data.json', method='POST')[0], 200)
        self.assertEqual(snapshot(folder), before)

    def test_listens_on_loopback_only_and_names_the_port_option_when_taken(self):
        folder = self.product()
        port, _ = self.start(folder)
        self.assertEqual(self.get(port, '/')[0], 200)
        r = run(folder, '--port', str(port))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('--port', r.stderr)
        self.assertNotIn('Traceback', r.stderr)
        self.assertEqual(len(r.stderr.strip().splitlines()), 1, r.stderr)

    def test_binds_127_0_0_1(self):
        class Stop(Exception):
            pass
        seen = []

        def fake(address, handler):
            seen.append(address)
            raise Stop
        real, preview.Server = preview.Server, fake
        self.addCleanup(setattr, preview, 'Server', real)
        with self.assertRaises(Stop):
            preview.serve(SAMPLE, 8765)
        self.assertEqual(seen, [('127.0.0.1', 8765)])

    def test_ctrl_c_stops_quietly(self):
        # A shell starts `cmd &` jobs with SIGINT ignored and exec keeps that, so Python would
        # never install its KeyboardInterrupt handler in the server. A Python handler is reset to
        # the default on exec, so install one here.
        self.addCleanup(signal.signal, signal.SIGINT, signal.signal(signal.SIGINT, signal.default_int_handler))
        port, _ = self.start(self.product())
        self.assertEqual(self.get(port, '/')[0], 200)
        self.proc.send_signal(signal.SIGINT)
        out, err = self.proc.communicate(timeout=10)
        self.assertEqual((self.proc.returncode, out, err), (0, '', ''))

    def test_edits_show_without_a_restart_and_a_broken_journey_gives_500(self):
        folder = self.product()
        port, _ = self.start(folder)
        with open(os.path.join(folder, 'j01.py'), encoding='utf-8') as f:
            source = f.read()
        self.assertIn(b'Mark the repair finished', self.get(port, '/data.json')[2])
        write(folder, 'j01.py', source.replace('Mark the repair finished', 'Close the repair'))
        self.assertIn(b'Close the repair', self.get(port, '/data.json')[2])
        write(folder, 'j01.py', source.replace("'-1.Booking'", "'-1.Nowhere'"))
        status, _, body = self.get(port, '/data.json')
        self.assertEqual(status, 500)
        self.assertIn('Nowhere', json.loads(body)['error'])
        write(folder, 'j01.py', source)
        self.assertEqual(self.get(port, '/data.json')[0], 200)

    def test_page(self):
        folder = self.product()
        port, tmp = self.start(folder)
        status, _, body = self.get(port, '/page')
        self.assertEqual(status, 404)
        self.assertIn(b'no web.py', body)

        write(folder, 'web.py', WEB)
        before = snapshot(folder)
        status, headers, body = self.get(port, '/page')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Content-Type'], 'text/html; charset=utf-8')
        html = body.decode('utf-8')
        self.assertTrue(html.startswith('<!doctype html><html lang="en"><head><meta charset="utf-8">'), html[:80])
        self.assertLess(html.index('name="viewport"'), html.index('<title>Bike Shop</title>'))
        self.assertIn('Café · ✓', html)
        self.assertEqual(snapshot(folder), before)

        write(folder, 'web.py', "import sys\nopen(sys.argv[1], 'w').write('<!DOCTYPE html><title>own</title>')\n")
        self.assertEqual(self.get(port, '/page')[2], b'<!DOCTYPE html><title>own</title>')

        # the builder sees the engine that serves it, not another installed copy
        write(folder, 'web.py', "import os, sys\nopen(sys.argv[1], 'w').write(os.environ['EVENT_MODEL_HOME'])\n")
        self.assertTrue(self.get(port, '/page')[2].endswith(SCRIPTS.encode()))

        write(folder, 'web.py', "raise SystemExit('the builder broke')\n")
        status, headers, body = self.get(port, '/page')
        self.assertEqual(status, 500)
        self.assertEqual(headers['Content-Type'], 'text/plain; charset=utf-8')
        self.assertIn(b'the builder broke', body)
        self.assertEqual(os.listdir(tmp), [])


if __name__ == '__main__':
    unittest.main()
