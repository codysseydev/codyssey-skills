"""Look at a product's boards locally, read-only, without a sign-in or a network.

The preview draws what the journey files generate, not what people changed on the real boards. It
never reads or writes wb_state.json, and it writes nothing into the product folder. The page at /fit
measures in your browser which cards' text does not fit.

Pick the product with --product DIR, else env EVENT_MODEL_PRODUCT, else the current folder.

Usage:
  python3 preview.py [--product DIR] [--port N]   serve on 127.0.0.1 (default port 8765) until Ctrl+C
  python3 preview.py [--product DIR] data         print the board data as one JSON object and exit
"""
import contextlib
import errno
import json
import os
import re
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

sys.dont_write_bytecode = True  # looking at a product must not write __pycache__ into it
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
# Imported before wb.setup(): a product folder may hold its own wb.py shim and goes first on sys.path then.
import model  # noqa: E402
import wb  # noqa: E402

PORT = 8765
TIMEOUT = 120  # seconds for a child process; a journey that loops must not hang a request for good
TAIL = 3000    # characters of a failed child's output shown to the reader
# /page: what the builder leaves out. head stays open so the parser places <title> and <style> itself.
HEAD = (b'<!doctype html><html lang="en"><head><meta charset="utf-8">'
        b'<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style>')


def arrow_points(el, by_id):
    """The polyline of a board arrow, from the arrow element and its two end elements."""
    a, b = by_id[el['from']], by_id[el['to']]
    bends = el.get('bends')
    if not bends:
        edge = {'src': 'a', 'dst': 'b', 'route': ('straight',), 'sides': (el['fromSide'], el['toSide'])}
        return [list(p) for p in model.route_pts(edge, {'a': a, 'b': b})]
    axis, nums = (0 if bends[0] == 'h' else 1), bends[1:]
    centre = [[n['x'] + n['w'] / 2, n['y'] + n['h'] / 2] for n in (a, b)]
    near = (len(nums) + 1) // 2  # the first half of the offsets count from `from`, the rest from `to`

    def side(node, mid, along, towards):
        half = (node['w'] if along == 0 else node['h']) / 2
        p = list(mid)
        p[along] += half if towards >= mid[along] else -half
        return p

    legs = []  # (axis, coordinate) of every turn
    for i, v in enumerate(nums):
        along = (axis + i) % 2
        legs.append((along, centre[0 if i < near else 1][along] + v))
    across = (axis + len(nums)) % 2
    legs.append((across, centre[1][across]))  # line up with the middle of `to`
    pts = [side(a, centre[0], axis, legs[0][1])]
    for along, coord in legs:
        p = list(pts[-1])
        p[along] = coord
        pts.append(p)
    last = (across + 1) % 2
    pts.append(side(b, centre[1], last, pts[-1][last]))
    return pts


def has_page(folder):
    return os.path.exists(os.path.join(folder, 'web.py'))


def board_data(folder):
    """Every board as the sync would first draw it, with the links leading to the local boards."""
    wb.setup(folder)
    page = has_page(folder)
    if page and model.CFG['page_url']:
        wb.PAGE_URL = '/page'
    parts = wb.board_parts()
    urls = {key: f'/board/{key}' for key in parts}
    boards = []
    for key, (title, frames) in parts.items():
        els, order, _ = wb.build_board(key, title, frames, urls)
        spans, slices, ox = [], [], 0  # build_board places the frames side by side, GAP apart
        for f in frames:
            own = []
            if key != '00':
                own = [{'n': f'S{int(s["id"][1:]) + 1}', 'name': s['text'], 'x': ox + s['x'], 'y': s['y'],
                        'w': s['w'], 'h': s['h']} for s in f['slices']]
            slices += own
            spans.append((ox, f['title'], own))
            ox += f['w'] + wb.GAP
        elements = []
        for i in order:
            el = dict(els[i], id=i)
            if el['type'] == 'shape':
                cx = el['x'] + el['w'] / 2
                _, frame_title, own = next((s for s in reversed(spans) if cx >= s[0]), spans[0])
                el['slice'] = next((s['name'] for s in own if s['x'] <= cx <= s['x'] + s['w']), frame_title)
            elif el['type'] == 'arrow':
                el['points'] = arrow_points(el, els)
            elements.append(el)
        boards.append({'key': key, 'title': title, 'elements': elements, 'slices': slices})
    return {'product': model.CFG['name'], 'page': page, 'boards': boards}


