"""Local audio features: no real devices, network or speech recognizer."""
import shutil
import subprocess
import unittest
from pathlib import Path


@unittest.skipUnless(shutil.which('node'), 'Voice analysis needs Node.js')
class StreamSpeechTests(unittest.TestCase):
    def run_js(self, actions):
        script = """
        const V=require('./web/performance.js'), assert=require('node:assert/strict');
        const profile=V.settings(),features=new V.SpeechFeatures();
        function spectrum(partials,rate=48000){
          const bins=new Float32Array(1024).fill(-Infinity);
          for(const [hz,db] of partials)bins[Math.round(hz*2048/rate)]=db;
          return bins;
        }
        const sounds={
          'А':[[190,-31],[810,-22],[1150,-28]],
          'О':[[205,-24],[440,-23],[710,-33]],
          'У':[[200,-24],[400,-28],[720,-43]],
          'И':[[210,-22],[440,-36],[2680,-41]],
          'М':[[175,-23],[364,-51],[880,-55]],
          'Ф':Array.from({length:80},(_,i)=>[1900+i*72,-40])
        };
        const frame=(now,db,c='А',s=profile,samples)=>features.read(
          now,db,spectrum(sounds[c]),48000,s,samples);
        """ + actions
        subprocess.run(['node', '-e', script], cwd=Path(__file__).resolve().parents[1], check=True)

    def test_six_visual_speech_poses(self):
        self.run_js("""
        for(const [label,partials] of Object.entries(sounds)){
          for(const rate of [44100,48000,96000]){
            const bins=spectrum(partials,rate);
            assert.equal(V.analyseSpectrum(bins,rate).viseme,label);
          }
          const pose=V.visemePose(label,.7);
          for(const x of Object.values(pose))assert(x>=0&&x<=1);
          assert.equal(pose.ParamMouthForm,undefined);
        }
        assert.equal(V.visemePose('M').ParamMouthOpenY,0);
        assert.equal(V.visemePose('а',2).ParamMouthOpenY,1);
        assert(V.visemePose('У').ParamMouthPucker>V.visemePose('О').ParamMouthPucker);
        assert(V.visemePose('И').ParamMouthStretch>.5);
        assert(V.visemePose('F').ParamMouthOpenY<V.visemePose('А').ParamMouthOpenY);
        assert.equal(V.visemePose('unknown',.4).ParamMouthOpenY,.4);
        assert.equal(V.visemePose('A',NaN).ParamMouthOpenY,0);
        """)

    def test_nasal_closure_and_switch_to_amplitude_only(self):
        self.run_js("""
        const env=new V.Envelope();
        let cue;
        for(let t=0;t<400;t+=20){
          const detail=frame(t,-30,t<160?'А':'М');
          cue=env.advance(t,-30,0,profile,detail);
          if(t===140)assert(cue.open>.6);
        }
        assert.equal(cue.open,0);assert(cue.detail.speaking);
        const base={pose:{parameters:[{id:V.mouth,min:0,max:1,default:0,value:.78}]},sources:new Map()};
        assert.equal(V.drive(base,cue,profile,new Set([V.mouth])),0);
        for(let t=400;t<600;t+=20)
          cue=env.advance(t,-30,0,V.settings({visemes:false}),frame(t,-30,'М'));
        assert(cue.open>.6);
        """)

    def test_keyboard_click_and_steady_musical_background(self):
        self.run_js("""
        const s=V.settings({shield:true});
        const click=new Float32Array(2048);click[400]=.99;
        assert(frame(0,-35,'Ф',s,click).filtered);
        assert(frame(20,-35,'Ф',s,click).filtered);
        assert(!frame(40,-90,'Ф',s).speaking);
        const tone=spectrum([[440,-25]]);
        for(let t=60;t<320;t+=20)
          assert(features.read(t,-24,tone,48000,s).filtered);
        const chord=spectrum([[262,-24],[330,-24],[392,-24],[784,-30]]);
        for(let t=320;t<=930;t+=20){
          const info=features.read(t,-32,chord,48000,s);
          assert(info.filtered);
        }
        for(let t=940;t<1140;t+=20)frame(t,-30,'А',s);
        assert(frame(1140,-27,'И',s).speaking);
        features.clear();
        assert.equal(frame(0,-31).speaking,true);
        """)

    def test_tone_holds_and_no_detection_in_silence(self):
        self.run_js("""
        let q;
        for(let t=0;t<=180;t+=20)q=frame(t,-19);
        assert.equal(q.emotion,'loud');
        assert.equal(frame(200,-100).emotion,'neutral');
        for(let t=220;t<480;t+=20)q=frame(t,-44,'Ф');
        assert.equal(q.emotion,'whisper');
        features.clear();
        for(const t of [0,210,405]){
          frame(t,-31);frame(t+80,-27);q=frame(t+110,-29);
          assert.equal(frame(t+130,-93).emotion,'neutral');
        }
        assert.equal(q.emotion,'laugh');
        assert.equal(frame(1600,-30).emotion,'neutral');
        assert.equal(frame(1620,-90).speaking,false);
        """)

    def test_obs_delay_moves_analysis_with_lips(self):
        self.run_js("""
        const env=new V.Envelope(),s=V.settings({delay:100});
        for(let t=0;t<=280;t+=20){
          const cue=env.advance(t,-29,0,s,frame(t,-29,t<100?'И':'А'));
          if(t<100)assert.equal(cue.detail,undefined);
          if(t===120)assert.equal(cue.detail.viseme,'И');
          if(t===240)assert.equal(cue.detail.viseme,'А');
        }
        """)
