"""End-to-end contracts between import, material/role assignment and the JS editor."""
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import json
import subprocess
import unittest

from studio.assembler import analyze, relink
from studio.model import new_project, mesh_layer, validate, FEATURE_VERSION
from studio.storage import Store
from studio.roles import infer
from studio.rig import world_vertices


def build(p, **options):
    js = """
    const fs=require('fs'),A=require('./web/avatar.js');
    const [p,info,opts]=JSON.parse(fs.readFileSync(0,'utf8')),before=JSON.stringify(p);
    const result=A.build(p,info,opts);
    if(before!==JSON.stringify(p))throw Error('modified source');
    console.log(JSON.stringify(result));
    """
    data=json.dumps([p,analyze(p),options])
    result=json.loads(subprocess.check_output(['node','-e',js],input=data,text=True))
    validate(result['project'])
    return result


def artwork():
    p=new_project('Проверка',480,640)
    p['layers']=[mesh_layer(name,'example.png',area) for name,area in [
        ('Задние волосы',(55,18,370,478)),('Шея',(178,304,124,128)),
        ('Корпус',(80,410,320,220)),('Лицо',(110,60,260,300)),
        ('Рот закрытый',(207,258,66,18)),('Рот открытый',(201,250,78,50)),
        ('Язык',(220,275,42,24)),('Зубы',(214,254,52,10)),('Передняя прядь',(82,72,76,267)),
        ('Рукав L',(350,422,78,202)),('Левая щека',(277,235,30,20))]]
    for side,x in [('L',265),('R',147)]:
        for name in ['Белок','Радужка','Зрачок','Блик','Верхнее веко','Закрытое веко','Бровь']:
            p['layers'].append(mesh_layer(name+' · '+side,'eye.png',(x,155,62,39)))
    return p


class WorkshopTests(unittest.TestCase):
    def test_eye_roles_and_variants(self):
        p=artwork()
        self.assertEqual(len(analyze(p)['suggestions']),8)
        for name,expected in [('Правый глаз · Белок','R.white'),('LeftEyeIris','L.iris'),
                              ('Нижнее веко · R','R.lower'),('Глаза','')]:
            self.assertEqual(infer(mesh_layer(name,'a.png',(210,0,60,100)),480),expected)
        p['layers']=[mesh_layer('EyeWhite_'+variant+'_L','art.png',(270,42,60,30))
                     for variant in ['normal','rabid']]
        self.assertEqual(analyze(p)['ambiguous'],['L.white'])
        self.assertEqual(analyze(p,'rabid')['suggestions']['L.white'],p['layers'][1]['id'])

    def test_masks_pose_physics_and_original_clip(self):
        p=artwork()
        p['tracks']={'ParamAngleZ':[dict(time=0,value=11)]}
        result=build(p)
        self.assertEqual(result['notes'],[])
        new=result['project']
        self.assertEqual(new['clips']['Исходная анимация']['tracks'],p['tracks'])
        self.assertIn('Репетиция',new['clips'])
        self.assertGreaterEqual(len(new['expressions']),8)
        layers={l['role']:l for l in new['layers']}
        self.assertEqual(layers['tongue']['masks'],[layers['inside']['id']])
        for r in ['iris','pupil','glint']:
            self.assertEqual(layers['L.'+r]['masks'],[layers['L.white']['id']])
        self.assertEqual(len(new['physics']),2)
        self.assertIn('ParamAngleX',layers['neck']['keys'])
        self.assertIn('ParamCheekPuff',layers['L.cheek']['keys'])
        self.assertTrue(layers['L.arm']['parent'])
        params=[dict(q,value=q['max'] if q['id']=='ParamAngleX' else q['default']) for q in new['parameters']]
        self.assertNotEqual(world_vertices(layers['face'],new,params),layers['face']['vertices'])

    def test_locked_and_unselected_modules(self):
        p=artwork()
        p['layers'][0]['locked']=True
        new=build(p,modules=['head'])['project']
        self.assertEqual(new['layers'][0],p['layers'][0])
        self.assertFalse(new.get('physics'))
        self.assertFalse(new.get('clips'))
        self.assertFalse(new.get('expressions'))

    def test_psd_refresh_skips_duplicates_and_locks(self):
        orig=artwork()
        orig['layers'][0]['locked']=True
        incoming=copy.deepcopy(orig)
        incoming['layers'].append(incoming['layers'][1])
        data=relink(orig,incoming)
        self.assertEqual(len(data['skipped']),2)
        self.assertEqual(len(data['matches']),len(orig['layers'])-2)

    def test_features_backup_and_bounds(self):
        with TemporaryDirectory() as root:
            store=Store(root)
            p=new_project()
            path=store.path('projects',p['id']+'.json')
            path.write_text(json.dumps(p))
            store.save(p)
            self.assertTrue((Path(root)/'backups'/(p['id']+'-before-features-5.json')).is_file())
            self.assertEqual(store.load(p['id'])['feature_version'],FEATURE_VERSION)
            with self.assertRaises(ValueError):
                store.save(dict(p,feature_version=FEATURE_VERSION+1))
            with self.assertRaises(ValueError):
                validate(dict(p,layers=[dict(mesh_layer('x','test.png',(0,0,40,40)),role='not-a-role')]))

    def test_live_physics_tracks_input_without_timeline(self):
        p=build(artwork())['project']
        script="""
        const fs=require('fs'),vm=require('vm');
        const ctx=vm.createContext({p:JSON.parse(fs.readFileSync(0,'utf8'))});
        for(const s of ['rig','performance'])vm.runInContext(fs.readFileSync('web/'+s+'.js','utf8'),ctx);
        console.log(vm.runInContext(`
          const S={physicsPreview:true,revision:0};
          function step(t,angle){
            const r={pose:{...p,parameters:p.parameters.map(q=>q.id==='ParamAngleZ'?{...q,value:angle}:q)},sources:new Map()};
            PerformanceRig.step(r,t);
            return r.pose.parameters.find(q=>q.id==='ParamHairFront').value;
          }
          step(100,0);step(200,30);step(300,30)
        `,ctx));
        """
        value=subprocess.check_output(['node','-e',script],input=json.dumps(p),text=True)
        self.assertGreater(float(value),.2)

