import json
from pathlib import Path
import subprocess
import unittest
from studio.model import new_project,validate
from studio.rig import physics_frames

class AngularParticle(unittest.TestCase):
    def test_preview_and_baked_curve_follow_the_same_strand(self):
        p=new_project()
        p.update(duration=1,tracks={'ParamAngleZ':[dict(time=t,value=v) for t,v in [(0,0),(.2,30),(.4,-30),(1,0)]]})
        p['physics']=[dict(id='strand',name='Strand',input='ParamAngleZ',output='ParamAngleX',
                           frequency=1,damping=.5,strength=1,angular_particle=dict(radius=9,delay=.56,
                           acceleration=.9,mobility=.72,scale=.7,degrees=30,threshold=.01))]
        validate(p)
        times=[0,.19,.2,.325,.41,.97,1]
        samples=list(physics_frames(p,times))
        script="""const P=require('./web/rig.js').PhysicsPreview;
        const [project,times]=JSON.parse(require('fs').readFileSync(0,'utf8'));
        const preview=new P(project);
        console.log(JSON.stringify(times.map(t=>preview.apply({},t).ParamAngleX)));"""
        result=json.loads(subprocess.check_output(['node','-e',script],cwd=Path(__file__).resolve().parents[1],
                           input=json.dumps([p,times]),text=True))
        self.assertGreater(max(result)-min(result),.1)
        for native,baked in zip(result,samples):self.assertAlmostEqual(native,baked['ParamAngleX'],places=9)
