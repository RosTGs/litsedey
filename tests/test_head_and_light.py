"""Regression checks for editable head turns and portable stream materials."""
import json
import subprocess
import tempfile
import unittest

from PIL import Image
from studio.model import mesh_layer, new_project, validate
from studio.storage import Store


class HeadAndLightTests(unittest.TestCase):
    def test_head_forms_preserve_neutral_and_existing_rig(self):
        p = new_project('Head', 128, 128)
        p['parameters'] = [q for q in p['parameters'] if q['id'] not in ('ParamAngleX', 'ParamAngleY')]
        p['layers'] = [mesh_layer('Лицо', 'head.png', (15, 12, 96, 100)),
                       mesh_layer('Нос', 'nose.png', (58, 57, 12, 11))]
        code = """
        const R=require('./web/rig.js'),H=require('./web/head-turn.js');
        const assert=require('node:assert/strict');
        const p=R.normalize(JSON.parse(require('node:fs').readFileSync(0,'utf8')));
        const parent=R.deformer('rotation','Roll',[10,10,90,100]);
        p.deformers.push(parent);
        const [face,nose]=p.layers;face.parent=parent.id;nose.parent=parent.id;
        nose.bind=[1,.02,-.01,1,1,-2];
        const before=p.layers.map(l=>R.world(l,p));
        const select=Object.fromEntries(p.layers.map(l=>[l.id,H.classify(l.name)]));
        assert.equal(H.create(p,select,25),2);
        p.layers.forEach((l,k)=>R.world(l,p).forEach((v,i)=>assert.ok(Math.hypot(v[0]-before[k][i][0],v[1]-before[k][i][1])<.0001)));
        const [x,y]=H.axes.map(id=>p.parameters.find(q=>q.id===id));
        x.value=x.max;y.value=y.max;
        assert.ok(R.world(nose,p)[12][0]-before[1][12][0]>R.world(face,p)[12][0]-before[0][12][0]);
        assert.ok(R.world(face,p)[12][1]<before[0][12][1]);
        const snapshot=JSON.stringify(p);
        assert.throws(()=>H.create(p,select,25));assert.equal(JSON.stringify(p),snapshot);
        console.log(snapshot);
        """
        doc = json.loads(subprocess.check_output(['node', '-e', code], input=json.dumps(p), text=True))
        validate(doc)

    def test_normal_map_and_settings_round_trip(self):
        with tempfile.TemporaryDirectory() as path:
            store = Store(path)
            art = store.put_image(Image.new('RGBA', (8, 8), (255, 100, 50, 200)))
            normal = store.put_image(Image.new('RGBA', (8, 8), (128, 255, 128, 255)))
            p = new_project('Light', 64, 64)
            p['layers'] = [mesh_layer('Глаз', art, (0, 0, 32, 32))]
            p['layers'][0]['normal_asset'] = normal
            p['lighting'] = dict(enabled=True, azimuth=-85, elevation=10, color='#ffbc85', ambient=.4, intensity=1, softness=.2)
            store.save(p)
            p['layers'][0]['normal_poses'] = [{'parameter':'ParamCheekPuff','at':1,'asset':normal}]
            with self.assertRaises(ValueError):
                validate(p)
            p['layers'][0]['normal_poses'][0]['parameter'] = 'ParamMouthOpenY'
            validate(p)
            archive = store.path('exports', store.export(p, 'bundle')['file'])
            copy = store.import_bundle(archive.read_bytes())
            restored = copy['layers'][0]['normal_asset']
            self.assertEqual(copy['layers'][0]['normal_poses'], [{'parameter':'ParamMouthOpenY','at':1,'asset':restored}])
            self.assertNotEqual(restored, normal)
            self.assertEqual(copy['lighting'], p['lighting'])
            self.assertEqual(store.path('assets', restored).read_bytes(), store.path('assets', normal).read_bytes())
            copy['lighting']['azimuth'] = 181
            with self.assertRaises(ValueError):
                validate(copy)

    def test_pitch_calibration_and_absent_matrix(self):
        code = """
        const C=require('./web/capture-map.js'),m=Array(16).fill(0);
        const input={faceLandmarks:[[{x:0,y:0}]],faceBlendshapes:[{categories:[{categoryName:'jawOpen',score:0}]}]};
        const absent=C.signals(input);
        m[9]=.5;m[10]=Math.sqrt(.75);input.facialTransformationMatrixes=[{data:m}];
        const q={id:'ParamAngleY',min:-30,max:30};
        console.log(JSON.stringify([Object.hasOwn(absent,q.id),C.map(C.signals(input),[q],{neutral:{ParamAngleY:10},smoothing:0})[q.id]]));
        """
        absent, angle = json.loads(subprocess.check_output(['node', '-e', code], text=True))
        self.assertFalse(absent)
        self.assertAlmostEqual(angle, 20)
