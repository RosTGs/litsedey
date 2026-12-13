"""Regression coverage for rapid state changes and backward-compatible emotion cards."""
from pathlib import Path
import subprocess
import unittest

from studio.model import new_project, validate


class EmotionTests(unittest.TestCase):
    def run_js(self, script):
        repo = Path(__file__).resolve().parents[1]
        header = "const {EmotionPresets:P,EmotionTransition:T}=require('./web/emotions.js');const assert=require('node:assert/strict');"
        subprocess.run(['node', '-e', header + script], cwd=repo, check=True)

    def test_interrupted_fade_tracks_the_moving_base_without_neutral_flash(self):
        self.run_js("""
        const t=new T(),expr=(id,v)=>({id,name:id,kind:'state',values:{x:v},fade_in_ms:100,fade_out_ms:200});
        const a=expr('a',1),b=expr('b',-1);
        const sample=(now,active,base=0)=>t.evaluate({pose:{parameters:[{id:'x',value:base,min:-2,max:2}]},sources:new Map([['x','camera']])},active,now);
        const v=s=>s.pose.parameters[0].value;
        assert.equal(v(sample(0,[a])),0);assert.equal(v(sample(50,[a])),.5);
        assert.equal(v(sample(50,[b])),.5);assert.equal(v(sample(100,[b])),-.25);
        assert.equal(v(sample(150,[b])),-1);assert.equal(v(sample(150,[])),-1);
        assert.equal(v(sample(250,[],.6)),-.2);
        assert.equal(v(sample(250,[a],.6)),-.2);
        assert.equal(v(sample(350,[a])),1);sample(350,[]);
        const done=sample(550,[],.4);assert.equal(v(done),.4);assert.equal(done.moving,false);
        assert.equal(done.sources.get('x'),'camera');assert.equal(t.channels.size,0);
        """)

    def test_gestures_take_precedence_and_zero_duration_is_immediate(self):
        self.run_js("""
        const t=new T(),base={pose:{parameters:['eye','brow'].map(id=>({id,min:0,max:1,value:0}))},sources:new Map()};
        const state={kind:'state',id:'joy',name:'joy',values:{eye:.7,brow:.5},fade_in_ms:0,fade_out_ms:0};
        const wink={id:'wink',name:'wink',values:{eye:0},fade_in_ms:0,fade_out_ms:0};
        let s=t.evaluate(base,[wink,state],0);
        assert.deepEqual(s.pose.parameters.map(q=>q.value),[0,.5]);assert.equal(s.moving,false);
        s=t.evaluate(base,[state],1);assert.deepEqual(s.pose.parameters.map(q=>q.value),[.7,.5]);
        s=t.evaluate(base,[],2);assert.deepEqual(s.pose.parameters.map(q=>q.value),[0,0]);
        assert.equal(T.duration({},'fade_in_ms'),220);
        """)

    def test_templates_use_bound_ranges_and_capture_only_changed_facial_parameters(self):
        self.run_js("""
        const q=(id,min,max,def,val)=>({id,min,max,default:def,value:val});
        const p={parameters:[q('ParamBrowY',-3,5,1,3),q('ParamMouthOpenY',0,2,0,0),q('ParamBreath',0,1,0,1)],
          layers:[{keys:{ParamBrowY:[{}],ParamBreath:[{}]}}]};
        const joy=P.available(p).find(e=>e.id==='joy');assert.deepEqual(joy.values,{ParamBrowY:2.2});
        assert.deepEqual(P.scaled(p,joy.values,.5),{ParamBrowY:1.6});
        assert.deepEqual(P.capture(p,p),{ParamBrowY:3});
        assert.deepEqual(P.available({...p,layers:[]}),[]);
        """)

    def test_optional_fields_validate_on_old_and_new_projects(self):
        p = new_project()
        expression = dict(id='test', name='Улыбка', key='', mode='hold', values={'ParamAngleX': 10})
        p['expressions'] = [expression]
        validate(p)
        expression.update(kind='state', fade_in_ms=0, fade_out_ms=5000)
        validate(p)
        for field, value in [('kind', 'other'), ('fade_in_ms', -1), ('fade_out_ms', True), ('fade_in_ms', 1.5)]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                validate(dict(p, expressions=[dict(expression, **{field: value})]))
