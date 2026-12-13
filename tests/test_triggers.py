"""Live triggers, from project storage through signal mapping and frame mixing."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from studio.model import new_project, validate
from studio.storage import Store
from studio.triggers import validate_triggers, EFFECTS

ROOT = Path(__file__).resolve().parents[1]
TERM = dict(parameter='ParamMouthOpenY', op='>=', value=.8)
RULE = dict(id='spark', name='Удивление', conditions=[TERM], effect='sparkles')


class TriggerStorageTests(unittest.TestCase):
    def test_roundtrip_optional_and_stale_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(tmp)
            p = store.save(new_project())
            self.assertEqual(validate_triggers(p), [])
            # A user must be able to remove the linked assets independently.
            p['triggers'] = [dict(RULE, hold_ms=150, release_ms=400, clip='gone',
                                  expression='deleted', clip_mode='loop', enabled=True)]
            store.save(p)
            self.assertEqual(store.load(p['id'])['triggers'], p['triggers'])

    def test_reject_invalid_configuration(self):
        bad = [
            None, [None], [RULE, RULE], [dict(RULE, id=str(i)) for i in range(33)],
            *[[dict(RULE, **fields)] for fields in (
                dict(id=''), dict(name=' '), dict(enabled=1), dict(extra=1), dict(effect=''),
                dict(effect='wrong'), dict(source='camera2'), dict(hold_ms=True), dict(hold_ms=.2),
                dict(release_ms=-1), dict(release_ms=10001), dict(clip_mode='twice'),
                dict(conditions=[]), dict(conditions=[TERM]*7), dict(conditions=[dict(TERM, op='>')]),
                dict(conditions=[dict(TERM, value=True)]), dict(conditions=[dict(TERM, value=float('nan'))]),
            )],
        ]
        for rules in bad:
            with self.subTest(rules=rules), self.assertRaises(ValueError):
                validate(dict(new_project(), triggers=rules))


@unittest.skipUnless(shutil.which('node'), 'Требуется Node.js')
class TriggerEngineTests(unittest.TestCase):
    def run_js(self, code):
        source = """
          const assert=require('node:assert/strict');
          global.Rig=require('./web/rig.js');
          global.CaptureMap=require('./web/capture-map.js');
          const R=require('./web/triggers.js');
          const mouth={id:'ParamMouthOpenY',min:0,max:1,value:0,default:0};
          const p={parameters:[mouth],clips:{},expressions:[],triggers:[]};
          const machine=new R.Machine();
          const step=(ms,camera={},sources=new Map())=>{
            const base={pose:{...p,parameters:p.parameters.map(q=>({...q}))},sources};
            const out=machine.tick(p,base,camera,ms);
            return {...out,base};
          };
        """
        result = subprocess.run(['node', '-e', source+code], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def test_presets_pass_save_and_remote_validation(self):
        rules = json.loads(self.run_js("""
          const rules=R.templates.map((_,i)=>R.preset(p,i));
          assert.equal(R.validate(rules,p),rules);
          const r=rules[0];
          assert.throws(()=>R.validate([r,r],p));
          for(const bad of [{conditions:[]},{effect:'unknown'},{clip:'deleted'},{source:'unknown'},
              {enabled:0},{expression:'absent'},{hold_ms:2.5},{name:'  '},{illegal:'field'}]){
            assert.throws(()=>R.validate([{...r,...bad}],p));
          }
          p.triggers=[{...r,clip:'deleted'}];
          R.validate(p.triggers,p); // old unresolved links can be retained
          console.log(JSON.stringify(rules));
        """))
        validate_triggers(dict(triggers=rules))
        self.assertEqual({r['effect'] for r in rules}, set(EFFECTS))

    def test_sleep_requires_all_terms_and_continuous_hold(self):
        self.run_js("""
          const r=R.preset(p,0);
          p.triggers=[r];
          const sleep={ParamAngleY:-20,ParamEyeLOpen:.1,ParamEyeROpen:.05};
          assert.equal(step(0,sleep).moving,true);
          assert.equal(step(630,{...sleep,ParamEyeROpen:.9}).live,false);
          assert.equal(step(700,sleep).live,false);
          assert.equal(step(1349,sleep).live,false);
          assert.equal(step(1350,sleep).live,true);
          assert.deepEqual(machine.overlays,[{name:'sleep',start:1350}]);
          step(1400); // brief dropout
          assert.equal(step(1450,sleep).live,true);
          assert.equal(step(1600).live,true);
          assert.equal(step(1880).live,false);
          assert.equal(step(1900,{...sleep,ParamAngleY:undefined}).moving,false);
          step(2000,sleep);
          step(2650,sleep);
          machine.stop();
          assert.equal(step(4000,sleep).live,false); // clear-all latches until mismatch
          step(4050);
          step(4100,sleep);
          assert.equal(step(4750,sleep).live,true);
        """)

    def test_wide_eyes_from_calibrated_camera_and_expression(self):
        self.run_js("""
          p.expressions=[{id:'surprise',name:'Удивление',values:{ParamMouthOpenY:.7}}];
          const r=R.preset(p,1);
          p.triggers=[r];
          const raw={ParamEyeLWide:.74,ParamEyeRWide:.71,ParamMouthOpenY:.82};
          const input=R.cameraInputs({ParamMouthOpenY:.63},raw,{}, {ParamEyeLWide:.25,ParamEyeRWide:.1});
          assert.equal(input.ParamEyeLWide,.49);
          assert.equal(input.ParamMouthOpenY,.63);
          assert.deepEqual(R.cameraInputs(null,raw,{},null),{});
          step(0,input);
          const out=step(130,input);
          assert.equal(out.expressions[0].id,'surprise');
          assert.equal(out.expressions[0].kind,'state');
          assert.equal(mouth.value,0);
          p.expressions=[];
          assert.equal(step(140,input).live,false); // deleted expression leaves dormant rule
          assert.deepEqual(machine.overlays,[]);
        """)

    def test_clip_no_feedback_or_change_to_timeline(self):
        self.run_js("""
          const keys=[1,.25,.7,0,.4,.6].map(time=>({time,value:time}));
          const clip={duration:1,tracks:{ParamMouthOpenY:keys}};
          p.clips.wave=clip;
          const rule={id:'wave',name:'Wave',clip:'wave',source:'pose',
            conditions:[{parameter:mouth.id,op:'<=',value:.05}]};
          const other={id:'open',name:'Open',effect:'blush',source:'pose',
            conditions:[{parameter:mouth.id,op:'>=',value:.25}]};
          p.triggers=[rule,other];
          const before=JSON.stringify(p);
          step(0);
          const out=step(500);
          assert.equal(out.base.pose.parameters[0].value,.5);
          assert.deepEqual(machine.active,['wave']); // wave must not trigger open
          assert.equal(step(510,{},new Map([[mouth.id,'MCP']])).base.pose.parameters[0].value,0);
          assert.equal(JSON.stringify(p),before);
          mouth.value=.1;
          assert.equal(step(700).base.pose.parameters[0].value,.7); // once finishes
          assert.equal(step(1000).live,false);
          mouth.value=0;
          p.triggers=[{...rule,clip_mode:'loop'}];
          step(1200);
          assert.equal(step(2700).base.pose.parameters[0].value,.5);
          mouth.value=.1;
          assert.equal(step(2800).live,false);
          delete p.clips.wave;
          mouth.value=0;
          assert.equal(step(2900).live,false);
        """)

    def test_forced_remote_action_expires_without_camera(self):
        self.run_js("""
          const r=R.preset(p,2);
          p.triggers=[r];machine.fire(r,100,500);
          assert.equal(step(100).live,true);
          assert.equal(step(599).moving,true);
          assert.equal(step(600).live,false);
          machine.external={name:'heart',start:800,until:1200};
          assert.equal(step(850).moving,true);
          assert.deepEqual(machine.overlays.map(o=>o.name),['heart']);
          assert.equal(step(1200).moving,false);
          assert.deepEqual(machine.overlays,[]);
        """)

    def test_release_remote_does_not_restart_or_suppress_camera_rules(self):
        self.run_js("""
          const r=R.preset(p,2),other=R.preset(p,0),input={ParamMouthOpenY:1};
          p.triggers=[r,other];
          step(0,input);step(300,input);
          machine.fire(r,400,800);
          step(410,input);
          assert.deepEqual(machine.overlays,[{name:r.effect,start:400}]);
          machine.fire(other,420,800);
          step(430,input);
          assert.deepEqual(machine.active,[r.id,other.id]);
          machine.external={name:'heart',start:440,until:720};
          machine.clearManual();
          step(450,input);
          assert.deepEqual(machine.active,[r.id]);
          assert.deepEqual(machine.overlays,[{name:r.effect,start:300}]);
        """)

    def test_cheek_effects_follow_visible_eye_pair_through_blink(self):
        self.run_js("""
          global.HeadTurn={bounds:box=>box,classify:name=>name};
          const eye={id:'ParamEyeLOpen',default:1,value:0};
          const mode={id:'ParamRage',default:0,value:0};
          const layer=(id,x,y,extra={})=>({id,visible:true,opacity:1,box:[x-5,y-5,10,10],...extra});
          const blink={ParamEyeLOpen:[{value:0,opacity:0}]};
          const alt={...blink,ParamRage:[{value:0,opacity:0},{value:1,opacity:1}]};
          const normal={...blink,ParamRage:[{value:0,opacity:1},{value:1,opacity:0}]};
          Object.assign(p,{width:240,height:320,parameters:[eye,mode],layers:[
            layer('face',110,120,{name:'face',box:[20,20,180,200]}),
            layer('whiteL',60,125,{opacity_keys:normal}),layer('whiteR',160,125,{opacity_keys:normal}),
            layer('white2L',52,102,{opacity_keys:alt}),layer('white2R',168,102,{opacity_keys:alt}),
            layer('irisR',181,143),layer('irisL',45,143)
          ]});
          assert.deepEqual(R.anchors(p,l=>l.box).pair,[[60,125],[160,125]]);
          mode.value=1;
          assert.deepEqual(R.anchors(p,l=>l.box).pair,[[52,102],[168,102]]);
        """)

