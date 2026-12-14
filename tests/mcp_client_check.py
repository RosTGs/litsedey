"""Client for tests/mcp-studio.cjs, acting only on that test's fresh private editor."""
import asyncio
import io
import json
import os
import sys
import time
import urllib.request
import zipfile

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def check(session):
    await session.initialize()
    tools = {t.name: t for t in (await session.list_tools()).tools}
    names = set(tools)
    assert tools['analyze_hand'].annotations.readOnlyHint is True
    assert {'editor_capabilities', 'play_live_clip', 'speak_motion', 'avatar_from_portrait'} <= names
    assert 'list_editors' in (await session.get_prompt('start_litsedey')).messages[0].content.text
    guide = await session.read_resource('litsedey://guide/mcp-ru')
    assert 'editor_capabilities' in guide.contents[0].text
    pair = {}

    async def call(tool, expect_error=False, **args):
        result = await session.call_tool(tool, {**pair, **args})
        raw = result.content[0].text
        assert bool(result.isError) == expect_error, (tool, raw[:200])
        if not expect_error:
            return result.structuredContent or json.loads(raw)

    available = await call('list_editors')
    windows = available['editors']
    assert len(windows) == 1, available
    pair.update({k: windows[0][k] for k in ('editor_id', 'project_id')})
    s = await call('editor_capabilities')
    assert not s['clips'] and not s['dirty'] and s['tab'] == 'model'
    assert not (await call('analyze_rig'))['layers']
    absent = await call('analyze_hand')
    assert not absent['ok'] and 'missing_node:openL' in absent['issues']
    assert absent['revision'] == s['revision'] and not (await call('editor_capabilities'))['dirty']
    await call('analyze_hand', project_id='wrong', expect_error=True)
    await call('open_workspace',panel='wizard')
    assert (await call('editor_capabilities'))['welcome']
    await call('open_workspace',panel='model')
    assert not (await call('editor_capabilities'))['dialog']
    await call('editor_capabilities', project_id='wrong', expect_error=True)
    spec = dict(revision=s['revision'], name='Тест', description='long hair, green eyes, freckles')
    plan = await call('create_local_avatar', **spec)
    assert plan['committed'] is False and plan['options']['freckles']
    await call('create_local_avatar', **{**spec, 'revision':-1}, commit=True, expect_error=True)
    start = time.monotonic()
    saved = await call('create_local_avatar', **spec, commit=True)
    print('Local build seconds', round(time.monotonic()-start, 2), flush=True)
    assert saved['opened'] and saved['project_id'] != pair['project_id'], saved.get('message')
    await call('editor_capabilities', expect_error=True)
    pair['project_id'] = saved['project_id']
    s = await call('editor_capabilities')
    assert s['clips'] and s['speech'] and not s['dirty']
    old_revision = s['revision']
    assert not (await call('check_avatar'))['defects']
    png = await session.call_tool('render_avatar_pose', {**pair,'values':{'ParamAngleX':12}})
    assert not png.isError and png.content[0].mimeType=='image/png'
    parts = await call('avatar_parts')
    assert parts['layers'] and parts['revision']==old_revision
    await call('build_avatar', revision=old_revision-1, expect_error=True)
    await call('avatar_from_portrait', revision=old_revision,layer_id='missing',expect_error=True)
    await call('set_live_pose', values={'Unknown': -1}, expect_error=True)
    await call('set_live_pose', values={'ParamAngleX': 100}, expect_error=True)
    await call('set_live_pose', values={'ParamAngleX': 10}, duration_ms=5000)
    await call('speak_motion', mouth=[[0, .66], [5, .66]])
    inspect = await call('inspect_editor')
    channels = {v['id']:v for v in inspect['parameters']}
    assert channels['ParamAngleX']['preview_value'] == 10
    assert channels['ParamAngleX']['source'] == 'MCP'
    assert abs(channels['ParamMouthOpenY']['preview_value']-.66)<.01
    await call('play_live_clip', clip=s['clips'][0]['name'])
    await call('play_live_clip', clip='__proto__', expect_error=True)
    await call('speak_motion', mouth=[[0,1],[0,2]], expect_error=True)
    if s.get('triggers'):
        await call('control_reaction', action='effect', target='sleep', duration_ms=1000)
        await call('control_reaction', action='fire', target='no-such-rule', expect_error=True)
    if s.get('scene'):
        await call('preview_lighting', lighting=dict(enabled=True,color='#ff0000'), scene=dict(background='color',color='#220022'))
        await call('preview_lighting', scene=dict(asset='forbidden.png'), expect_error=True)
    assert not (await call('release_live_control'))['mcp_active']
    await call('set_live_pose', values={'ParamAngleX': -10}, duration_ms=100)
    await asyncio.sleep(.2)
    s = await call('editor_capabilities')
    assert not s['mcp_active'] and s['revision']==old_revision
    assert not s['recording'] and not s['microphone'] and not s['camera'] and not s['browser_source']
    for panel in ['drawing','model','animation','capture','player','mimic','model']:
        state=await call('open_workspace',panel=panel)
        assert state['player']==(panel=='player')
        if panel in ('capture','player'):
            host=(await call('editor_capabilities'))['stream']
            assert host['host']=='human' and not host['live_commands'] and not host['audio_enabled']
            await call('set_live_pose', values={'ParamAngleX': 8},duration_ms=4500,expect_error=True)
            await call('speak_on_air',text='Привет',expect_error=True)
            assert (await call('stream_event',kind='donation',name='Анна'))['status']=='waiting'
    clip=dict(revision=old_revision,name='Тестовый жест',duration=1,tracks={'ParamAngleX':[[0,0],[.5,12],[1,0]]})
    await call('add_motion_clip', **{**clip,'tracks':{'ParamAngleX':[[0,0],[2,9]]}}, expect_error=True)
    assert not (await call('add_motion_clip', **clip))['committed']
    saved = await call('add_motion_clip', **clip, commit=True)
    assert saved['revision'] > old_revision
    await call('add_motion_clip', **clip, commit=True, expect_error=True)
    await call('play_live_clip',clip=clip['name'])
    await call('release_live_control')
    rig=await call('analyze_rig')
    assert rig['deformer_nodes']
    layer=rig['layers'][0]['id']
    assert (await call('pose_mesh',layer_id=layer,x=0,y=0))['vertices']
    await call('correct_pose',revision=-1,layer_id=layer,x=0,y=0,offsets=[],expect_error=True)
    edit=dict(node_id=layer,revision=saved['revision'],opacity=.7,editor_folder='Рука/Браслет')
    assert not (await call('edit_rig_node',**edit))['committed']
    await call('edit_rig_node',**edit,parent_id=layer,expect_error=True)
    changed=await call('edit_rig_node',**edit,commit=True)
    assert changed['revision']>saved['revision']
    assert (await call('analyze_rig'))['layers'][0]['editor_folder']=='Рука/Браслет'
    ungroup=dict(node_id=layer,revision=changed['revision'])
    await call('edit_rig_node',**ungroup,editor_folder='Рука//Браслет',expect_error=True)
    saved=await call('edit_rig_node',**ungroup,editor_folder=None,commit=True)
    assert (await call('analyze_rig'))['layers'][0]['editor_folder'] is None
    if s.get('triggers'):
        trigger=dict(revision=saved['revision'],rule_id='nap',
                     patch=dict(name='Сон',source='pose',effect='sleep',
                                conditions=[dict(parameter='ParamAngleY',op='<=',value=-10)]))
        assert not (await call('edit_reaction', **trigger))['committed']
        saved=await call('edit_reaction', **trigger, commit=True)
        await call('set_live_pose', values={'ParamAngleY':-11},duration_ms=4500)
        await call('inspect_editor')
        assert 'nap' in (await call('control_reaction'))['active']
        await call('release_live_control')
        await call('control_reaction',action='fire',target='nap')
        await call('release_live_control')
    if s.get('scene'):
        scene=dict(revision=saved['revision'],scene=dict(mainEnabled=False,lights=[dict(color='#ff0000',azimuth=-90)]))
        assert not (await call('edit_scene', **scene))['committed']
        saved=await call('edit_scene', **scene,commit=True)
        assert (await call('editor_capabilities'))['scene']['lights'][0]['color']=='#ff0000'
    archive=await call('export_project', revision=saved['revision'],kind='bundle')
    assert archive['file'].endswith('.zip')
    await call('export_project', revision=old_revision,kind='motion',clip=clip['name'],expect_error=True)
    await call('export_project', revision=saved['revision'],kind='motion',clip='missing',expect_error=True)
    animation=await call('export_project', revision=saved['revision'],kind='motion',clip=clip['name'])
    assert animation['url'].startswith(f'http://127.0.0.1:{sys.argv[1]}/exports/')
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(animation['url'],timeout=3) as stream:
        motion=json.load(stream)
    assert motion['Meta']['Duration']==1 and motion['Curves'][0]['Id']=='ParamAngleX'
    assert (await call('editor_capabilities'))['timeline_clip']==s['timeline_clip']
    if os.environ.get('MCP_CHECK_MOC3')=='1':
        assert 'moc3' in s['exports']
        built=await call('export_project', revision=saved['revision'],kind='moc3')
        assert built['url'].startswith(f'http://127.0.0.1:{sys.argv[1]}/exports/')
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(built['url'],timeout=20) as stream:
            data=io.BytesIO(stream.read())
        with zipfile.ZipFile(data) as archive:
            model=json.loads(archive.read(built['entry']))
            binary=model['FileReferences']['Moc']
            assert archive.read(built['entry'].rsplit('/',1)[0]+'/'+binary).startswith(b'MOC3')
        print('MOC3 OK',len(built.get('losses') or []),'conversion notes')
    card=dict(expression_id='mcp-smile', values={'ParamMouthOpenY':.3})
    created=await call('create_expression', **card,name='Тест мимики',activate=True,revision=saved['revision'],fade_in_ms=0)
    assert 'mcp-smile' in (await call('inspect_editor'))['mcp_active_ids']
    async def mouth():
        return next(q for q in (await call('inspect_editor'))['parameters'] if q['id']=='ParamMouthOpenY')
    await call('speak_motion', mouth=[[0,.75],[2,.75]],delay_ms=1200)
    assert abs((await mouth())['preview_value']-.3)<.01
    await asyncio.sleep(1.25)
    assert abs((await mouth())['preview_value']-.75)<.01
    await asyncio.sleep(2)
    assert abs((await mouth())['preview_value']-.3)<.01
    await call('update_expression', **card,name='Мимика',revision=saved['revision'],expect_error=True)
    await call('update_expression', **card,name='Мимика',revision=created['revision'])
    await call('set_expression_preview',expression_id='mcp-smile',active=False)
    assert not (await call('release_live_control'))['mcp_active_ids']
    await call('open_workspace',panel='export')
    await call('open_workspace',panel='model',expect_error=True)
    assert (await call('editor_capabilities'))['dialog']
    print('OK', len(names), 'MCP tools registered')


async def run():
    assert int(sys.argv[1]) not in (18321,18325)
    config=StdioServerParameters(command=sys.executable,args=['tools/expressions_mcp.py','--port',sys.argv[1]])
    async with stdio_client(config) as streams:
        async with ClientSession(*streams) as session:
            await check(session)


if __name__ == '__main__':
    asyncio.run(run())

