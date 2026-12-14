"""First run and explicit demo copies use an isolated library, with no legacy assets."""
import io
import json
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import server
from studio.model import mesh_layer, new_project


TITLE = 'Ростислав · Посох дождя · Ладонь и кулак'
ARCHIVE = 'examples/Rainkeeper.l2dstudio.zip'
SOURCE = server.ROOT


class StarterTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.archive = self.root / ARCHIVE
        self.archive.parent.mkdir()
        root_patch = patch.object(server, 'ROOT', self.root)
        root_patch.start()
        self.addCleanup(root_patch.stop)
        self.app = self.new_app()

    def new_app(self):
        app = server.App(self.root / 'data', self.root / 'settings.json')
        self.addCleanup(app.pool.shutdown)
        return app

    def fixture(self, missing_layer=False):
        p = new_project(TITLE, 64, 64)
        p['layers'] = [mesh_layer('Посох', 'part.png', (4, 4, 16, 16))]
        if missing_layer:
            p['layers'].append(mesh_layer('Очки', 'missing.png', (2, 2, 8, 8)))
        p['tracks'] = {'ParamAngleX': [dict(time=0, value=0), dict(time=1, value=15)]}
        png = io.BytesIO()
        Image.new('RGBA', (16, 16), 'gold').save(png, 'PNG')
        with zipfile.ZipFile(self.archive, 'w') as bundle:
            bundle.writestr('project.json', json.dumps(p))
            bundle.writestr('assets/part.png', png.getvalue())
        return p

    def test_seed_once_then_restart_after_edits(self):
        original = self.fixture()
        self.app.seed()
        self.app.seed()
        [header] = self.app.store.list()
        self.assertNotEqual(header['id'], original['id'])
        self.assertEqual(header['id'], self.app.demo()['initial_id'])
        self.assertIsNone(self.app.demo()['preview'])
        p = self.app.store.load(header['id'])
        self.assertEqual(p['name'], TITLE)
        self.assertEqual(p['tracks'], original['tracks'])
        self.assertNotEqual(p['layers'][0]['asset'], 'part.png')
        p['name'] = 'Моя версия'
        self.app.store.save(p)
        restart = self.new_app()
        restart.seed()
        self.assertIsNone(restart.demo()['initial_id'])
        self.assertEqual(len(restart.store.list()), 1)
        self.assertEqual(restart.store.load(header['id']), p)

    def test_existing_library_and_settings_untouched(self):
        self.fixture()
        p = self.app.store.save(new_project('Мой персонаж'))
        path = self.app.store.path('projects', p['id'] + '.json')
        before = (path.stat().st_mtime_ns, path.read_bytes())
        self.app.seed()
        self.assertIsNone(self.app.demo()['initial_id'])
        self.assertEqual((path.stat().st_mtime_ns, path.read_bytes()), before)
        self.assertEqual(len(self.app.store.list()), 1)
        self.assertFalse(self.app.config_path.exists())
        self.assertFalse(list((self.root / 'data/assets').iterdir()))

    def test_missing_and_damaged_archive(self):
        self.app.seed()
        self.assertIsNone(self.app.demo())
        self.archive.write_bytes(b'broken zip')
        with patch.object(server.sys, 'stderr', io.StringIO()):
            self.app.seed()
        self.assertEqual(self.app.store.list(), [])
        self.assertIsNone(self.app.demo())

    def test_incomplete_bundle_leaves_no_partial_assets(self):
        self.fixture(missing_layer=True)
        with patch.object(server.sys, 'stderr', io.StringIO()):
            self.app.seed()
        self.assertEqual(self.app.store.list(), [])
        self.assertFalse(list((self.root / 'data/assets').iterdir()))

    def test_http_preview_and_copies_without_mira(self):
        self.fixture()
        preview = self.archive.with_name('Rainkeeper.png')
        Image.new('RGBA', (32, 32), 'teal').save(preview)
        self.app.seed()
        http = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        self.addCleanup(http.server_close)
        http.app = self.app
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(http.shutdown)
        base = 'http://127.0.0.1:' + str(http.server_port)

        def copy_demo(token):
            req = urllib.request.Request(base + '/api/rainkeeper', b'{}', {
                'Content-Type': 'application/json', 'X-Studio-Token': token})
            with urllib.request.urlopen(req, timeout=5) as response:
                return json.load(response)

        with urllib.request.urlopen(base + '/api/bootstrap', timeout=5) as response:
            start = json.load(response)
        demo = start['settings']['demo']
        self.assertEqual(demo['endpoint'], 'rainkeeper')
        self.assertEqual(demo['initial_id'], start['projects'][0]['id'])
        with urllib.request.urlopen(base + demo['preview'], timeout=5) as response:
            self.assertEqual(response.headers['Content-Type'], 'image/png')
            self.assertEqual(response.read(), preview.read_bytes())
        with self.assertRaises(urllib.error.HTTPError) as error:
            copy_demo('invalid')
        self.assertEqual(error.exception.code, 403)
        error.exception.close()
        first = self.app.store.load(demo['initial_id'])
        second, third = copy_demo(start['token']), copy_demo(start['token'])
        self.assertEqual([second['name'], third['name']], [TITLE + ' · копия', TITLE + ' · копия 2'])
        self.assertEqual(len(self.app.store.list()), 3)
        self.assertEqual(len({p['layers'][0]['asset'] for p in (first, second, third)}), 3)
        self.assertEqual(self.app.store.load(first['id']), first)

    @unittest.skipUnless((SOURCE / ARCHIVE).is_file(), 'Release archive not bundled')
    def test_release_archive(self):
        with patch.object(server, 'ROOT', SOURCE):
            self.app.seed()
            [header] = self.app.store.list()
            self.assertEqual(header['name'], TITLE)
            p = self.app.store.load(header['id'])
            self.assertEqual(len(p['layers']), 247)
            self.assertEqual(len(p['parameters']), 69)
            self.assertEqual(len(p['clips']), 13)
            self.assertEqual(p['active_clip'], '13 · Ладонь и кулак')
            self.assertEqual(p['tracks'], p['clips'][p['active_clip']]['tracks'])
            self.assertIn('ParamGripL', p['tracks'])

    def test_workshop_controls(self):
        subprocess.run(['node', 'tests/starter.cjs'], cwd=SOURCE, check=True)
