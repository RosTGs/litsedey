#!/usr/bin/env python3
"""Local stdio MCP server for the live Litsedey editor and live stage."""
import argparse
import json
import urllib.error
import urllib.request
from pathlib import Path
from typing import Literal, Optional

from mcp.server.fastmcp import FastMCP

server = FastMCP('Лицедей')
ports = [18321]


class LoopbackOnly(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# Both the token and the commands stay on the explicitly selected loopback ports.
client = urllib.request.build_opener(urllib.request.ProxyHandler({}), LoopbackOnly())


def request(port, path, data=None, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['X-Studio-Token'] = token
    body = None if data is None else json.dumps(data, allow_nan=False).encode()
    req = urllib.request.Request(f'http://127.0.0.1:{port}/api/{path}', body, headers)
    try:
        timeout = 240 if path == 'export' else (20 if data is not None else 2)
        with client.open(req, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        try:
            message = json.load(exc)['error']
        except (ValueError, KeyError):
            message = f'HTTP {exc.code}'
        raise ValueError(message) from exc
    except (OSError, ValueError) as exc:
        raise ValueError(f'Лицедей на порту {port} недоступен. Откройте редактор.') from exc


def call(editor_id, project_id, action, **arguments):
    port_text, _, window_id = editor_id.partition('/')
    if not port_text.isdigit() or int(port_text) not in ports or not window_id:
        raise ValueError('Выберите editor_id из list_editors.')
    port = int(port_text)
    connection = request(port, 'expression-editors')
    return request(port, 'editor-call', dict(window_id=window_id, project_id=project_id,
                   action=action, arguments=arguments), connection['token'])


@server.tool()
def list_editors() -> dict:
    """List open Litsedey windows. Use the returned editor_id and project_id together."""
    editors = []
    reachable = []
    for port in ports:
        try:
            result = request(port, 'expression-editors')
        except ValueError:
            continue
        reachable.append(port)
        for window in result['windows']:
            editors.append(dict(editor_id=f"{port}/{window['window_id']}",
                                project_id=window['project_id'], name=window['name']))
    return dict(editors=editors, listening_ports=reachable,
                hint='' if editors else 'Откройте проект в обновлённом Лицедее и повторите list_editors.')


@server.tool()
def inspect_editor(editor_id: str, project_id: str) -> dict:
    """Read rig parameter IDs, ranges, current preview values/sources, expressions and active IDs."""
    return call(editor_id, project_id, 'inspect')


@server.tool()
def analyze_rig(editor_id: str, project_id: str) -> dict:
    """Inventory the saved meshes, masks and tracks in the selected live editor."""
    # Verify the window/project pair through the existing live bridge first.
    call(editor_id, project_id, 'inspect')
    if not project_id.isalnum():
        raise ValueError('Некорректный ID проекта')
    port = int(editor_id.split('/', 1)[0])
    p = request(port, 'projects/' + project_id)
    return dict(project_id=p['id'], revision=p.get('_revision', 0), format=p['format'],
                folders=p.get('folders', []),
                layers=[dict(id=l['id'], name=l['name'], parent=l.get('parent'),
                             editor_folder=l.get('editor_folder') or None, locked=l.get('locked', False),
                             folder=l.get('group_path',''), visible=l.get('visible'),
                             opacity=l.get('opacity'), vertices=len(l['vertices']),
                             triangles=len(l['triangles']), masks=l.get('masks', []),
                             parameters=sorted(l['keys'])) for l in p['layers']],
                deformers=len(p.get('deformers', [])), physics=len(p.get('physics', [])),
                deformer_nodes=[dict(id=d['id'], name=d['name'], parent=d.get('parent'),
                                     type=d['type']) for d in p.get('deformers', [])],
                tracks=sorted(p.get('tracks', {})))


@server.tool()
def create_expression(editor_id: str, project_id: str, expression_id: str, name: str,
                      values: dict[str, float], key: str = '', mode: Literal['hold','toggle'] = 'hold',
                      activate: bool = False, kind: Literal['overlay','state'] = 'overlay',
                      fade_in_ms: int = 220, fade_out_ms: int = 280,
                      revision: Optional[int] = None) -> dict:
    """Save a new expression. Choose a stable unique ID and values from inspect_editor.
    inspect_editor also returns compatible emotion_presets with values. kind='state' replaces the
    previous emotion, 'overlay' adds a gesture. Fades are 0 to 5000 ms. activate=True previews it.
    Optional key is a physical code such as Digit3. Pass revision for a version check.
    """
    return call(editor_id, project_id, 'create', id=expression_id, name=name, values=values,
                key=key, mode=mode, activate=activate, kind=kind, fade_in_ms=fade_in_ms,
                fade_out_ms=fade_out_ms, revision=revision)


@server.tool()
def update_expression(editor_id: str, project_id: str, expression_id: str,
                      name: Optional[str] = None, values: Optional[dict[str, Optional[float]]] = None,
                      key: Optional[str] = None, mode: Optional[Literal['hold','toggle']] = None,
                      activate: Optional[bool] = None, kind: Optional[Literal['overlay','state']] = None,
                      fade_in_ms: Optional[int] = None, fade_out_ms: Optional[int] = None,
                      revision: Optional[int] = None) -> dict:
    """Patch a saved expression. Values are merged by parameter ID; null removes that channel.
    Unspecified fields and active state are preserved. Set key to '' to clear a shortcut.
    Pass revision from inspect_editor to avoid updating a stale expression.
    """
    patch = {k:v for k,v in dict(name=name, values=values, key=key, mode=mode,
                                  activate=activate, kind=kind, fade_in_ms=fade_in_ms, fade_out_ms=fade_out_ms).items() if v is not None}
    return call(editor_id, project_id, 'update', id=expression_id, revision=revision, **patch)


@server.tool()
def set_expression_preview(editor_id: str, project_id: str, expression_id: str, active: bool) -> dict:
    """Set or release the MCP activation in this window. Idempotent, never writes animation keys."""
    return call(editor_id, project_id, 'preview', id=expression_id, active=active)


@server.tool()
def avatar_parts(editor_id: str, project_id: str) -> dict:
    """Inspect layers, suggested semantic roles, protected parts and saved revision for a rig build."""
    return call(editor_id, project_id, 'workshop', operation='parts')


@server.tool()
def build_avatar(editor_id: str, project_id: str, revision: int, commit: bool = False,
                 roles: Optional[dict[str, str]] = None, degrees: int = 22,
                 variant: str = '', modules: Optional[list[str]] = None) -> dict:
    """Dry run by default. Set commit to save and open a separate rigged project.
    Use avatar_parts for revision, layer ID to role overrides and variant. Modules may include
    eyes, mouth, head, body, physics, emotions, clip. Does not send images to external providers.
    """
    return call(editor_id, project_id, 'workshop', operation='build', revision=revision,
                commit=commit, roles=roles or {}, degrees=degrees, variant=variant, modules=modules)


@server.tool()
def check_avatar(editor_id: str, project_id: str) -> dict:
    """Check 25 yaw/pitch combinations for inverted geometry and report missing channels."""
    return call(editor_id, project_id, 'workshop', operation='check')


@server.tool()
def avatar_from_portrait(editor_id: str, project_id: str, revision: int, layer_id: str,
                         commit: bool = False, anchors: Optional[list[list[float]]] = None) -> dict:
    """Find eyes and mouth locally on a single layer. Commit to rig a separate project.
    Optional anchors in [0,1] are image-left pupil, image-right pupil, closed mouth, each [x,y].
    """
    return call(editor_id, project_id, 'workshop', operation='portrait', revision=revision,
                layer_id=layer_id, commit=commit, anchors=anchors)


@server.tool()
def render_avatar_pose(editor_id: str, project_id: str, values: Optional[dict[str,float]] = None,
                       expression_id: str = ''):
    """Return a small PNG for visual inspection, without moving the live model."""
    from mcp.server.fastmcp import Image
    import base64
    result=call(editor_id,project_id,'workshop',operation='preview',
                values=values or {},expression_id=expression_id)
    return Image(data=base64.b64decode(result['png']),format='png')


@server.tool()
def pose_mesh(editor_id: str, project_id: str, layer_id: str, x: float, y: float) -> dict:
    """Inspect world-space vertices for one layer at the specified ParamAngleX and ParamAngleY."""
    return call(editor_id,project_id,'workshop',operation='mesh',layer_id=layer_id,x=x,y=y)


@server.tool()
def correct_pose(editor_id: str, project_id: str, revision: int, layer_id: str, x: float, y: float,
                 offsets: list[list[float]], commit: bool = False) -> dict:
    """Check or apply [vertex index, dx, dy] pixel offsets on one XY key.
    Read pose_mesh first. Commit is undoable and requires the current revision. No texture changes.
    """
    return call(editor_id,project_id,'workshop',operation='correct',revision=revision,
                layer_id=layer_id,x=x,y=y,offsets=offsets,commit=commit)


def _studio(editor_id, project_id, command, **arguments):
    # Reuse the local bridge and its window/revision checks. Older editors reject
    # this workshop operation instead of interpreting it as an expression edit.
    return call(editor_id, project_id, 'workshop', operation='studio', command=command, **arguments)


@server.tool()
def editor_capabilities(editor_id: str, project_id: str) -> dict:
    """Start here after list_editors. Discover supported workspaces, clips, transient
    controls, scene, triggers, export kinds, editor revision and busy state. No writes.
    """
    return dict(_studio(editor_id, project_id, 'capabilities'), guide='litsedey://guide/mcp-ru')


@server.tool()
def open_workspace(editor_id: str, project_id: str,
                   panel: Literal['drawing','model','mimic','animation','capture','ai',
                                  'player','bones','physics','triggers','settings','export','wizard'],
                   layer_id: Optional[str] = None, show_links: Optional[bool] = None) -> dict:
    """Navigate the addressed window without turning on devices. To inspect a binding
    use panel='model', layer_id and show_links=True. Can leave the initial welcome
    screen. User editing dialogs stay open.
    """
    return _studio(editor_id, project_id, 'navigate', panel=panel, layer_id=layer_id, show_links=show_links)


@server.tool()
def create_local_avatar(editor_id: str, project_id: str, revision: int, name: str, description: str,
                        full_body: bool = True, commit: bool = False) -> dict:
    """Local offline Vega template. Customize hair, eyes, suit, hair length, freckles and
    cat ears in English or Russian. Returns a plan unless commit=True. On commit checks
    25 poses, saves and opens a separate project. Use the new project_id afterwards.
    """
    return _studio(editor_id, project_id, 'assemble', revision=revision, name=name,
                   description=description, full_body=full_body, commit=commit)


@server.tool()
def set_live_pose(editor_id: str, project_id: str, values: dict[str, float],
                  duration_ms: int = 1500) -> dict:
    """Override a set of live parameter values for 100–120000 ms. Replaces only the
    prior MCP pose. Use inspect_editor for ranges. Empty values release the pose.
    Does not write the project. May appear in an already active recording or broadcast.
    """
    return _studio(editor_id, project_id, 'pose', values=values, duration_ms=duration_ms)


@server.tool()
def play_live_clip(editor_id: str, project_id: str, clip: str, repeats: int = 1,
                   speed: float = 1.0, channels: Optional[list[str]] = None) -> dict:
    """Play an existing named clip over the preview without selecting or editing it.
    Names are returned by editor_capabilities. Optional channel IDs limit the gesture.
    1–8 repeats, speed 0.25–4, total <=120 s. Empty clip stops just this overlay.
    """
    return _studio(editor_id, project_id, 'play', clip=clip, repeats=repeats, speed=speed, channels=channels)


@server.tool()
def speak_motion(editor_id: str, project_id: str, mouth: list[list[float]], delay_ms: int = 0) -> dict:
    """Drive ParamMouthOpenY with a timed envelope from an external speech engine.
    Each key is [seconds, openness 0..1], sorted starting at 0, duration <=120 s.
    Local preview only, no audio generation or microphone activation. [] stops speech.
    """
    return _studio(editor_id, project_id, 'speech', mouth=mouth, delay_ms=delay_ms)


@server.tool()
def control_reaction(editor_id: str, project_id: str,
                     action: Literal['status','effect','fire','pause','resume','release'] = 'status',
                     target: str = '', duration_ms: int = 2000) -> dict:
    """Read trigger IDs and effects, play a named effect or rule for 100–15000 ms,
    pause/resume automatic reactions or release manual reactions. No saved rule edits.
    """
    return _studio(editor_id, project_id, 'reaction', action_name=action,
                   target=target, duration_ms=duration_ms)


@server.tool()
def edit_reaction(editor_id: str, project_id: str, revision: int, rule_id: str, patch: dict,
                  mode: Literal['create','update'] = 'create', commit: bool = False) -> dict:
    """Validate or save one rule. Example patch: {"name":"Sleep","source":"pose",
    "conditions":[{"parameter":"ParamAngleY","op":"<=","value":-10}],
    "effect":"sleep","hold_ms":500}. Conditions (1..6) use >= or <=, all must
    hold. Source is camera (default) or pose. Targets are effect, expression
    or clip. Use update with {"enabled":false} to disable a saved rule.
    """
    return _studio(editor_id, project_id, 'trigger', revision=revision, rule_id=rule_id,
                   patch=patch, mode=mode, commit=commit)


@server.tool()
def preview_lighting(editor_id: str, project_id: str,
                     lighting: Optional[dict] = None, scene: Optional[dict] = None,
                     duration_ms: int = 10000) -> dict:
    """Audition stage lighting/background for 100–120000 ms. Takes partial settings,
    e.g. lighting={"enabled":true,"color":"#ff6050","azimuth":-90,"intensity":0.8},
    scene={"background":"color","color":"#392237"}. No asset access. Omit both to clear.
    """
    return _studio(editor_id, project_id, 'lighting', lighting=lighting, scene=scene,
                   duration_ms=duration_ms)


@server.tool()
def edit_scene(editor_id: str, project_id: str, revision: int,
               lighting: Optional[dict] = None, scene: Optional[dict] = None,
               commit: bool = False) -> dict:
    """Validate or apply a lighting/background patch. See preview_lighting for a
    reversible preview. Use editor_capabilities.scene for fields. A lights list
    replaces up to three secondary lamps. Asset names are never accepted.
    """
    return _studio(editor_id, project_id, 'scene', revision=revision, lighting=lighting,
                   scene=scene, commit=commit)


@server.tool()
def release_live_control(editor_id: str, project_id: str) -> dict:
    """Stop MCP pose, speech, clip, scene preview, effects and expression activations.
    Does not stop the user's playback, camera, microphone, recording or OBS.
    """
    return _studio(editor_id, project_id, 'release')


@server.tool()
def add_motion_clip(editor_id: str, project_id: str, revision: int, name: str, duration: float,
                    tracks: dict[str, list[list[float]]],
                    interpolation: Literal['linear','smooth','step'] = 'smooth',
                    loop: bool = False, commit: bool = False) -> dict:
    """Validate or append a new clip without overwriting existing clips or selecting it.
    tracks maps parameter IDs to increasing [time, value] pairs in seconds. Use current
    revision from editor_capabilities and commit=True to save. Undoable.
    """
    return _studio(editor_id, project_id, 'add_clip', name=name, duration=duration,
                   tracks=tracks, interpolation=interpolation, loop=loop,
                   revision=revision, commit=commit)


@server.tool()
def edit_rig_node(editor_id: str, project_id: str, revision: int, node_id: str,
                  name: Optional[str] = None, parent_id: Optional[str] = None,
                  visible: Optional[bool] = None, opacity: Optional[float] = None,
                  editor_folder: Optional[str] = '', commit: bool = False) -> dict:
    """Dry run by default. Edit a layer or deformer, or reparent it through the editor.
    Empty parent_id detaches, omitted means unchanged. Layer opacity 0..1.
    editor_folder groups a layer (e.g. 'Hand/Charm'), null restores its original
    group, '' leaves it unchanged. Undoable. Inspect links using analyze_rig first.
    """
    return _studio(editor_id, project_id, 'edit_node', node_id=node_id, revision=revision,
                   name=name, parent_id=parent_id, visible=visible, opacity=opacity,
                   editor_folder=editor_folder, commit=commit)


@server.tool()
def export_project(editor_id: str, project_id: str, revision: int,
                   kind: Literal['bundle','png','psd','motion','baked-motion','expression',
                                 'vtube-studio','cmo3','moc3'], clip: Optional[str] = None) -> dict:
    """Export a saved revision locally. Bundle preserves editor data. PNG and
    expression use saved parameters. Motion and baked-motion use the current
    timeline unless a named clip is supplied. This never changes the selection.
    Optional vtube-studio, cmo3 and moc3 rebuild a new rig from artwork with
    local PSD2Live. Check editor_capabilities.exports before requesting these.
    """
    # Validate in the addressed editor, then let the local service compile outside
    # the editor bridge's short timeout. /api/export rechecks the saved revision.
    options = dict(kind=kind, revision=revision)
    if clip is not None:
        options['clip'] = clip
    _studio(editor_id, project_id, 'export', **options)
    port = int(editor_id.partition('/')[0])
    connection = request(port, 'expression-editors')
    result = request(port, 'export', dict(project_id=project_id, **options), connection['token'])
    return dict(result, url=f'http://127.0.0.1:{port}' + result['url'])


if __name__ == '__main__':
    @server.resource('litsedey://guide/mcp-ru', mime_type='text/markdown')
    def studio_guide() -> str:
        """Руководство по подключению ИИ, сборке аватара, управлению эфиром и экспорту."""
        return (Path(__file__).resolve().parents[1] / 'MCP-RU.md').read_text(encoding='utf-8')

    @server.prompt()
    def start_litsedey() -> str:
        """Проверить окна Лицедея и возможности модели без изменения проекта."""
        return ('Вызови list_editors. Если открыто несколько окон, уточни проект. '
                'Используй editor_id и project_id вместе. Прочитай editor_capabilities и '
                'inspect_editor. Перечисли параметры, доступные клипы, мимику и источники '
                'управления. Ничего не меняй. Справка доступна в litsedey://guide/mcp-ru.')

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, action='append', help='Local editor port (repeatable, default 18321)')
    args = parser.parse_args()
    ports = list(dict.fromkeys(args.port or ports))
    if any(not 1 <= p <= 65535 for p in ports):
        parser.error('Порт должен быть в пределах 1–65535')
    server.run(transport='stdio')
