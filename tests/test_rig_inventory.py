import sys
import types
import unittest
import json
import os
import zipfile
from pathlib import Path
import runpy
from unittest.mock import patch, Mock

ROOT = Path(__file__).resolve().parents[1]
OVERRIDE = os.getenv('RAINKEEPER_ARCHIVE')
ARCHIVE = Path(OVERRIDE) if OVERRIDE else ROOT / 'examples/Rainkeeper.l2dstudio.zip'


def tool(name):
    # Exercise the tool contract without installing or starting another MCP.
    fake = types.SimpleNamespace(FastMCP=lambda name:types.SimpleNamespace(tool=lambda **kw:lambda f:f))
    with patch.dict(sys.modules, {'mcp.server.fastmcp': fake}), patch.object(sys, 'path', sys.path.copy()):
        return runpy.run_path(str(ROOT / 'tools/expressions_mcp.py'))[name]


class Inventory(unittest.TestCase):
    def test_window_precedes_read(self):
        fn=tool('analyze_rig')
        request=Mock(return_value=dict(id='abc',format='l2d-ai-studio/2',layers=[]))
        with patch.dict(fn.__globals__,dict(call=Mock(),request=request)):
            result=fn('18321/window','abc')
            self.assertEqual(result['layers'],[])
            request.assert_called_once_with(18321,'projects/abc')
        request.reset_mock()
        with patch.dict(fn.__globals__,dict(call=Mock(side_effect=ValueError),request=request)):
            with self.assertRaises(ValueError):fn('18321/window','xyz')
        request.assert_not_called()

    def test_hand_rejects_stale_window_or_wrong_saved_project(self):
        fn = tool('analyze_hand')
        request = Mock(return_value=dict(id='other'))
        inspect = Mock(side_effect=ValueError)
        with patch.dict(fn.__globals__, dict(call=inspect, request=request)):
            with self.assertRaises(ValueError):
                fn('18321/window', 'abc')
            request.assert_not_called()
            inspect.side_effect = None
            with self.assertRaises(ValueError):
                fn('18321/window', '../abc')
            request.assert_not_called()
            with self.assertRaises(ValueError):
                fn('18321/window', 'abc')
        request.assert_called_once_with(18321, 'projects/abc')

    @unittest.skipUnless(ARCHIVE.is_file(), 'Rainkeeper example not bundled')
    def test_saved_hand_read_only(self):
        fn = tool('analyze_hand')
        with zipfile.ZipFile(ARCHIVE) as bundle:
            p = json.loads(bundle.read('project.json'))
        if OVERRIDE and '13 · Ладонь и кулак' not in p.get('clips', {}):
            self.skipTest('This alternative archive predates the hand demo')
        original = json.dumps(p)
        request, inspect = Mock(return_value=p), Mock()
        with patch.dict(fn.__globals__, dict(call=inspect, request=request)):
            result = fn('18321/window', p['id'], clip='13 · Ладонь и кулак')
        inspect.assert_called_once_with('18321/window', p['id'], 'inspect')
        request.assert_called_once_with(18321, 'projects/' + p['id'])
        self.assertEqual(original, json.dumps(p))
        self.assertTrue(result['ok'], result['issues'])
        self.assertEqual(result['track']['switches'], [1.7, 5.1])
        self.assertTrue(result['track']['step'])
        for pair in ('hand', 'watch'):
            self.assertTrue(result['poses'][pair]['exclusive'])
            self.assertEqual(result['poses'][pair]['second_from'], 0.5000000000000001)
        self.assertEqual(result['bindings']['watchAxis'], 'elbowL')
        self.assertEqual(result['bindings']['wristL'], 'elbowL')
