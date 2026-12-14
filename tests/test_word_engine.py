"""Synthetic spectra only. The keyword detector needs no device or speech service."""
from pathlib import Path
import shutil
import subprocess
import unittest


@unittest.skipUnless(shutil.which('node'), 'Node required for keyword checks')
class WordTests(unittest.TestCase):
    def run_js(self, checks):
        fixture = """
        const {WordEngine:W}=require('./web/performance.js'), assert=require('node:assert/strict');
        const a=[310,590,1270,2770], b=[990,1320,1720,3200], c=[4500,5100,6300,6900];
        const e=new W();
        let now=0;
        function feed(parts,step=20,gain=0,rate=48000){
          const out=[];
          for(const [ms,tone] of parts){
            const bins=new Float32Array(1024).fill(-Infinity);
            for(const [k,hz] of (tone||[]).entries())bins[Math.round(hz*2048/rate)]=-28+gain-3*k;
            for(let t=0;t<ms;t+=step){
              const data=e.sample(now,tone?-20+gain:-100,bins,rate,-54);
              if(data)out.push(data);
              now+=step;
            }
          }
          return out;
        }
        """ + checks
        subprocess.run(['node', '-e', fixture], check=True, cwd=Path(__file__).resolve().parents[1])

    def test_keywords(self):
        self.run_js("""
        const template=feed([[200,a],[150,b],[220,c],[400]])[0];
        const copy=JSON.parse(JSON.stringify(template));
        const repeat=feed([[280,a],[180,b],[240,c],[400]],40,-18,44100)[0];
        const wrong=feed([[180,c],[120,b],[260,a],[400]])[0];
        assert.equal(W.match(template,copy),1);
        assert(W.match(copy,repeat)>W.threshold);
        assert(W.match(copy,wrong)<W.threshold);
        assert.equal(W.match(null,template),0);
        assert.equal(W.match(template,Array(200).fill(template[0])),0);
        copy[0][0]=NaN;
        assert.equal(W.match(copy,repeat),0);
        """)

    def test_reject_noise_tones_clicks_and_overlong_speech(self):
        self.run_js("""
        assert.deepEqual(feed([[600],[50,c],[40,b],[500]]),[]);
        assert.deepEqual(feed([[1800,a],[400]]),[]);
        assert.deepEqual(feed([[200,a],[800,b],[400]],20,-40),[]);
        assert.deepEqual(feed([[1400,c],[1500,b],[200,a],[600]]),[]);
        assert.equal(feed([[200,b],[200,a],[600]]).length,1);
        """)

    def test_pauses_and_reset(self):
        self.run_js("""
        assert.deepEqual(feed([[100,a],[160,b],[220]]),[]);
        e.clear();
        assert.deepEqual(feed([[400]]),[]);
        assert.deepEqual(feed([[140,a],[300,b]]),[]);
        now+=900;
        assert.deepEqual(feed([[400]]),[]);
        assert.equal(feed([[200,a],[100],[200,b],[600],[180,c],[180,a],[400]]).length,2);
        """)
