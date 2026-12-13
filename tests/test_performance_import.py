import unittest
from studio.model import new_project
from studio.performance_import import performance_copy
from studio.rig import sample_track

class PerformanceImport(unittest.TestCase):
    def test_curve_and_source_survive(self):
        p = new_project()
        data = dict(Version=3, Meta=dict(Duration=1,Fps=30),Curves=[
            dict(Target='Parameter',Id='ParamEyeLOpen',Segments=[0,0,1,1/3,0,2/3,1,1,1])])
        imported=performance_copy(p,data,'Eyes.motion3.json')
        self.assertNotEqual(imported['id'],p['id'])
        self.assertNotIn('tracks',p)
        self.assertAlmostEqual(sample_track(imported['tracks']['ParamEyeLOpen'],.5,0),.5)

    def test_reject_unknown_target(self):
        p = new_project()
        with self.assertRaises(ValueError):
            performance_copy(p,dict(Version=3,Meta=dict(Duration=1,Fps=30),
                Curves=[dict(Target='Model',Id='Opacity',Segments=[0,1])]),'a.motion3.json')

    def test_expression_preserves_multiplication(self):
        result=performance_copy(new_project(),dict(Type='Live2D Expression',Parameters=[
            dict(Id='ParamEyeLOpen',Value=0,Blend='Multiply')]),'wink.exp3.json')
        self.assertEqual(result['expressions'][0]['blends'],{'ParamEyeLOpen':'Multiply'})
