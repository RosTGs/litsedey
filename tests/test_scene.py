"""The live stage travels with a project, independently of the avatar's layers."""
import tempfile
import unittest
import zipfile

from PIL import Image

from studio.model import mesh_layer, new_project, validate
from studio.storage import Store


class SceneTests(unittest.TestCase):
    def test_existing_light_needs_no_scene(self):
        p = new_project()
        p['lighting'] = dict(enabled=True, intensity=.8, ambient=.4, color='#ffffff')
        validate(p)
        self.assertNotIn('scene', p)

    def test_invalid_scene(self):
        for scene in ([], {'lights': [{}] * 4}, {'lights': [{'azimuth': 200}]},
                      {'lights': [{'elevation': float('nan')}]}, {'lights': [{'softness': True}]},
                      {'lights': [{'intensity': 2.01}]}, {'lights': [{'enabled': 0}]},
                      {'lights': [{'color': 'lime'}]}, {'characterNormals': 1},
                      {'background': 'image'}, {'asset': '../outside.png'},
                      {'normal_asset': 'map.png'}, {'color': '#30Z'}, {'obsBackground': 'true'},
                      {'background': 'https://example.org/'}, {'format': 'panorama'},
                      {'x': -2}, {'zoom': .2}):
            with self.subTest(scene=scene), self.assertRaises(ValueError):
                validate(dict(new_project(), scene=scene))

    def test_scene_files_are_required(self):
        with tempfile.TemporaryDirectory() as root:
            store = Store(root)
            layer = store.put_image(Image.new('RGBA', (8, 8), 'red'))
            for scene in (dict(asset='missing.png'), dict(asset=layer, normal_asset='missing.png')):
                with self.subTest(scene=scene), self.assertRaises(ValueError):
                    store.save(dict(new_project(), scene=scene))

    def test_bundle_relinks_scene_and_shared_assets(self):
        with tempfile.TemporaryDirectory() as source, tempfile.TemporaryDirectory() as target:
            store = Store(source)
            art = store.put_image(Image.new('RGBA', (16, 16), 'red'))
            backdrop = store.put_image(Image.new('RGBA', (32, 24), 'blue'))
            normal = store.put_image(Image.new('RGBA', (16, 16), (0, 128, 128, 255)))
            p = new_project()
            p['layers'] = [dict(mesh_layer('Аватар', art, (0, 0, 16, 16)), normal_asset=normal)]
            p['lighting'] = dict(enabled=True, elevation=75, color='#ff0033', ambient=.24)
            p['scene'] = dict(
                asset=backdrop, normal_asset=normal, background='image', color='#4b365f',
                format='portrait', x=-.23, y=.4, zoom=.8,
                characterNormals=False, backgroundNormals=True, obsBackground=False,
                lights=[dict(enabled=True, color='#0066FF', azimuth=-64, elevation=9),
                        dict(enabled=False, intensity=.5, softness=.84)])
            store.save(p)
            exported = store.path('exports', store.export(p, 'bundle')['file'])
            with zipfile.ZipFile(exported) as bundle:
                self.assertCountEqual(bundle.namelist(), ['project.json', 'assets/' + art,
                                      'assets/' + backdrop, 'assets/' + normal])
            dest = Store(target)
            q = dest.load(dest.import_bundle(exported.read_bytes())['id'])
            self.assertEqual(len(q['layers']), 1)
            self.assertEqual(q['lighting'], p['lighting'])
            self.assertNotEqual(q['scene']['asset'], backdrop)
            self.assertNotEqual(q['scene']['normal_asset'], normal)
            self.assertEqual(q['scene']['normal_asset'], q['layers'][0]['normal_asset'])
            self.assertEqual(q['scene'], dict(p['scene'], asset=q['scene']['asset'],
                                              normal_asset=q['layers'][0]['normal_asset']))
            with Image.open(dest.path('assets', q['scene']['asset'])) as img:
                self.assertEqual(img.size, (32, 24))
                self.assertEqual(img.getpixel((1, 1)), (0, 0, 255, 255))

