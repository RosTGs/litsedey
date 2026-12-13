"""Synthetic fixtures for the editable v7 chains and 2D elastic regions."""
import copy
import json
import math
from pathlib import Path
import subprocess
import unittest

from studio import dynamics
from studio.model import mesh_layer, new_project, validate
from studio.rig import physics_frames, world_vertices, bake_physics


def node(p, source):
    prelude = """
    const R=require('./web/rig.js'), D=require('./web/dynamics.js'), A=require('./web/armature.js');
    const p=JSON.parse(require('fs').readFileSync(0,'utf8')), layer=p.layers[0], log=x=>console.log(JSON.stringify(x));
    """
    return json.loads(subprocess.check_output(
        ['node', '-e', prelude + source], cwd=Path(__file__).resolve().parents[1],
        input=json.dumps(p).encode()))


def sample(mode='spring'):
    p=new_project('Проба',128,128)
    p.update(layers=[mesh_layer('Ткань','test.png',(24,24,80,80),8)],deformers=[],physics=[],tracks={})
    for key,sign in [('ParamAngleX',1),('ParamAngleY',-.72)]:
        p['tracks'][key]=[dict(time=t,value=sign*v,interpolation='linear')
                          for t,v in [(0,0),(.2,22),(.4,-15),(.6,0),(3,0)]]
    p=node(p, """
    const d=A.bind(p,layer,'hair',{id:'T',points:[[64,24],[64,44],[64,64],[64,84],[64,104]],
      settings:{pin:.05,bend:46,mode:'"""+mode+"""',control:.4}, profile:{strength:[.9,1]}});
    const b=A.bind(p,layer,'soft',{id:'S',count:3,settings:{center:[64,64],radii:[38,32],rotation:26,travel:13}});
    log(p);
    """)
    validate(p)
    return p


