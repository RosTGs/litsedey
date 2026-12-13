"""Project-only hierarchy, PSD linkage and rendering of alternate poses."""
import tempfile
import unittest

from PIL import Image
from studio.model import mesh_layer, new_project, validate
from studio.rig import rasterizer
from studio.storage import Store


class WorkspaceTest(unittest.TestCase):
    def test_nested_folders_round_trip_does_not_change_source_or_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(tmp)
            p = new_project('Чокер', 48, 48)
            art = store.put_image(Image.new('RGBA', (8, 8), 'red'))
            p['layers'] = [mesh_layer(name, art, (4, 4, 8, 8)) for name in ['Подвеска', 'Замок']]
            p['folders'] = ['Шея/Чокер', 'Шея/Чокер/Детали', 'Шея/Чокер/Свет']
            p['layers'][0].update(group_path='05 · Чокер / Золото', editor_folder='Шея/Чокер/Детали')
            p['layers'][1]['editor_folder'] = ''
            original = store.save(p)
            exported = store.export(original, 'bundle')
            copy = store.import_bundle(store.path('exports', exported['file']).read_bytes())
            self.assertEqual(copy['folders'], original['folders'])
            self.assertEqual([x['name'] for x in copy['layers']], ['Подвеска', 'Замок'])
            self.assertEqual(copy['layers'][0]['group_path'], '05 · Чокер / Золото')
            self.assertEqual(copy['layers'][0]['editor_folder'], 'Шея/Чокер/Детали')
            self.assertEqual(copy['layers'][1]['editor_folder'], '')

    def test_invalid_folders(self):
        p = new_project()
        for value in [False, 'Фон', [''], ['A//B'], ['A','A'], ['A/ /B'], ['X' * 513], ['A/' * 32+'A']]:
            with self.subTest(folders=value), self.assertRaises(ValueError):
                validate(dict(p, folders=value))

    def test_mask_is_evaluated_in_each_pose(self):
        p = new_project('Маска', 32, 32)
        art = Image.new('RGBA', (16, 16), 'green')
        source = mesh_layer('Маска', 'x.png', (4, 4, 8, 8))
        part = mesh_layer('Глаз', 'x.png', (4, 4, 16, 16))
        part['masks'] = [source['id']]
        source['opacity_keys'] = {'ParamMouthOpenY': [dict(value=1,opacity=0)]}
        p['layers'] = [source, part]
        raster = rasterizer(p, {'x.png':art}, p['parameters'])
        alt = [dict(q, value=1) if q['id']=='ParamMouthOpenY' else q for q in p['parameters']]
        self.assertEqual(raster(part['id']).getpixel((7,7))[3], 255)
        self.assertEqual(raster(part['id'],alt).getpixel((7,7))[3], 0)
        self.assertEqual(raster(part['id']).getpixel((7,7))[3], 255)

