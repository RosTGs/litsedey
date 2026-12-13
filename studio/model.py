"""Independent mesh model, project validation and documented Live2D JSON exports."""
from __future__ import annotations
import copy
import math
import re
import uuid
import numpy as np
from PIL import Image, ImageDraw

MAX_LAYERS = 384
MAX_PARAMETERS = 192
MAX_NORMAL_POSES = 8

FORMAT = 'l2d-ai-studio/2'
FEATURE_VERSION = 7
PARAMETERS = [
    ('ParamAngleX', 'Поворот головы X', -30, 30, 0),
    ('ParamAngleY', 'Поворот головы Y', -30, 30, 0),
    ('ParamAngleZ', 'Наклон головы', -30, 30, 0),
    ('ParamEyeLOpen', 'Левый глаз', 0, 1, 1),
    ('ParamEyeROpen', 'Правый глаз', 0, 1, 1),
    ('ParamMouthOpenY', 'Открытие рта', 0, 1, 0),
    ('ParamBreath', 'Дыхание', 0, 1, 0),
]

def uid():
    return uuid.uuid4().hex

def new_project(name='Новый персонаж', width=1024, height=1536):
    return dict(format=FORMAT, id=uid(), name=name, width=width, height=height,
                layers=[], parameters=[dict(id=i, name=n, min=lo, max=hi, default=d, value=d)
                for i, n, lo, hi, d in PARAMETERS], timeline=[], duration=3, fps=30)

def mesh_layer(name, asset, bounds, size=4):
    x, y, w, h = bounds
    vertices, uv, triangles = [], [], []
    for row in range(size + 1):
        for col in range(size + 1):
            vertices.append([x + w * col / size, y + h * row / size])
            uv.append([col / size, row / size])
    for row in range(size):
        for col in range(size):
            a = row * (size + 1) + col
            triangles.extend([[a, a + 1, a + size + 1], [a + 1, a + size + 2, a + size + 1]])
    return dict(id=uid(), name=name, asset=asset, visible=True, opacity=1,
                vertices=vertices, uv=uv, triangles=triangles, keys={})

def number(value, lo, hi):
    return isinstance(value, (float, int)) and not isinstance(value, bool) and math.isfinite(value) and lo <= value <= hi

