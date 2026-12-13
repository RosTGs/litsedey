import sys
import types
import unittest
from pathlib import Path
import runpy
from unittest.mock import patch, Mock

class Inventory(unittest.TestCase):
    def test_window_precedes_read(self):
        # Exercise the tool contract without installing or starting another MCP.
        fake = types.SimpleNamespace(FastMCP=lambda name:types.SimpleNamespace(tool=lambda:lambda f:f))
        with patch.dict(sys.modules,{'mcp.server.fastmcp':fake}):
            fn=runpy.run_path(str(Path(__file__).resolve().parents[1]/'tools/expressions_mcp.py'))['analyze_rig']
        request=Mock(return_value=dict(id='abc',format='l2d-ai-studio/2',layers=[]))
        with patch.dict(fn.__globals__,dict(call=Mock(),request=request)):
            result=fn('18321/window','abc')
            self.assertEqual(result['layers'],[])
            request.assert_called_once_with(18321,'projects/abc')
        request.reset_mock()
        with patch.dict(fn.__globals__,dict(call=Mock(side_effect=ValueError),request=request)):
            with self.assertRaises(ValueError):fn('18321/window','xyz')
        request.assert_not_called()
