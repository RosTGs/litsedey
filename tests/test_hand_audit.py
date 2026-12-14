import math
import unittest

from studio.hand_audit import audit_hand


def selector(first, threshold=0):
    values = (-1, threshold, math.nextafter(threshold, 1), 1)
    return [dict(value=x, opacity=int((i < 2) == first)) for i, x in enumerate(values)]


class HandAudit(unittest.TestCase):
    def setUp(self):
        self.layers = {}
        for parent, first, second in [('palm', 'open', 'fist'), ('band', 'inside', 'outside')]:
            for name in (first, second):
                self.layers[name] = dict(id=name, parent=parent, opacity=1, visible=True,
                                         opacity_keys={'pose': selector(name == first)})
        self.nodes = [dict(id='arm'), dict(id='palm', parent='arm'), dict(id='band', parent='arm')]
        self.keys = [dict(time=0, value=-1, interpolation='step'),
                     dict(time=2, value=1, interpolation='smooth')]
        self.project = dict(id='demo', _revision=7, parameters=[
            dict(id='pose', min=-1, max=1, default=-1),
            dict(id='sleeve', min=0, max=1, default=0)],
            layers=list(self.layers.values()), deformers=self.nodes, tracks={'pose': self.keys})

    def report(self, **kw):
        args = dict(clip='', parameter_id='pose', open_layer='open', closed_layer='fist',
                    wrist_id='palm', elbow_id='arm', watch_axis='band', watch_layers=[],
                    watch_pair=['inside', 'outside'])
        return audit_hand(self.project, **{**args, **kw})

    def test_custom_ids_and_optional_accessory(self):
        self.keys.reverse()
        r = self.report()
        self.assertTrue(r['ok'], r)
        self.assertEqual(r['revision'], 7)
        self.assertEqual(r['track']['switches'], [2])
        self.assertTrue(self.report(watch_axis='', watch_pair=[])['ok'])
        self.assertTrue(self.report(watch_layers=['inside'], watch_pair=[])['ok'])
        with self.assertRaises(ValueError):
            self.report(watch_pair=['inside'])

    def test_interior_fade_hidden_layer_and_implicit_default(self):
        for name in ('open', 'fist'):
            self.layers[name]['opacity_keys']['pose'][2]['value'] = 1e-10
        r = self.report(watch_axis='', watch_pair=[])
        self.assertIn('hand_opacity', r['issues'])
        self.assertEqual(r['poses']['hand']['first_invalid']['opacity'], [.5, .5])
        self.layers['open']['visible'] = False
        self.assertEqual(self.report()['poses']['hand']['minimum'], [0, 0])
        self.layers['open']['visible'] = True
        self.layers['fist']['opacity_keys']['pose'].pop(0)
        self.assertEqual(self.report()['poses']['hand']['minimum'], [1, 1])
        self.layers['open']['opacity_keys']['sleeve'] = [dict(value=0, opacity=0)]
        self.assertEqual(self.report()['poses']['hand']['minimum'], [0, 1])

    def test_watch_can_be_exclusive_but_out_of_sync(self):
        for name in ('inside', 'outside'):
            self.layers[name]['opacity_keys']['pose'] = selector(name == 'inside', .1)
        r = self.report()
        self.assertTrue(r['poses']['watch']['exclusive'])
        self.assertEqual(r['issues'], ['watch_out_of_sync'])

    def test_bad_parentage_and_deformed_fingers(self):
        self.nodes[-1]['parent'] = 'palm'
        self.nodes[1]['parent'] = None
        self.layers['outside']['parent'] = 'arm'
        self.layers['fist']['keys'] = {'pose': [dict(value=1)]}
        r = self.report()
        for node in ('palm', 'outside', 'band'):
            self.assertIn('wrong_parent:' + node, r['issues'])
        self.assertIn('grip_deformation:fist', r['issues'])
        self.nodes.pop(0)
        self.assertIn('missing_node:arm', self.report()['issues'])

    def test_correct_parents_do_not_hide_local_motion(self):
        wrist, band = self.nodes[1:]
        rotation = dict(value=1, delta=[[0, 0], [1, 2]])
        shift = dict(value=1, delta=[[.1, 0], [1, 2]])
        wrist.update(type='rotation', keys={'ParamWristL': [rotation]})
        self.assertTrue(self.report()['ok'])
        band['keys'] = {'ParamWristL': [rotation]}
        combo = dict(parameters=['pose', 'sleeve'], keys=[dict(values=[1, 1], delta=shift['delta'])])
        self.layers['inside']['combinations'] = [combo]
        self.layers['fist']['combinations'] = [combo]
        wrist['combinations'] = [combo]
        r = self.report()
        self.assertEqual(set(r['issues']), {'watch_deformation:band', 'watch_deformation:inside',
                                          'wrist_pivot_shift:palm', 'grip_deformation:fist'})
        self.assertEqual(r['deformations']['band']['keys'], ['ParamWristL'])
        self.assertEqual(r['deformations']['inside']['combinations'], [['pose', 'sleeve']])
        band.update(keys={}, combinations=[combo])
        wrist.update(keys={'sleeve': [shift]}, combinations=[])
        self.layers['outside']['dynamics'] = [{}]
        r = self.report()
        self.assertIn('watch_deformation:band', r['issues'])
        self.assertIn('watch_deformation:outside', r['issues'])
        self.assertEqual(r['deformations']['palm']['keys'], ['sleeve'])

    def test_no_silent_fallback_or_smooth_interpolation(self):
        self.assertIn('missing_clip', self.report(clip='missing')['issues'])
        self.keys[0]['interpolation'] = 'smooth'
        self.assertIn('non_step', self.report()['issues'])
        self.keys[0].pop('interpolation')
        self.assertFalse(self.report()['track']['step'])
        self.keys[0].update(interpolation='step', value=.4)
        self.assertIn('intermediate_key', self.report()['issues'])
        self.keys.pop(0)
        self.assertIn('no_switch', self.report()['issues'])
        self.keys.clear()
        self.assertIn('missing_track', self.report()['issues'])