class BoneTests(unittest.TestCase):
    def test_solvers_world_geometry_bake_and_player(self):
        p=sample()
        times=[0,.123,.2,.39,.61,.8,1,2.4]
        for mode in ('fk','ik','spring','wave','pendulum'):
            with self.subTest(mode=mode):
                d=p['layers'][0]['dynamics'][0]
                d.update(mode=mode,bias=[.09,.24,0,-.12])
                p['physics'][1]['enabled']=mode!='ik'
                validate(p)
                js=node(p, """
                const sim=new R.PhysicsPreview(p);
                log("""+json.dumps(times)+""".map(t=>{
                  const v=sim.apply(Object.fromEntries(p.parameters.map(q=>[q.id,R.sample(p.tracks[q.id],t,q.default)])),t);
                  const f={...p,parameters:p.parameters.map(q=>({...q,value:v[q.id]}))};
                  return [v,R.world(layer,f)];
                }));
                """)
                for (values,points),row in zip(js,physics_frames(p,times)):
                    self.assertLess(max(abs(values[k]-v) for k,v in row.items()),1e-8)
                    pose=[dict(q,value=row[q['id']]) for q in p['parameters']]
                    vertices=world_vertices(p['layers'][0],p,pose)
                    self.assertLess(max(math.dist(a,b) for a,b in zip(vertices,points)),1e-7)
                curves={q['Id']:q['Segments'] for q in bake_physics(p)['Curves']}
                self.assertAlmostEqual(curves[d['outputs'][0]][1+6*3],js[2][0][d['outputs'][0]],8)

    def test_live_fixed_step_at_30_and_60(self):
        p=sample('pendulum')
        result=node(p,"""
        const errors=[];
        for(const mode of ['pendulum','wave','ik','fk','spring']){
          layer.dynamics[0].mode=mode;
          const sim=new R.PhysicsPreview(p);
          for(const fps of [30,60]){
            const live=new R.SpringSystem(p);
            let worst=0;
            for(let k=0;k<=360;k++){
              const v=Object.fromEntries(p.parameters.map(q=>[q.id,R.sample(p.tracks[q.id],k/120,q.default)]));
              live.tick(v,!k);
              if(k%(120/fps))continue;
              const a=sim.apply({...v},k/120);
              for(const s of live.state)worst=Math.max(worst,Math.abs(a[s.out.id]-R.SpringSystem.add(s.out,v[s.out.id],s.offset)));
            }
            errors.push(worst);
          }
        }
        log(errors);
        """)
        self.assertLess(max(result),1e-8)

    def test_fk_pivot_and_length(self):
        p=sample('fk')
        n=p['layers'][0]
        d=n['dynamics'][0]
        for q in p['parameters']:
            if q['id']==d['outputs'][0]:
                q['value']=.5
        pts=world_vertices(n,p)
        centers=pts[4::18]
        self.assertEqual(centers[0],[64,24])
        for a,b in zip(centers,centers[1:]):
            self.assertAlmostEqual(math.dist(a,b),20)
        self.assertAlmostEqual(centers[-1][0],64-80*math.sin(math.radians(23)))

    def test_inverse_target_caps_and_compression(self):
        p=sample('ik')
        n=p['layers'][0]
        f=dynamics.frame(n,n['dynamics'][0])
        for target in ([64,97],[76,100],[64,204]):
            angles=dynamics.inverse(f,target,[.82]*4)
            self.assertLessEqual(max(map(abs,angles)),.82)
            xy=[64-sum(20*math.sin(x) for x in angles),24+sum(20*math.cos(x) for x in angles)]
            if target[1]>104:
                self.assertLessEqual(math.dist([64,24],xy),80.0001)
            else:
                self.assertLess(math.dist(xy,target),.02)

    def test_soft_fixed_boundary_compression_reverse_and_gain(self):
        p=sample()
        n=p['layers'][0]
        b=n['dynamics'][1]
        b.update(rotation=0,radial=0)
        for q in p['parameters']:
            if q['id'] in b['outputs'][1::2]: q['value']=.63
        points=world_vertices(n,p)
        self.assertGreater(points[40][1],64)
        self.assertEqual(points[0],n['vertices'][0])
        b['pressure']=0
        self.assertGreater(math.dist(points[50],world_vertices(n,p)[50]),.02)
        b['radial']=1
        b['gain']=0
        rows=list(physics_frames(p,[.2,.3,.4]))
        self.assertTrue(all(v[k]==0 for v in rows for k in b['outputs']))
        vals=node(p,"""
        const d=layer.dynamics[1];d.curve=2;
        A.gradient(p,d,{frequency:[1,5],damping:[.75,.25]});
        log(A.groups(p,d).map(g=>g.frequency));
        """)
        self.assertEqual(vals,[1,1,2,2,5,5])

    def test_disable_and_settle(self):
        p=sample('pendulum')
        k=p['layers'][0]['dynamics'][0]['outputs'][-1]
        frames=list(physics_frames(p,[.2,.4,.6,3]))
        self.assertGreater(max(abs(r[k]) for r in frames),.1)
        self.assertLess(abs(frames[-1][k]),.003)
        for g in p['physics']:g['enabled']=False
        self.assertTrue(all(r[k]==0 for r in physics_frames(p,[.2,.4,.6,3])))

    def test_reject_invalid_bindings(self):
        base=sample()
        for index,change in [(0,dict(axes=['ParamT01','ParamAngleX'])),(0,dict(bias=[.1])),
          (0,dict(points=[[0,0]]*5)),(0,dict(mode='elastic')),(0,dict(aim=[math.nan,0])),
          (1,dict(radii=[1,1])),(1,dict(id='T')),(1,dict(radial=1.2)),
          (1,dict(outputs=['ParamT01','ParamS01Y','ParamS02X','ParamS02Y']))]:
            p=copy.deepcopy(base)
            p['layers'][0]['dynamics'][index].update(change)
            with self.assertRaises(ValueError):validate(p)
        base['feature_version']=6
        with self.assertRaises(ValueError):validate(base)

    def test_detach_keeps_user_track(self):
        data=node(sample(),"""
        const d=layer.dynamics[0],key=d.outputs[1];
        p.tracks[key]=[{time:0,value:.18,interpolation:'linear'}];
        A.detach(p,layer,d);log(p);
        """)
        validate(data)
        ids={q['id'] for q in data['parameters']}
        self.assertIn('ParamT02',ids)
        self.assertNotIn('ParamT01',ids)
        self.assertEqual(len(data['physics']),6)

