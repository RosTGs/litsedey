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
from studio.hand_audit import audit_hand
from studio.model import layer_opacity
from studio.rig import sample_track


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

    def test_waving_hand_and_watch_in_starter(self):
        project = json.loads(self.model)
        if OVERRIDE and '13 · Ладонь и кулак' not in project.get('clips', {}):
            self.skipTest('This alternative archive predates the hand demo')
        name = '13 · Ладонь и кулак'
        self.assertEqual(project['active_clip'], name)
        report = audit_hand(project, name, 'ParamGripL', 'openL', 'closedL',
                            'wristL', 'elbowL', 'watchAxis', None, None)
        self.assertTrue(report['ok'], report)
        self.assertEqual(report['track']['switches'], [1.7, 5.1])
        layers = {l['id']: l for l in project['layers']}
        clip = project['clips'][name]
        self.assertEqual(clip['fps'], 30)
        grip = next(q for q in project['parameters'] if q['id'] == 'ParamGripL')
        self.assertEqual(grip['default'], 1)
        self.assertEqual(next(e for e in project['expressions'] if e['key'] == 'KeyQ')['values']['ParamGripL'], 0)
        for frame in range(241):
            grip['value'] = sample_track(clip['tracks']['ParamGripL'], frame / 30, grip['default'])
            closed = int(frame < 51 or frame >= 153)
            self.assertEqual(grip['value'], closed, frame)
            drawn = [layer_opacity(layers[k], project['parameters'])
                     for k in ('closedL', 'openL', 'watchFace', 'watchClasp', 'strapL')]
            self.assertEqual(drawn, [closed, 1-closed, closed, 1-closed, 1], frame)
