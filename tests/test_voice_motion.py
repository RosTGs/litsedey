"""Speech dynamics use the same Web Audio math in the editor and in Node."""
import shutil
import subprocess
import unittest
from pathlib import Path


@unittest.skipUnless(shutil.which('node'), 'Node required for voice checks')
class VoiceTests(unittest.TestCase):
    def run_js(self, actions):
        script = """
        const V=require('./web/performance.js'), assert=require('node:assert/strict');
        const profile=V.settings(), approx=(a,b,tol=.005)=>assert(Math.abs(a-b)<tol,[a,b]);
        const motion=(db,s=profile,step=16)=>{
          const e=new V.Envelope();let v;
          for(let t=0;t<=480;t+=step)v=e.advance(t,db,0,s);
          return v.open;
        };
        """ + actions
        subprocess.run(['node', '-e', script], cwd=Path(__file__).resolve().parents[1], check=True)

    def test_quiet_voice_and_background(self):
        self.run_js("""
        const samples=Float32Array.from({length:2048},(_,i)=>(i%2?.01:-.01)+.015);
        approx(V.decibels(samples),-40);
        assert.equal(V.decibels(new Float32Array(512)), -100);
        assert.equal(motion(-65),0);
        const quiet=motion(-48),medium=motion(-38),accent=motion(-26);
        assert(quiet>.18&&quiet<.4);assert(medium>quiet&&medium<.75);
        assert(accent>medium&&accent>.8);assert(motion(0)<=1);
        assert(motion(-50,{...profile,gain:160})>motion(-50));
        assert.equal(motion(-38,{...profile,threshold:-35}),0);
        """)

    def test_silence_release_and_hysteresis(self):
        self.run_js("""
        for(const step of [10,16,33,66]){
          const e=new V.Envelope();
          let f;
          for(let t=0;t<400;t+=step)f=e.advance(t,-36,0,profile);
          assert(f.open>.45);
          assert(e.advance(410,-55,0,profile).open>.13);
          for(let t=420;t<=940;t+=step)f=e.advance(t,-95,0,profile);
          assert.equal(f.open,0);assert(!e.gate);
        }
        """)

    def test_delay_and_stale_frames(self):
        self.run_js("""
        const e=new V.Envelope(),s={...profile,delay:150};
        for(let i=0;i<150;i+=10)assert.equal(e.advance(i,-30,0,s).open,0);
        assert(e.advance(175,-30,0,s).open>.25);
        assert.equal(e.advance(1000,-100,0,s).open,0);
        e.clear();assert.equal(e.advance(1010,-100,0,s).open,0);
        """)

    def test_calibration(self):
        self.run_js("""
        const series=db=>Array(45).fill(db);
        assert.equal(V.calibration(series(-100),series(-100)),null);
        assert.equal(V.calibration(series(-45),series(-42)),null);
        assert.equal(V.calibration([],series(-21)),null);
        for(const [noise,speech] of [[-90,-50],[-53,-35],[-38,-19]]){
          const c=V.calibration([...series(noise),-16],series(speech));assert(c);
          const s=V.settings(c);assert.equal(motion(noise,s),0);
          approx(motion(speech,s),.74,.09);
        }
        assert.equal(V.settings({threshold:-800,mode:'invalid'}).threshold,-72);
        assert.equal(V.settings({mode:'invalid'}).mode,'blend');
        """)

    def test_smile_camera_and_unbound_shapes(self):
        self.run_js("""
        const form='ParamMouthForm',ids=[V.mouth,V.pucker,V.stretch,form];
        const src={parameters:ids.map((id,i)=>({id,min:0,max:1,default:0,value:i===0?.85:i===3?.65:0}))};
        const pose=()=>({pose:{...src},sources:new Map([[V.mouth,'Камера']])});
        const cue={open:.5,tint:-1};
        const base=pose(),bound=new Set(ids);
        assert.equal(V.drive(base,cue,profile,bound),.85);
        assert.equal(base.pose.parameters[1].value,.4);
        assert.equal(base.pose.parameters[3].value,.65);
        const b=pose();b.sources.set(V.pucker,'Камера');
        assert.equal(V.drive(b,cue,{...profile,mode:'voice'},bound),.5);
        assert.equal(b.pose.parameters[1].value,0);
        const c=pose();V.drive(c,cue,profile,new Set([V.mouth]));
        assert.equal(c.pose.parameters[1].value,0);
        assert.equal(V.drive(pose(),cue,profile,new Set()),undefined);
        assert.equal(src.parameters[0].value,.85);assert.equal(src.parameters[1].value,0);
        assert.equal(V.drive(pose(),{open:0,tint:0},profile,bound),undefined);
        assert.equal(V.drive(pose(),{open:0,tint:0},{...profile,mode:'voice'},bound),0);
        """)

    def test_shape_estimation_and_active_expression(self):
        self.run_js("""
        const bins=new Float32Array(1024).fill(-Infinity);
        assert.equal(V.colour(bins,48000),0);
        bins[20]=-24;assert(V.colour(bins,48000)<-.4);
        bins[20]=-Infinity;bins[80]=-24;assert(V.colour(bins,48000)>.4);
        const {EmotionTransition}=require('./web/emotions.js');
        const base={pose:{parameters:[V.mouth,'ParamMouthForm'].map(id=>({id,value:0,default:0,min:0,max:1}))},sources:new Map()};
        const value=V.drive(base,{open:.42,tint:0},profile,new Set([V.mouth]));
        const current=new EmotionTransition().evaluate(base,[
          {id:'joy',name:'Радость',fade_in_ms:0,values:{ParamMouthOpenY:1,ParamMouthForm:.7}}],0);
        assert.equal(current.pose.parameters[0].value,1);
        V.finish(current,value);
        assert.equal(current.pose.parameters[0].value,.42);
        assert.equal(current.pose.parameters[1].value,.7);
        assert.equal(current.sources.get(V.mouth),'Микрофон');
        """)