def validate(p):
    def require(condition, message):
        if not condition:
            raise ValueError(message)
    require(isinstance(p, dict) and p.get('format') in (FORMAT, 'l2d-ai-studio/1'), 'Неизвестный формат проекта')
    require(type(p.get('feature_version', 0)) is int and 0 <= p.get('feature_version', 0) <= FEATURE_VERSION,
            'Для этого проекта нужна более новая версия Лицедея. Исходный файл сохранён.')
    require(isinstance(p.get('name'), str) and 0 < len(p['name']) <= 120, 'Название: 1–120 символов')
    require(all(isinstance(p.get(k), int) and 16 <= p[k] <= 4096 for k in ('width', 'height')), 'Размер холста: 16–4096 px')
    require(number(p.get('duration'), .1, 120), 'Длительность: 0,1–120 с')
    require(number(p.get('fps'), 1, 120), 'Частота: 1–120 кадров/с')
    require(isinstance(p.get('attribution',''),str) and len(p.get('attribution',''))<=100000, 'Некорректная атрибуция')
    params = p.get('parameters')
    require(isinstance(params, list) and len(params) <= MAX_PARAMETERS, f'Не более {MAX_PARAMETERS} параметров')
    ids = set()
    for param in params:
        require(isinstance(param, dict), 'Некорректный параметр')
        i = param.get('id')
        require(isinstance(i, str) and 0 < len(i) <= 80 and i not in ids, 'ID параметров должны быть уникальны')
        ids.add(i)
        require(isinstance(param.get('name'), str) and len(param['name']) <= 120, 'Некорректное имя параметра')
        require(number(param.get('min'), -10000, 10000) and number(param.get('max'), -10000, 10000)
                and param['min'] < param['max'], 'Некорректный диапазон параметра')
        require(all(number(param.get(k), param['min'], param['max']) for k in ('default', 'value')), 'Значение за пределами параметра')
    expressions = p.get('expressions', [])
    require(isinstance(expressions, list) and len(expressions) <= 128, 'Не более 128 выражений')
    expression_ids, shortcuts = set(), set()
    by_id = {q['id']: q for q in params}
    for expr in expressions:
        require(isinstance(expr, dict), 'Некорректное выражение')
        eid, key = expr.get('id'), expr.get('key')
        require(isinstance(eid, str) and 0 < len(eid) <= 100 and eid not in expression_ids, 'ID выражения должен быть уникальным')
        expression_ids.add(eid)
        require(isinstance(expr.get('name'), str) and 0 < len(expr['name'].strip()) <= 80, 'Проверьте название выражения')
        require(expr.get('mode') in ('hold', 'toggle'), 'Неизвестный режим выражения')
        require(isinstance(key, str) and (not key or (re.fullmatch(r'(Digit[0-9]|Key[A-Z])', key)
                and key not in ('KeyH', 'KeyV', 'KeyM') and key not in shortcuts)), 'Клавиша занята или недоступна')
        require(expr.get('kind', 'overlay') in ('overlay', 'state'), 'Неизвестный тип выражения')
        for field in ('fade_in_ms', 'fade_out_ms'):
            require(field not in expr or (type(expr[field]) is int and 0 <= expr[field] <= 5000), 'Переход должен занимать от 0 до 5000 мс')
        shortcuts.add(key)
        values = expr.get('values')
        require(isinstance(values, dict) and values and set(values) <= ids, 'Выберите параметры выражения')
        blends = expr.get('blends', {})
        require(isinstance(blends, dict) and set(blends) <= set(values) and all(b in ('Add','Multiply','Overwrite') for b in blends.values()), 'Неверный режим смешивания выражения')
        require(all(number(v, -10000, 10000) if blends.get(i) in ('Add','Multiply') else number(v, by_id[i]['min'], by_id[i]['max']) for i, v in values.items()), 'Параметр выражения вне диапазона')
    light = p.get('lighting', {})
    require(isinstance(light, dict) and isinstance(light.get('enabled', False), bool), 'Некорректная настройка света')
    for key, low, high in [('azimuth', -180, 180), ('elevation', -90, 90), ('intensity', 0, 2), ('ambient', 0, 1), ('softness', 0, 1)]:
        require(key not in light or number(light[key], low, high), 'Параметр света вне диапазона')
    require(isinstance(light.get('color', '#ffffff'), str) and re.fullmatch(r'#[0-9a-fA-F]{6}', light.get('color', '#ffffff')), 'Некорректный цвет света')
    layers = p.get('layers')
    require(isinstance(layers, list) and len(layers) <= MAX_LAYERS, f'Не более {MAX_LAYERS} слоёв')
    lids = set()
    for layer in layers:
        require(isinstance(layer, dict), 'Некорректный слой')
        i = layer.get('id')
        require(isinstance(i, str) and i not in lids, 'ID слоёв должны быть уникальны')
        lids.add(i)
        require(isinstance(layer.get('name'), str) and 0 < len(layer['name']) <= 120, 'Некорректное имя слоя')
        require(isinstance(layer.get('asset'), str) and len(layer['asset']) <= 100, 'Некорректный ресурс')
        require(isinstance(layer.get('visible'), bool) and number(layer.get('opacity'), 0, 1), 'Некорректная видимость')
        if 'normal_asset' in layer:
            require(isinstance(layer['normal_asset'], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,90}\.png', layer['normal_asset']), 'Некорректная карта нормалей')
        poses = layer.get('normal_poses', [])
        require(isinstance(poses, list) and len(poses) <= MAX_NORMAL_POSES, 'Слишком много карт мимики на слое')
        seen = set()
        for pose in poses:
            require(isinstance(pose, dict) and isinstance(pose.get('parameter'), str) and pose['parameter'] in ids, 'Неизвестный параметр карты мимики')
            q = by_id[pose['parameter']]
            require(number(pose.get('at'), q['min'], q['max']) and pose['at'] != q['default'], 'Недопустимый ключ карты мимики')
            side = (q['id'], pose['at'] > q['default'])
            require(side not in seen, 'Повтор направления карты мимики')
            seen.add(side)
            require(isinstance(pose.get('asset'), str) and re.fullmatch(r'[A-Za-z0-9_-]{1,90}\.png', pose['asset']), 'Некорректный файл карты мимики')
        require(len({parameter for parameter, _ in seen}) <= 4, 'Не более четырёх управляющих параметров карты на слой')
        if 'role' in layer:
            from .roles import ROLES
            require(isinstance(layer['role'], str) and layer['role'] in ROLES, 'Неизвестная роль детали')
        require(isinstance(layer.get('group_path', ''), str) and len(layer.get('group_path', '')) <= 512, 'Некорректная группа')
        require(isinstance(layer.get('source_layer',''), str) and len(layer.get('source_layer',''))<=768, 'Некорректный источник слоя')
        require(isinstance(layer.get('variant',''), str) and len(layer.get('variant',''))<=80, 'Некорректный комплект')
        vs, uv = layer.get('vertices'), layer.get('uv')
        require(isinstance(vs, list) and 3 <= len(vs) <= 4096 and isinstance(uv, list) and len(vs) == len(uv), 'Некорректная сетка слоя '+layer['name']+' (от 3 до 4096 вершин)')
        for points, lo, hi in ((vs, -16384, 16384), (uv, 0, 1)):
            require(all(isinstance(v, list) and len(v) == 2 and all(number(n, lo, hi) for n in v) for v in points), 'Некорректные вершины')
        ts = layer.get('triangles')
        require(isinstance(ts, list) and 1 <= len(ts) <= 8192 and all(isinstance(t, list) and len(t) == 3
                and len(set(t)) == 3 and all(isinstance(v, int) and not isinstance(v, bool) and 0 <= v < len(vs) for v in t) for t in ts), 'Некорректные треугольники')
        keys = layer.get('keys')
        require(isinstance(keys, dict) and set(keys) <= ids, 'Ключи ссылаются на неизвестный параметр')
        for pid, entries in keys.items():
            param = next(p for p in params if p['id'] == pid)
            require(isinstance(entries, list) and len(entries) <= 30, 'Не более 30 форм на параметр')
            seen = set()
            for key in entries:
                require(isinstance(key, dict) and number(key.get('value'), param['min'], param['max']), 'Некорректное значение ключа')
                require(key['value'] not in seen, 'Повтор значения ключа')
                seen.add(key['value'])
                ds = key.get('delta')
                require(isinstance(ds, list) and len(ds) == len(vs) and all(isinstance(d, list) and len(d) == 2
                        and all(number(n, -16384, 16384) for n in d) for d in ds), 'Некорректная ключевая форма')
    frames = p.get('timeline')
    require(isinstance(frames, list) and len(frames) <= 1000, 'Не более 1000 ключевых кадров')
    seen = set()
    for frame in frames:
        require(isinstance(frame, dict) and number(frame.get('time'), 0, p['duration']), 'Кадр вне анимации')
        require(frame['time'] not in seen, 'Повтор времени ключевого кадра')
        seen.add(frame['time'])
        values = frame.get('values')
        require(isinstance(values, dict) and set(values) == ids, 'Кадр должен содержать все параметры')
        require(all(number(values[q['id']], q['min'], q['max']) for q in params), 'Некорректные значения кадра')
    clips = p.get('clips', {})
    require(isinstance(clips, dict) and len(clips) <= 40, 'Слишком много движений')
    for name, clip in clips.items():
        require(isinstance(name, str) and 0 < len(name) <= 100 and isinstance(clip, dict)
                and set(clip) == {'duration','fps','loop','tracks'}, 'Некорректное движение')
        validate(dict(format=FORMAT, name=name, width=16, height=16, parameters=params,
                      layers=[], timeline=[], **clip))
    require(p.get('active_clip') is None or p['active_clip'] in clips, 'Неизвестное движение')
    from .rig import validate_rig
    validate_rig(p, number)
    if 'scene' in p:
        from .scene import validate_scene
        validate_scene(p)
    if 'triggers' in p:
        from .triggers import validate_triggers
        validate_triggers(p)
    def folder_path(value):
        return (isinstance(value, str) and 0 < len(value) <= 512 and
                len(value.split('/')) <= 32 and all(part.strip() for part in value.split('/')))
    folders = p.get('folders', [])
    require(isinstance(folders, list) and len(folders) <= 1024 and all(map(folder_path, folders))
            and len(folders) == len(set(folders)), 'Некорректный список папок')
    for layer in p['layers']:
        value = layer.get('editor_folder', '')
        require(value == '' or folder_path(value), 'Некорректная папка слоя')
    return p

def deform(layer, parameters):
    result = np.array(layer['vertices'], dtype=float)
    for p in parameters:
        keys = sorted(layer['keys'].get(p['id'], []), key=lambda k: k['value'])
        if not keys:
            continue
        if not any(k['value'] == p['default'] for k in keys):
            keys.append(dict(value=p['default'], delta=np.zeros_like(result)))
            keys.sort(key=lambda k: k['value'])
        v = p['value']
        a = next((k for k in reversed(keys) if k['value'] <= v), keys[0])
        b = next((k for k in keys if k['value'] >= v), keys[-1])
        t = (v - a['value']) / (b['value'] - a['value']) if a['value'] != b['value'] else 0
        result += np.array(a['delta']) * (1-t) + np.array(b['delta']) * t
    from .rig import combination_delta, ribbon_vertices
    result += np.array(combination_delta(layer, parameters))
    points=result.tolist()
    if layer.get('dynamics'):
        from .dynamics import skin
        skin(layer,points,parameters)
    return ribbon_vertices(layer,points,parameters) if 'strand' in layer else points

def layer_opacity(layer, parameters):
    result = layer['opacity']
    for q in parameters:
        keys = list(layer.get('opacity_keys', {}).get(q['id'], []))
        if not keys:
            continue
        if not any(k['value'] == q['default'] for k in keys):
            keys.append(dict(value=q['default'], opacity=1))
        keys.sort(key=lambda k: k['value'])
        a = next((k for k in reversed(keys) if k['value'] <= q['value']), keys[0])
        b = next((k for k in keys if k['value'] >= q['value']), keys[-1])
        t = (q['value']-a['value'])/(b['value']-a['value']) if b['value'] != a['value'] else 0
        result *= a['opacity']*(1-t)+b['opacity']*t
    return max(0, min(1, result))

def render_layer(layer, image, size, parameters, vertices=None):
    """Rasterize affine texture triangles, in canvas coordinates, for PSD/PNG export."""
    vertices = deform(layer, parameters) if vertices is None else vertices
    output = Image.new('RGBA', size)
    pixels = np.array(layer['uv']) * [image.width, image.height]
    # Pillow converts an RGBA source to premultiplied alpha before each
    # bicubic transform. Do that once for the mesh, not per triangle.
    texture = image.convert('RGBa') if image.mode == 'RGBA' else image
    for triangle in layer['triangles']:
        dest = np.array([vertices[i] for i in triangle])
        source = np.array([pixels[i] for i in triangle])
        left, top = max(0, math.floor(dest[:, 0].min())), max(0, math.floor(dest[:, 1].min()))
        right, bottom = min(size[0], math.ceil(dest[:, 0].max())), min(size[1], math.ceil(dest[:, 1].max()))
        if right <= left or bottom <= top:
            continue
        local = dest - [left, top]
        matrix = np.column_stack((local, np.ones(3)))
        if abs(np.linalg.det(matrix)) < 1e-8:
            continue
        coefficients = np.linalg.solve(matrix, source).T.flatten().tolist()
        patch = texture.transform((right-left, bottom-top), Image.Transform.AFFINE, coefficients, Image.Resampling.BICUBIC)
        if patch.mode == 'RGBa':
            patch = patch.convert('RGBA')
        mask = Image.new('L', patch.size)
        ImageDraw.Draw(mask).polygon([tuple(v) for v in local], fill=255)
        output.paste(patch, (left, top), mask)
    opacity = layer_opacity(layer, parameters)
    if opacity != 1:
        output.putalpha(output.getchannel('A').point(lambda a: round(a * opacity)))
    return output

def expression(p):
    validate(p)
    return dict(Type='Live2D Expression', FadeInTime=.3, FadeOutTime=.3,
                Parameters=[dict(Id=q['id'], Value=q['value'], Blend='Overwrite') for q in p['parameters']])

def motion(p):
    validate(p)
    from .rig import export_motion
    return export_motion(p)