def child(argv, folder, **env):
    """Run a fresh Python: journey modules are cached, and a broken one must not take the server down."""
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', PYTHONUTF8='1', **env)
    return subprocess.run([sys.executable, *argv], cwd=folder, env=env, capture_output=True, timeout=TIMEOUT)


def tail(out):
    return out.decode('utf-8', 'replace')[-TAIL:].strip()


class Handler(BaseHTTPRequestHandler):
    folder = None

    def log_message(self, *args):
        pass

    def reply(self, status, body, kind='text/plain'):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header('Content-Type', f'{kind}; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        # Another website can point its own name at 127.0.0.1 (DNS rebinding); the Host header gives it away.
        if not re.fullmatch(r'(127\.0\.0\.1|localhost)(:\d+)?', self.headers.get('Host', ''), re.I):
            return self.reply(403, 'Forbidden: open this preview by its 127.0.0.1 or localhost address.')
        path = urlsplit(self.path).path
        try:
            if path in ('/', '/fit') or re.fullmatch(r'/board/[\w-]+', path):
                with open(os.path.join(HERE, 'preview.html'), 'rb') as f:
                    return self.reply(200, f.read(), 'text/html')
            if path == '/data.json':
                return self.data()
            if path == '/page':
                return self.page()
        except subprocess.TimeoutExpired:
            message = f'timed out after {TIMEOUT} seconds'
            if path == '/data.json':
                return self.reply(500, json.dumps({'error': message}), 'application/json')
            return self.reply(500, message)
        return self.reply(404, 'Not found.')

    def data(self):
        r = child([os.path.abspath(__file__), '--product', self.folder, 'data'], self.folder)
        if r.returncode:
            error = tail(r.stderr) or f'the data process exited with {r.returncode}'
            return self.reply(500, json.dumps({'error': error}), 'application/json')
        return self.reply(200, r.stdout, 'application/json')

    def page(self):
        if not has_page(self.folder):
            return self.reply(404, 'This product has no web.py, so there is no page to show.')
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'page.html')
            # The builder may look the engine up through EVENT_MODEL_HOME and would else find another copy.
            r = child([os.path.join(self.folder, 'web.py'), out], self.folder,
                      EVENT_MODEL_HOME=HERE, EVENT_MODEL_PRODUCT=self.folder)
            if r.returncode or not os.path.isfile(out):
                return self.reply(500, tail(r.stderr) or tail(r.stdout) or 'web.py wrote no page')
            with open(out, 'rb') as f:
                html = f.read()
        if not html.removeprefix(b'\xef\xbb\xbf').lstrip().lower().startswith(b'<!doctype'):
            html = HEAD + html
        return self.reply(200, html, 'text/html')


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):  # a closed tab is not news
            super().handle_error(request, client_address)


def serve(folder, port):
    Handler.folder = folder
    try:
        server = Server(('127.0.0.1', port), Handler)
    except OSError as ex:
        if ex.errno != errno.EADDRINUSE:
            raise
        raise SystemExit(f'port {port} is in use; pick another with --port N')
    with server:
        print(f'preview of {folder}: http://127.0.0.1:{server.server_port}/ (Ctrl+C stops)', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main(argv):
    folder, args = model.find_product_dir(argv)
    if not os.path.exists(os.path.join(folder, 'product.py')):
        raise SystemExit(f'no product.py in {folder}. Pass --product DIR, set EVENT_MODEL_PRODUCT, or run from the product folder.')
    if args == ['data']:
        with contextlib.redirect_stdout(sys.stderr):  # a print in a journey file must not break the JSON
            data = board_data(folder)
        print(json.dumps(data, separators=(',', ':')))
        return
    port = PORT
    if args:
        m = re.fullmatch(r'--port[= ](\d{1,5})', ' '.join(args))
        if not m or int(m[1]) > 65535:
            raise SystemExit(__doc__)
        port = int(m[1])
    serve(folder, port)


if __name__ == '__main__':
    main(sys.argv[1:])
