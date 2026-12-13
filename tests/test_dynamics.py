"""Physics v6 regression tests. All fixtures are local, synthetic and texture-free."""
import copy
import json
import math
import subprocess
import unittest

from studio.model import mesh_layer, new_project, validate
from studio.rig import physics_frames, bake_physics, world_vertices


def js(p, script):
    setup = """const R=require('./web/rig.js'), O=require('./web/editor-ops.js');
    const p=JSON.parse(process.argv[1]);"""
    return json.loads(subprocess.check_output(['node', '-e', setup+script, json.dumps(p)]))


def spring(i):
    return dict(name=str(i), id=str(i), input='ParamAngleX', output='Link'+str(i),
                frequency=3, damping=.61, strength=1, limit=.8, response='inertia')


def example(n=2):
    p=new_project('Полоса',64,64)
    p.update(feature_version=6, deformers=[], physics=[spring(i) for i in range(n)])
    for i, g in enumerate(p['physics']):
        p['parameters'].append(dict(id=g['output'], name=str(i), min=-1., max=1., default=0., value=0.))
        if i:
            g.update(parent_output='Link'+str(i-1),coupling=.93)
    p['tracks']={'ParamAngleX':[dict(time=t,value=x,interpolation='smooth')
                                for t,x in [(0,0),(.14,28),(.27,-26),(.42,20),(3,20)]]}
    l=mesh_layer('S','s.png',(15,9,10,40),2)
    l['strand']=dict(columns=3,start=0,stride=1,links=[dict(id='Link0',degrees=23),dict(id='Link1',degrees=41)])
    p['layers']=[l]
    return p


