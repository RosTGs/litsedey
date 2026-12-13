"""Two-sheet jobs must be explicit, sequential, and safe to recover."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image
from server import App
from studio import providers
from studio.model import new_project


def png(size=(512, 512)):
    data = BytesIO()
    Image.new("RGBA", size, (221, 12, 12, 255)).save(data, "PNG")
    return data.getvalue()


class AtlasJobs(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.app = App(root / 'data', root / 'config.json')
        self.addCleanup(self.app.pool.shutdown, wait=True)
        self.app.config['fal_key'] = 'test-secret'
        p = self.app.store.save(new_project())
        self.spec = dict(provider='fal', prompt='face', body_prompt='body', layout='full-3x3',
                         project_id=p['id'], sheet_count=2, brief='Персонаж')
        self.calls = []

    def run_job(self, *outputs):
        def generate(config, spec, ref, update):
            self.calls.append((spec, ref))
            yield from outputs[len(self.calls)-1]

        with patch.object(providers, 'generate', generate):
            job = self.app.generate(self.spec)
            self.app.pool.shutdown(wait=True)
        return job

    def test_explicit_second_request(self):
        del self.spec['sheet_count']
        with self.assertRaises(ValueError):
            self.app.generate(self.spec)
        self.assertEqual(self.app.jobs_unlocked(), [])

    def test_fal_uses_first_result(self):
        job = self.run_job([png(), png()], [png()])
        self.assertEqual(job['status'], 'completed', job.get('error'))
        self.assertEqual(len(job['assets']), 2)
        (head, a), (body, b) = self.calls
        self.assertIsNone(a)
        self.assertEqual(head['prompt'], 'face')
        self.assertEqual(body['prompt'], 'body')
        self.assertEqual(body['endpoint'], head['endpoint']+'/edit')
        self.assertEqual(body['reference_field'], 'image_urls')
        self.assertEqual(b, self.app.store.path('assets', job['assets'][0]).read_bytes())
        self.assertNotIn('test-secret', str(job))

    def test_local_no_image_reference(self):
        self.spec['provider'] = 'comfy'
        job = self.run_job([png()], [png()])
        self.assertEqual(job['status'], 'completed')
        self.assertEqual([(s['prompt'], r) for s,r in self.calls], [('face', None), ('body', None)])

    def test_reject_bad_shape_before_second_call(self):
        job = self.run_job([png((500, 800))])
        self.assertEqual(job['status'], 'failed')
        self.assertEqual(len(self.calls), 1)

    def test_missing_body_preserves_first_sheet(self):
        job = self.run_job([png()], [])
        self.assertEqual(job['status'], 'failed')
        self.assertEqual(len(job['assets']), 1)
        self.assertEqual(job['sheet'], 2)

    def test_bust_only_one_call(self):
        self.spec.update(layout='bust-3x3', sheet_count=1)
        job = self.run_job([png()])
        self.assertEqual(job['status'], 'completed')
        self.assertEqual(len(self.calls), 1)

