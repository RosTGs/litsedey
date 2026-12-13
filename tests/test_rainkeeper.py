"""Run from AIStudio using python -m unittest tests.test_rainkeeper.

Set RAINKEEPER_ARCHIVE to test another .l2dstudio.zip before packaging.
All imported data and clip edits stay in a temporary directory.
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

from studio.storage import Store


ROOT = Path(__file__).resolve().parents[1]
OVERRIDE = os.getenv('RAINKEEPER_ARCHIVE')
ARCHIVE = Path(OVERRIDE) if OVERRIDE else ROOT / 'examples/Rainkeeper.l2dstudio.zip'


@unittest.skipUnless(OVERRIDE or ARCHIVE.is_file(), 'Rainkeeper example not bundled')
class RainkeeperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with zipfile.ZipFile(ARCHIVE) as bundle:
            cls.model = bundle.read('project.json')

    def test_clip_keys_survive_import_edit_save_and_reopen(self):
        source = json.loads(self.model)
        with tempfile.TemporaryDirectory() as folder:
            store = Store(folder)
            imported = store.import_bundle(ARCHIVE.read_bytes())
            self.assertNotEqual(imported['id'], source['id'])
            p = store.load(imported['id'])
            self.assertEqual(p['clips'], source['clips'])
            name = p['active_clip']
            self.assertEqual(p['tracks'], source['clips'][name]['tracks'])
            # Edit one interior speech key in the active take and its saved clip.
            for tracks in (p['tracks'], p['clips'][name]['tracks']):
                key = tracks['ParamMouthOpenY'][1]
                key.update(value=0.375, interpolation='linear')
            self.assertNotEqual(p['clips'][name], source['clips'][name])
            store.save(p)
            reopened = Store(folder).load(p['id'])
            self.assertEqual(reopened['active_clip'], name)
            self.assertEqual(reopened['tracks'], p['tracks'])
            self.assertEqual(reopened['clips'], p['clips'])

    def test_native_rig_and_camera_channels(self):
        result = subprocess.run(
            ['node', 'tests/rainkeeper.cjs'], cwd=ROOT, input=self.model,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout.decode())