class DynamicsTests(unittest.TestCase):
    def test_ribbon_keeps_centerline_lengths_and_root(self):
        p=example()
        p['parameters'][-1]['value']=.92
        p['parameters'][-2]['value']=-.31
        l=p['layers'][0]
        l['keys']['ParamAngleX']=[dict(value=30,delta=[[i*1.1,i*1.4] for i in range(9)])]
        p['parameters'][0]['value']=17
        validate(p)
        out=world_vertices(l,p)
        self.assertAlmostEqual(out[1][0],20+1.1*17/30)
        for i in (1,4):
            self.assertAlmostEqual(math.dist(out[i],out[i+3]),20)
        points=js(p,'console.log(JSON.stringify(R.evaluator(p)(p.layers[0])))')
        for a,b in zip(points,out):
            self.assertLess(math.dist(a,b),1e-8)

    def test_disallow_broken_cross_sections(self):
        for invalid in [dict(columns=2),dict(start=-1),dict(stride=2),dict(links=[]),
                        dict(links=[dict(id='Link5',degrees=20)])]:
            p=example()
            p['layers'][0]['strand'].update(invalid)
            with self.assertRaises(ValueError):
                validate(p)
        self.assertTrue(js(example(),"""const l=p.layers[0];let errors=0;
        for(const f of [()=>O.splitTriangle(l,1),()=>O.removeVertex(l,2),()=>O.subdivide(l)])
            try{f()}catch{errors++}
        console.log(errors===3 && l.vertices.length===9);"""))

    def test_maximum_and_invalid_links(self):
        validate(example(64))
        with self.assertRaises(ValueError):
            validate(example(65))
        for index,change in [(0,dict(parent_output='Link1',coupling=.6)),(1,dict(parent_output='Link1')),
                             (1,dict(coupling=1.1)),(0,dict(response='unknown')),(0,dict(limit=-1)),
                             (0,dict(output='Link1')),(0,dict(input='Link1')),(1,dict(input=[]))]:
            p=example()
            p['physics'][index].update(change)
            with self.assertRaises(ValueError):
                validate(p)

    def test_linked_child_relaxes_with_different_weights(self):
        p=example()
        p['physics'][1]['inputs']=[dict(id='ParamAngleX',weight=.21)]
        validate(p)
        frames=list(physics_frames(p,[.11,.26,.4,2.95]))
        self.assertGreater(max(abs(f['Link1']) for f in frames),.1)
        self.assertAlmostEqual(frames[-1]['Link1'],0,places=7)
        p['physics'][0]['enabled']=False
        f=next(physics_frames(p,[.12]))
        self.assertEqual(f['Link0'],0)
        self.assertGreater(abs(f['Link1']),.05)

    def test_solver_and_baked_curves_match_editor(self):
        p=example(22)
        p['physics'][0].update(damping=2,frequency=10)
        p['physics'][1].update(damping=1,frequency=7.6,limit=.16)
        p['physics'][-1].update(response='follow')
        validate(p)
        original=copy.deepcopy(p)
        times=[i/30 for i in range(91)]
        frames=list(physics_frames(p,times))
        browser=js(p,"""const sim=new R.PhysicsPreview(p);
        console.log(JSON.stringify(Array.from({length:91},(_,i)=>sim.apply({},i/30))))""")
        baked={c['Id']:c['Segments'] for c in bake_physics(p)['Curves']}
        self.assertEqual(p,original)
        for i,(frame,preview) in enumerate(zip(frames,browser)):
            for g in p['physics']:
                k=g['output']
                self.assertLessEqual(abs(frame[k]),g['limit'])
                self.assertAlmostEqual(frame[k],preview[k],places=9)
                self.assertAlmostEqual(frame[k],baked[k][1+3*i],places=9)

    def test_legacy_and_reset(self):
        p=example()
        p['physics'][0].update(response='follow')
        p['tracks']['ParamAngleX']=[dict(time=0,value=30)]
        p['physics'][1].update(coupling=0)
        for key in ('response','limit'):
            p['physics'][0].pop(key)
        for key in ('parent_output','coupling'):
            p['physics'][1].pop(key)
        validate(p)
        before,step,end=physics_frames(p,[0,1/120,3])
        self.assertEqual(before['Link0'],0)
        self.assertAlmostEqual(step['Link0'],(math.tau*3/120)**2)
        self.assertEqual(before['Link1'],0)
        self.assertAlmostEqual(end['Link1'],0)
        self.assertAlmostEqual(end['Link0'],1)

    def test_body_translation_requires_calibration_and_rig(self):
        result=js(example(),"""
        const C=require('./web/capture-map.js');
        const make=(x,y,w)=>{
          const f=[];f[234]={x:x-w*.5,y};f[454]={x:x+w*.5,y};
          return C.signals({faceLandmarks:[f],faceBlendshapes:[{categories:[{categoryName:'jawOpen',score:0}]}]},1.5);
        };
        const params=['ParamBounce','ParamLean','ParamHips','ParamBodyAngleX'].map(id=>({id,min:-1,max:1}));
        const neutral=make(.5,.4,.3),raw=make(.545,.34,.3),config={neutral,body:.85};
        const run=(r,c=config)=>C.map(r,params,c);
        console.log(JSON.stringify([
          run(raw),run(raw,{body:1}),run(raw,{neutral,body:0}),run(make(.5,.4,.23)),
          run(make(.501,.402,.3)),C.map(raw,params.slice(1),config),run(make(.69,.7,0)),
          run({...raw,ParamLean:.35}),run(raw,{...config,previous:{ParamBounce:0}})
        ]))""")
        motion=result[0]
        self.assertAlmostEqual(motion['ParamHips'],motion['ParamLean'])
        self.assertGreater(motion['ParamLean'],.1)
        self.assertLess(motion['ParamBounce'],-.1)
        self.assertNotIn('ParamBodyAngleX',motion)
        for i in [1,2,5,6]:
            self.assertEqual(result[i],{})
        for i in [3,4]:
            self.assertEqual(set(result[i].values()),{0})
        self.assertAlmostEqual(result[7]['ParamLean'],.35)
        self.assertAlmostEqual(result[8]['ParamBounce'],motion['ParamBounce']*.5)
